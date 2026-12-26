/** A note on a table over a real websocket (#1783): its text comes only when it is read, and goes again. */
import assert from "node:assert/strict";
import { stationStructure } from "@sidereal/sim/station-structure";
import { readablePlaces } from "@sidereal/sim/station-readables";
import { putAboard, type stationPlayer } from "./station-smoke";
import { tables } from "../packages/net/src/generated";

const NOTE = "eva/top.tablet-1";
export async function knowledgeSmoke(
  operator: Parameters<typeof putAboard>[0],
  p: Awaited<ReturnType<typeof stationPlayer>>,
  wait: Parameters<typeof stationPlayer>[1],
  put: (characterId: string, x: number, y: number) => void,
) {
  const { reducers, db } = p.c,
    { stationId } = [...db.ownStationVisit.iter()][0]!,
    place = readablePlaces(stationStructure("keystone", 3)!).get(NOTE)!,
    page = () => [...db.ownReading.iter()][0];
  let ready = false;
  p.c
    .subscriptionBuilder()
    .onApplied(() => (ready = true))
    .subscribe([tables.ownReading, tables.ownKnowledge, tables.ownLeads]);
  await wait(() => ready, "knowledge read");
  await assert.rejects(reducers.readThing({ piece: NOTE }), /in front of it/);
  await putAboard(operator, p, wait, stationId, place.room);
  // One step from the bench, towards the middle of the room.
  const [x, y] = p.at(),
    far = Math.hypot(x - place.x, y - place.y),
    at = [
      place.x + ((x - place.x) / far) * 1.4,
      place.y + ((y - place.y) / far) * 1.4,
    ] as const;
  put(p.actor().id, ...at);
  await wait(
    () => Math.hypot(p.at()[0] - at[0], p.at()[1] - at[1]) < 0.3,
    "in front of the note",
  );
  await reducers.readThing({ piece: NOTE });
  await wait(() => !!page(), "reading begins");
  const early = page()!;
  assert.deepEqual([early.state, early.text], ["reading", ""]);
  await wait(() => page()?.state === "read", "it is read");
  assert.ok(page()!.text.length > 20);
  const facts = [...db.ownKnowledge.iter()].length;
  assert.equal(facts, page()!.facts.length);
  await putAboard(operator, p, wait, stationId);
  await wait(() => !page(), "the text goes when they walk away");
  return { read: NOTE, facts };
}
