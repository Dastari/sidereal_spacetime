/**
 * Brings the maps of star systems out of a database and into the project's files (#876), so that a
 * lost database does not lose them. It only reads the database.
 *
 *   npx tsx scripts/system-map-export.ts --server http://127.0.0.1:PORT --database NAME
 *   npx tsx scripts/system-map-export.ts --server ... --database ... --write
 *
 * Without --write it says what the files do not have yet, and ends with 1 if there is something. The
 * files are what "Read a map from a file" in developer mode takes back.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  HOME_SYSTEM,
  STAR_SYSTEMS,
} from "../packages/content/src/star-systems";
import type { SystemMapDocument } from "../packages/content/src/system-map";
import {
  plainSystemMap,
  systemDifference,
} from "../packages/sim/src/system-draft";
import { validateSystemMap } from "../packages/sim/src/system-map";

const ROOT = resolve(import.meta.dirname, ".."),
  TOOLS = join(ROOT, ".tools/spacetime");
const { values } = parseArgs({
  options: {
    server: { type: "string" },
    database: { type: "string" },
    to: {
      ...{ type: "string" as const },
      default: join(ROOT, "packages/content/src/systems"),
    },
    write: { type: "boolean", default: false },
  },
});
const { server, database, to, write } = values;
if (!server || !database)
  throw Error("Say --server and --database; there is no default");

const said = execFileSync(
  join(TOOLS, "spacetime"),
  [
    ...[`--root-dir=${TOOLS}`, "sql", "--server", server, "--yes"],
    ...["--no-config", "--format", "json", database],
    "SELECT id, revision, document_json FROM system_map_definition",
  ],
  { cwd: ROOT, encoding: "utf8", maxBuffer: 64e6 },
);
const [{ rows }] = JSON.parse(said.slice(said.indexOf("["))) as [
  { rows: [string, number, string][] },
];
const text = (d: SystemMapDocument) => `${JSON.stringify(d, null, 2)}\n`;
let missing = 0;
for (const [id, revision, json] of rows) {
  const document = plainSystemMap(JSON.parse(json) as SystemMapDocument);
  validateSystemMap(document);
  const key =
      id === HOME_SYSTEM
        ? "home"
        : (STAR_SYSTEMS.find((s) => s.id === id)?.key ?? id),
    file = join(to, `${key}.json`),
    old = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (old && (JSON.parse(old) as SystemMapDocument).id !== id)
    throw Error(`${file} belongs to another star system`);
  if (old === text(document)) {
    console.log(`${document.name}: the file is like the map`);
    continue;
  }
  missing++;
  const lines = old
    ? systemDifference(JSON.parse(old) as SystemMapDocument, document)
    : ["There is no file yet"];
  console.log(
    [`${document.name}, revision ${revision}:`, ...lines].join("\n  "),
  );
  if (!write) continue;
  mkdirSync(to, { recursive: true });
  writeFileSync(file, text(document));
  console.log(`  Written to ${file}`);
}
if (!rows.length)
  console.log("No map was saved in this database. The project has them all");
if (missing && !write) process.exitCode = 1;
