import { beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("../spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("../auth", () => ({ requireGame: () => {} }));
vi.mock("../station-ways", async (original) => ({
  ...(await original<object>()),
  stepStationWaysFor: () => {},
}));
vi.mock("../station-power", () => ({
  stepStationPower: () => {},
  stationPower: () => ({
    room: () => ({ level: "mains", sinceMicros: 0n }),
    door: () => ({ level: "mains", sinceMicros: 0n }),
    link: () => ({ level: "mains", sinceMicros: 0n }),
    supply: () => 1,
  }),
}));
vi.mock("../armoury", () => ({ eraseTestItems: () => {} }));
import type { Dialogue, Quest, Scene } from "@sidereal/scripting/rules";
import { validateDefinition } from "@sidereal/sim/content-definitions";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { beforeStationWalk, onStationLeave } from "../station-hooks";
import { STATION, stationWorld, table } from "../station-test-world";
import { linkIssues } from "./definitions";
import { chooseDialogue, ownDialogue, startTalk } from "./dialogues";
import { questEvent, startQuest } from "./quests";
import { factsOf } from "./facts";
import { runAction } from "./actions";
import { endScene, ownScene, startScene, stepScenes } from "./scenes";

const NPC = "keystone.general";
let w: ReturnType<typeof stationWorld>;
let seq = 0;

const stand = (n: number, npcId = NPC, away = 1.8) => {
  const npc = npcPlaces(w.structure()).get(npcId)!,
    body = w.db.character.id.find(`c${n}`);
  body.localX = npc.x + (npc.faces[0] - npc.x) * away;
  body.localY = npc.y + (npc.faces[1] - npc.y) * away;
  w.db.stationVisit.characterId.find(`c${n}`).deck = npc.deck;
};

const publishDef = (
  kind: "scene" | "dialogue" | "quest",
  id: string,
  rule: object,
) => {
  const ref = `${kind}:${id}@1`;
  w.db.contentDefinition.insert({
    definitionRef: ref,
    kind,
    definitionId: id,
    revision: 1n,
    payloadJson: JSON.stringify(rule),
  });
  const head = {
    definitionKey: `${kind}:${id}`,
    kind,
    definitionId: id,
    currentRevision: 1n,
  };
  if (w.db.contentDefinitionHead.definitionKey.find(head.definitionKey))
    w.db.contentDefinitionHead.definitionKey.update(head);
  else w.db.contentDefinitionHead.insert(head);
};

const makeScene = (noteKey: string): Scene => ({
  name: "Atrium welcome",
  station: "keystone",
  room: "atrium",
  durationMs: 12_000,
  music: "27-story-v01",
  cast: [
    { id: "host", person: NPC, x: 0, y: 0, deck: 0, facing: 0 },
    { id: "visitor", person: "player", x: 0, y: 3, deck: 0, facing: Math.PI },
  ],
  cues: [
    {
      id: "cam",
      atMs: 0,
      kind: "camera",
      x: 0,
      y: 1.5,
      distance: 9,
      pitch: 0.7,
      durationMs: 0,
      ease: "cut",
    },
    {
      id: "say-1",
      atMs: 500,
      kind: "say",
      actor: "host",
      text: "Welcome, {player}.",
      mood: "friendly",
      durationMs: 3_000,
    },
  ],
  onEnd: [{ do: "remember", key: noteKey, add: 1 }],
});

beforeEach(() => {
  seq++;
  w = stationWorld();
  w.db.stationPlanHost.stationId.find(STATION).stage = "public";
  Object.assign(w.db, {
    ruleState: table("id", {
      by_owner: "owner",
      by_station: "stationId",
      by_character: "characterId",
    }),
    personNote: table("id", { by_character: "characterId" }),
    ruleHealth: table("definition"),
    ruleTrace: table("seq"),
    activeDialogue: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    activeScene: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    characterCurrency: table("id"),
    characterQuest: table("id", {
      by_character: "characterId",
      by_waits: "waits",
    }),
    characterJob: table("id", { by_character: "characterId" }),
    factionStance: table("key"),
    evaBody: table("characterId"),
    constructionPilotSeat: table("characterId"),
    arenaFighter: table("characterId"),
    combatAim: table("characterId"),
  });
  for (const n of [1, 2]) {
    w.add(n, [0, 0]);
    stand(n);
  }
});

describe("scripted station scenes server authority (#876)", () => {
  test("dialogue play-scene delivers scene only to the triggering player with onEnd stripped, and skip runs onEnd exactly once", () => {
    const sceneId = `welcome-${seq}`;
    const dlgId = `dlg-${seq}`;
    publishDef("scene", sceneId, makeScene("watched-intro"));
    const dlg: Dialogue = {
      name: "Scene starter",
      people: [NPC],
      entries: [{ go: "open" }],
      nodes: {
        open: {
          text: "Ready to see the hall?",
          choices: [
            {
              id: "watch",
              kind: "say",
              text: "Show me.",
              do: [{ do: "play-scene", scene: sceneId }],
              go: "end",
            },
            { id: "bye", kind: "leave", text: "Later.", go: "end" },
          ],
        },
      },
    };
    publishDef("dialogue", dlgId, dlg);

    startTalk(w.as(1), { npcId: NPC });
    const t = ownDialogue(w.as(1))[0]!;
    chooseDialogue(w.as(1), { serial: t.serial, choice: 1 });

    // Only player 1 sees the scene; player 2 sees nothing.
    const p1Rows = ownScene(w.as(1));
    expect(p1Rows).toHaveLength(1);
    expect(ownScene(w.as(2))).toEqual([]);

    // Payload sent to player 1 has {player} resolved and server-only onEnd stripped.
    const delivered = JSON.parse(p1Rows[0]!.payloadJson) as Scene;
    expect(delivered.onEnd).toBeUndefined();
    const line = delivered.cues.find((c) => c.kind === "say");
    expect(line && line.kind === "say" ? line.text : "").toContain("Tester 1");

    // Skipping executes onEnd once; repeating endScene with the same playId is a no-op.
    endScene(w.as(1), { playId: p1Rows[0]!.playId, skipped: true });
    expect(ownScene(w.as(1))).toEqual([]);
    expect(w.db.personNote.id.find(`${NPC}|c1|watched-intro`)?.value).toBe(1);

    endScene(w.as(1), { playId: p1Rows[0]!.playId, skipped: false });
    expect(w.db.personNote.id.find(`${NPC}|c1|watched-intro`)?.value).toBe(1);
  });

  test("quest step and reaction actions start a scene via the same play-scene action", () => {
    const sceneId = `step-scene-${seq}`;
    const questId = `step-quest-${seq}`;
    publishDef("scene", sceneId, makeScene("step-done"));
    const quest: Quest = {
      name: "Visit with scene",
      summary: "Visit the atrium.",
      giver: NPC,
      level: 1,
      steps: [
        {
          id: "visit",
          kind: "visit",
          place: "keystone.atrium",
          text: "Walk to the Atrium",
          do: [{ do: "play-scene", scene: sceneId }],
        },
      ],
      reward: { credits: 50 },
    };
    publishDef("quest", questId, quest);

    startQuest(
      w.as(1),
      "c1",
      STATION,
      questId,
      factsOf(w.ctx, "c1", STATION, NPC),
    );
    questEvent(w.ctx, "c1", { kind: "visit", place: "keystone.atrium" });
    expect(ownScene(w.as(1))).toHaveLength(1);
    expect(ownScene(w.as(1))[0]!.sceneId).toBe(sceneId);

    // Same play-scene action works from reaction path (`runAction`).
    endScene(w.as(1), { playId: ownScene(w.as(1))[0]!.playId, skipped: false });
    runAction(
      w.ctx,
      { do: "play-scene", scene: sceneId },
      "c1",
      STATION,
      "keystone.watch",
    );
    expect(ownScene(w.as(1))).toHaveLength(1);
  });

  test("never starts in combat, EVA, flight, or recent damage; ends immediately if shot or leaving", () => {
    const sceneId = `guarded-${seq}`;
    publishDef("scene", sceneId, makeScene("guarded-done"));

    // Blocked in EVA.
    w.db.evaBody.insert({ characterId: "c1" });
    expect(startScene(w.ctx, "c1", STATION, NPC, sceneId)).toBe(false);
    expect(ownScene(w.as(1))).toEqual([]);
    w.db.evaBody.characterId.delete("c1");

    // Blocked while piloting/flying.
    w.db.constructionPilotSeat.insert({ characterId: "c1" });
    expect(startScene(w.ctx, "c1", STATION, NPC, sceneId)).toBe(false);
    w.db.constructionPilotSeat.characterId.delete("c1");

    const setDamage = (lastDamageMicros: bigint) => {
      const existing = w.db.characterVitals.characterId.find("c1");
      if (existing) {
        w.db.characterVitals.characterId.update({
          ...existing,
          lastDamageMicros,
        });
      } else {
        w.db.characterVitals.insert({
          characterId: "c1",
          health: 100,
          maxHealth: 100,
          state: "alive",
          lastDamageMicros,
          downedUntilMicros: 0n,
          checkpointMicros: 0n,
        });
      }
    };

    // Blocked when recently shot/damaged.
    setDamage(w.ctx.timestamp.microsSinceUnixEpoch - 1_000_000n);
    expect(startScene(w.ctx, "c1", STATION, NPC, sceneId)).toBe(false);

    // Clear recent damage -> starts cleanly.
    setDamage(0n);
    expect(startScene(w.ctx, "c1", STATION, NPC, sceneId)).toBe(true);
    expect(ownScene(w.as(1))).toHaveLength(1);

    // Taking damage mid-scene ends it immediately on the next step without running onEnd.
    w.run(1_000);
    setDamage(w.ctx.timestamp.microsSinceUnixEpoch);
    stepScenes(w.ctx, STATION);
    expect(ownScene(w.as(1))).toEqual([]);
    expect(w.db.personNote.id.find(`${NPC}|c1|guarded-done`)).toBeUndefined();

    // Leaving station ends active scene cleanly.
    setDamage(0n);
    expect(startScene(w.ctx, "c1", STATION, NPC, sceneId)).toBe(true);
    onStationLeave(w.ctx, "c1", STATION);
    expect(ownScene(w.as(1))).toEqual([]);
    // Also check beforeStationWalk does not throw when no scenes are active.
    beforeStationWalk(w.ctx, STATION);
  });

  test("server definition validator and publish link checks reject invalid scenes and unknown scene refs", () => {
    const bad = validateDefinition("scene", "bad-scene", {
      ...makeScene("x"),
      cues: [
        { id: "strobe", atMs: 0, kind: "fade", to: "black", durationMs: 50 },
      ],
    });
    expect(bad.ok).toBe(false);

    const dlg: Dialogue = {
      name: "Bad ref",
      people: [NPC],
      entries: [{ go: "a" }],
      nodes: {
        a: {
          text: "Hi.",
          choices: [
            {
              id: "go",
              kind: "say",
              text: "Play",
              do: [{ do: "play-scene", scene: "missing-scene" }],
              go: "end",
            },
            { id: "bye", kind: "leave", text: "Bye", go: "end" },
          ],
        },
      },
    };
    const links = linkIssues(w.ctx, "dialogue", dlg);
    expect(links.some((i) => i.message.includes("Unknown scene"))).toBe(true);
  });
});
