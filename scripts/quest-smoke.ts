/** A whole quest over a real websocket (#879): taken in a talk, counted by the server, paid one time. */
import assert from "node:assert/strict";
import { npcPlaces } from "@sidereal/sim/npc-places";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { putAboard, type stationPlayer } from "./station-smoke";
import { tables } from "../packages/net/src/generated";

const GIVER = "keystone.general",
  CLERK = "keystone.freight";
export async function questSmoke(
  operator: Parameters<typeof putAboard>[0],
  p: Awaited<ReturnType<typeof stationPlayer>>,
  wait: Parameters<typeof stationPlayer>[1],
  put: (characterId: string, x: number, y: number) => void,
) {
  const { reducers, db } = p.c,
    { stationId } = [...db.ownStationVisit.iter()][0]!,
    station = stationStructure("keystone", 1)!,
    talk = () => [...db.ownDialogue.iter()][0],
    // Every new character already has the first job.
    quest = () =>
      [...db.ownQuests.iter()].find((q) => q.questId === "find-your-feet"),
    credits = () => Number([...db.ownCharacterWallet.iter()][0]?.credits ?? 0n),
    goTo = (room: string) => putAboard(operator, p, wait, stationId, room);
  let ready = false;
  p.c
    .subscriptionBuilder()
    .onApplied(() => (ready = true))
    .subscribe([
      tables.ownDialogue,
      tables.ownQuests,
      tables.ownCharacterWallet,
    ]);
  await wait(() => ready, "quests read");
  const talkTo = async (npcId: string) => {
    const npc = npcPlaces(station).get(npcId)!,
      x = npc.x + (npc.faces[0] - npc.x) * 1.8,
      y = npc.y + (npc.faces[1] - npc.y) * 1.8;
    await goTo(station.roomAt(npc.deck, npc.x, npc.y)!.id);
    put(p.actor().id, x, y);
    await wait(
      () => Math.hypot(p.at()[0] - x, p.at()[1] - y) < 0.3,
      `at the counter of ${npcId}`,
    );
    await reducers.startTalk({ npcId });
    await wait(() => talk()?.npcId === npcId, `a talk with ${npcId}`);
  };
  const answer = async () => {
    const { serial, choices } = talk()!,
      { n } = choices.find((c) => c.kind === "quest" && !c.locked)!;
    await reducers.chooseDialogue({ serial, choice: n });
    await wait(() => talk()?.serial !== serial, "an answer");
  };

  await talkTo(GIVER);
  await answer();
  const offer = talk()!.offer!;
  assert.equal(offer.reward.credits, 200);
  assert.equal(quest(), undefined, "an offer is not a quest yet");
  await answer();
  await wait(() => !!quest(), "the quest is in the log");
  assert.equal(quest()!.steps.length, 1, "later steps are not told");
  await goTo("atrium");
  await wait(() => quest()!.steps.length === 2, "the room counts");
  await talkTo(CLERK);
  await wait(() => quest()!.steps.length === 3, "the talk counts");
  await reducers.endTalk({});
  // The middle of the gallery is open to the hall below, so nobody can be put there: go in beside it.
  await goTo("guild");
  const gallery = station.plan.rooms.find((r) => r.id === "ring")!,
    [x, y] = wingToStation(
      station.plan.wings.find((w) => w.id === gallery.wing)!,
      [gallery.rect[0] + 1.5, gallery.rect[1] + 1.5],
    );
  put(p.actor().id, x, y);
  await wait(() => quest()!.state === "ready", "it can be handed in");
  const before = credits();
  await talkTo(GIVER);
  const { serial, choices } = talk()!,
    { n } = choices.find((c) => c.kind === "quest")!;
  // Two presses at once pay one time.
  await Promise.all(
    [1, 2].map(() => reducers.chooseDialogue({ serial, choice: n })),
  );
  await wait(() => !quest(), "the quest is finished");
  await wait(() => credits() > before, "the pay");
  assert.equal(credits(), before + 200);
  await assert.rejects(
    reducers.abandonQuest({ questId: offer.questId }),
    /no such quest/,
  );
  await reducers.endTalk({});
  return { name: offer.name, paid: credits() - before };
}
