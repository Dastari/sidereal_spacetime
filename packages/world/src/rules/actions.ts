/** What rules do (#879). Each word calls the code that owns the matter, with its own checks. */
import { RULE_LIMITS, type Action } from "@sidereal/scripting/rules";
import { tellPlace } from "../hidden-places";
import { raiseAlarm } from "../station-alarm";
import { heardAt } from "../station-hearing";
import { setStationState, STORY_MS } from "../station-state";
import { stationPlaceOf } from "../station-visit";
import { warnByWatch } from "../station-watch";
import { factsOf, noteKey, nowMs, type Context } from "./facts";
import { catchReading, learnFact, toldBy } from "./knowledge";
import {
  finishQuest,
  giveItems,
  giveMoney,
  giveOnce,
  startQuest,
  takeItems,
  takeMoney,
} from "./quests";
import { startScene } from "./scenes";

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
    case "start-quest":
      return void startQuest(
        ctx,
        characterId,
        stationId,
        action.quest,
        factsOf(ctx, characterId, stationId, personId),
      );
    case "finish-quest":
      return void finishQuest(
        ctx,
        characterId,
        stationId,
        action.quest,
        factsOf(ctx, characterId, stationId, personId),
      );
    case "take-money":
      return takeMoney(
        ctx,
        characterId,
        action.currency,
        action.amount,
        personId,
      );
    case "take-item":
      return takeItems(ctx, characterId, action.item, action.count ?? 1);
    case "give-money": {
      const id = noteKey(personId, characterId, action.once);
      return giveOnce(
        ctx,
        id,
        characterId,
        `${action.amount} ${action.currency}`,
        () =>
          giveMoney(ctx, characterId, action.currency, action.amount, {
            reason: "gift",
            operationId: `gift:${action.once}`,
            ref: personId,
          }),
      );
    }
    case "give-item": {
      const { item, count = 1 } = action;
      return giveOnce(
        ctx,
        noteKey(personId, characterId, action.once),
        characterId,
        `${count} ${item}`,
        () => giveItems(ctx, characterId, [{ item, count }]),
      );
    }
    case "watch-warn":
      return warnByWatch(ctx, characterId, stationId);
    case "raise-alarm": {
      const place = stationPlaceOf(ctx, characterId);
      const bang =
        place?.stationId === stationId && heardAt(ctx, stationId, place);
      if (bang) raiseAlarm(ctx, stationId, bang);
      return;
    }
    case "station-state": {
      const place = stationPlaceOf(ctx, characterId);
      if (place?.stationId === stationId)
        setStationState(ctx, stationId, {
          level: action.level,
          by: "story",
          danger: action.level === "alert" && place.room ? [place.room] : [],
          lastsMs: action.minutes ? action.minutes * 60_000 : STORY_MS,
        });
      return;
    }
    case "tell-place":
      return tellPlace(ctx, characterId, action.place);
    case "learn":
      return learnFact(
        ctx,
        characterId,
        action.fact,
        toldBy(ctx, characterId, personId),
      );
    case "stop-reading":
      return catchReading(ctx, characterId);
    case "play-scene":
      return void startScene(
        ctx,
        characterId,
        stationId,
        personId,
        action.scene,
      );
  }
}
