/** What everybody aboard reads while a pirate deals with their ship (#1224). */
import type { ContextNotice } from "@sidereal/canvas-ui";
import type { DbConnection } from "@sidereal/net";
import { serverSeconds } from "./station-docking";

type Db = {
  ownPirateNotices: Pick<DbConnection["db"]["ownPirateNotices"], "iter">;
};
/** For so long it says how the fight ended. */
const NEWS_S = 10;

export function pirateNotice(db: Db): ContextNotice | undefined {
  const rows = [...db.ownPirateNotices.iter()];
  if (!rows.length) return;
  const now = serverSeconds(rows.map(({ stageMicros }) => stageMicros)),
    fresh = rows.filter(
      ({ stage, stageMicros }) =>
        stage === "warning" ||
        stage === "attack" ||
        now - Number(stageMicros) / 1e6 < NEWS_S,
    );
  // The latest news of all of them.
  const row = fresh.sort((a, b) => Number(b.stageMicros - a.stageMicros))[0];
  if (!row) return;
  switch (row.stage) {
    case "warning": {
      const left = Math.ceil(Number(row.attackMicros) / 1e6 - now);
      return {
        title: "Pirate ship",
        lines: [
          "It wants your cargo. Leave, or drop it.",
          left > 0 ? `It opens fire in ${left} s.` : "It opens fire.",
        ],
      };
    }
    case "attack":
      return {
        title: "Pirate ship attacks",
        lines: ["It shoots at your guns first, then at your engines."],
      };
    case "leaving":
      return {
        title: "The pirate flees",
        lines: ["It is badly damaged or out of rounds."],
      };
    case "beaten":
      return {
        title: "The pirate has given up",
        lines: ["You can search its wreck for 30 minutes."],
      };
  }
}
