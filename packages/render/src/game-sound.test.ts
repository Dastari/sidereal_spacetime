import { describe, expect, it, vi } from "vitest";
import { createSoundscape, type SoundState } from "./game-sound";
import { effects, renderEffect, type SoundCue } from "./game-sound-effects";

function mono(_channels: number, frames: number, sampleRate: number) {
  const samples = new Float32Array(frames);
  return { sampleRate, getChannelData: () => samples };
}

function graph() {
  const starts: NodeStub[] = [];
  const nodes: NodeStub[] = [];
  const targets = vi.fn();
  function param() {
    return { value: 1, setTargetAtTime: vi.fn(targets) };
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
    loop = false;
    buffer?: AudioBuffer;
    onended?: () => void;
    outputs: NodeStub[] = [];
    setPeriodicWave = vi.fn();
    disconnect = vi.fn();
    stop = vi.fn();
    when = 0;
    start(when = 0) {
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
  };
  const buses = {
    music: node(),
    ambience: node(),
    effects: node(),
    ui: node(),
  };
  const sound = createSoundscape(
    ctx as unknown as BaseAudioContext,
    buses as unknown as Parameters<typeof createSoundscape>[1],
  );
  const voices = () => starts.filter((n) => n.buffer && !n.loop);
  return { ctx, buses, starts, nodes, targets, sound, voices };
}
const all = Object.keys(effects) as SoundCue[];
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
  it("renders finite, distinct one-shots with silent endpoints and transient headroom", () => {
    const ctx = { createBuffer: mono } as unknown as BaseAudioContext;
    const distinct = new Set<string>();
    for (const cue of all) {
      const buf = renderEffect(ctx, cue);
      const samples = buf.getChannelData(0);
      expect(samples[0]).toBe(0);
      expect(samples.at(-1)).toBe(0);
      let peak = 0;
      for (const s of samples) peak = Math.max(peak, Math.abs(s));
      expect(peak, cue).toBeGreaterThan(0.01);
      expect(peak, cue).toBeLessThan(0.5);
      distinct.add([samples.length, peak].join(":"));
    }
    expect(distinct.size).toBe(all.length);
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
    sound.play("rifle", 1, -0.5);
    const weapon = voices()[1];
    const emitter = weapon.outputs[0].outputs[0];
    expect(emitter.outputs[0].outputs).toContain(buses.effects);
    expect(emitter.pan.value).toBe(-0.5);
    ctx.currentTime += 0.2;
    sound.play("rifle");
    expect(voices()[2].buffer).toBe(weapon.buffer);
    weapon.onended!();
    expect(weapon.disconnect).toHaveBeenCalledOnce();
    expect(emitter.disconnect).toHaveBeenCalledOnce();
  });

  it("caps simultaneous effects and reserves space for warnings and UI", () => {
    const { sound, voices, ctx } = graph();
    for (const cue of [...all].slice(6)) sound.play(cue);
    expect(voices().length).toBeLessThanOrEqual(18);
    for (const cue of all.slice(0, 6)) sound.play(cue);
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
