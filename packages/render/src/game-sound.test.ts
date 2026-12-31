import { readFileSync } from "node:fs";
import { FACTORY_PROFILES, MACHINE_SIZES } from "@sidereal/content/factory";
import { describe, expect, it, vi } from "vitest";
import { createSoundscape, type SoundState } from "./game-sound";
import { beltMix, shipUrl } from "./ship-sound";
import { cueBytes, soundscapeSounds, takes } from "./ship-sound-catalogue";
import { every } from "@sidereal/content/test-every";
const files = vi.hoisted(() => ({
  cold: new Set<string>(),
  stored: new Set<string>(),
  preload: vi.fn(async (_url: string) => {}),
}));
vi.mock("./sample-bank", () => {
  const ready = new Map<string, AudioBuffer>();
  return {
    SAMPLE_CACHE_BYTES: 32_000_000,
    sampleBank: () => ({
      small: false,
      stored: (url: string) => files.stored.has(url),
      get: (url: string) => {
        if (url.endsWith(".room.opus") || files.cold.has(url)) return;
        if (!ready.has(url))
          ready.set(url, {
            duration: 5,
            numberOfChannels: 1,
            url,
          } as unknown as AudioBuffer);
        return ready.get(url);
      },
      hold: () => () => {},
      preload: files.preload,
      stats: () => ({ bytes: 0, sounds: 0, waiting: 0 }),
    }),
  };
});
function mono(channels: number, frames: number, sampleRate: number) {
  const samples = Array.from(
    { length: channels },
    () => new Float32Array(frames),
  );
  return {
    sampleRate,
    length: frames,
    numberOfChannels: channels,
    getChannelData: (c: number) => samples[c],
  };
}

function graph() {
  const starts: NodeStub[] = [];
  const nodes: NodeStub[] = [];
  const targets = vi.fn();
  function param() {
    return {
      value: 1,
      setTargetAtTime: vi.fn((...args: number[]) => targets(...args)),
      cancelScheduledValues: vi.fn(),
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
    };
  }
  class NodeStub {
    numberOfInputs = 1;
    gain = param();
    frequency = param();
    pan = param();
    delayTime = param();
    Q = param();
    detune = param();
    playbackRate = param();
    threshold = param();
    knee = param();
    ratio = param();
    attack = param();
    release = param();
    loop = false;
    loopStart = 0;
    loopEnd = 0;
    buffer?: AudioBuffer;
    onended?: () => void;
    outputs: NodeStub[] = [];
    setPeriodicWave = vi.fn();
    disconnect = vi.fn();
    stop = vi.fn();
    when = 0;
    offset = 0;
    duration = 0;
    start(when = 0, offset = 0, duration = 0) {
      this.offset = offset;
      this.duration = duration;
      this.when = when;
      starts.push(this);
    }
    connect(out: NodeStub) {
      this.outputs.push(out);
      return out;
    }
  }
  function node() {
    const n = new NodeStub();
    nodes.push(n);
    return n;
  }
  const ctx = {
    currentTime: 0,
    createGain: node,
    createBuffer: mono,
    createOscillator: node,
    createPeriodicWave: vi.fn(),
    createBiquadFilter: node,
    createBufferSource: node,
    createStereoPanner: node,
    createDelay: node,
    createDynamicsCompressor: node,
    createWaveShaper: node,
  };
  const buses = {
    music: node(),
    ambience: node(),
    effects: node(),
    ui: node(),
  };
  const wave = { output: node(), dip: param() };
  const sound = createSoundscape(
    ctx as unknown as BaseAudioContext,
    buses as unknown as Parameters<typeof createSoundscape>[1],
    wave as unknown as Parameters<typeof createSoundscape>[2],
  );
  const voices = () => starts.filter((n) => n.buffer && !n.loop);
  return { ctx, buses, starts, nodes, targets, sound, voices, wave };
}
const all = Object.keys(takes) as (keyof typeof takes)[];
const camera = { target: { x: 0, y: 0, z: 0 }, alpha: Math.PI / 2, radius: 50 };
const path = { x: -8, y: 1, z: 0, dx: 1, dz: 0, length: 32 };
describe("game soundscape", () => {
  it("preserves simultaneous guns, spaces late releases and follows a passing round through camera changes", () => {
    const { sound, voices, ctx } = graph();
    const emit = sound.mountAudio(0, 0, camera)!;
    const pooled = { ...path };
    emit(pooled, 200, 40, true, false);
    emit({ ...path, x: 8 }, 200, 40, true, false);
    emit(path, 200, 5, true, false);
    expect(voices()).toHaveLength(6);
    const [left, passing, right, , next] = voices();
    expect(left.when).toBe(right.when);
    expect(next.when - left.when).toBeCloseTo(0.035);
    expect(left.buffer).toBe(right.buffer);
    expect(left.outputs[0].outputs[0].pan.value).toBeLessThan(0);
    expect(right.outputs[0].outputs[0].pan.value).toBeGreaterThan(0);
    expect(passing.stop).toHaveBeenCalledWith(left.when + 0.2);
    pooled.x = -500; // Renderer has returned this path to its pool.
    ctx.currentTime = 0.12;
    const passPan = passing.outputs[0].outputs[0].pan;
    sound.mountAudio(0, 0, camera);
    expect(passPan.setTargetAtTime.mock.lastCall![0]).toBeGreaterThan(0);
    sound.mountAudio(0, 0, { ...camera, alpha: -Math.PI / 2 });
    expect(passPan.setTargetAtTime.mock.lastCall![0]).toBeLessThan(0);
    sound.mountAudio(200, 0, camera);
    expect(passPan.setTargetAtTime.mock.lastCall![0]).toBeLessThan(0);
    const gain = left.outputs[0].gain;
    expect(gain.setTargetAtTime.mock.lastCall![0]).toBeLessThan(gain.value);
  });

  it("bounds flight and muzzle voices separately, leaves room for the player and clears scheduled rounds", () => {
    const { sound, voices } = graph();
    const emit = sound.mountAudio(0, 0, camera)!;
    emit(path, 200, 300, true, false);
    expect(voices()).toHaveLength(0);
    for (let i = 0; i < 100; i++) emit(path, 200, 0, false, false);
    expect(voices()).toHaveLength(32);
    for (let i = 0; i < 100; i++) emit(path, 200, 0, true, false);
    expect(voices()).toHaveLength(64);
    sound.play("warning");
    expect(voices()).toHaveLength(65);
    sound.clearRounds();
    for (const v of voices().slice(0, 64))
      expect(v.disconnect).toHaveBeenCalled();
    expect(voices()[64].disconnect).not.toHaveBeenCalled();
  });
  it("preserves the rotary cadence when an 80 ms frame spans three releases", () => {
    const { sound, voices, ctx } = graph();
    sound.mountAudio(0, 0, camera);
    ctx.currentTime = 0.08;
    const emit = sound.mountAudio(0, 0, camera)!;
    for (const age of [75, 40, 5]) emit(path, 200, age, true, false);
    const [first, , second, , third] = voices();
    expect(second.when - first.when).toBeCloseTo(0.035, 6);
    expect(third.when - second.when).toBeCloseTo(0.035, 6);
  });
  it("separates UI and filtered world routes, limits pan and reuses rendered samples", () => {
    const { sound, buses, voices, ctx } = graph();
    sound.play("click", 0.4, 2);
    const [ui] = voices();
    const volume = ui.outputs[0],
      pan = volume.outputs[0];
    expect(pan.outputs[0]).toBe(buses.ui);
    expect(pan.pan.value).toBe(1);
    expect(volume.gain.value).toBe(0.4);
    sound.play("step", 0);
    sound.play("click");
    expect(voices()).toHaveLength(1);
    sound.play("seat", 1, -0.5);
    const weapon = voices()[1];
    const emitter = weapon.outputs[0].outputs[0];
    // Follow the direct path past the room send and both state filters.
    let direct = emitter;
    while (direct.outputs[0]) direct = direct.outputs[0];
    expect(direct).toBe(buses.effects);
    expect(emitter.pan.value).toBe(-0.5);
    ctx.currentTime += 0.2;
    sound.play("seat");
    expect(voices()[2].buffer).toBe(weapon.buffer);
    weapon.onended!();
    expect(weapon.disconnect).toHaveBeenCalledOnce();
    expect(emitter.disconnect).toHaveBeenCalledOnce();
  });

  it("caps simultaneous effects and reserves space for warnings and UI", () => {
    const { sound, voices, ctx } = graph();
    const ui = [
      "touch-glass",
      "bearing",
      "trade-change",
      "chat-arrival",
      "target-inspect",
      "target-pick",
      "click",
      "open",
      "close",
      "confirm",
      "error",
      "notify",
      "snap",
      "buy",
      "sell",
      "quest-accept",
      "quest-step",
      "quest-done",
      "hatch-refused",
    ] as const;
    for (const cue of all)
      if (!(ui as readonly string[]).includes(cue)) sound.play(cue);
    expect(voices().length).toBeLessThanOrEqual(18);
    for (const cue of ui) sound.play(cue);
    expect(voices()).toHaveLength(20);
    ctx.currentTime += 1;
    sound.play("click");
    expect(voices()).toHaveLength(20);
    voices()[0].onended!();
    sound.play("click");
    expect(voices()).toHaveLength(21);
  });

  it("does not allocate nodes or repeat automation on steady frames and stops all sources on shutdown", () => {
    const { sound, starts, nodes, targets } = graph();
    const helm: SoundState = {
      scene: "helm",
      powered: true,
      thrust: 0.75,
      speed: 30,
      cruise: true,
    };
    sound.update(helm);
    const count = nodes.length;
    targets.mockClear();
    for (let i = 0; i < 120; i++) sound.update(helm);
    expect(nodes).toHaveLength(count);
    expect(targets).not.toHaveBeenCalled();
    sound.update({
      ...helm,
      scene: "eva",
      thrust: Number.NaN,
      speed: Infinity,
    });
    expect(targets).toHaveBeenCalled();
    expect(
      targets.mock.calls.every((values) => values.every(Number.isFinite)),
    ).toBe(true);
    sound.play("explosion");
    const total = starts.length;
    sound.dispose();
    sound.dispose();
    sound.play("click");
    sound.update(helm);
    expect(starts).toHaveLength(total);
    for (const source of starts) {
      expect(source.stop).toHaveBeenCalledOnce();
      expect(source.disconnect).toHaveBeenCalledOnce();
    }
  });
});

it("spatialises separate engine sizes, follows zoom and fades out on power loss", () => {
  const { sound, starts, targets } = graph();
  const state: SoundState = {
    scene: "helm",
    powered: true,
    speed: 0,
    thrust: 1,
    cruise: false,
    drives: [
      { size: "MD", x: -8, z: 2, throttle: 1 },
      { size: "LG", x: 8, z: 2, throttle: 1 },
    ],
  };
  sound.mountAudio(0, 0, camera);
  sound.update(state);
  const engines = starts.filter(
    (n) =>
      n.loop &&
      String((n.buffer as unknown as { url: string })?.url).includes("drive-"),
  );
  expect(engines).toHaveLength(2);
  const [md, lg] = engines;
  expect(md.buffer).not.toBe(lg.buffer);
  expect(md.playbackRate.setTargetAtTime.mock.lastCall![0]).toBeGreaterThan(
    lg.playbackRate.setTargetAtTime.mock.lastCall![0],
  );
  const left = md.outputs[0].outputs[0].pan,
    right = lg.outputs[0].outputs[0].pan;
  expect(left.setTargetAtTime.mock.lastCall![0]).toBeLessThan(0);
  expect(right.setTargetAtTime.mock.lastCall![0]).toBeGreaterThan(0);
  const gain = md.outputs[0].gain,
    full = gain.setTargetAtTime.mock.lastCall![0];
  targets.mockClear();
  for (let i = 0; i < 120; i++) {
    sound.update(state);
    sound.mountAudio(i, -i, camera);
  }
  expect(targets).not.toHaveBeenCalled();
  sound.mountAudio(0, 0, { ...camera, alpha: -Math.PI / 2, radius: 520 });
  expect(left.setTargetAtTime.mock.lastCall![0]).toBeGreaterThan(0);
  expect(gain.setTargetAtTime.mock.lastCall![0]).toBeLessThan(full);
  sound.update({ ...state, powered: false });
  expect(gain.setTargetAtTime.mock.lastCall![0]).toBe(0);
  expect(md.stop).toHaveBeenCalledOnce();
});
it("bounds a busy factory and lets an incoming missile preempt a caution", () => {
  const { sound, starts, voices, ctx } = graph();
  const belts = Array(500).fill({
    kind: "lift-up",
    state: "running",
    load: 0.72,
    speed: 1.25,
    pan: 0.25,
    distance: 2,
  });
  expect(beltMix(belts)).toMatchObject({ level: 0.76, pan: 0.25 });
  const state: SoundState = {
    scene: "deck",
    powered: true,
    thrust: 0,
    speed: 0,
    cruise: false,
    belts,
    alarms: ["caution"],
    machines: [
      {
        id: "sm",
        facility: "smelter",
        size: "md",
        power: 1,
        state: "working",
        pan: 0,
        distance: 2,
      },
    ],
  };
  const baseline = starts.length;
  sound.update(state);
  expect(starts.slice(baseline).filter((s) => s.loop)).toHaveLength(8);
  for (let i = 0; i < 25; i++) sound.update(state);
  expect(voices()).toHaveLength(1);
  ctx.currentTime = 0.4;
  sound.update({
    ...state,
    alarms: ["caution", "incoming"],
    machines: [{ ...state.machines![0], state: "starved" }],
  });
  expect(
    voices().map((v) =>
      (v.buffer as unknown as { url: string }).url.split("/").at(-1),
    ),
  ).toEqual(["caution.opus", "starved.opus", "incoming.opus"]);
});

it("runs one bed for each kind of moving thing, at its nearest member, and lets it go", () => {
  const { sound, starts } = graph();
  const frame: SoundState = {
    scene: "deck",
    powered: true,
    thrust: 0,
    speed: 0,
    cruise: false,
  };
  const drone = { kind: "drone-hover", pan: 0 } as const;
  const before = starts.length;
  const running = () =>
    starts
      .slice(before)
      .filter((n) =>
        /(lift-cabin|drone-\w+)\.opus$/.test(
          (n.buffer as unknown as { url?: string })?.url ?? "",
        ),
      );
  sound.update({ ...frame, loops: [{ ...drone, distance: 90 }] });
  expect(running()).toHaveLength(0);
  const loops = [
    { ...drone, distance: 20, pan: -0.8 },
    { ...drone, distance: 4, pan: 0.5 },
    { ...drone, kind: "drone-siren", distance: 4 },
    { ...drone, kind: "lift-cabin", distance: 1, rate: 9 },
  ] as const;
  sound.update({ ...frame, loops });
  sound.update({ ...frame, loops });
  expect(running()).toHaveLength(3);
  const url = (n: (typeof starts)[number]) =>
    (n.buffer as unknown as { url: string }).url;
  const hover = running().find((n) => url(n).includes("drone-hover"))!;
  const cabin = running().find((n) => url(n).includes("lift-cabin"))!;
  expect(hover.loop).toBe(true);
  expect(
    hover.outputs[0].outputs[0].pan.setTargetAtTime.mock.lastCall![0],
  ).toBeCloseTo(0.5, 2);
  expect(cabin.playbackRate.setTargetAtTime.mock.lastCall![0]).toBe(1.5);
  sound.update(frame);
  for (const n of running()) expect(n.stop).toHaveBeenCalledOnce();
});
it("dulls what a shut door holds back, and lets it out as the door opens", () => {
  const { sound, starts, voices, nodes } = graph();
  const frame: SoundState = {
    ...{ scene: "deck", powered: true, thrust: 0, speed: 0, cruise: false },
  };
  sound.update(frame);
  const filters = () => nodes.length;
  // An event: quieter and through its own low-pass, but only when shut in.
  let before = filters();
  sound.play("door-open", 0.8, 0.5, 0, 1, { muffle: 0 });
  const clear = filters() - before;
  before = filters();
  sound.play("door-close", 0.8, 0.5, 0, 1, { muffle: 1 });
  expect(filters() - before).toBe(clear + 1);
  const [, shut] = voices();
  expect(shut.outputs[0].frequency.value).toBeCloseTo(756);
  expect(shut.outputs[0].outputs[0].gain.value).toBeCloseTo(0.8 * 0.38);
  const count = voices().length;
  sound.play("land", 1, 0, 0, 1, { muffle: Infinity });
  sound.weapon(
    { kind: "shot", profile: "ballistic.rifle", characterId: "far" },
    { own: false, pan: 0, distance: 3, muffle: Infinity },
  );
  expect(voices()).toHaveLength(count);
  // Another's step never swallows your own.
  sound.play("step", 0.5, 0, 0, 1, { who: "mate" });
  sound.play("step", 0.63);
  sound.play("step", 0.63);
  expect(voices()).toHaveLength(count + 2);
  // A machine runs on: one voice whose level and tone follow the door.
  const machine = (muffle: number, distance = 2) => ({
    ...({ id: "m" + muffle, facility: "smelter", size: "md" } as const),
    ...({ power: 1, state: "working", pan: 0, distance, muffle } as const),
  });
  const smelter = () =>
    starts.filter((n) =>
      (n.buffer as unknown as { url?: string })?.url?.includes("smelter"),
    );
  sound.update({ ...frame, machines: [machine(1)] });
  sound.update({ ...frame, machines: [machine(0)] });
  expect(smelter()).toHaveLength(1);
  const level = smelter()[0].outputs[0].gain.setTargetAtTime.mock.calls;
  expect(level[0][0] / level[1][0]).toBeCloseTo(0.38, 2);
  const tone = smelter()[0].outputs[0].outputs[0].outputs[0].frequency;
  expect(tone.value).toBeCloseTo(756);
  expect(tone.setTargetAtTime.mock.lastCall![0]).toBe(18000);
  // Nine tenths of the way in 0.3 s.
  expect(tone.setTargetAtTime.mock.lastCall![2] * Math.log(10)).toBeLessThan(
    0.3,
  );
  // The open one farther off is louder than the near one behind the door.
  sound.update({ ...frame, machines: [machine(1, 2), machine(0, 8)] });
  expect(level.at(-1)![0]).toBeCloseTo(0.81 / 2, 2);
});
it("loads the sounds of nearby things ahead, and only while they are missing", () => {
  const { sound } = graph();
  const clamp = shipUrl("dock-clamp");
  const asked = () =>
    files.preload.mock.calls.filter(([url]) => url === clamp).length;
  const state: SoundState = {
    scene: "deck",
    powered: true,
    thrust: 0,
    speed: 0,
    cruise: false,
    soon: ["dock-clamp"],
  };
  files.cold.add(clamp);
  sound.update(state);
  expect(asked()).toBe(1);
  files.cold.delete(clamp);
  sound.update(state);
  expect(asked()).toBe(1);
});
it("dips weapon fire under an alarm and lets it back afterwards", () => {
  const { sound, targets, voices } = graph();
  const shot = { kind: "shot", characterId: "me" } as const;
  sound.weapon({ ...shot, profile: "ballistic.assault-rifle" });
  expect(voices()).toHaveLength(1);
  targets.mockClear();
  sound.play("warning");
  expect(targets.mock.calls[0][0]).toBeLessThan(0.4);
  expect(targets.mock.calls[1].slice(0, 2)).toEqual([1, 0.62]);
  sound.clearRounds();
  expect(sound.weaponStats().voices).toBe(0);
});

it("thins a whole belt beat to two distinct near details and ignores repeats", () => {
  const { sound, voices } = graph();
  const frame: SoundState = {
    scene: "deck",
    powered: true,
    thrust: 0,
    speed: 0,
    cruise: false,
    beltBeat: { beat: 7, events: [] },
  };
  sound.update(frame);
  const beat = {
    beat: 8,
    events: [
      ...Array(500).fill({ cue: "item", distance: 8, pan: -1 }),
      { cue: "gate", distance: 2, pan: 0.2 },
      { cue: "merge", distance: 1, pan: -0.2 },
    ],
  };
  sound.update({ ...frame, beltBeat: beat });
  sound.update({ ...frame, beltBeat: beat });
  expect(voices().map((v) => v.when)).toEqual([0, 0.058]);
  expect(voices().map((v) => v.outputs[0].outputs[0].pan.value)).toEqual([
    -0.2, 0.2,
  ]);
});

it("plays every machine at four sizes and handles every phase without replaying snapshots", () =>
  every(Object.keys(FACTORY_PROFILES), (name) => {
    const facility = name as keyof typeof FACTORY_PROFILES;
    for (const size of MACHINE_SIZES) {
      const { sound, ctx, voices, starts } = graph();
      for (const state of [
        "idle",
        "start",
        "working",
        "starved",
        "blocked",
        "fault",
        "batch-done",
        "stopping",
      ] as const) {
        ctx.currentTime += 1;
        const frame: SoundState = {
          scene: "deck",
          powered: true,
          speed: 0,
          thrust: 0,
          cruise: false,
          machines: [
            { id: "a", facility, size, state, pan: 0.3, distance: 2, power: 1 },
          ],
        };
        sound.update(frame);
        sound.update(frame);
      }
      expect(
        starts.some(
          (n) =>
            n.loop &&
            (n.buffer as unknown as { url?: string })?.url?.endsWith(
              "/" + facility + ".opus",
            ),
        ),
      ).toBe(true);
      expect(voices()).toHaveLength(6);
      sound.dispose();
    }
  }));

it("keeps cold one-shots silent even if their download finishes immediately", async () => {
  const { sound, voices } = graph();
  const key = shipUrl("vault");
  files.cold.add(key);
  sound.play("vault");
  files.cold.delete(key);
  await Promise.resolve();
  expect(voices()).toHaveLength(0);
  sound.play("vault");
  expect(voices()).toHaveLength(1);
});

it("keeps the due time of a locally restored jump and respects cancellation during decode", async () => {
  const { sound, ctx, voices } = graph();
  const key = shipUrl("jump-enter");
  files.stored.add(key);
  try {
    files.cold.add(key);
    sound.play("jump-enter", 1, 0, 0.5);
    sound.callOff("jump-enter");
    files.cold.delete(key);
    await Promise.resolve();
    expect(voices()).toHaveLength(0);
    files.cold.add(key);
    sound.play("jump-enter", 1, 0, 0.5);
    files.cold.delete(key);
    ctx.currentTime = 0.02;
    await Promise.resolve();
    expect(voices()).toHaveLength(1);
    expect(voices()[0].when).toBeCloseTo(0.5);
  } finally {
    files.cold.delete(key);
    files.stored.delete(key);
  }
});

it("shares the first minute download allowance across scenes and resumes nearby preparation later", () => {
  const { sound, ctx } = graph();
  const urls = all.map(shipUrl);
  for (const url of urls) files.cold.add(url);
  try {
    files.preload.mockClear();
    sound.prepare(...all.slice(0, 20));
    sound.prepare(...all.slice(20));
    const asked = new Set(files.preload.mock.calls.map(([url]) => url));
    const requested = all.filter((cue) => asked.has(shipUrl(cue)));
    const bytes = (index: 0 | 1) =>
      requested.reduce((sum, cue) => sum + cueBytes[cue][index], 0);
    expect(bytes(0)).toBeLessThanOrEqual(715_103);
    expect(bytes(1)).toBeLessThanOrEqual(867_780);
    const deferred = all.find((cue) => !asked.has(shipUrl(cue)))!;
    // A private berth has a deadline, even on the first flight, and glass under fire breaks at once.
    const bridge = [
      ...(["collar-out", "collar-seal", "collar-in"] as const),
      ...(["pane-crack", "pane-burst-tempered", "screen-broken"] as const),
    ];
    files.preload.mockClear();
    sound.update({
      scene: "helm",
      powered: true,
      speed: 0,
      thrust: 0,
      cruise: false,
      soon: [...bridge],
    });
    for (const cue of bridge)
      expect(files.preload).toHaveBeenCalledWith(shipUrl(cue));
    ctx.currentTime = 61;
    sound.prepare(deferred);
    expect(files.preload).toHaveBeenCalledWith(shipUrl(deferred));
  } finally {
    for (const url of urls) files.cold.delete(url);
  }
});

it("tracks the field through normal run-down and knocks once only on a witnessed collapse", () => {
  const { sound, starts } = graph();
  const tick = (speed?: number, emergency = false, shipId = "a") =>
    sound.update({
      scene: "helm",
      powered: true,
      speed: 0,
      thrust: 0,
      cruise: false,
      fieldDrive:
        speed === undefined ? undefined : { shipId, speed, emergency },
    });
  const field = () =>
    starts.filter((n) =>
      (n.buffer as { url?: string })?.url?.includes("/flight/"),
    );
  tick();
  expect(field()).toHaveLength(0);
  tick(200000);
  const [wind, drive] = field();
  expect(wind.loop && drive.loop).toBe(true);
  expect(wind.playbackRate.setTargetAtTime.mock.lastCall![0]).toBeCloseTo(1.27);
  tick(50150);
  expect(wind.playbackRate.setTargetAtTime.mock.lastCall![0]).toBeCloseTo(0.95);
  expect(field()).toHaveLength(2);
  tick(30100, true);
  tick(900, true);
  expect(field().map((n) => n.loop)).toEqual([true, true, false]);
  tick();
  for (const v of field()) expect(v.stop).toHaveBeenCalled();
  tick(2000, true, "b");
  expect(field().filter((n) => !n.loop)).toHaveLength(1);
  sound.dispose();
});

/** The sound of a jump drive comes with the first state that has one. */
async function driveSoundThere() {
  await import("./jump-drive-sound");
  await new Promise((done) => setTimeout(done));
}

function driveGraph() {
  const { sound, ctx, starts } = graph();
  const base = {
    shipId: "mine",
    size: "XL",
    phase: "standby",
    charge: 0,
    powerKw: 2000,
    fuelL: 10,
    dark: false,
    damaged: false,
    destroyed: false,
  } as const;
  const update = (patch?: Partial<NonNullable<SoundState["jumpDrive"]>>) =>
    sound.update({
      scene: "helm",
      powered: true,
      speed: 0,
      thrust: 0,
      cruise: false,
      jumpDrive: patch && { ...base, ...patch },
    });
  const clips = () =>
    starts.filter((n) =>
      (n.buffer as { url?: string })?.url?.includes("/jump-drive/"),
    );
  const names = () =>
    clips().map((n) =>
      (n.buffer as unknown as { url: string }).url.split("/").pop(),
    );
  return { update, ctx, clips, names, sound };
}

it("fades a charge on abort and never starts a cancelled download", async () => {
  const { update, ctx, clips, names, sound } = driveGraph();
  const request = { phase: "charging", powerKw: 1500 };
  update(request);
  await driveSoundThere();
  update({ ...request, charge: 0.2 });
  expect(names()).toEqual(["xl-charge.opus"]);
  const charge = clips()[0];
  expect(charge.playbackRate.value).toBe(0.75);
  ctx.currentTime = 4;
  update({});
  expect(charge.outputs[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(
    0,
    4,
    0.012,
  );
  expect(charge.stop).toHaveBeenCalledWith(4.095);
  const key = "/audio/jump-drive/r001/l-charge.opus";
  files.cold.add(key);
  update({ ...request, size: "L" });
  update();
  files.cold.delete(key);
  await Promise.resolve();
  expect(names()).toEqual(["xl-charge.opus", "xl-idle.opus"]);
  sound.dispose();
});

it("only plays the local stroke on opening and never repeats an accepted fill or a snapshot", async () => {
  const { update, clips, names, sound } = driveGraph();
  update({ phase: "opening" });
  await driveSoundThere();
  update({ shipId: "other", destroyed: true });
  expect(names()).toEqual([]);
  update({});
  update({ fuelL: 20 });
  update({ fuelL: 20 });
  update({ phase: "charging", charge: 1 });
  expect(clips()[2].loop).toBe(true);
  for (const phase of [
    "opening",
    "opening",
    "transit",
    "exit",
    "cooldown",
    "cooldown",
  ])
    update({ phase });
  expect(names()).toEqual([
    "xl-idle.opus",
    "xl-canister.opus",
    "xl-hold.opus",
    "xl-jump.opus",
    "xl-cooldown.opus",
  ]);
  sound.dispose();
});

it("does not add pitch drift or discard the gate clock correction", () => {
  const { sound, voices } = graph();
  sound.play("gate-charge", 1, 0, 0, 5.5 / 5.3);
  sound.play("gate-charge-ring", 1);
  expect(voices().map((v) => v.playbackRate.value)).toEqual([5.5 / 5.3, 1]);
});

it("only dips the mix on board and schedules recovery even without a later impact", () => {
  const { sound, wave, ctx, voices } = graph();
  sound.play("jump-pull", 0.4, 0, 0, 1, { who: "across" });
  expect(wave.dip.linearRampToValueAtTime).not.toHaveBeenCalled();
  ctx.currentTime = 1;
  sound.play("jump-pull", 1, 0, 0, 1, { waveRemaining: 0.55 });
  const source = voices().at(-1)!;
  expect(source.outputs[0].outputs[0].outputs).toContain(wave.output);
  const end = ctx.currentTime + 0.55;
  expect(wave.dip.linearRampToValueAtTime).toHaveBeenCalledWith(
    0.012,
    end - 0.1,
  );
  expect(wave.dip.setTargetAtTime).toHaveBeenCalledWith(1, end + 0.065, 0.115);
  ctx.currentTime = 1.2;
  sound.stop("jump-pull");
  expect(wave.dip.setTargetAtTime).toHaveBeenLastCalledWith(1, 1.2, 0.055);
  sound.dispose();
});

it("strikes once, on the moment that is heard, and not when the jump is broken off", () => {
  const { sound, ctx, voices } = graph();
  Object.assign(ctx, { outputLatency: 0.04, baseLatency: 0.01 });
  const at = (now: number, delay: number, strike = "a") => {
    ctx.currentTime = now;
    sound.play("drive-exit", 1, 0, delay, 1, { strike });
  };
  const heard = () =>
    voices()
      .filter((v) => !v.stop.mock.calls.length)
      .map((v) => +(v.when + 0.04).toFixed(3));
  at(10, 0.6);
  at(10.1, 0.505);
  expect(heard()).toEqual([10.6]);
  // The clock of the server moved.
  at(10.2, 0.3);
  expect(heard()).toEqual([10.5]);
  // It has begun: the frames after it change nothing.
  at(10.48, 0.02);
  at(10.55, 0);
  expect(heard()).toEqual([10.5]);
  at(20, 0.5, "b");
  sound.callOff("drive-exit");
  expect(heard()).toEqual([10.5]);
  sound.dispose();
});

it("does not double the compartment call with general oxygen or replay it on leaving", () => {
  const { sound, starts } = graph();
  const state: SoundState = {
    scene: "deck",
    powered: true,
    speed: 0,
    thrust: 0,
    cruise: false,
    alarms: ["oxygen"],
  };
  const calls = () =>
    starts.filter((n) =>
      (n.buffer as { url?: string })?.url?.endsWith("/oxygen.opus"),
    );
  sound.update({ ...state, localPressureWarning: true });
  sound.update(state);
  expect(calls()).toHaveLength(0);
  sound.update({ ...state, alarms: [] });
  sound.update(state);
  expect(calls()).toHaveLength(1);
  sound.dispose();
});

it("starts a small fabricator on an observed run, never on join or on each batch", () => {
  const { sound, starts, ctx } = graph();
  const tick = (state: "idle" | "working" | "batch-done") => {
    ctx.currentTime += 1;
    sound.update({
      scene: "deck",
      powered: true,
      speed: 0,
      thrust: 0,
      cruise: false,
      machines: [
        {
          id: "a",
          facility: "fabricator_sm",
          size: "sm",
          distance: 2,
          pan: 0,
          power: 1,
          state,
        },
      ],
    });
  };
  const count = (name: string) =>
    starts.filter((n) =>
      (n.buffer as { url?: string })?.url?.endsWith("/" + name + ".opus"),
    ).length;
  tick("working");
  expect(count("machine-start")).toBe(0);
  expect(count("fabricator_sm")).toBe(1);
  tick("idle");
  tick("working");
  tick("working");
  tick("batch-done");
  tick("working");
  expect(count("machine-start")).toBe(1);
  expect(count("batch-done")).toBe(1);
  sound.dispose();
});

it("joins a timed pad movement at its server phase and finishes on the visual edge", () => {
  const { sound, starts } = graph();
  sound.play("pad-down", 0.56, 0, 0, 1, {
    motion: { elapsed: 2, duration: 10 },
  });
  // Five seconds in this fake buffer, four takes, stretched to ten seconds.
  expect(starts.at(-1)?.playbackRate.value).toBe(0.125);
  expect(starts.at(-1)!.offset % 1.25).toBeCloseTo(0.25);
  expect(starts.at(-1)!.duration).toBeCloseTo(1);
  const count = starts.length;
  sound.play("pad-up", 0.56, 0, 0, 1, {
    motion: { elapsed: 10, duration: 10 },
  });
  expect(starts.length).toBe(count);
  sound.dispose();
});

it("uses the whole guarded storm bed, with no adjacent repeat of either thunder sprite", () => {
  const { sound, starts, ctx } = graph();
  const frame: SoundState = {
    scene: "helm",
    powered: false,
    thrust: 0,
    speed: 0,
    cruise: false,
  };
  const url = (n: (typeof starts)[number]) =>
    (n.buffer as unknown as { url?: string })?.url;
  sound.update(frame);
  expect(starts.some((n) => url(n)?.includes("storm-bed"))).toBe(false);
  const storm = {
    ...frame,
    loops: [{ kind: "storm-bed", distance: 0, pan: 0, level: 0.25 }],
  } as const;
  sound.update(storm);
  sound.update(storm);
  const running = starts.filter((n) => url(n) === shipUrl("storm-bed"));
  expect(running).toHaveLength(1);
  expect(running[0].loopStart).toBeCloseTo(0.1);
  expect(running[0].loopEnd).toBeCloseTo(24.1);
  for (const cue of ["thunder-near", "thunder-far"] as const) {
    let prior: number | undefined;
    for (let i = 0; i < 6; i++) {
      ctx.currentTime += 5;
      sound.play(cue, 0.45);
      const take = starts.at(-1)!;
      expect(url(take)).toBe(shipUrl(cue));
      expect(take.offset).not.toBe(prior);
      prior = take.offset;
      take.onended!();
    }
  }
  sound.update(frame);
  expect(running[0].stop).toHaveBeenCalledOnce();
  sound.dispose();
});

const helm: SoundState = {
  scene: "helm",
  powered: true,
  thrust: 0.4,
  speed: 300,
  cruise: false,
};
it("opens the approved furnace layers with distance and follows the beam through a silent pass", () => {
  const { sound, starts } = graph();
  const layers = () =>
    starts.filter((n) =>
      (n.buffer as unknown as { url?: string })?.url?.includes("/r009/"),
    );
  const approach = (near: number, sweep = 0, sort: "sun" | "pulsar" = "sun") =>
    sound.update({ ...helm, star: { id: "a", sort, near, sweep } });
  approach(0);
  expect(layers()).toHaveLength(0);
  approach(0.05);
  expect(layers()).toHaveLength(3);
  const [body, fire, flares] = layers();
  expect(body.loopEnd).toBeCloseTo(36.1);
  const level = (node: typeof body) =>
    node.outputs[0].gain.setTargetAtTime.mock.lastCall![0];
  expect(level(body)).toBeGreaterThan(level(fire));
  expect(level(fire)).toBeGreaterThan(level(flares));
  approach(1);
  expect(level(flares)).toBeCloseTo(0.87 * 0.6, 3);
  sound.update({
    ...helm,
    dialogue: true,
    star: { id: "a", sort: "sun", near: 1, sweep: 0 },
  });
  expect(level(flares)).toBeCloseTo(0.87 * 0.2, 3);
  expect(layers()).toHaveLength(3);
  approach(1, 0.53, "pulsar");
  const beam = layers().at(-1)!;
  expect(level(beam)).toBeCloseTo(0.53 * 2.28 * 0.6, 3);
  approach(1, 0, "pulsar");
  expect(level(beam)).toBe(0);
  expect(beam.stop).not.toHaveBeenCalled();
  approach(1, 0.25, "pulsar");
  expect(layers()).toHaveLength(4);
  expect(level(beam)).toBeCloseTo(0.25 * 2.28 * 0.6, 3);
  sound.update(helm);
  expect(beam.stop).toHaveBeenCalledOnce();
  sound.dispose();
});

it("restores the dry score and ambience on jumping out of a black hole", () => {
  const { sound, nodes, buses } = graph();
  const star = { id: "hole", sort: "black-hole" as const, near: 1, sweep: 0 };
  // Walk back through the pressure and blast filters to the first mix.
  let ambience = nodes.find((n) => n.outputs.includes(buses.ambience))!;
  for (;;) {
    const feeds = nodes.filter((n) => n.outputs.includes(ambience));
    if (feeds.length !== 1) break;
    ambience = feeds[0];
  }
  const paths = [buses.music, ambience].map((bus) =>
    nodes.filter((n) => n.outputs.includes(bus)).slice(0, 2),
  );
  for (const [dry, wet] of paths) {
    expect(dry.gain.value).toBe(1);
    expect(wet.gain.value).toBe(0);
  }
  sound.update({ ...helm, star });
  for (const [dry, wet] of paths) {
    expect(dry.gain.setTargetAtTime.mock.lastCall![0]).toBeCloseTo(0.43);
    expect(wet.gain.setTargetAtTime.mock.lastCall![0]).toBeCloseTo(0.245);
  }
  sound.update({ ...helm, star, jump: "travel" });
  for (const [dry, wet] of paths) {
    expect(dry.gain.setTargetAtTime.mock.lastCall![0]).toBe(1);
    expect(wet.gain.setTargetAtTime.mock.lastCall![0]).toBe(0);
  }
  sound.dispose();
});

it("warms before the ring, sounds once per private visit and never replays an expired cold warning", async () => {
  const { sound, starts, ctx } = graph();
  const cue = shipUrl("radiation-warning");
  const sources = (url: string) =>
    starts.filter(
      (n) => (n.buffer as unknown as { url?: string })?.url === url,
    );
  function crossing(harmMicros: bigint, inside: boolean, dose = 0) {
    ctx.currentTime += 1;
    sound.update({
      ...helm,
      radiation: { shipId: "ours", starId: "s", harmMicros, inside, dose },
    });
  }
  files.cold.add(cue);
  try {
    crossing(1n, false);
    expect(files.preload).toHaveBeenCalledWith(cue, false, "play");
    crossing(1n, true);
    sound.update(helm);
  } finally {
    files.cold.delete(cue);
  }
  await Promise.resolve();
  expect(sources(cue)).toHaveLength(0);
  crossing(2n, false);
  expect(sources(cue)).toHaveLength(0);
  crossing(2n, true, 0.1);
  expect(sources(cue)).toHaveLength(1);
  expect(sources(shipUrl("radiation-ticks"))).toHaveLength(1);
  expect(sources(shipUrl("radiation-shower"))).toHaveLength(0);
  crossing(2n, true, 0.9);
  expect(sources(shipUrl("radiation-shower"))).toHaveLength(1);
  crossing(2n, false);
  crossing(2n, true, 0.1);
  expect(sources(cue)).toHaveLength(1);
  crossing(3n, true);
  expect(sources(cue)).toHaveLength(2);
  sound.dispose();
});

it("crossfades a playing announcement between the room and the dry receiver", () => {
  const { sound, voices, buses } = graph();
  sound.play("step");
  sound.play("step", 1, 0, 0, 1, { who: "other" });
  sound.play("guide-alert");
  sound.play("click");
  const [boots, remote, comms, ui] = voices().map(
    (voice) => voice.outputs[0].outputs[0].outputs[0],
  );
  expect(new Set([boots, remote, comms, ui]).size).toBe(4);
  expect(ui).toBe(buses.ui);
  expect(boots.outputs[1]).toBe(remote.outputs[1]);
  const [room, receiver] = comms.outputs;
  expect(room.outputs[0]).toBe(remote);
  const high = receiver.outputs[0],
    speaker = high.outputs[0].outputs[0];
  expect(high.frequency.value).toBe(230);
  expect(speaker.frequency.value).toBe(3700);
  expect(speaker.outputs).toEqual([buses.effects]);
  sound.update(helm);
  expect(room.gain.value).toBe(1);
  expect(receiver.gain.value).toBe(0);
  sound.update({ ...helm, helmetSealed: true });
  expect(room.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.2);
  expect(receiver.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
    1,
    0.2,
  );
  sound.update({ ...helm, helmetSealed: false });
  expect(room.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 0.2);
  expect(receiver.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
    0,
    0.2,
  );
  expect(voices()).toHaveLength(4);
  sound.dispose();
});

it("requires a sealed visor for speech without air and keeps nearby speakers on disclosed paths", () => {
  const { sound, voices } = graph();
  sound.update({ ...helm, scene: "eva" });
  sound.play("departure");
  sound.update({ ...helm, pressureKpa: 0, helmetSealed: false });
  sound.play("air-loss");
  expect(voices()).toHaveLength(0);
  sound.update({ ...helm, pressureKpa: 0, helmetSealed: true });
  sound.play("guide-alert", 1, 0.4, 0, 1, {
    who: "hidden",
    muffle: 1,
    speechMetres: 4,
  });
  expect(voices()).toHaveLength(0);
  sound.play("guide-alert", 1, 0.4, 0, 1, { who: "near", speechMetres: 8 });
  const level = voices()[0].outputs[0],
    pan = level.outputs[0];
  expect(level.gain.value).toBe(0.5);
  expect(pan.pan.value).toBe(0.4);
  const [room, receiver] = pan.outputs[0].outputs;
  sound.play("air-loss");
  const warning = voices()[1].outputs[0].outputs[0].outputs[0];
  expect(warning.outputs[0]).toBe(room);
  expect(warning.outputs[1].outputs[0]).toBe(receiver);
  sound.update({ ...helm, pressureKpa: 0, helmetSealed: false });
  expect(room.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.2);
  expect(receiver.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(
    0,
    0.2,
  );
  sound.dispose();
});

it("follows compartment pressure, preserves boots and clears vacuum on exit", () => {
  const { sound, voices, ctx } = graph();
  sound.update(helm);
  sound.play("seat");
  const tone =
    voices()[0].outputs[0].outputs[0].outputs[0].outputs[0].outputs[0]
      .frequency;
  const cutoff = () => tone.setTargetAtTime.mock.lastCall![0];
  const full = cutoff();
  sound.update({ ...helm, pressureKpa: 50 });
  expect(cutoff()).toBeLessThan(full);
  expect(cutoff()).toBeGreaterThan(400);
  sound.update({ ...helm, pressureKpa: 0, helmetSealed: true });
  expect(cutoff()).toBe(400);
  sound.play("step", 1, 0, 0, 1, { who: "remote" });
  sound.play("door-open");
  sound.weapon(
    { kind: "shot", profile: "ballistic.pistol", characterId: "other" },
    { distance: 1, own: false, pan: 0 },
  );
  expect(voices()).toHaveLength(1);
  sound.play("magboot");
  expect(voices()).toHaveLength(2);
  ctx.currentTime++;
  sound.update({ ...helm, scene: "menu" });
  expect(cutoff()).toBe(full);
  sound.update(helm);
  sound.play("door-open");
  expect(voices()).toHaveLength(3);
  sound.dispose();
});

it("runs one capped blast recovery, keeps the switch independent and clears it on exit", () => {
  const { sound, ctx, voices, targets } = graph();
  const ring = () =>
    voices().filter((v) =>
      (v.buffer as unknown as { url: string }).url.endsWith("/ringing.opus"),
    );
  const hit = (distance = 0, muffle = 0) =>
    sound.weapon(
      { kind: "blast", characterId: "other", profile: "ballistic.launcher" },
      { pan: 0, distance, muffle, own: false },
    );
  sound.update(helm);
  hit(24);
  expect(ring()).toHaveLength(0);
  hit();
  expect(ring()).toHaveLength(1);
  expect(ring()[0].outputs[0].gain.value).toBeCloseTo(0.022, 4);
  expect(targets).toHaveBeenCalledWith(10 ** (-15 / 20), 0.16, 0.04);
  ctx.currentTime = 0.2;
  hit();
  expect(ring()).toHaveLength(1);
  sound.setRinging(false);
  expect(ring()[0].stop).toHaveBeenCalled();
  sound.clearRounds();
  targets.mockClear();
  hit(2, 0.5);
  expect(ring()).toHaveLength(1);
  expect(
    targets.mock.calls.some(([v, , time]) => time === 0.04 && v > 0.2 && v < 1),
  ).toBe(true);
  sound.setRinging(true);
  sound.update({ ...helm, scene: "eva" });
  hit();
  expect(ring()).toHaveLength(1);
  sound.update({ ...helm, hullContact: true, pressureKpa: 0 });
  hit();
  expect(ring()).toHaveLength(2);
  sound.update({ ...helm, dead: true });
  expect(ring()[1].stop).toHaveBeenCalled();
  sound.dispose();
});

it("holds the r014 one-shots and restores the earlier hull hit", () => {
  const { sound, voices } = graph();
  for (const cue of all) if (soundscapeSounds.has(cue)) sound.play(cue);
  expect(
    voices().map((n) => (n.buffer as unknown as { url: string })?.url),
  ).toEqual([shipUrl("hull-hit")]);
  sound.dispose();
});

it("keeps the old cue until both material recordings are ready, with no late doubling", async () => {
  const { sound, ctx, voices } = graph();
  const from = {
    contact: { object: "rubber", surface: "glass", kg: 5, speedMps: 1 },
  };
  const names = () =>
    voices().map((n) =>
      (n.buffer as unknown as { url: string }).url.split("/").pop(),
    );
  sound.play("step", 1, 0, 0, 1, from);
  expect(names()).toEqual(["step.opus"]);
  await sound.enableMaterialSounds();
  const missing = "/audio/contacts/r001/glass.opus";
  files.cold.add(missing);
  try {
    ctx.currentTime++;
    sound.play("step", 1, 0, 0, 1, from);
    expect(files.preload).toHaveBeenCalledWith(missing, false, "play");
  } finally {
    files.cold.delete(missing);
  }
  await Promise.resolve();
  ctx.currentTime++;
  sound.play("step", 1, 0, 0, 1, {
    contact: { ...from.contact, surface: "unknown" },
  });
  expect(names()).toEqual(["step.opus", "step.opus", "step.opus"]);
  // With only one voice left, the pair must fall back as a unit.
  ctx.currentTime++;
  sound.play("step", 1, 0, 0, 1, from);
  expect(names().at(-1)).toBe("step.opus");
  for (const voice of voices()) voice.onended?.();
  ctx.currentTime++;
  sound.play("step", 1, 0, 0, 1, from);
  expect(names().slice(-2)).toEqual(["boot.opus", "glass.opus"]);
  expect(voices().at(-1)?.offset).toBeLessThan(2.5);
  sound.dispose();
});

it("picks distinct hard answers for heavy drops, suppresses airborne layers in vacuum and keeps the suit contact", async () => {
  const { sound, ctx, voices } = graph();
  await sound.enableMaterialSounds();
  const contact = {
    object: "steel",
    surface: "deckplate",
    kg: 35,
    speedMps: 4,
    wet: true,
  };
  const last = () => voices().slice(-3);
  const names = () =>
    last().map((n) =>
      (n.buffer as unknown as { url: string }).url.split("/").pop(),
    );
  let prior: number[] = [];
  for (let i = 0; i < 8; i++) {
    ctx.currentTime++;
    sound.play("crate-set", 1, 0, 0, 1, { contact });
    expect(names()).toEqual(["crate.opus", "plate.opus", "splash.opus"]);
    expect(last()[1].offset).toBeGreaterThanOrEqual(2.5);
    last().forEach((v, j) => {
      expect(v.offset).not.toBe(prior[j]);
      expect(
        Math.abs(12 * Math.log2(v.playbackRate.value)),
      ).toBeLessThanOrEqual(3.000001);
      v.onended?.();
    });
    prior = last().map((v) => v.offset);
  }
  sound.update({
    scene: "eva",
    powered: false,
    thrust: 0,
    speed: 0,
    cruise: false,
    hullContact: true,
  });
  sound.play("magboot", 0.7, 0, 0, 1, { contact });
  expect(names()).toEqual(["clamp.opus", "plate.opus", "release.opus"]);
  expect(last()[2].when).toBeGreaterThan(last()[0].when);
  for (const v of last()) expect(v.outputs[0].frequency.value).toBe(400);
  sound.dispose();
});

it("layers ballistic and energy strikes on the disclosed material", async () => {
  const { sound, voices } = graph();
  await sound.enableMaterialSounds();
  const hit = {
    kind: "impact",
    surface: "metal",
    material: "crate",
    characterId: "listener",
    profile: "ballistic.pistol",
  } as const;
  sound.weapon(hit);
  sound.weapon({ ...hit, profile: "laser.pistol" });
  sound.weapon({ ...hit, material: "machine" });
  expect(
    voices().map((n) =>
      (n.buffer as unknown as { url: string }).url.split("/").pop(),
    ),
  ).toEqual([
    "bullet.opus",
    "panel.opus",
    "energy.opus",
    "panel.opus",
    "bullet.opus",
    "casting.opus",
  ]);
  sound.dispose();
});

it("covers every authored surface with both strengths and fits the phone cache", async () => {
  const { SURFACE_MATERIALS } =
    await import("@sidereal/content/surface-materials");
  const { materialSounds } = await import("./material-sound");
  const manifest: Record<
    string,
    { count: number; frames: number; channels: number }
  > = JSON.parse(
    readFileSync(
      new URL(
        "../../../apps/client/public/audio/contacts/r001/bank.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const { ctx, sound } = graph();
  const bank = materialSounds(ctx as unknown as BaseAudioContext, () => 0);
  for (const m of SURFACE_MATERIALS) {
    const hit = { object: "steel", surface: m.id, kg: 1, speedMps: 1 };
    for (const speedMps of [1, 12]) {
      const layers = bank.ship("step", { ...hit, speedMps }, 1, false, 2)!;
      const reply = layers[1];
      expect((reply.buffer as unknown as { url: string }).url).toBe(
        "/audio/contacts/r001/" + m.sound + ".opus",
      );
      expect(reply.count).toBe(manifest[m.sound].count);
      expect(reply.index >= reply.count / 2).toBe(speedMps === 12);
    }
    expect(
      bank.weapon(
        {
          kind: "impact",
          profile: "ballistic.pistol",
          characterId: "other",
          surface: "metal",
          surfaceId: m.id,
        },
        2,
        false,
      ),
    ).toHaveLength(2);
    expect(bank.ship("step", hit, 1, false, 1)).toBeUndefined();
  }
  const bytes = Object.values(manifest).reduce(
    (sum, file) => sum + file.count * file.channels * file.frames * 4,
    0,
  );
  expect(bytes / 2).toBeLessThan(6000000);
  sound.dispose();
});

it("reserves entry for the scene, then loads the occupied floor first and stops in the menu", async () => {
  vi.useFakeTimers();
  const { sound } = graph();
  const asked = () =>
    files.preload.mock.calls
      .map(([url]) => url)
      .filter((u) => u.includes("/contacts/"));
  files.preload.mockClear();
  const state = {
    powered: true,
    speed: 0,
    cruise: false,
    thrust: 0,
    contactFloor: "carpet",
  };
  try {
    sound.update({ ...state, scene: "menu" });
    await vi.advanceTimersByTimeAsync(2000);
    sound.update({ ...state, scene: "deck" });
    await vi.advanceTimersByTimeAsync(1400);
    expect(asked()).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    await vi.dynamicImportSettled();
    expect(asked()[0]).toMatch(/carpet\.opus$/);
    const initial = asked().length;
    await vi.advanceTimersByTimeAsync(181);
    expect(asked()).toHaveLength(initial + 1);
    sound.update({ ...state, scene: "menu" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(asked()).toHaveLength(initial + 1);
  } finally {
    sound.dispose();
    vi.useRealTimers();
  }
});
