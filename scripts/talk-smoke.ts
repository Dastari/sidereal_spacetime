/** A talk with somebody behind a counter over a real websocket (#879). */
import assert from "node:assert/strict";
import { npcProfile } from "@sidereal/content/npcs";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { stationStructure } from "@sidereal/sim/station-structure";
import type { stationPlayer } from "./station-smoke";
import { tables } from "../packages/net/src/generated";

/** The player stands on a deck of the station. */
export async function talkSmoke(
  p: Awaited<ReturnType<typeof stationPlayer>>,
  wait: Parameters<typeof stationPlayer>[1],
  put: (characterId: string, x: number, y: number) => void,
  deck: number,
) {
  const npc = [...npcPlaces(stationStructure("keystone", 1)!).values()].find(
      (n) => n.deck === deck,
    )!,
    { reducers, db } = p.c,
    talk = () => [...db.ownDialogue.iter()][0],
    stand = async (metres: number) => {
      const x = npc.x + (npc.faces[0] - npc.x) * metres,
        y = npc.y + (npc.faces[1] - npc.y) * metres;
      put(p.actor().id, x, y);
      await wait(
        () => Math.hypot(p.at()[0] - x, p.at()[1] - y) < 0.3,
        `${metres} m before the counter`,
      );
    };
  let ready = false;
  p.c
    .subscriptionBuilder()
    .onApplied(() => (ready = true))
    .subscribe([tables.ownDialogue]);
  await wait(() => ready, "talks read");
  await assert.rejects(reducers.startTalk({ npcId: npc.id }), /closer/);
  await stand(1.8);
  await reducers.startTalk({ npcId: npc.id });
  await wait(() => !!talk(), "somebody answers");
  // The step before this one shot at the Watch, so the alarm may still be on. People say that once.
  if (!talk()!.choices.some((c) => c.kind === "ask")) {
    await reducers.endTalk({});
    await wait(() => !talk(), "told of the alarm");
    await reducers.startTalk({ npcId: npc.id });
    await wait(() => !!talk(), "they answer after the warning");
  }
  const hello = talk()!;
  assert.equal(hello.npcId, npc.id);
  assert(!/\{(player|speaker)\}/.test(hello.text), "names are filled in");
  const ask = hello.choices.find((c) => c.kind === "ask")!;
  await assert.rejects(
    reducers.chooseDialogue({ serial: hello.serial, choice: 99 }),
    /no such answer/,
  );
  // The second press is late: the first one has moved the talk on.
  await Promise.all(
    [1, 2].map(() =>
      reducers.chooseDialogue({ serial: hello.serial, choice: ask.n }),
    ),
  );
  await wait(() => talk()!.serial !== hello.serial, "an answer");
  assert.equal(talk()!.serial, hello.serial + 1n);
  assert.notEqual(talk()!.text, hello.text);
  await stand(6);
  await wait(() => !talk(), "walking away ends it");
  await stand(1.8);
  await reducers.startTalk({ npcId: npc.id });
  await wait(() => !!talk(), "a second talk");
  assert.notEqual(talk()!.text, hello.text, "they remember the player");
  assert(talk()!.shop, "nothing new to say: the goods come first");
  await reducers.endTalk({});
  await wait(() => !talk(), "it ends on request");
  return { with: npcProfile(npc.id)!.name, said: hello.text };
}
