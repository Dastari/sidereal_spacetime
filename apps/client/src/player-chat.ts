import type { DbConnection } from "@sidereal/net";
import type { PlayerLine } from "@sidereal/canvas-ui";

/** Re-read the inbox once after a batch of inserts/deletes. Camera frames
 * and other world changes keep the same array. */
export function chatInbox() {
  let rows: readonly PlayerLine[] = [];
  let dirty = false;
  return {
    attach(c: DbConnection, changed: () => void) {
      const table = c.db.ownChat;
      const mark = () => {
        dirty = true;
        changed();
      };
      table.onInsert(mark);
      table.onDelete(mark);
      mark();
      return () => {
        table.removeOnInsert(mark);
        table.removeOnDelete(mark);
        rows = [];
        dirty = false;
      };
    },
    read(c: DbConnection | null) {
      if (dirty && c) {
        rows = [...c.db.ownChat.iter()];
        dirty = false;
      }
      return rows;
    },
  };
}
