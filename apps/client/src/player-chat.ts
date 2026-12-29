import { gameAudio } from "./game-audio";
import type { DbConnection } from "@sidereal/net";
import type { PlayerLine } from "@sidereal/canvas-ui";

/** Re-read the inbox once after a batch of inserts/deletes. Camera frames
 * and other world changes keep the same array. */
export function chatInbox() {
  let rows: readonly PlayerLine[] = [];
  let dirty = false;
  let latest: bigint | undefined;
  return {
    attach(c: DbConnection, changed: () => void) {
      const table = c.db.ownChat;
      const mark = () => {
        dirty = true;
        changed();
      };
      const links = c.db.ownChatLinks;
      links?.onInsert(mark);
      links?.onDelete(mark);
      table.onInsert(mark);
      table.onDelete(mark);
      mark();
      return () => {
        links?.removeOnInsert(mark);
        links?.removeOnDelete(mark);
        table.removeOnInsert(mark);
        table.removeOnDelete(mark);
        latest = undefined;
        rows = [];
        dirty = false;
      };
    },
    read(c: DbConnection | null) {
      if (dirty && c) {
        const details = new Map(
          [...(c.db.ownChatLinks?.iter() ?? [])].map((row) => [
            row.id,
            row.linksJson,
          ]),
        );
        rows = [...c.db.ownChat.iter()].map((row) => {
          const data = details.get(row.id);
          return data ? { ...row, links: JSON.parse(data) } : row;
        });
        const before = latest;
        latest = rows.reduce(
          (at, line) => (line.sentMicros > at ? line.sentMicros : at),
          latest ?? 0n,
        );
        if (
          before !== undefined &&
          rows.some(
            (line) =>
              !line.own &&
              line.sentMicros > before &&
              Math.abs(Date.now() - Number(line.sentMicros) / 1000) < 2000,
          )
        )
          gameAudio.play("chat-arrival", 0.54);
        dirty = false;
      }
      return rows;
    },
  };
}
