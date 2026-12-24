import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { type NpcProfile, npcsOf } from "@sidereal/content/npcs";
import { NPC_REMARKS } from "@sidereal/content/npc-remarks";
import { NPC_TALKS } from "@sidereal/content/npc-talks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LivingBody } from "./body";
import { createStationPeople, type PeopleFrame } from "./people";

let scene: Scene, engine: NullEngine;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

/** A row of shopkeepers four metres apart, all looking to the south. */
function street(
  many: number,
  manner: NpcProfile["manner"] = "cheerful",
  from = npcsOf("keystone"),
  mates = false,
) {
  const people = createStationPeople(),
    awake = new Set<string>(),
    room = new TransformNode("room", scene);
  const spots = from.slice(0, many).map((npc, i) => {
    const still = new TransformNode(npc.id, scene);
    still.parent = room;
    still.position.set(i * 4, 0, 0);
    let gone = false;
    const leave = people.add({
      npc: { ...npc, manner },
      still: () => (gone ? undefined : still),
      async wake(wanted) {
        if (!wanted()) return undefined;
        awake.add(npc.id);
        let text = "";
        return {
          node: new TransformNode("body", scene),
          talk: {
            say: (next: string) => (text = next),
            stop: () => (text = ""),
            letters: vi.fn(),
            get text() {
              return text;
            },
            get shown() {
              return text.length;
            },
          },
          crown: (to: Vector3) => to.set(i * 4, 1.7, 0),
          chin: (to: Vector3) => to.set(i * 4, 1.2, 0),
          step: vi.fn(),
          dispose: () => awake.delete(npc.id),
        } as unknown as LivingBody;
      },
      room: "row",
      deck: 2,
      at: [i * 4, 0],
      front: [0, -1],
      post: mates ? {} : { counter: { topM: 0.9, gapM: 0.7 } },
      mate: mates ? from[i === 0 ? 1 : 0]!.id : undefined,
    });
    return { npc, still, leave, release: () => (gone = true) };
  });
  let ms = 0;
  const run = async (seconds: number, more: Partial<PeopleFrame> = {}) => {
    const said = new Set<string>();
    for (let i = 0; i < seconds * 30; i++) {
      people.update({
        deck: 2,
        people: [{ id: "self", at: [0, -2] }],
        visible: new Set(["row"]),
        dt: 1 / 30,
        sharedMs: (ms += 1000 / 30),
        sold: new Set(),
        ...more,
      });
      for (const { id, text } of people.speech()) said.add(`${id}: ${text}`);
      await Promise.resolve();
      await Promise.resolve();
    }
    return said;
  };
  return { people, awake, spots, run };
}

it("gives a moving body to the nearest few only, and takes it back", async () => {
  const { awake, spots, run } = street(8);
  await run(1);
  expect([...awake].sort()).toEqual(
    spots
      .slice(0, 3)
      .map(({ npc }) => npc.id)
      .sort(),
  );
  expect(spots[0]!.still.isEnabled()).toBe(false);
  expect(spots[4]!.still.isEnabled()).toBe(true);
  await run(1, { people: [{ id: "self", at: [14, -2] }] });
  expect(awake.size).toBeLessThanOrEqual(4);
  await run(1, { people: [{ id: "self", at: [100, 0] }] });
  expect(awake.size).toBe(0);
  for (const { still } of spots) expect(still.isEnabled()).toBe(true);
});

it("keeps everybody still for a player who wants no motion, who still reads the words", async () => {
  const { awake, spots, run } = street(1);
  const said = await run(12, { reducedMotion: true });
  expect(awake.size).toBe(0);
  expect(spots[0]!.still.isEnabled()).toBe(true);
  expect(said.size).toBeGreaterThan(0);
});

it("lets a body go with the room that was released, and wakes nobody behind a wall", async () => {
  const { awake, spots, run } = street(1);
  await run(1);
  expect(awake.size).toBe(1);
  spots[0]!.release();
  await run(1);
  expect(awake.size).toBe(0);
  const other = street(1);
  await other.run(1, { visible: new Set() });
  expect(other.awake.size).toBe(0);
});

it("says one thing at a time, from the list, and nothing when it is switched off", async () => {
  const { people, run } = street(4);
  const known = new Set(NPC_REMARKS.map(({ text }) => text));
  let most = 0;
  for (let i = 0; i < 40; i++) {
    for (const line of await run(0.5))
      expect(known.has(line.slice(line.indexOf(": ") + 2))).toBe(true);
    most = Math.max(most, people.speech().length);
  }
  expect(most).toBe(1);
  const quiet = street(4);
  expect((await quiet.run(20, { quiet: true })).size).toBe(0);
  const busy = street(1);
  expect((await busy.run(10, { busy: true })).size).toBe(0);
});

it("thanks for what was sold in its own shop", async () => {
  const { spots, run } = street(1);
  await run(10);
  await run(1 / 30, { sold: new Set([spots[0]!.npc.id]), busy: true });
  await run(2, { busy: true });
  const said = [...(await run(4))].map((s) => s.slice(s.indexOf(": ") + 2));
  const thanks = NPC_REMARKS.filter((r) => r.on === "buy").map((r) => r.text);
  expect(said.length).toBe(1);
  expect(thanks).toContain(said[0]);
});

it("leaves the words to a conversation that holds somebody", async () => {
  const { people, spots, run } = street(1);
  await run(1);
  const { id } = spots[0]!.npc,
    talk = people.body(id)!.talk;
  people.hold(id, { mood: "worried", text: "Can you help me?", shown: 4 });
  expect((await run(8)).size).toBe(0);
  expect(talk.text).toBe("Can you help me?");
  expect(talk.letters).toHaveBeenLastCalledWith(4);
  people.hold(id);
  await run(1);
  expect(talk.text).toBe("");
});

it("says thanks when the window closes, however short the greeting was ago", async () => {
  const { spots, run } = street(1);
  const id = spots[0]!.npc.id,
    lines = (on: string) =>
      NPC_REMARKS.filter((r) => r.on === on).map((r) => `${id}: ${r.text}`);
  const hello = await run(3);
  expect(lines("greet").some((line) => hello.has(line))).toBe(true);
  // The window hides what they were saying, and nobody speaks behind it.
  expect(await run(1, { busy: true })).toEqual(new Set());
  await run(1 / 30, { busy: true, sold: new Set([id]) });
  const after = await run(3);
  expect(lines("buy").some((line) => after.has(line))).toBe(true);
});

it("goes on with its work under a camera that nobody stands at", async () => {
  const { awake, run } = street(1);
  expect(await run(12, { onlyCamera: true })).toEqual(new Set());
  expect(awake.size).toBe(1);
});

const guards = npcsOf("keystone").filter(({ trade }) => trade === "watch");
const talks = NPC_TALKS.filter(({ trade }) => trade === "watch");
/** What was said, without the names, in order. */
const words = (said: Set<string>) =>
  [...said].map((line) => line.slice(line.indexOf(": ") + 2));

it("lets two who stand together have a whole talk, in turns", async () => {
  const { run } = street(2, "dry", guards, true),
    // Near enough to hear, not near enough to disturb.
    said = [...(await run(280, { people: [{ id: "self", at: [2, -6.5] }] }))],
    talk = talks.find(({ lines }) =>
      lines.every((line) => said.some((s) => s.endsWith(`: ${line}`))),
    )!;
  expect(talk).toBeDefined();
  const first = said.findIndex((s) => s.endsWith(`: ${talk.lines[0]}`)),
    who = said
      .slice(first, first + talk.lines.length)
      .map((s) => s.slice(0, s.indexOf(": ")));
  expect(words(new Set(said.slice(first, first + talk.lines.length)))).toEqual(
    talk.lines,
  );
  who.forEach((id, i) => expect(id).toBe(who[i % 2]));
  expect(who[0]).not.toBe(who[1]);
});

it("ends small talk for who comes near, for a window and for silence", async () => {
  const lines = new Set(talks.flatMap((talk) => talk.lines));
  for (const more of [
    { people: [{ id: "self", at: [0, -2] as [number, number] }] },
    {
      people: [{ id: "self", at: [2, -6.5] as [number, number] }],
      quiet: true,
    },
    { people: [{ id: "self", at: [2, -6.5] as [number, number] }], busy: true },
  ]) {
    const { run } = street(2, "dry", guards, true);
    expect(words(await run(150, more)).filter((l) => lines.has(l))).toEqual([]);
  }
  const { people, run } = street(2, "dry", guards, true);
  const away: [number, number] = [2, -6.5];
  // Until one of them speaks a line of a talk.
  let talking = false;
  for (let i = 0; i < 2000 && !talking; i++) {
    await run(0.1, { people: [{ id: "self", at: away }] });
    talking = people.speech().some(({ text }) => lines.has(text));
  }
  expect(talking).toBe(true);
  await run(0.1, { people: [{ id: "self", at: [0, -2] }] });
  expect(people.speech().some(({ text }) => lines.has(text))).toBe(false);
});
