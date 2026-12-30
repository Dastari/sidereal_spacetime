import { GUN_ITEMS } from "@sidereal/content/gun-items";
import {
  WEAPON_SOUNDS,
  type WeaponSound,
} from "@sidereal/content/weapon-sound";
import { it, expect, vi } from "vitest";
import { radiationShare } from "@sidereal/sim/stellar-radiation";
import { hazardWarning, knownHazards } from "./star-radiation";
import { createGameAudio, normalizeMix } from "./game-audio";
import {
  createWorldSound,
  playReload,
  playTargetChange,
} from "./game-audio-events";
import musicCatalogue from "@sidereal/render/music-catalogue.json";
import { weaponProfileOf } from "@sidereal/render/game-sound";
import type { SceneState } from "@sidereal/render";
import { FACTION_UNIQUES } from "@sidereal/content/faction-uniques";
import { LAB_WEAPONS } from "@sidereal/content/weapons";

const deck: SceneState = {
  heading: 0,
  x: 0,
  y: 0,
  localX: 0,
  localY: 0,
  inspect: false,
  grid: false,
  interior: true,
};

it("clamps saved controls and ignores malformed preferences", () => {
  expect(normalizeMix({ ringing: "false" }).ringing).toBe(true);
  expect(normalizeMix({ ringing: false }).ringing).toBe(false);
  expect(
    normalizeMix({
      master: 2,
      ui: -1,
      music: NaN,
      muted: "true",
      ambience: 0.4,
    }),
  ).toMatchObject({
    master: 1,
    ui: 0,
    music: 0.85,
    muted: false,
    ambience: 0.4,
  });
});
it("does not play old snapshots or repeat events on rerender and reconnect", () => {
  const play = vi.fn(),
    update = vi.fn();
  const tick = createWorldSound({ ...createGameAudio(), play, update });
  const state = {
    ...deck,
    selfCharacterId: "me",
    mountShipId: "ship",
    seated: true,
    localX: 0,
    localY: 0,
  };
  const now = BigInt(Date.now()) * 1000n;
  const frame = (time: bigint, cruise = false) => {
    const shot = {
      key: "gun",
      shipId: "ship",
      mountId: "a",
      sequence: 2n,
      componentId: "laser-cannon.sm",
      activatedMicros: time,
    };
    tick(
      {
        ...state,
        mountEvents: [shot, { ...shot, key: "remote", shipId: "other" }],
      },
      { cruise },
    );
  };
  frame(now - 5n);
  expect(play).not.toHaveBeenCalled();
  frame(now, true);
  frame(now, true);
  expect(play.mock.calls.map((c) => c[0])).toEqual(["ship-laser", "cruise-on"]);
  tick(deck, { cruise: false });
  frame(now);
  expect(play).toHaveBeenCalledTimes(2);
  frame(now + 5000000n);
  expect(play).toHaveBeenCalledTimes(2);
});
it("keeps the title music and loads no ship sounds until the player enters the world", () => {
  const update = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), update });
  const aboard = { ...deck, selfCharacterId: "me", mountShipId: "ship" };
  tick(aboard, { cruise: false, entered: false });
  expect(update.mock.calls).toEqual([[]]);
  tick(aboard, { cruise: false, entered: true });
  expect(update.mock.lastCall![0]).toMatchObject({
    scene: "deck",
    musicZone: "cabin",
  });
});
it("brings the storm and the dark music of an area and takes both away again", () => {
  const update = vi.fn(),
    storm = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), storm, update });
  tick(
    { ...deck, selfCharacterId: "me", mountShipId: "ship" },
    { cruise: false },
  );
  const heard = () => update.mock.lastCall![0],
    at = { x: 0, y: 0 };
  tick.areaMoment({ ...at, music: "dark", storm: 1, fields: [] });
  expect(heard()).toMatchObject({ musicZone: "dark" });
  expect(storm).toHaveBeenCalledWith(
    expect.objectContaining({ inside: true, strength: 1 }),
  );
  expect(heard().soon).not.toContain("thunder-far");
  tick.areaMoment({ ...at, storm: 0, fields: [] });
  expect(heard()).toMatchObject({ musicZone: "cabin" });
  expect(storm).toHaveBeenLastCalledWith(undefined);
});
it("keeps one fog loop until leaving the field, switching ship or changing system", () => {
  const update = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), update });
  const ship = { ...deck, selfCharacterId: "me", mountShipId: "ship" },
    other = { ...ship, mountShipId: "other" },
    meta = { cruise: false, systemId: "one" },
    fog = { x: 0, y: 0, storm: 0, fields: [{ look: "grey-fog", weight: 1 }] };
  // The mixer starts a voice on the first positive level and drops it on silence.
  const transitions = () =>
    update.mock.calls
      .map(([mix]) => !!mix?.fields?.["grey-fog"])
      .filter((on, i, all) => on !== (all[i - 1] ?? false));
  for (let i = 0; i < 20; i++) {
    tick(ship, meta);
    tick.areaMoment(fog);
  }
  expect(transitions()).toEqual([true]);
  tick.areaMoment({ ...fog, fields: [] });
  expect(transitions()).toEqual([true, false]);
  tick.areaMoment(fog);
  tick(other, meta);
  expect(transitions()).toEqual([true, false, true, false]);
  tick.areaMoment(fog);
  tick(other, { ...meta, systemId: "two" });
  expect(transitions()).toEqual([true, false, true, false, true, false]);
});
it("filters thunder at the seated helm only for the interior view", () => {
  const storm = vi.fn();
  const tick = createWorldSound({
    ...createGameAudio(),
    storm,
    update: vi.fn(),
  });
  for (const interior of [false, true]) {
    tick(
      {
        ...deck,
        interior,
        seated: true,
        selfCharacterId: "me",
        mountShipId: "ship",
      },
      { cruise: false },
    );
    tick.areaMoment({ x: 0, y: 0, storm: 1, fields: [] });
    expect(storm.mock.lastCall?.[0]?.inside).toBe(interior);
  }
});
it("plays one step on accepted travel and never for a teleport or standing still", () => {
  const play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update: vi.fn() });
  for (const localX of [0, 0.4, 0.8, 0.8, 8, 8])
    tick(
      {
        ...deck,
        selfCharacterId: "me",
        interior: true,
        localX,
        localY: 0,
      },
      { cruise: false },
    );
  expect(play.mock.calls.map((c) => c[0])).toEqual(["step"]);
});
it("gives each gun with its own model the sound of its look, timed to its own reload", () => {
  const extra: Record<string, string> = {
    "mandrel-ballistic": ".cylinder",
    "barbican-ballistic": ".cylinder",
    "legend-hr12-bailiff": ".cylinder",
    "legend-sx5-stillwater": ".quiet",
  };
  // Faction Uniques follow the gun they are made from; the covert set is silenced.
  for (const g of FACTION_UNIQUES)
    if (g.fxProfile!.startsWith("ballistic"))
      extra[g.id] =
        (g.faction === "covert" ? ".quiet" : "") +
        (extra[`${g.chassis}-ballistic`] ?? "");
  const recorded: Record<string, string> = {
    "legend-house-edge": "legend.house-edge",
    "legend-double-feature": "legend.double-feature",
  };
  for (const g of GUN_ITEMS)
    expect(weaponProfileOf(g.id)).toBe(
      recorded[g.id] ?? (g.fxProfile ?? "laser.melee") + (extra[g.id] ?? ""),
    );
  const weapon = vi.fn();
  playReload(
    { weapon },
    "ballistic.assault-rifle",
    "me",
    undefined,
    "stockade-ballistic",
  );
  expect(weapon.mock.calls.map(([e]) => [e.part, e.delay])).toEqual([
    ["out", 0.1],
    ["in", 1],
    ["ready", 1.2],
  ]);
});

it("gives every personal weapon a sound profile of its own damage type and family", () => {
  const ids = Object.keys(LAB_WEAPONS).map((id) => [id, weaponProfileOf(id)]);
  expect(Object.fromEntries(ids)).toMatchObject({
    "compact-pistol": "ballistic.pistol",
    "heavy-handgun": "ballistic.heavy-pistol",
    smg: "ballistic.smg",
    carbine: "ballistic.carbine",
    rifle: "ballistic.assault-rifle",
    "long-rifle": "ballistic.sniper-rifle",
    shotgun: "ballistic.shotgun",
    "heavy-gun": "ballistic.heavy-gun",
    "beam-rifle": "laser.assault-rifle",
    "rail-rifle": "plasma.sniper-rifle",
    baton: "plasma.melee",
  });
  expect(weaponProfileOf("legend.tollbell")).toBe("legend.tollbell");
  expect(weaponProfileOf("laser.smg")).toBe("laser.smg");
  expect(weaponProfileOf("something-new")).toBe("ballistic.assault-rifle");
});

const shot = {
  characterId: "me",
  definitionId: "heavy-handgun",
  crewItemId: "pistol",
  mode: "beam",
  shotSequence: 9n,
  shotMicros: 1000n,
  points: [],
  originX: 0,
  originY: 0,
  landX: 0,
  landY: 0,
  detonated: false,
  blastRadiusM: 0,
  reloadSequence: 0n,
  stunSequence: 0n,
};
it("tracks accepted shot times through item swaps, repeat snapshots, and a fresh item counter", () => {
  const weapon = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), weapon });
  const emit = (a: typeof shot) =>
    tick(
      { ...deck, selfCharacterId: "me", combatActions: [a] },
      { cruise: false },
    );
  emit(shot);
  emit({ ...shot, shotSequence: 10n, shotMicros: 1100n });
  emit({
    ...shot,
    definitionId: "compact-pistol",
    shotSequence: 1n,
    shotMicros: 1200n,
  });
  emit({
    ...shot,
    definitionId: "compact-pistol",
    shotSequence: 1n,
    shotMicros: 1200n,
  });
  emit({ ...shot, shotSequence: 1n, shotMicros: 1300n });
  emit({ ...shot, shotSequence: 0n, shotMicros: 1400n });
  const shots = weapon.mock.calls.filter(([c]) => c.kind === "shot");
  expect(shots.map(([c]) => c.profile)).toEqual([
    "ballistic.heavy-pistol",
    "ballistic.pistol",
    "ballistic.heavy-pistol",
  ]);
});
it("uses the shooter and struck point separately, follows camera orbit and only detonates at the confirmed landing", () => {
  const weapon = vi.fn(),
    audio = { ...createGameAudio(), weapon },
    tick = createWorldSound(audio);
  const heard = (kind: string) =>
    weapon.mock.calls.filter(([c]) => c.kind === kind).at(-1)!;
  const state = { ...deck, selfCharacterId: "me", heading: Math.PI / 2 };
  const other = {
    ...shot,
    characterId: "other",
    originX: -5,
    definitionId: "shotgun",
    mode: "pellets",
    points: [
      [5, 0, 1],
      [7, 0, 1],
    ] as const,
  };
  const feedback = { cruise: false };
  const orbit = (alpha: number) =>
    audio.mountAudio(0, 0, { alpha, radius: 20, target: { x: 0, y: 0, z: 0 } });
  orbit(0);
  tick(state, feedback);
  tick({ ...state, combatActions: [other] }, feedback);
  expect(heard("shot")[0].profile).toBe("ballistic.shotgun");
  expect(heard("shot")[1]).toMatchObject({ own: false, distance: 5 });
  expect(heard("shot")[1].pan).toBeLessThan(0);
  expect(heard("impact")[0]).toMatchObject({ surface: "metal" });
  expect(heard("impact")[0].delay).toBeGreaterThan(0);
  expect(heard("impact")[1].pan).toBeGreaterThan(0);
  // The volley crossed the listener on its way.
  expect(heard("pass")[1].distance).toBeCloseTo(0);
  expect(weapon.mock.calls.filter(([c]) => c.kind === "impact")).toHaveLength(
    1,
  );
  orbit(Math.PI);
  const charge = {
    ...other,
    definitionId: "grenade",
    mode: "thrown",
    shotMicros: 1100n,
    landX: 7,
    points: [],
  };
  tick({ ...state, combatActions: [charge] }, feedback);
  expect(heard("shot")[0].profile).toBe("ballistic.melee");
  expect(heard("shot")[1].pan).toBeGreaterThan(0);
  expect(heard("blast")).toBeUndefined();
  for (let i = 0; i < 2; i++)
    tick(
      { ...state, combatActions: [{ ...charge, detonated: true }] },
      feedback,
    );
  expect(weapon.mock.calls.filter(([c]) => c.kind === "blast")).toHaveLength(1);
  expect(heard("blast")[1].pan).toBeLessThan(0);
});
it("steps a reload with the motion, and hands over to renderer events without doubling", () => {
  const weapon = vi.fn();
  playReload({ weapon }, "ballistic.pistol", "me");
  playReload({ weapon }, "plasma.melee", "me");
  expect(weapon.mock.calls.map(([c]) => [c.part, c.delay])).toEqual([
    ["out", 0.3],
    ["in", 1.04],
    ["ready", 1.2],
  ]);
  weapon.mockClear();
  const tick = createWorldSound({ ...createGameAudio(), weapon });
  const state = {
    ...deck,
    selfCharacterId: "me",
    localX: 0,
    weaponAudio: () => undefined,
  };
  const feedback = { cruise: false };
  tick(state, feedback);
  const theirs = { ...shot, characterId: "other", originX: 6 };
  tick({ ...state, combatActions: [theirs] }, feedback);
  expect(weapon).not.toHaveBeenCalled();
  // The baton has no renderer events, so it keeps its own trigger.
  const baton = { ...theirs, definitionId: "baton", mode: "melee" };
  tick(
    { ...state, combatActions: [{ ...baton, shotMicros: 1500n }] },
    feedback,
  );
  expect(weapon).toHaveBeenCalledOnce();
  weapon.mockClear();
  // So does an item the renderer has no firing look for.
  const unknown = { ...theirs, crewItemId: null, shotMicros: 1700n };
  tick({ ...state, combatActions: [unknown] }, feedback);
  expect(weapon).toHaveBeenCalled();
  weapon.mockClear();
  const event = {
    kind: "shot",
    profile: "laser.smg",
    characterId: "other",
    x: 6,
    y: 0,
  } as const;
  tick.weaponEvent({ ...event, ageMs: 900 });
  expect(weapon).not.toHaveBeenCalled();
  tick.weaponEvent(event);
  tick.weaponEvent({ ...event, characterId: "me", kind: "dry" });
  expect(weapon.mock.calls).toEqual([
    [
      { kind: "shot", profile: "laser.smg", characterId: "other" },
      expect.objectContaining({ own: false, distance: 6 }),
    ],
    [
      {
        kind: "part",
        part: "dry",
        profile: "laser.smg",
        characterId: "me",
      },
      undefined,
    ],
  ]);
});
it("hears a draw, holster and empty click once, from the renderer where it sends them", () => {
  const weapon = vi.fn(),
    play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), weapon, play });
  const parts = () =>
    weapon.mock.calls
      .map(([c]) => c)
      .filter((c) => c.kind === "part")
      .map((c) => c.part);
  const state = { ...deck, selfCharacterId: "me", localX: 0 };
  const swap = (more: object, id: string) => {
    weapon.mockClear();
    const s = { ...state, ...more };
    tick({ ...s, heldItem: "medkit" }, { cruise: false });
    weapon.mockClear();
    tick(
      { ...s, heldItem: id },
      { cruise: false, weaponDefinitionId: id, error: "Weapon is empty" },
    );
    const drawn = parts();
    weapon.mockClear();
    tick({ ...s, heldItem: undefined }, { cruise: false });
    return [...drawn, ...parts()];
  };
  const old = ["dry", "equip", "holster"];
  expect(swap({}, "rifle")).toEqual(old);
  const weaponAudio = () => undefined;
  expect(swap({ weaponAudio }, "rifle")).toEqual([]);
  expect(swap({ weaponAudio }, "bastion-ballistic")).toEqual([]);
  // The baton has no draw event, and there is no renderer body to watch outside.
  expect(swap({ weaponAudio }, "baton")).toEqual(old);
  expect(swap({ weaponAudio, interior: false }, "rifle")).not.toEqual([]);
  weapon.mockClear();
  const at = { characterId: "me", x: 0, y: 0 };
  tick.weaponEvent({ ...at, kind: "holster", profile: "laser.smg" });
  expect(parts()).toEqual(["holster"]);
  weapon.mockClear();
  // Close weapons are heard from their accepted action, never twice.
  tick.weaponEvent({ ...at, kind: "swing", profile: "close.baton" });
  tick.weaponEvent({
    ...at,
    kind: "blast",
    radiusM: 4,
    profile: "close.grenade",
  });
  expect(weapon).not.toHaveBeenCalled();
});
it("takes a weapon's own sound and reload times over those of its look", () => {
  const rows = WEAPON_SOUNDS as Record<string, WeaponSound>;
  rows["test-revolver"] = {
    profile: "ballistic.heavy-pistol",
    suppressed: true,
    cylinder: true,
    reload: { out: 0.1, in: 0.8, ready: 0.9 },
  };
  try {
    const weapon = vi.fn();
    const tick = createWorldSound({ ...createGameAudio(), weapon });
    const state = { ...deck, selfCharacterId: "me", localX: 0 };
    tick(state, { cruise: false });
    const event = {
      kind: "shot",
      profile: "ballistic.heavy-pistol",
      characterId: "me",
      x: 0,
      y: 0,
    } as const;
    tick.weaponEvent({ ...event, weaponId: "test-revolver" });
    // A weapon nobody described keeps the sound of its look.
    tick.weaponEvent({ ...event, weaponId: "unknown-silenced-gun" });
    expect(weapon.mock.calls.map(([c]) => c.profile)).toEqual([
      "ballistic.heavy-pistol.quiet.cylinder",
      "ballistic.heavy-pistol",
    ]);
    weapon.mockClear();
    playReload({ weapon }, "x", "me", undefined, "test-revolver");
    expect(weapon.mock.calls.map(([c]) => [c.part, c.delay])).toEqual([
      ["out", 0.1],
      ["in", 0.8],
      ["ready", 0.9],
    ]);
  } finally {
    delete rows["test-revolver"];
  }
});
it("uses the equipped definition outside the deck action view without playing shots on equip", () => {
  const weapon = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), weapon });
  function send(itemId: string, shotSequence: bigint) {
    tick(
      {
        ...deck,
        selfCharacterId: "me",
        interior: false,
        combat: {
          active: true,
          angle: 0,
          range: 90,
          itemId,
          shotSequence,
          presentation: "scoped",
        },
      },
      { cruise: false, weaponDefinitionId: "rail-rifle" },
    );
  }
  send("inventory-a", 8n);
  send("inventory-b", 11n);
  send("inventory-b", 12n);
  send("inventory-b", 12n);
  expect(weapon).toHaveBeenCalledExactlyOnceWith({
    kind: "shot",
    profile: "plasma.sniper-rifle",
    characterId: "me",
  });
});
it("follows individual hatches across row reordering and skips view arrivals", () => {
  const play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update: vi.fn() });
  const frame = (f: number, reverse = false) => {
    const doors = [
      { openingId: "inner", fraction: 1 },
      { openingId: "outer", fraction: f },
    ];
    tick(
      {
        ...deck,
        selfCharacterId: "a",
        localX: 0,
        localY: 0,
        constructionDoors: reverse ? doors.reverse() : doors,
      },
      { cruise: false },
    );
  };
  frame(0);
  frame(0.1, true);
  frame(0.9);
  frame(1);
  frame(0.88, true);
  frame(0);
  expect(play.mock.calls.map((c) => c[0])).toEqual(["door-open", "door-close"]);
});
it("leaves exterior and cabin ballistics to the render clock without doubling reports", () => {
  const play = vi.fn();
  const tick = createWorldSound({
    ...createGameAudio(),
    play,
    update: vi.fn(),
  });
  const event = {
    key: "s/t",
    shipId: "s",
    mountId: "t",
    sequence: 1n,
    componentId: "point-defense.sm",
    activatedMicros: BigInt(Date.now()) * 1000n,
  };
  const state = {
    ...deck,
    selfCharacterId: "c",
    mountShipId: "s",
    interior: false,
    mountAudio: vi.fn(),
  };
  tick(state, { cruise: false });
  tick({ ...state, mountEvents: [event] }, { cruise: false });
  expect(play).not.toHaveBeenCalled();
  tick(
    {
      ...state,
      interior: true,
      mountEvents: [{ ...event, activatedMicros: event.activatedMicros + 1n }],
    },
    { cruise: false },
  );
  expect(play).not.toHaveBeenCalled();
});

it("positions small, medium and large main engines using achieved thrust and the current ship's mounted components", () => {
  const update = vi.fn();
  const tick = createWorldSound({ ...createGameAudio(), update });
  const jet = (id: string, throttle = 1, ship = "ship") => ({
    id,
    placedObjectId: ship + ":mount-" + id,
    throttle,
    nozzleX: 2,
    nozzleY: -6,
    height: 1,
    exhaustX: 0,
    exhaustY: -1,
  });
  const state = {
    ...deck,
    selfCharacterId: "me",
    mountShipId: "ship",
    seated: true,
    heading: Math.PI / 2,
    flightActuators: [
      jet("port#reverser", 0.47),
      jet("starboard", 2),
      jet("trim"),
      jet("small"),
      jet("idle", 0),
      jet("bad", NaN),
      jet("port", 1, "other"),
      jet("absent"),
      jet("removed"),
    ],
  };
  const feedback = {
    cruise: false,
    engineMounts: [
      { id: "port", component: "ion-drive.salvaged.md" },
      { id: "starboard", component: "ion-drive.sm" },
      { id: "trim", component: "rcs.md" },
      { id: "small", component: "ion-drive.sm" },
      { id: "idle", component: "thrust-block.lg" },
      { id: "removed", component: "thrust-block.md" },
      { id: "bad", component: "thrust-block.lg" },
    ],
    engineSlots: [
      { mountId: "starboard", componentDefinitionId: "thrust-block.lg" },
      { mountId: "removed", componentDefinitionId: "" },
    ],
  };
  tick(state, feedback);
  expect(update.mock.lastCall![0].jets).toBe(1);
  const drives = update.mock.lastCall![0].drives;
  expect(drives).toMatchObject([
    { size: "MD", throttle: 0.47 },
    { size: "LG", throttle: 1 },
    { size: "SM", throttle: 1 },
  ]);
  expect(drives[0].x).toBeCloseTo(6);
  expect(drives[0].z).toBeCloseTo(-2);
  tick(state, { ...feedback, powered: false });
  expect(update.mock.lastCall![0].drives).toBeUndefined();
  tick({ ...state, flightActuators: [] }, feedback);
  expect(update.mock.lastCall![0].drives).toBeUndefined();
});

it("sounds each local rail charge once and ignores missed starts and other ships", () => {
  const play = vi.fn();
  const tick = createWorldSound({
    ...createGameAudio(),
    play,
    update: vi.fn(),
  });
  const started = BigInt(Date.now()) * 1000n;
  const charge = {
    key: "s/rail",
    shipId: "s",
    mountId: "rail",
    component: "railgun.lg",
    sequence: 1n,
    localHeading: 0,
    startedMicros: started,
    readyMicros: started + 2_400_000n,
  };
  const state = {
    ...deck,
    selfCharacterId: "c",
    mountShipId: "s",
    interior: false,
  };
  const frame = (mountCharges: (typeof charge)[]) =>
    tick({ ...state, mountCharges }, { cruise: false });
  frame([charge]);
  frame([charge]);
  expect(play).not.toHaveBeenCalled();
  const next = { ...charge, startedMicros: started + 1n };
  frame([next]);
  frame([next]);
  frame([{ ...next, shipId: "other", key: "o/rail", component: "railgun.md" }]);
  frame([{ ...next, key: "s/second", component: "railgun.md" }]);
  expect(play.mock.calls).toEqual([
    ["rail-charge-heavy", 1],
    ["rail-charge", 1],
  ]);
});

it("plays no weapon while muted, hidden or with effects at zero, and stops what is sounding", async () => {
  const started: { stop: ReturnType<typeof vi.fn> }[] = [];
  const param = () => ({
    value: 1,
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  });
  const node = () => {
    const n: Record<string, unknown> = { numberOfInputs: 1 };
    for (const key of [
      "gain",
      "frequency",
      "Q",
      "pan",
      "delayTime",
      "detune",
      "playbackRate",
      "threshold",
      "knee",
      "ratio",
      "attack",
      "release",
    ])
      n[key] = param();
    n.connect = (out: unknown) => out;
    n.disconnect = vi.fn();
    n.setPeriodicWave = vi.fn();
    n.stop = vi.fn();
    n.start = () => {
      if (n.buffer && !n.loop) started.push(n as never);
    };
    return n;
  };
  vi.stubGlobal(
    "fetch",
    async (url: string) =>
      new Response(new Uint8Array([1]), {
        status:
          url.endsWith(".room.opus") || url.endsWith(".room.mp3") ? 404 : 200,
      }),
  );
  class Context {
    decodeAudioData = async () => ({
      duration: 2.65,
      length: 127200,
      numberOfChannels: 1,
    });

    state = "running";
    currentTime = 0;
    destination = node();
    createGain = node;
    createOscillator = node;
    createBiquadFilter = node;
    createBufferSource = node;
    createStereoPanner = node;
    createDelay = node;
    createDynamicsCompressor = node;
    createWaveShaper = node;
    createPeriodicWave = vi.fn();
    createBuffer(channels: number, length: number, sampleRate: number) {
      const data = Array.from(
        { length: channels },
        () => new Float32Array(length),
      );
      return {
        length,
        sampleRate,
        numberOfChannels: channels,
        getChannelData: (c: number) => data[c],
      };
    }
    resume = async () => undefined;
    suspend = async () => undefined;
    close = async () => undefined;
  }
  const document = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  const audio = createGameAudio();
  const remove = audio.install();
  try {
    const fire = () =>
      audio.weapon({
        kind: "shot",
        profile: "ballistic.pistol",
        characterId: "me",
      });
    fire();
    expect(started).toHaveLength(0);
    window.dispatchEvent(new Event("pointerdown"));
    // The first shot primes a cold clip. Only the next trigger can play it.
    fire();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(started).toHaveLength(0);
    fire();
    expect(started).toHaveLength(1);
    audio.set({ muted: true });
    expect(started[0].stop).toHaveBeenCalled();
    fire();
    expect(started).toHaveLength(1);
    audio.set({ muted: false });
    started.length = 0;
    audio.set({ effects: 0 });
    fire();
    expect(started).toHaveLength(0);
    audio.set({ effects: 1 });
    document.hidden = true;
    fire();
    expect(started).toHaveLength(0);
    document.hidden = false;
    fire();
    expect(started).toHaveLength(1);
  } finally {
    remove();
    vi.unstubAllGlobals();
  }
  audio.weapon({ kind: "shot", profile: "laser.smg", characterId: "me" });
  expect(started).toHaveLength(1);
});
it("follows accepted airlock direction once and suppresses the completion handoff", () => {
  const play = vi.fn(),
    update = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update });
  const state = { ...deck, selfCharacterId: "me", mountShipId: "ship" };
  const eva = {
    phase: "free" as const,
    forward: 0,
    strafe: 0,
    turn: 0,
    walking: false,
    cycling: false,
    elevation: 0,
    localHeading: 0,
  };
  const airlockCycle = {
    airlockId: "starboard",
    direction: "out",
    startedMicros: 2,
    endsMicros: 12,
  };
  const feedback = { cruise: false };
  tick(state, feedback);
  tick({ ...state, airlockCycle }, feedback);
  tick({ ...state, airlockCycle }, feedback);
  tick({ ...state, eva }, feedback);
  tick(
    {
      ...state,
      eva,
      airlockCycle: { ...airlockCycle, direction: "in", startedMicros: 14 },
    },
    feedback,
  );
  tick(state, feedback);
  expect(play.mock.calls.map((c) => c[0])).toEqual(["airlock", "repressurize"]);
});
it("reports new damage and coupling without replaying them on baseline", () => {
  const play = vi.fn(),
    update = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update });
  const frame = (hp: number, coupled: boolean) => ({
    ...deck,
    selfCharacterId: "me",
    mountShipId: "ship",
    evaDocking: {
      collars: [],
      coupled: new Map(coupled ? [["port", { x: 1, y: 0, heading: 0 }]] : []),
    },
    shipSystems: {
      shipId: "ship",
      revision: 2n,
      pressureWarnings: ["lock"],
      damage: [{ id: "motor", hp, maxHp: 100, revision: 2n }],
    },
  });
  for (const state of [frame(80, false), frame(66, true), frame(66, true)])
    tick(state, { cruise: false });
  expect(play.mock.calls.map((c) => c[0])).toEqual(["clamps", "hull-hit"]);
  expect(update.mock.lastCall![0].alarms).toEqual(["oxygen"]);
});

it("warns only on changes in the listener's readings and re-arms on recovery", () => {
  const play = vi.fn(),
    update = vi.fn();
  const tick = createWorldSound({ ...createGameAudio(), play, update });
  const state = { ...deck, selfCharacterId: "me", mountShipId: "my ship" };
  const healthy = {
    cruise: false,
    shield: 0.75,
    lowAir: false,
    detected: false,
  };
  const low = {
    ...healthy,
    shield: 0.24,
    lowAir: true,
    detected: true,
    tractor: "crate",
  };
  tick(state, low);
  expect(play).not.toHaveBeenCalled();
  tick(state, healthy);
  play.mockClear();
  tick(state, low);
  tick(state, low);
  expect(update.mock.lastCall![0].loops).toContainEqual(
    expect.objectContaining({ kind: "tractor-hold" }),
  );
  tick(state, { ...low, shield: 0 });
  tick(state, { ...low, shield: 0.08 });
  tick(state, healthy);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "alarm-detected",
    "alarm-air",
    "field-low",
    "tractor-start",
    "shield-down",
    "shield-up",
    "tractor-stop",
  ]);
});
/** A browser in which music can be asked for. Lists the files it fetched. */
function musicBrowser(saved: Record<string, string> = {}) {
  const fetched: string[] = [];
  const param = () => ({
    value: 1,
    setTargetAtTime: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  });
  const node = () => {
    const n: Record<string, unknown> = { numberOfInputs: 1 };
    for (const k of [
      "gain",
      "frequency",
      "Q",
      "pan",
      "delayTime",
      "detune",
      "playbackRate",
      "threshold",
      "knee",
      "ratio",
      "attack",
      "release",
    ])
      n[k] = param();
    n.connect = (out: unknown) => out;
    n.disconnect = vi.fn();
    n.setPeriodicWave = vi.fn();
    n.stop = vi.fn();
    n.start = vi.fn();
    return n;
  };
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(url);
    return new Response(new Uint8Array([1]), { status: 200 });
  });
  class Context {
    decodeAudioData = async () => ({
      duration: 60,
      length: 60 * 48000,
      numberOfChannels: 2,
    });
    state = "running";
    currentTime = 0;
    destination = node();
    createGain = node;
    createOscillator = node;
    createBiquadFilter = node;
    createBufferSource = node;
    createStereoPanner = node;
    createDelay = node;
    createDynamicsCompressor = node;
    createWaveShaper = node;
    createPeriodicWave = vi.fn();
    createBuffer(channels: number, length: number, sampleRate: number) {
      const data = Array.from(
        { length: channels },
        () => new Float32Array(length),
      );
      return {
        length,
        sampleRate,
        numberOfChannels: channels,
        getChannelData: (c: number) => data[c],
      };
    }
    resume = async () => undefined;
    suspend = async () => undefined;
    close = async () => undefined;
    addEventListener = vi.fn();
    removeEventListener = vi.fn();
  }
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved[key] ?? null,
    setItem: vi.fn(),
  });
  const scoreFile = (id: string) =>
    musicCatalogue.find((t) => t.id === id)!.score;
  return { fetched, scoreFile };
}
it("plays quest music, returns to game choice when it ends, and lets Music room preview win", async () => {
  const { fetched, scoreFile } = musicBrowser();
  const audio = createGameAudio();
  const remove = audio.install();
  try {
    // Unknown track ids are ignored; valid quest track plays in-world once audio wakes.
    audio.update({
      scene: "deck",
      musicZone: "station",
      powered: true,
      thrust: 0,
      speed: 0,
      cruise: false,
    });
    audio.setQuestMusic("not-a-real-track");
    expect(audio.questMusic()).toBeUndefined();
    audio.setQuestMusic("27-story-v01");
    expect(audio.questMusic()).toBe("27-story-v01");
    window.dispatchEvent(new Event("pointerdown"));
    await vi.waitFor(() =>
      expect(fetched.some((u) => u.endsWith(scoreFile("27-story-v01")))).toBe(
        true,
      ),
    );

    // Music room preview wins over active quest music.
    fetched.length = 0;
    expect(audio.playMusic("04-deep-space-v01")).toBe(true);
    await vi.waitFor(() =>
      expect(
        fetched.some((u) => u.endsWith(scoreFile("04-deep-space-v01"))),
      ).toBe(true),
    );

    // Changing quest music while preview is active does not interrupt the preview.
    fetched.length = 0;
    audio.setQuestMusic("01-theme-piano-v01");
    expect(audio.questMusic()).toBe("01-theme-piano-v01");
    await new Promise((r) => setTimeout(r, 20));
    expect(
      fetched.some((u) => u.endsWith(scoreFile("01-theme-piano-v01"))),
    ).toBe(false);

    // Stopping Music room preview restores the active quest track.
    audio.stopMusic();
    await vi.waitFor(() =>
      expect(
        fetched.some((u) => u.endsWith(scoreFile("01-theme-piano-v01"))),
      ).toBe(true),
    );

    // Ending quest music returns to the game's own choice (the station).
    fetched.length = 0;
    audio.setQuestMusic(undefined);
    expect(audio.questMusic()).toBeUndefined();
    await vi.waitFor(() =>
      expect(
        fetched.some((u) => u.endsWith(scoreFile("25-station-long-v01"))),
      ).toBe(true),
    );
  } finally {
    remove();
    vi.unstubAllGlobals();
  }
});

it("keeps the music of conversations silent until its switch is on", async () => {
  for (const on of [false, true]) {
    const { fetched, scoreFile } = musicBrowser(
      on ? { "sidereal.talk-music.v1": "on" } : {},
    );
    const audio = createGameAudio();
    const remove = audio.install();
    try {
      expect(audio.talkMusicAllowed()).toBe(on);
      audio.update({
        scene: "deck",
        musicZone: "station",
        powered: true,
        thrust: 0,
        speed: 0,
        cruise: false,
      });
      audio.setTalkMusic({ music: "28-conversation-v01", cue: "greet" });
      window.dispatchEvent(new Event("pointerdown"));
      const asked = (id: string) =>
        fetched.some((url) => url.endsWith(scoreFile(id)));
      await vi.waitFor(() =>
        expect([
          asked("25-station-long-v01"),
          asked("28-conversation-v01"),
        ]).toEqual([true, on]),
      );
    } finally {
      remove();
      vi.unstubAllGlobals();
    }
  }
});

it("feeds the incoming missile alarm while aboard and suppresses it in EVA", () => {
  const update = vi.fn();
  const tick = createWorldSound({
    ...createGameAudio(),
    play: vi.fn(),
    update,
  });
  const aboard = {
    ...deck,
    selfCharacterId: "me",
    mountShipId: "ship",
    seated: true,
    interior: false,
  };
  tick(aboard, { cruise: false, incoming: false });
  expect(update.mock.lastCall![0].alarms).toEqual([]);
  tick(aboard, { cruise: false, incoming: true });
  expect(update.mock.lastCall![0].alarms).toEqual(["incoming"]);
  // EVA suppresses ship cabin alarms.
  tick(
    {
      ...aboard,
      eva: {
        phase: "free",
        forward: 0,
        strafe: 0,
        turn: 0,
        walking: false,
        cycling: false,
        elevation: 0,
        localHeading: 0,
      },
    },
    { cruise: false, incoming: true },
  );
  expect(update.mock.lastCall![0].alarms).toEqual([]);
  tick(aboard, { cruise: false, incoming: false });
  expect(update.mock.lastCall![0].alarms).toEqual([]);
});

it("keeps a visible drive silent away from the listener's own deck and helm", () => {
  const update = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), update });
  const state = { ...deck, selfCharacterId: "me", mountShipId: "aboard" };
  const jumpDrive = {
    shipId: "aboard",
    size: "L",
    phase: "charging",
    charge: 0.5,
    powerKw: 2000,
    fuelL: 100,
    damaged: false,
    destroyed: false,
    dark: false,
  } as const;
  const feedback = { cruise: false, jumpDrive };
  tick(state, feedback);
  tick({ ...state, mountShipId: "another" }, feedback);
  tick(state, { ...feedback, station: true });
  tick({ ...state, dead: true }, feedback);
  expect(update.mock.calls.map(([s]) => s.jumpDrive)).toEqual([
    jumpDrive,
    undefined,
    undefined,
    undefined,
  ]);
});

it("hears the emergency transfer once and follows only the listener's acknowledged repair", () => {
  const play = vi.fn(),
    update = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update });
  const ship = { ...deck, selfCharacterId: "me", mountShipId: "s" };
  const repair = {
    characterId: "me",
    targetId: "mount:drive",
    startedMicros: 1n,
    finishMicros: 2n,
    sequence: 0n,
    kits: 1,
    outcome: "",
  };
  function frame(lights: "normal" | "low" | "out", row?: typeof repair) {
    tick(
      { ...ship, shipSystems: { shipId: "s", revision: 1n, lights } },
      { cruise: false, powered: lights !== "out", repair: row },
    );
  }
  frame("normal");
  frame("low");
  frame("out");
  frame("out");
  expect(play.mock.calls.map((c) => c[0])).toEqual(["power-loss", "breaker"]);
  frame("out", repair);
  expect(update.mock.calls.at(-1)?.[0].loops).toContainEqual(
    expect.objectContaining({ kind: "builder-weld" }),
  );
  const end = {
    ...repair,
    targetId: "",
    startedMicros: 0n,
    sequence: 1n,
    outcome: "done",
  };
  frame("out", end);
  frame("out", end);
  expect(update.mock.calls.at(-1)?.[0].loops).toEqual([]);
  expect(play.mock.calls.map((c) => c[0])).toEqual([
    "power-loss",
    "breaker",
    "breaker",
    "hull-patch",
  ]);
  play.mockClear();
  frame("out", repair);
  frame("out", { ...end, sequence: 2n, outcome: "cancelled" });
  expect(play.mock.calls.map((c) => c[0])).toEqual(["breaker", "breaker"]);
});

it("hears berth allocation, station capture and release only on the listener's own visit", () => {
  const play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play });
  const ship = { ...deck, selfCharacterId: "me", mountShipId: "mine" };
  const phase = (
    phase: string,
    berthId = "1",
    collar = true,
    shipId = "mine",
  ) =>
    tick(ship, {
      cruise: false,
      berth: {
        shipId,
        stationId: "s",
        berthId,
        phase,
        kind: collar ? "collar" : "cargo",
        phaseMicros: 1n,
        elapsed: 0,
        collarOut: false,
      },
    });
  phase("docked");
  phase("hold");
  phase("assigned");
  phase("assigned");
  phase("clamping");
  phase("docked");
  expect(tick.dockingNotice()).toBeUndefined();
  phase("docked");
  phase("releasing");
  phase("departing");
  expect(play.mock.calls.map(([key]) => key)).toEqual([
    "console",
    "dock-clamp",
    "collar-out",
    "dock-release",
  ]);
  play.mockClear();
  phase("clamping", "2");
  phase("docked", "3");
  phase("releasing", "3", true, "other");
  phase("releasing", "4", false);
  phase("departing", "4", false);
  expect(play).not.toHaveBeenCalled();
});

it("only confirms a connected bridge for the same listener still aboard", () => {
  const play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play });
  const ship = { ...deck, selfCharacterId: "me", mountShipId: "mine" };
  const frame = (
    phase: string,
    collarOut = false,
    listener: Partial<SceneState> = {},
    entered = true,
  ) =>
    tick(
      { ...ship, ...listener },
      {
        cruise: false,
        entered,
        berth: {
          shipId: "mine",
          stationId: "s",
          berthId: "N2",
          phase,
          kind: "gate",
          phaseMicros: 42n,
          elapsed: collarOut ? 2.5 : 0,
          collarOut,
        },
      },
    );
  for (const change of [
    { mountShipId: "other" },
    { selfCharacterId: "other" },
    { dead: true },
  ]) {
    frame("clamping");
    frame("docked", false, change);
    frame("docked", true);
    expect(tick.dockingNotice()).toBeUndefined();
  }
  frame("clamping");
  frame("docked", false, {}, false);
  frame("docked", true);
  expect(tick.dockingNotice()).toBeUndefined();
  // The death above is still audible, but none of the bridge is.
  expect(play.mock.calls.map(([key]) => key)).toEqual(["body-fall", "death"]);
  play.mockClear();
  frame("clamping");
  frame("docked");
  expect(tick.dockingNotice()).toBeUndefined();
  frame("docked", true);
  frame("docked", true);
  expect(tick.dockingNotice()).toBe("mine:42");
  expect(play.mock.calls.map(([key]) => key)).toEqual([
    "collar-out",
    "clamps",
    "collar-seal",
  ]);
});

it("limits field motion to the living listener's own ship", () => {
  const update = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), update });
  const state = {
    ...deck,
    selfCharacterId: "me",
    mountShipId: "mine",
    transitSpeed: 50000,
    transitFall: true,
  };
  tick(state, { cruise: true });
  tick(state, { cruise: true, station: true });
  tick({ ...state, dead: true }, { cruise: true });
  tick({ ...state, transitSpeed: undefined }, { cruise: true });
  expect(update.mock.calls.map(([s]) => s.fieldDrive)).toEqual([
    { shipId: "mine", speed: 50000, emergency: true },
    undefined,
    undefined,
    undefined,
  ]);
});

it("distinguishes inspecting the first target, switching and losing it without repeat clicks", () => {
  const play = vi.fn();
  playTargetChange(play, undefined, "one");
  playTargetChange(play, "one", "one");
  playTargetChange(play, "one", "two");
  playTargetChange(play, "two", undefined);
  playTargetChange(play);
  expect(play.mock.calls).toEqual([
    ["target-inspect", 0.38],
    ["target-pick", 0.29],
    ["target-pick", 0.24, 0, 0, 0.76],
  ]);
});
it("keeps the launch on the accepted trace of this hull, with a dry response for a refused shot", () => {
  const play = vi.fn(),
    world = createWorldSound({ ...createGameAudio(), play });
  const ship = {
    ...deck,
    selfCharacterId: "me",
    mountShipId: "ship",
    seated: true,
  };
  const launch = {
    key: "pod",
    shipId: "ship",
    mountId: "pod",
    sequence: 2n,
    componentId: "missile-pod.sm",
    activatedMicros: BigInt(Date.now()) * 1000n,
  };
  const frame = {
    ...ship,
    mountEvents: [launch, { ...launch, key: "other", shipId: "other" }],
  };
  world(ship, { cruise: false });
  world(frame, { cruise: false });
  world(frame, { cruise: false, error: "Missile launcher empty" });
  world(frame, { cruise: false, error: "Missile launcher empty" });
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(["missile", "empty"]);
});

it("keeps the star and the private radiation notice with the occupied hull", () => {
  const update = vi.fn();
  const tick = createWorldSound({ ...createGameAudio(), update });
  const state = {
    ...deck,
    selfCharacterId: "me",
    mountShipId: "hull",
    seated: true,
  };
  const visit = { shipId: "hull", starId: "sun", harmMicros: 100000000n };
  const body = { id: "sun", name: "Sun", x: 0, y: 0, radiationM: 1000 };
  const approach = (x: number) =>
    hazardWarning(visit, knownHazards([body]), { x, y: 0 }, undefined)!;
  const radiation = approach(1100);
  expect(radiation.inside).toBe(false);
  const meta = { cruise: false, radiation, systemId: "one" };
  const sun = { id: "sun", sort: "sun" as const, near: 0.61, sweep: 0 };
  tick(state, meta);
  tick.starMoment(sun);
  tick(state, meta);
  expect(update.mock.lastCall![0]).toMatchObject({ star: sun, radiation });
  tick(state, { ...meta, radiation: approach(500) });
  expect(update.mock.lastCall![0].radiation).toMatchObject({
    inside: true,
    dose: radiationShare(500, 1000),
  });
  tick.starMoment(undefined);
  expect(update.mock.lastCall![0].star).toBeUndefined();
  tick.starMoment(sun);
  tick({ ...state, mountShipId: "another" }, meta);
  expect(update.mock.lastCall![0].star).toBeUndefined();
  expect(update.mock.lastCall![0].radiation).toBeUndefined();
  tick(state, { ...meta, station: true });
  tick.starMoment(sun);
  expect(update.mock.lastCall![0].star).toBeUndefined();
  expect(update.mock.lastCall![0].radiation).toBeUndefined();
  tick(state, { ...meta, entered: false });
  tick.starMoment(sun);
  expect(update.mock.lastCall).toEqual([]);
});

it("times one landing per accepted vault even when a later vault replaces the row", () => {
  const play = vi.fn(),
    tick = createWorldSound({ ...createGameAudio(), play, update: vi.fn() });
  const over = {
    fromX: 0,
    fromY: 0,
    toX: 2,
    toY: 0,
    quick: true,
    nearM: 0.3,
    farM: 1.3,
    heightM: 1,
    highNearM: 0.3,
    highFarM: 1.3,
  };
  const s = { ...deck, selfCharacterId: "me" };
  tick(s, { cruise: false });
  for (const at of [1n, 1n, 2n])
    tick({ ...s, vault: { at, over } }, { cruise: false });
  tick(s, { cruise: false });
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "vault",
    "land",
    "vault",
    "land",
  ]);
  expect(play.mock.calls[1][3]).toBeCloseTo(0.6);
});
