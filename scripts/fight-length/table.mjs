// node scripts/fight-length/table.mjs old.jsonl new.jsonl: both measurements in one table (Markdown).
import { readFileSync } from "node:fs";

const PLAYERS = ["shuttle", "starter", "wayfarer", "bastion", "police"],
  COMPUTERS = ["pirate", "platform"],
  ROCKS = [5, 10, 16, 40, 120];

/** Everybody against everybody, and the guns of each ship against each size of rock. */
export const FIGHTS = [
  ...PLAYERS.flatMap((from) =>
    [...PLAYERS, ...COMPUTERS].flatMap((to) => [
      [from, to, "helm", 1],
      [from, to, "spread", 1],
      [from, to, "spread", 2],
    ]),
  ),
  ...COMPUTERS.flatMap((from) => PLAYERS.map((to) => [from, to, "", 1])),
  ...PLAYERS.flatMap((from) =>
    ROCKS.map((radius) => [from, "rock" + radius, "", 1]),
  ),
];

/** The middle of several runs. A run in which it did not happen counts as endless. */
function middle(rows, key) {
  const all = rows.map((r) => r[key] ?? Infinity).sort((a, b) => a - b),
    i = (all.length - 1) / 2;
  return (all[Math.floor(i)] + all[Math.ceil(i)]) / 2;
}
const says = (s) => (Number.isFinite(s) ? String(Math.round(s)) : "–");

function print(files) {
  const runs = files.map((f) =>
    readFileSync(f, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l)),
  );
  const cell = (from, to, aim, key) =>
    runs
      .map((rows) =>
        says(
          middle(
            rows.filter(
              (r) =>
                r.from === from && r.to === to && (r.aim === aim || !r.aim),
            ),
            key,
          ),
        ),
      )
      .join(" → ");
  const line = (cells) => console.log(`| ${cells.join(" | ")} |`);
  line(
    "Attacker,Target,Shield,Hole,Room open,Helm,Pilot dead,Ship lost,Aimed: helm,Aimed: ship lost".split(
      ",",
    ),
  );
  line(Array(10).fill("---"));
  for (const from of [...PLAYERS, ...COMPUTERS])
    for (const to of [...PLAYERS, ...COMPUTERS]) {
      if (!runs[0].some((r) => r.from === from && r.to === to)) continue;
      const aims = COMPUTERS.includes(from) ? "" : "spread";
      line([
        from,
        to,
        ...["shield", "hole", "air", "helm", "dead", "lost"].map((key) =>
          cell(from, to, aims, key),
        ),
        ...(aims
          ? ["helm", "lost"].map((key) => cell(from, to, "helm", key))
          : ["", ""]),
      ]);
    }
  console.log();
  line(["Rock (radius)", ...PLAYERS]);
  line(Array(1 + PLAYERS.length).fill("---"));
  for (const radius of ROCKS)
    line([
      radius + " m",
      ...PLAYERS.map((from) =>
        runs
          .map((rows) => {
            const r = rows.find((x) => x.from === from && x.rock === radius);
            if (!r) return "?";
            return r.gone
              ? `${r.gone.toFixed(1)} s`
              : `${Math.round(100 - (100 * r.left) / r.all)} % in ${r.seconds} s`;
          })
          .filter((x, i, all) => all.indexOf(x) === i)
          .join(" → "),
      ),
    ]);
}
if (process.argv[2]) print(process.argv.slice(2));
