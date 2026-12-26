/**
 * Brings what was published in developer mode out of a database and into the project's files (#876),
 * so that a lost database does not lose it: maps of star systems, ships, stations with their people,
 * definitions (items, weapons, machines, conversations, quests, reactions, scenes), and what somebody
 * changed about the economy. It only reads the database.
 *
 *   npx tsx scripts/design-export.ts --server http://127.0.0.1:PORT --database NAME
 *   npx tsx scripts/design-export.ts --server ... --database ... --write
 *
 * Without --write it says what the files do not have yet, and ends with 1 if there is something.
 * The files are what developer mode takes back; see `design-files.ts`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { format } from "prettier";
import { designFiles } from "./design-files";

const ROOT = resolve(import.meta.dirname, ".."),
  TOOLS = join(ROOT, ".tools/spacetime");
const { values } = parseArgs({
  options: {
    server: { type: "string" },
    database: { type: "string" },
    to: {
      ...{ type: "string" as const },
      default: join(ROOT, "packages/content/src"),
    },
    write: { type: "boolean", default: false },
  },
});
const { server, database, to, write } = values;
if (!server || !database)
  throw Error("Say --server and --database; there is no default");

/** The rows in the order of the columns asked for. */
function read(sql: string): unknown[][] {
  const said = execFileSync(
    join(TOOLS, "spacetime"),
    [
      ...[`--root-dir=${TOOLS}`, "sql", "--server", server!, "--yes"],
      ...["--no-config", "--format", "json", database!, sql],
    ],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 512e6 },
  );
  return (
    JSON.parse(said.slice(said.indexOf("["))) as { rows: unknown[][] }[]
  )[0]!.rows;
}
const files = designFiles({
  maps: read(
    "SELECT id, revision, document_json FROM system_map_definition",
  ).map(([id, revision, json]) => ({
    ...{ id: String(id), revision: Number(revision), json: String(json) },
  })),
  blueprints: read(
    "SELECT workspace_id, draft_id, source_revision, canonical FROM construction_blueprint",
  ).map(([workspace, design, revision, json]) => ({
    ...{ workspace: String(workspace), design: String(design) },
    ...{ revision: Number(revision), json: String(json) },
  })),
  definitions: read(
    "SELECT kind, definition_id, revision, status, payload_json FROM content_definition",
  ).map(([kind, id, revision, status, json]) => ({
    ...{ kind: String(kind), id: String(id), revision: Number(revision) },
    ...{ status: String(status), json: String(json) },
  })),
  ...(read("SELECT id FROM economy_state").length && {
    economy: read(
      "SELECT definition_id, price, stock, swing, comes, goes FROM economy_factor",
    ).map(([id, ...factors]) => {
      const [price, stock, swing, comes, goes] = factors.map(Number) as [
        ...[number, number, number, number, number],
      ];
      return { id: String(id), price, stock, swing, comes, goes };
    }),
  }),
});
let missing = 0;
for (const { path, title, value, differences, lost } of files) {
  const file = join(to, path),
    old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined,
    lines = differences(old),
    kept = lost?.(old);
  if (kept?.names.length)
    console.log(
      [
        `${title}: only in the file, never published in this database. They stay in the file; publish them again in developer mode:`,
        ...kept.names,
      ].join("\n  "),
    );
  if (!lines.length) {
    console.log(`${title}: the file is up to date`);
    continue;
  }
  missing++;
  console.log([`${title}:`, ...lines].join("\n  "));
  if (!write) continue;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    await format(JSON.stringify(kept?.value ?? value, null, 2), {
      parser: "json",
    }),
  );
  console.log(`  Written to ${file}`);
}
if (missing && write)
  console.log(
    "This project is public. Look through the files before you commit them",
  );
if (missing && !write) process.exitCode = 1;
