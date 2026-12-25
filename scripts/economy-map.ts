/** `npm run economy:map`: what every thing comes from and what it is good for (#1045). With a word, only
 * the things whose id has it. Without one: the numbers, and what still has a gap. */
import {
  economyRules,
  economyThings,
  freeMoney,
  madeByPlayers,
  NO_USE_YET,
} from "@sidereal/sim/economy-graph";

const [word] = process.argv.slice(2);
const things = economyThings();
if (word)
  for (const t of things.filter(({ id }) => id.includes(word)))
    console.log(
      `${t.id} (${t.name}): from ${t.sources.join(", ") || "nowhere"}; for ${t.uses.slice(0, 6).join(", ") || "nothing"}${t.uses.length > 6 ? ` and ${t.uses.length - 6} more` : ""}`,
    );
else {
  const list = (title: string, ids: readonly string[]) =>
    console.log(
      `${title}: ${ids.length}${ids.length ? `\n  ${ids.join(", ")}` : ""}`,
    );
  console.log(
    `Things: ${things.length}, of them items: ${things.filter((t) => t.item).length}`,
  );
  list(
    "From nowhere",
    things.filter((t) => !t.reached).map((t) => t.id),
  );
  list(
    "For nothing",
    things.filter((t) => !t.needed).map((t) => t.id),
  );
  list("Of these with a reason", Object.keys(NO_USE_YET));
  list("Ways to earn from nothing", freeMoney(economyRules()));
  list(
    "Goods in recipes that nobody can hold yet",
    things.filter((t) => !t.item && !t.id.includes(":")).map((t) => t.id),
  );
  const made = madeByPlayers();
  list("Players can make today", made);
}
