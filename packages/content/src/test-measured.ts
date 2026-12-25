import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const RECEIPTS = new URL(
  "../../../scripts/test-measured.json",
  import.meta.url,
);

/**
 * For tests: a long measurement of files that seldom change. It runs whenever one of its inputs
 * differs from the last time it passed, and never twice for the same bytes. The inputs must be
 * everything the result depends on: the models, the tables and the code that measures. After a
 * change, once, one file after the other:
 *   MEASURED_WRITE=1 npx vitest run --no-file-parallelism <the test files>
 * or without this machine: `node scripts/github-tests.mjs <the test files>` prints the new list.
 */
export async function measured(
  name: string,
  inputs: Iterable<string | Uint8Array>,
  measure: () => void | Promise<void>,
  receipts = RECEIPTS,
) {
  const all = createHash("sha256");
  for (const input of inputs)
    all.update(createHash("sha256").update(input).digest());
  const digest = all.digest("hex");
  const read = (): Record<string, string> =>
    existsSync(receipts) ? JSON.parse(readFileSync(receipts, "utf8")) : {};
  if (read()[name] === digest) return;
  await measure();
  if (!process.env.MEASURED_WRITE) return;
  const known = { ...read(), [name]: digest };
  const sorted = Object.entries(known).sort(([a], [b]) => (a < b ? -1 : 1));
  writeFileSync(
    receipts,
    `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`,
  );
}
