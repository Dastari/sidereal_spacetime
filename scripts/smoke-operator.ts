import { execFileSync } from "node:child_process";

/** Call an operator-only reducer on the isolated smoke database with the
 * deployment identity from the linked CLI config. Never used against live. */
export function operatorCall(
  host: string,
  database: string,
  reducer: string,
  ...args: string[]
) {
  if (!database.endsWith("-smoke") || new URL(host).port === "3100")
    throw Error("Operator smoke calls require an isolated -smoke database");
  execFileSync(
    ".tools/spacetime/spacetime",
    [
      "--root-dir=.tools/spacetime",
      "call",
      "--server",
      host,
      "--yes",
      "--no-config",
      // Arguments may be negative numbers.
      "--",
      database,
      reducer,
      ...args,
    ],
    { stdio: "inherit" },
  );
}

/** Change rows of the isolated smoke database directly, for example to put a
 * character into a room without the walk there. Returns the answer as the CLI
 * prints it. Never used against live. */
export function operatorSql(
  host: string,
  database: string,
  query: string,
): string {
  if (!database.endsWith("-smoke") || new URL(host).port === "3100")
    throw Error("Operator smoke SQL requires an isolated -smoke database");
  return execFileSync(
    ".tools/spacetime/spacetime",
    [
      "--root-dir=.tools/spacetime",
      "sql",
      "--server",
      host,
      "--yes",
      "--no-config",
      database,
      query,
    ],
    { stdio: "pipe", encoding: "utf8" },
  );
}
