/** A whole quest over a real websocket (#879): taken in a talk, counted by the server, paid one time. */
import assert from "node:assert/strict";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { QUESTS } from "@sidereal/content/stories/quests";
import { SCENES } from "@sidereal/content/stories/scenes";
import { isJobQuest } from "@sidereal/scripting/rules";
import { npcPlaces } from "@sidereal/sim/npc-places";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { putAboard, type stationPlayer } from "./station-smoke";
import { greet } from "./talk-smoke";
import { tables } from "../packages/net/src/generated";

const GIVER = "keystone.general",
  CLERK = "keystone.freight",
  STORY = ["short-weight", "night-shift", "second-slot", "no-address"],
  LAST_SCENE = "no-address-end";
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
      tables.ownQuestPast,
      tables.ownCharacterWallet,
      tables.ownStationWork,
      tables.ownScene,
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
    await greet(p, wait, npcId);
  };
  const answer = async () => {
    const { serial, choices } = talk()!,
      { n } = choices.find((c) => c.kind === "quest" && !c.locked)!;
    await reducers.chooseDialogue({ serial, choice: n });
    await wait(() => talk()?.serial !== serial, "an answer");
  };

  /** The four jobs around the light crate, word for word as a player clicks them, up to the scene. */
  const story = async () => {
    const began = credits();
    let paid = 0;
    for (const id of STORY) {
      const rule = QUESTS[id]!;
      assert.ok(!isJobQuest(rule));
      const said = Object.values(DIALOGUES).find(
          (d) => !!d.nodes[`${id}-offer`],
        )!.nodes,
        words = (node: string, choice: string) =>
          said[node]!.choices.find((c) => c.id === choice)!.text,
        ask = Object.values(said)
          .flatMap((node) => node.choices)
          .find((c) => c.id === id)!.text,
        has = (text: string) =>
          talk()!.choices.some((c) => c.text === text && !c.locked),
        say = async (text: string) => {
          const { serial, choices } = talk()!,
            choice = choices.find((c) => c.text === text);
          assert.ok(choice, `${text} in ${choices.map((c) => c.text)}`);
          await reducers.chooseDialogue({ serial, choice: choice.n });
          await wait(() => talk()?.serial !== serial, `after "${text}"`);
        },
        row = () => [...db.ownQuests.iter()].find((q) => q.questId === id);
      await wait(
        () => [...db.ownStationWork.iter()].some((w) => w.name === rule.name),
        `${rule.giver} has work: ${rule.name}`,
      );
      await talkTo(rule.giver);
      for (const on of ["Not now.", "Something else.", "Do you have any work?"])
        if (!has(ask) && has(on)) await say(on);
      await say(ask);
      await say(words(`${id}-offer`, "accept"));
      await wait(() => row()?.state === "active", `${id} taken`);
      await reducers.endTalk({});
      for (const step of rule.steps) {
        if (step.kind === "talk") await talkTo(step.person);
        else if (step.kind === "visit") {
          await goTo(step.place.slice(step.place.indexOf(".") + 1));
          // Counted once a second; a wait alone gives up after twenty.
          await new Promise((r) => setTimeout(r, (step.seconds ?? 0) * 1000));
        } else throw Error(`${id}: the story has no step ${step.kind}`);
        const n = rule.steps.indexOf(step);
        await wait(
          () => row()?.state === "ready" || !!row()?.steps[n]?.done,
          `${id}: ${step.text}`,
        );
        await reducers.endTalk({});
      }
      assert.equal(row()?.state, "ready");
      await talkTo(rule.giver);
      const report = words(`${id}-back`, "report");
      const { serial, choices } = talk()!;
      await reducers.chooseDialogue({
        serial,
        choice: choices.find((c) => c.text === report)!.n,
      });
      paid += rule.reward.credits ?? 0;
      await wait(() => credits() === began + paid, `${id} paid`);
      if (id !== STORY.at(-1)) await reducers.endTalk({});
    }
    await wait(
      () => [...db.ownScene.iter()].some((s) => s.sceneId === LAST_SCENE),
      "the scene plays",
    );
    await new Promise((done) =>
      setTimeout(done, SCENES[LAST_SCENE]!.durationMs),
    );
    await wait(() => ![...db.ownScene.iter()].length, "the scene is over");
    return { quests: STORY.length, paid };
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
  await wait(
    () =>
      [...db.ownQuestPast.iter()].some(
        (q) => q.questId === "find-your-feet" && q.state === "done",
      ),
    "it stands among the finished ones",
  );
  await assert.rejects(
    reducers.abandonQuest({ questId: offer.questId }),
    /no such quest/,
  );
  await reducers.endTalk({});
  return {
    name: offer.name,
    paid: credits() - before,
    story: await story(),
  };
}
