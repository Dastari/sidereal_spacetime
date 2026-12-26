import { appendFileSync } from "node:fs";
import { test } from "vitest";
import { duel, rock, type Aim } from "./duel";
import { FIGHTS } from "./table.mjs";

const list: [string, string, Aim, number?][] = JSON.parse(
  process.env.PAIRS ?? JSON.stringify(FIGHTS),
);
const [part, parts] = (process.env.PART ?? "0/1").split("/").map(Number);
list
  .filter((_, i) => i % parts! === part)
  .forEach(([from, to, aim, seed = 1]) =>
    test(`${from} ${to} ${aim} ${seed}`, () => {
      const row = to.startsWith("rock")
        ? rock(from, Number(to.slice(4)))
        : duel(from, to, aim, seed);
      const line = JSON.stringify({ ...row, seed });
      if (process.env.OUT) appendFileSync(process.env.OUT, line + "\n");
      else console.log(line);
    }),
  );
