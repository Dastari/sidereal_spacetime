import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  createWeaponSound,
  weaponUrl,
  WEAPON_CACHE_BYTES,
  WEAPON_VOICES,
  type WeaponCue,
} from "./weapon-sound";
import {
  damages,
  families,
  surfaces,
  weaponParts,
  weaponProfileOf,
  weaponSoundProfile,
  soundProfile,
  splitProfile,
} from "./weapon-sound-profiles";
import { sampleBank } from "./sample-bank";

const ids = damages.flatMap((d) => families.map((f) => d + "." + f));
it("matches the animated legends to their base mechanisms and handles unregistered items", () => {
  expect(weaponProfileOf("legend-house-edge")).toBe("legend.house-edge");
  expect(splitProfile("legend.double-feature")).toEqual({
    damage: "laser",
    family: "smg",
  });
  expect(weaponSoundProfile("legend.house-edge").key).toBe("legend.house-edge");
  expect(weaponSoundProfile("legend.not-made").key).toBe(
    "ballistic.assault-rifle",
  );
});
it("gives suppressed ballistic weapons their own shot and keeps the rest of the weapon", () => {
  const id = weaponProfileOf("ballistic.carbine.quiet");
  expect(id).toBe("ballistic.carbine.quiet");
  expect(weaponSoundProfile(id)).toMatchObject({
    key: "quiet.rifle",
    damage: "ballistic",
    family: "carbine",
  });
  // The property decides, never the name.
  expect(soundProfile({ profile: "ballistic.pistol", suppressed: true })).toBe(
    "ballistic.pistol.quiet",
  );
  expect(weaponProfileOf("suppressed-pistol")).toBe("ballistic.pistol");
  expect(weaponSoundProfile("ballistic.sniper-rifle.quiet").key).toBe(
    "quiet.heavy",
  );
  expect(weaponSoundProfile("ballistic.heavy-gun.quiet")).toMatchObject({
    key: "quiet.heavy",
    family: "heavy-gun",
    weight: weaponSoundProfile("ballistic.heavy-gun").weight,
  });
  expect(weaponSoundProfile("laser.pistol.quiet").key).toBe("laser.pistol");
});
it("pins a complete five-take catalogue with room returns and a fallback within budget", () => {
  const dir = new URL("../../../apps/client/public/", import.meta.url);
  type Pin = { bytes: number; sha256: string };
  const rows: Record<string, { count: number; opus: Pin; mp3: Pin }> =
    Object.assign(
      {},
      ...["r002", "r003"].map((rev) =>
        JSON.parse(
          readFileSync(new URL(`audio/weapons/${rev}/bank.json`, dir), "utf8"),
        ),
      ),
    );
  const shots = [
    ...ids,
    "legend.house-edge",
    "legend.double-feature",
    "grenade",
    "baton",
    "stun",
    "quiet.light",
    "quiet.rifle",
    "quiet.heavy",
  ];
  const sounds = [...shots, "spin", "spin-down"];
  sounds.push("cylinder.out", "cylinder.in", "cylinder.ready");
  for (const d of damages) {
    sounds.push(
      "blast." + d,
      "pass." + d,
      ...surfaces.map((s) => "impact." + d + "." + s),
      ...weaponParts
        .filter((s) => !s.startsWith("spin"))
        .map((s) => "part." + d + "." + s),
    );
  }
  for (const id of sounds) expect(rows[id]?.count, id).toBe(5);
  for (const id of shots) expect(rows[id + ".room"]?.count, id).toBe(2);
  for (const ext of ["opus", "mp3"] as const) {
    let bytes = 0;
    for (const [id, row] of Object.entries(rows)) {
      const data = readFileSync(
        new URL(
          weaponUrl(id)
            .slice(1)
            .replace(".opus", "." + ext),
          dir,
        ),
      );
      bytes += data.length;
      expect(data.length, id).toBe(row[ext].bytes);
      expect(createHash("sha256").update(data).digest("hex"), id).toBe(
        row[ext].sha256,
      );
    }
    expect(bytes).toBeLessThanOrEqual(7_000_000);
  }
});
function engine(cold = false) {
  const sources: Node[] = [];
  const nodes: Node[] = [];
  const param = () => ({
    value: 1,
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  });
  class Node {
    gain = param();
    pan = param();
    frequency = param();
    Q = param();
    playbackRate = param();
    threshold = param();
    knee = param();
    ratio = param();
    attack = param();
    release = param();
    type = "";
    buffer?: { numberOfChannels: number; sampleRate: number; length: number };
    curve?: Float32Array;
    onended?: () => void;
    outputs: Node[] = [];
    when = 0;
    stop = vi.fn();
    disconnect = vi.fn();
    connect(out: Node) {
      this.outputs.push(out);
      return out;
    }
    offset = 0;
    start(when: number, offset: number) {
      this.offset = offset;
      this.when = when;
      sources.push(this);
    }
  }
  const node = () => {
    const n = new Node();
    nodes.push(n);
    return n;
  };
  const createBuffer = vi.fn(
    (channels: number, length: number, sampleRate: number) => {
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
    },
  );
  const ctx = {
    currentTime: 0,
    createBuffer,
    createGain: node,
    createBufferSource: node,
    createStereoPanner: node,
    createBiquadFilter: node,
    createDynamicsCompressor: node,
    createWaveShaper: node,
  };
  const loaded = new Map<string, AudioBuffer>();
  const waiting: (() => void)[] = [];
  function load(key: string) {
    const b = {
      duration: key.includes(".room.") ? 2.4 : 2.65,
      numberOfChannels: key.includes(".room.") ? 2 : 1,
    } as AudioBuffer;
    loaded.set(key, b);
    return b;
  }
  const bank: ReturnType<typeof sampleBank> = {
    small: false,
    stored: () => false,
    hold: () => () => undefined,
    preload: vi.fn((key: string) => {
      if (!cold) {
        if (!loaded.has(key)) load(key);
        return Promise.resolve();
      }
      return new Promise<void>((resolve) =>
        waiting.push(() => {
          load(key);
          resolve();
        }),
      );
    }),
    get: (key: string) => loaded.get(key) ?? (cold ? undefined : load(key)),
    stats: () => ({ waiting: waiting.length, bytes: 0, sounds: loaded.size }),
  };
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out = node();
  const sound = createWeaponSound(
    ctx as unknown as BaseAudioContext,
    out as unknown as AudioNode,
    random,
    bank,
  );
  const idle = () => {
    while (waiting.length) waiting.shift()!();
  };
  const dry = () => sources.filter((s) => s.buffer!.numberOfChannels === 1);
  const tails = () => sources.filter((s) => s.buffer!.numberOfChannels === 2);
  return {
    ctx,
    sound,
    sources,
    nodes,
    idle,
    waiting,
    bank,
    dry,
    tails,
    createBuffer,
  };
}
const shot = (profile: string, characterId = "me"): WeaponCue => ({
  kind: "shot",
  profile,
  characterId,
});
const far = (distance: number, pan = 0) => ({ own: false, distance, pan });

describe("weapon sound player", () => {
  it("never repeats a take straight away and shifts pitch and level each time", () => {
    const { sound, ctx, dry } = engine();
    for (let i = 0; i < 40; i++) {
      ctx.currentTime += 0.08;
      sound.play(shot("ballistic.smg"));
    }
    const heard = dry().map((s) => s.offset);
    expect(heard).toHaveLength(40);
    expect(new Set(heard).size).toBe(weaponSoundProfile("ballistic.smg").takes);
    heard.forEach((b, i) => {
      if (i) expect(b).not.toBe(heard[i - 1]);
      if (i > 1) expect(b).not.toBe(heard[i - 2]);
    });
    expect(new Set(dry().map((s) => s.playbackRate.value)).size).toBe(40);
    // Uneven by up to 4 ms, so 12 rounds a second never settle into a pitch.
    const gaps = dry().map((s, i) => s.when - 0.08 * (i + 1));
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(0.002);
    expect(Math.max(...gaps)).toBeLessThan(0.0041);
  });

  it("holds the voice limit, and your own shots take a voice from the least important", () => {
    const { sound, sources, idle, ctx } = engine();
    sound.warm("ballistic.heavy-gun");
    idle();
    for (let round = 0; round < 6; round++)
      for (let i = 0; i < 12; i++)
        sound.play(shot("ballistic.heavy-gun", "crew" + i), far(4 + i * 2));
    expect(sound.stats().voices).toBeLessThanOrEqual(WEAPON_VOICES);
    const before = sources.length;
    sound.play(shot("ballistic.heavy-gun"));
    // Dry shot and tail both sound at once, at full level.
    expect(sources.length).toBe(before + 2);
    expect(sources[before].outputs[0].gain.value).toBeGreaterThan(0.8);
    expect(sound.stats().voices).toBeLessThanOrEqual(WEAPON_VOICES);
    // A distant case on the floor is not worth taking anything for.
    sound.play(
      {
        kind: "part",
        part: "casing",
        profile: "ballistic.smg",
        characterId: "crew1",
      },
      far(9),
    );
    expect(sources.length).toBe(before + 2);
    for (const s of sources) s.onended!();
    expect(sound.stats().voices).toBe(0);
    ctx.currentTime = 5;
  });

  it("rings only the end of a burst and keeps the reload clear of a new shot", () => {
    const { sound, tails, idle, ctx, dry } = engine();
    sound.warm("ballistic.carbine");
    idle();
    for (let i = 0; i < 6; i++) {
      ctx.currentTime += 0.1;
      sound.play(shot("ballistic.carbine"));
    }
    expect(tails()).toHaveLength(6);
    const open = tails().filter((t) => !t.stop.mock.calls.length);
    expect(open).toEqual([tails().at(-1)]);
    const part = (p: "out" | "ready", delay: number) =>
      sound.play({
        kind: "part",
        part: p,
        profile: "ballistic.carbine",
        characterId: "me",
        delay,
      });
    part("out", 0);
    part("ready", 1.3);
    const step = dry().at(-1)!;
    expect(step.when).toBeCloseTo(ctx.currentTime + 1.3);
    sound.cancel("someone-else");
    expect(step.stop).not.toHaveBeenCalled();
    sound.cancel("me");
    expect(step.stop).toHaveBeenCalledOnce();
  });

  it("makes distant shots duller and quieter with more room, delayed and placed left or right", () => {
    const { sound, idle, dry, tails } = engine();
    sound.warm("ballistic.assault-rifle");
    idle();
    sound.play(shot("ballistic.assault-rifle", "a"), far(3, -0.5));
    sound.play(shot("ballistic.assault-rifle", "b"), far(28, 0.5));
    const parts = (s: { outputs: unknown[] }) => {
      const filter = s.outputs[0] as {
        frequency: { value: number };
        outputs: unknown[];
      };
      const volume = filter.outputs[0] as {
        gain: { value: number };
        outputs: { pan: { value: number } }[];
      };
      return {
        cutoff: filter.frequency.value,
        level: volume.gain.value,
        pan: volume.outputs[0].pan.value,
      };
    };
    const [near, distant] = dry().map(parts);
    const [nearTail, distantTail] = tails().map(parts);
    expect(distant.cutoff).toBeLessThan(near.cutoff / 2);
    expect(distant.level).toBeLessThan(near.level / 2);
    expect(distantTail.level / distant.level).toBeGreaterThan(
      (2 * nearTail.level) / near.level,
    );
    expect(dry()[1].when).toBeGreaterThan(dry()[0].when + 0.03);
    expect([near.pan, distant.pan]).toEqual([-0.5, 0.5]);
  });

  it("eases a long burst of your own back, and restores it after a pause", () => {
    const { sound, ctx, dry } = engine();
    const level = () =>
      dry()
        .slice(-8)
        .reduce((sum, s) => {
          const next = s.outputs[0];
          return sum + (next.type ? next.outputs[0] : next).gain.value;
        }, 0) / 8;
    const burst = (n: number) => {
      for (let i = 0; i < n; i++) {
        ctx.currentTime += 0.06;
        sound.play(shot("ballistic.heavy-gun"));
      }
    };
    burst(8);
    const fresh = level();
    burst(40);
    const settled = level();
    expect(settled).toBeLessThan(fresh * 0.93);
    expect(settled).toBeGreaterThan(fresh * 0.7);
    ctx.currentTime += 6;
    burst(8);
    expect(level()).toBeCloseTo(fresh, 1);
  });

  it("carries your own shots through the suit in vacuum and lets no others cross it", () => {
    const { sound, sources, tails, idle } = engine();
    sound.space("vacuum");
    sound.warm("ballistic.pistol");
    idle();
    sound.play(shot("ballistic.pistol"));
    expect(sources).toHaveLength(1);
    sound.play(shot("ballistic.pistol", "other"), far(40));
    sound.play({ ...shot("laser.smg", "other"), kind: "pass" }, far(1));
    expect(sources).toHaveLength(1);
    expect(tails()).toHaveLength(0);
  });

  it("warms each bank before playback without synchronous synthesis", () => {
    const { sound, bank, createBuffer } = engine();
    for (const id of ids) {
      sound.warm(id);
      expect(bank.preload).toHaveBeenCalledWith(
        "/audio/weapons/r002/" + id + ".opus",
      );
      expect(bank.preload).toHaveBeenCalledWith(
        "/audio/weapons/r002/" + id + ".room.opus",
      );
    }
    expect(createBuffer).not.toHaveBeenCalled();
    expect(sound.stats().bytes).toBeLessThanOrEqual(WEAPON_CACHE_BYTES);
  });
  it("discards a cancelled or stale request during asynchronous decode", async () => {
    const { sound, ctx, idle, sources } = engine(true);
    sound.play(shot("laser.smg"));
    sound.cancel("me");
    sound.play(shot("plasma.pistol", "other"));
    ctx.currentTime = 1;
    idle();
    await Promise.resolve();
    expect(sources).toHaveLength(0);
    sound.play(shot("laser.smg"));
    expect(sources).toHaveLength(2);
  });
  it("plays a one second rotary start, then cancels the motor", () => {
    const { sound, sources, bank } = engine();
    sound.warm("ballistic.heavy-gun");
    sound.play({
      kind: "part",
      part: "charge",
      seconds: 1,
      profile: "ballistic.heavy-gun",
      characterId: "me",
    });
    expect(sources[0].buffer).toBe(bank.get("/audio/weapons/r002/spin.opus"));
    expect(sources[0].playbackRate.value).toBe(1);
    sound.cancel("me");
    expect(sources[0].stop).toHaveBeenCalledOnce();
  });

  it("stops and releases everything on disposal, and stays silent after it", () => {
    const { sound, sources, nodes, waiting } = engine();
    sound.warm("plasma.launcher");
    sound.play(shot("plasma.launcher"));
    sound.play({
      kind: "part",
      part: "charge",
      profile: "plasma.launcher",
      characterId: "me",
      seconds: 0.8,
    });
    const count = sources.length;
    expect(count).toBe(3);
    sound.dispose();
    sound.dispose();
    for (const s of sources) expect(s.stop).toHaveBeenCalledOnce();
    for (const n of nodes.slice(1)) expect(n.disconnect).toHaveBeenCalled();
    expect(sound.stats()).toMatchObject({
      voices: 0,

      bytes: 0,
      waiting: 0,
    });
    for (const work of waiting) work();
    sound.play(shot("laser.pistol"));
    sound.warm("laser.pistol");
    sound.duck(0.2, 1);
    expect(sources).toHaveLength(count);
  });
});
