/** What rules do (#879). Each word calls the code that owns the matter, with its own checks. */
import { RULE_LIMITS, type Action } from "@sidereal/scripting/rules";
import { warnByWatch } from "../station-watch";
import { noteKey, nowMs, type Context } from "./facts";

/** Everything a rule can do to the world, in the transaction it stands in. */
export function runAction(
  ctx: Context,
  action: Action,
  characterId: string,
  stationId: string,
  personId: string,
) {
  const { personNote } = ctx.db;
  switch (action.do) {
    // Words for the screen: whoever runs the rule shows them.
    case "say":
    case "open-shop":
      return;
    case "remember": {
      const id = noteKey(personId, characterId, action.key),
        old = personNote.id.find(id),
        row = {
          id,
          personId,
          characterId,
          key: action.key,
          value: (old?.value ?? 0) + (action.add ?? 1),
          atMs: nowMs(ctx),
        };
      if (old) return void personNote.id.update(row);
      const others = [...personNote.by_character.filter(characterId)].filter(
        (n) => n.personId === personId,
      );
      // The oldest makes room.
      if (others.length >= RULE_LIMITS.notes)
        personNote.id.delete(
          others.reduce((a, b) => (b.atMs < a.atMs ? b : a)).id,
        );
      personNote.insert(row);
      return;
    }
    case "forget":
      return void personNote.id.delete(
        noteKey(personId, characterId, action.key),
      );
    case "watch-warn":
      return warnByWatch(ctx, characterId, stationId);
  }
}
