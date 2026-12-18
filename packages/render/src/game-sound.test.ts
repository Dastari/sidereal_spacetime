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
    return { value: 1, setTargetAtTime: targets };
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
    start() {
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
describe("game soundscape", () => {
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
