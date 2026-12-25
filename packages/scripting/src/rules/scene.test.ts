import { describe, expect, test } from "vitest";
import {
  resolveSceneForPlayer,
  sceneIssues,
  sceneStateAt,
  type KnowsId,
  type Scene,
} from "./index";

const knows: KnowsId = (kind, id) => {
  if (kind === "station") return id === "keystone";
  if (kind === "place")
    return id === "keystone.atrium" || id === "keystone.general";
  if (kind === "person")
    return (
      id === "keystone.general" ||
      id === "keystone.freight" ||
      id === "keystone.*"
    );
  if (kind === "quest") return id === "find-your-feet";
  if (kind === "scene") return /^[a-z][a-z0-9-]{0,79}$/.test(id);
  return false;
};

const sampleScene = (): Scene => ({
  name: "Keystone greeting",
  station: "keystone",
  room: "atrium",
  durationMs: 12_000,
  music: "27-story-v01",
  cast: [
    { id: "host", person: "keystone.general", x: 0, y: 0, deck: 0, facing: 0 },
    { id: "visitor", person: "player", x: 0, y: 4, deck: 0, facing: Math.PI },
  ],
  cues: [
    {
      id: "cam-1",
      atMs: 0,
      kind: "camera",
      x: 0,
      y: 2,
      distance: 10,
      pitch: 0.72,
      durationMs: 0,
      ease: "cut",
    },
    {
      id: "fade-in",
      atMs: 0,
      kind: "fade",
      to: "clear",
      durationMs: 500,
    },
    {
      id: "walk",
      atMs: 500,
      kind: "move",
      actor: "visitor",
      x: 0,
      y: 2,
      durationMs: 2_000,
      speed: "walk",
    },
    {
      id: "look",
      atMs: 2_600,
      kind: "turn",
      actor: "host",
      lookAt: "visitor",
    },
    {
      id: "cam-2",
      atMs: 2_500,
      kind: "camera",
      x: 0,
      y: 1,
      distance: 8,
      pitch: 0.75,
      durationMs: 2_000,
      ease: "smooth",
    },
    {
      id: "line-1",
      atMs: 3_000,
      kind: "say",
      actor: "host",
      text: "Welcome to Keystone, {player}.",
      mood: "friendly",
      durationMs: 4_000,
    },
    {
      id: "fade-out",
      atMs: 11_000,
      kind: "fade",
      to: "black",
      durationMs: 1_000,
    },
  ],
  onEnd: [{ do: "remember", key: "saw-greeting" }],
});

describe("sceneIssues validator", () => {
  test("accepts a valid calm scene with player in cast and safe onEnd", () => {
    expect(sceneIssues(sampleScene(), knows)).toEqual([]);
  });

  test("rejects wildcard NPCs, strobe fades, fast camera whip-pans, and chained scenes", () => {
    const bad = {
      ...sampleScene(),
      cast: [
        { id: "host", person: "keystone.*", x: 0, y: 0, facing: 0 },
        { id: "visitor", person: "player", x: 0, y: 4, facing: Math.PI },
      ],
      cues: [
        {
          id: "cam-1",
          atMs: 0,
          kind: "camera",
          x: 0,
          y: 0,
          durationMs: 0,
          ease: "cut",
        },
        {
          id: "cam-fast",
          atMs: 1000,
          kind: "camera",
          x: 30,
          y: 0,
          durationMs: 1000,
          ease: "smooth",
        },
        { id: "f1", atMs: 2000, kind: "fade", to: "black", durationMs: 400 },
        { id: "f2", atMs: 2200, kind: "fade", to: "clear", durationMs: 400 },
        { id: "f3", atMs: 3000, kind: "fade", to: "black", durationMs: 100 },
      ],
      onEnd: [{ do: "play-scene", scene: "other-scene" }],
    };
    const issues = sceneIssues(bad, knows);
    expect(issues.some((i) => i.path === "cast.0.person")).toBe(true);
    expect(
      issues.some(
        (i) => i.path === "cues.1.durationMs" && /too fast/i.test(i.message),
      ),
    ).toBe(true);
    expect(
      issues.some((i) => i.path === "cues.3.atMs" && /apart/i.test(i.message)),
    ).toBe(true);
    expect(issues.some((i) => i.path === "cues.4.durationMs")).toBe(true);
    expect(issues.some((i) => i.path === "onEnd.0.do")).toBe(true);
  });
});

describe("sceneStateAt deterministic evaluation", () => {
  test("evaluates actor walk, lookAt, speech, music, and eases player back to origin at end", () => {
    const scene = sampleScene();
    const mid = sceneStateAt(scene, 1_500);
    expect(mid.actors.get("visitor")!.y).toBeCloseTo(3, 1);
    expect(mid.actors.get("visitor")!.moving).toBe(true);
    expect(mid.music).toBe("27-story-v01");

    const talking = sceneStateAt(scene, 4_000);
    expect(talking.speech?.text).toBe("Welcome to Keystone, {player}.");
    expect(talking.actors.get("host")!.speaking).toBe(true);
    expect(talking.actors.get("host")!.mood).toBe("friendly");

    const origin = { x: 10, y: 12, deck: 0, facing: 0.5 };
    const end = sceneStateAt(scene, 12_000, { playerOrigin: origin });
    expect(end.ended).toBe(true);
    expect(end.actors.get("visitor")!.x).toBeCloseTo(origin.x, 4);
    expect(end.actors.get("visitor")!.y).toBeCloseTo(origin.y, 4);
    expect(end.fadeAlpha).toBeCloseTo(1, 2);
  });

  test("reducedMotion cuts camera with a fade dip instead of panning and shows full speech immediately", () => {
    const scene = sampleScene();
    const atCut = sceneStateAt(scene, 2_500, { reducedMotion: true });
    expect(atCut.camera.y).toBe(1);
    expect(atCut.fadeAlpha).toBeGreaterThan(0.5);

    const speechStart = sceneStateAt(scene, 3_010, { reducedMotion: true });
    expect(speechStart.speech?.shown).toBe(speechStart.speech?.text.length);
  });

  test("resolveSceneForPlayer strips onEnd and substitutes names", () => {
    const resolved = resolveSceneForPlayer(sampleScene(), {
      player: "Vega",
      speakerName: () => "Oliver Shevchuk",
    });
    expect(resolved.onEnd).toBeUndefined();
    const line = resolved.cues.find((c) => c.kind === "say");
    expect(line && line.kind === "say" ? line.text : "").toBe(
      "Welcome to Keystone, Vega.",
    );
  });
});
