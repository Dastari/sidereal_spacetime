/**
 * (#3345) Finds the panes in the models by their materials and writes `packages/content/src/model-glass.v1.json`, the one
 * list for the rules, the picture and the sounds. Run it when a model with glass is new or has changed:
 *
 *   npx tsx scripts/model-glass.ts          writes the list
 *   npx tsx scripts/model-glass.ts --check  fails when it is out of date, or when see-through parts do not say which
 *                                           of the three kinds of glass they are (`GlassId`)
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { format } from "prettier";
import {
  panesOf,
  partsOf,
  readGlb,
  unnamedGlass,
  type Part,
} from "../packages/content/src/model-glass-bake";
import type { ModelPane } from "../packages/content/src/model-glass";
import { plainPartId } from "../packages/content/src/technology";
import { technologyPieces } from "../packages/content/src/technology-art";
import cabin from "../packages/render/src/prefab-ship/cabin-kit.json";
import orbital from "../packages/render/src/prefab-ship/orbital-kit.json";

const LIST = "packages/content/src/model-glass.v1.json",
  RUNTIME = "assets/runtime/",
  KITS = "assets/source/ship-kit/";
const newest = (dir: string, name: string) =>
  `${dir}${readdirSync(dir)
    .filter((f) => f.startsWith(name))
    .sort()
    .at(-1)}/`;
const models = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".glb"))
    .sort()
    .map((f) => dir + f);
const read = (path: string) => {
  const bytes = readFileSync(path);
  if (bytes.toString("latin1", 0, 4) !== "glTF")
    throw Error(`${path} is not a model: fetch it with git lfs`);
  return bytes;
};

/** Files of a kit hold many pieces, each with its near version as `<piece>.lod0`. */
function* piecesOf(path: string): Generator<[string, Part[]]> {
  const pieces = new Map<string, Part[]>();
  for (const part of partsOf(readGlb(read(path)))) {
    const id = /^(.*)\.lod0/.exec(part.node)?.[1];
    if (id) pieces.set(id, [...(pieces.get(id) ?? []), part]);
  }
  yield* pieces;
}
/** The packs keep older models too. The game draws these. */
const drawn = new Map(
  [...cabin.pieces, ...orbital.pieces, ...technologyPieces]
    // Only the ship editor shows this furniture.
    .filter(({ id }) => !id.startsWith("prop.props_"))
    .map(({ id, sha256 }) => [sha256, id]),
);
/** The packs of the ships are models one after the other. */
function* packed(path: string): Generator<Uint8Array> {
  const all = gunzipSync(readFileSync(path));
  for (let at = 0; (at = all.indexOf("glTF\u0002\0\0\0", at)) >= 0;) {
    const end = at + all.readUInt32LE(at + 8);
    yield all.subarray(at, end);
    at = end;
  }
}
const packs = [
  ...readdirSync(KITS, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".kit.gz"))
    .sort()
    .map((f) => KITS + f),
];
function* everyPiece(): Generator<[string, Part[]]> {
  for (const dir of ["kit-r", "furnish-r"])
    for (const path of models(newest(RUNTIME + "station/", dir)))
      yield* piecesOf(path);
  for (const path of packs)
    for (const glb of packed(path)) {
      const id = drawn.get(createHash("sha256").update(glb).digest("hex"));
      if (id) yield [id, partsOf(readGlb(glb))];
    }
  for (const path of models(RUNTIME + "crew/displays/"))
    yield [/([^/]*)\.glb$/.exec(path)![1]!, partsOf(readGlb(read(path)))];
}

/** See-through parts that do not say what they are, with their file. What a person wears or holds is no pane. */
function unnamed(): string[] {
  const worn = /^assets\/runtime\/crew\/(?!displays)/,
    found: string[] = [],
    look = (path: string, glb: Uint8Array) =>
      found.push(...unnamedGlass(readGlb(glb)).map((m) => `${path}: ${m}`));
  for (const path of models(RUNTIME)) {
    if (worn.test(path)) continue;
    const bytes = readFileSync(path);
    // GitHub has only some of the models.
    if (bytes.toString("latin1", 0, 4) === "glTF") look(path, bytes);
  }
  for (const path of packs) for (const glb of packed(path)) look(path, glb);
  return found;
}

const panes = new Map<string, ModelPane[]>();
for (const [id, parts] of everyPiece()) {
  // Models for far away, and pictures that hang in a screen of their own, stand in the place of another.
  if (!parts.some(({ glass }) => glass) || /^(far|picture)\./.test(id))
    continue;
  if (panes.has(id)) throw Error(`Two models are called ${id}`);
  panes.set(id, panesOf(parts));
}
// A part of a better technology without glass says so, or it would get the panes of the plain part.
const said = (id: string) => {
  const plain = plainPartId(id.replace(/^module\./, ""));
  return panes.get(id)!.length || panes.get("module." + plain)?.length;
};
const text = await format(
  JSON.stringify(
    Object.fromEntries(
      [...panes.keys()]
        .filter(said)
        .sort()
        .map((id) => [id, panes.get(id)]),
    ),
  ),
  { parser: "json" },
);

if (process.argv.includes("--check")) {
  const wrong = unnamed();
  if (wrong.length)
    throw Error(
      `See-through, but no \`glass\`, \`glass.armoured\`, \`glass.screen\` or \`lens\`:\n${wrong.join("\n")}`,
    );
  if (readFileSync(LIST, "utf8") !== text)
    throw Error("The list of panes is old: npx tsx scripts/model-glass.ts");
} else writeFileSync(LIST, text);
