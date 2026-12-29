/** What a guard of a station says to the player (#879), on the player's own clock. */
import { TALENTS } from "@sidereal/content/progression";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { moneyText } from "@sidereal/content/currencies";
import type { WarningView } from "@sidereal/canvas-ui";
import type { DbConnection } from "@sidereal/net";
import { parseText } from "@sidereal/scripting/rules";
import { serverSeconds } from "./station-docking";

type Db = Pick<DbConnection["db"], "ownReactions">;
/** A line without a countdown is read in this time. */
const READ_MS = 6_000;
/** Until the server has said what follows. */
const AFTER_MS = 700;
const micros = (ms: number) => BigInt(Math.round(ms * 1000));

/** A line as plain words: a link shows its label or the name of the thing. */
export function plainLine(source: string) {
  try {
    return parseText(source)
      .map((part) =>
        part.type === "text"
          ? part.text
          : part.type === "name"
            ? ""
            : (part.label ??
              (part.kind === "money"
                ? moneyText(part.id, part.amount ?? 0)
                : part.kind === "skill"
                  ? (TALENTS.find((n) => n.id === part.id)?.name ?? part.id)
                  : (INVENTORY_DEFINITIONS.find(({ id }) => id === part.id)
                      ?.name ?? part.id))),
      )
      .join("");
  } catch {
    return source;
  }
}
/** The newest line that is still to be read, or nothing. Asked in every frame. */
export function reactionWarning(db: Db): WarningView | undefined {
  const rows = [...db.ownReactions.iter()];
  if (!rows.length) return undefined;
  const now = serverSeconds(rows.map((r) => micros(r.lineMs))) * 1000,
    running = (r: { untilMs: number }) => Number(r.untilMs > now),
    // A countdown stays in view, whatever else is said meanwhile.
    [row] = rows
      .filter((r) => now <= Math.max(r.lineMs + READ_MS, r.untilMs + AFTER_MS))
      .sort((a, b) => running(b) - running(a) || b.lineMs - a.lineMs);
  if (!row) return undefined;
  return {
    who: row.speakerKind === "house" ? "Port crew" : "Common Watch",
    text: plainLine(row.text),
    tone: row.tone === "calm" || row.tone === "danger" ? row.tone : "warning",
    ...(row.untilMs && {
      leftMs: Math.max(0, row.untilMs - now),
      ofMs: row.untilMs - row.lineMs,
    }),
  };
}
