// Runs tests on a machine of GitHub instead of this one, for the branch as it was last pushed:
//   node scripts/github-tests.mjs packages/sim/src/ship-plans.test.ts crew-gait
//   node scripts/github-tests.mjs            (all tests and checks)
// Prints the result of every file and each fault; ends with 1 when something failed.
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";

const say = (command, ...args) =>
  execFileSync(command, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  }).trim();
const tests = process.argv.slice(2).join(" "),
  branch = say("git", "branch", "--show-current"),
  head = say("git", "rev-parse", "HEAD"),
  pushed = say("git", "ls-remote", "origin", `refs/heads/${branch}`);
if (!pushed.startsWith(head)) {
  console.error(`Push ${branch} first: GitHub runs what it has.`);
  process.exit(2);
}
const runs = () =>
  JSON.parse(
    say(
      "gh",
      ...["run", "list", "--workflow", "quality.yml", "--branch", branch],
      ...["--event", "workflow_dispatch", "--limit", "20"],
      ...["--json", "databaseId,status,conclusion"],
    ),
  );
const before = new Set(runs().map((run) => run.databaseId));
say(
  "gh",
  ...["workflow", "run", "quality.yml", "--ref", branch],
  ...["-f", `tests=${tests}`],
);
let mine;
for (let i = 0; i < 30 && !mine; i++) {
  await wait(3000);
  mine = runs().find((run) => !before.has(run.databaseId));
}
if (!mine) throw Error("GitHub did not start the run");
const id = String(mine.databaseId);
console.log(`run ${id}`);
while (mine?.status !== "completed") {
  await wait(15_000);
  mine = runs().find((run) => String(run.databaseId) === id);
}
const { jobs } = JSON.parse(say("gh", "run", "view", id, "--json", "jobs"));
for (const job of jobs) {
  if (job.conclusion === "skipped") continue;
  console.log(`\n${job.name}: ${job.conclusion}`);
  const log = say(
    "gh",
    "api",
    `repos/{owner}/{repo}/actions/jobs/${job.databaseId}/logs`,
  )
    .split("\n")
    .map((line) =>
      line
        // eslint-disable-next-line no-control-regex
        .replace(/\x1b\[[0-9;]*m/g, "")
        .replace(/^\S+Z /, ""),
    );
  const from = log.findIndex((line) => / RUN /.test(line)),
    to = log.findIndex((line) => /Post job cleanup/.test(line));
  const told = log.slice(Math.max(from, 0), to < 0 ? undefined : to);
  console.log(
    (tests || job.conclusion === "success"
      ? told
      : told.filter((line) => !/^ ✓ /.test(line))
    )
      .slice(tests ? 0 : -60)
      .join("\n"),
  );
}
process.exit(mine.conclusion === "success" ? 0 : 1);
