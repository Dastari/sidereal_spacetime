import type { Player, SongSource } from "soundplan";
import type { SoundState } from "./game-sound";
import catalogue from "./music-catalogue.json";
import { createFallback } from "./music-fallback";

const title = "06-theme-finale-v02b";
const stations = ["25-station-synth-v01", "25-station-synth-a2-v01"];
const flight = "26-flight-synth-v01";
const cabins = ["21-station-quiet-v02", "25-cabin-a3-v01"];
const combat = "19-riff-combat-v01";
const quantum = "22-quantum-v02";
const dark = ["24-dark-bass-v03b", "24-dark-pulse-v05"];
const field = ["23-uneasy-v01", "23-detuned-violin-v01", "23-close-v01"];
const byId = new Map(catalogue.map((row) => [row.id, row]));
export function listMusic() {
  return catalogue.map(
    ({ id, title, tag, seconds, bytes, format, tracker }) => ({
      id,
      title,
      tag,
      seconds,
      bytes: bytes + (tracker?.enabled ? tracker.bytes : 0),
      format: tracker?.enabled ? "tracker" : format,
    }),
  );
}
type State = Pick<SoundState, "scene" | "musicZone" | "jump">;
type Transport = Pick<
  Player,
  | "load"
  | "play"
  | "duck"
  | "addLayer"
  | "setState"
  | "transitionTo"
  | "dispose"
>;
type Active = {
  id: string;
  player: Transport;
  adaptive: boolean;
  attached: number;
  loop?: NonNullable<SongSource["sections"]>[number];
  layer?: "loading" | "ready";
};

function resolve(file: string) {
  if (!/^[a-f0-9]{64}\.opus$/.test(file)) throw Error("Invalid music file");
  return "/music/" + file;
}
async function musicBytes(file: string, cancel?: AbortSignal) {
  if (!/^[a-f0-9]{64}\.(opus|song\.json|tracker\.json)$/.test(file))
    throw Error("Invalid music asset");
  const timeout = AbortSignal.timeout(20000);
  const response = await fetch("/music/" + file, {
    signal: cancel ? AbortSignal.any([cancel, timeout]) : timeout,
  });
  if (!response.ok) throw Error("Missing music asset");
  const data = await response.arrayBuffer();
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
    if (
      Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") !==
      file.slice(0, 64)
    )
      throw Error("Music checksum");
  }
  return data;
}
async function readScore(id: string, layers = false): Promise<SongSource> {
  const row = byId.get(id);
  const file = layers ? row?.layers : row?.score;
  if (!file || !/^[a-f0-9]{64}\.song\.json$/.test(file))
    throw Error("Unknown music");
  const data = await musicBytes(file);
  const score: SongSource = JSON.parse(new TextDecoder().decode(data));
  if (score.name !== id || !score.recording?.[0]?.clips.length)
    throw Error("Empty music");
  return score;
}
async function createPlayer(
  ctx: BaseAudioContext,
  output: AudioNode,
  id: string,
): Promise<Transport> {
  const { Player, PCM_BUDGET } = await import("soundplan");
  const row = byId.get(id);
  const budget = PCM_BUDGET * Math.max(1, ctx.sampleRate / 48000);
  if (row?.tracker?.enabled) {
    try {
      const { TrackerPlayer } = await import("./music-tracker");
      return new TrackerPlayer(
        ctx,
        output,
        resolve,
        budget,
        row.tracker.file,
        row.gainDb,
        musicBytes,
      );
    } catch {
      // The optional chunk can be missing while a deployment changes.
    }
  }
  return new Player(ctx, output, resolve, budget);
}

/** Only the current performance, one incoming load and an optional combat layer.
 * Keep playing through slow fetches. Use the existing bed until the first success. */
export function createBeds(
  ctx: BaseAudioContext,
  music: AudioNode,
  factory = createPlayer,
  read = readScore,
) {
  const initial = ctx.createGain();
  initial.connect(music);
  let fallback: ReturnType<typeof createFallback> | undefined = createFallback(
    ctx,
    initial,
  );
  let state: State = { scene: "menu" };
  let auto = title,
    override: string | undefined;
  let enabled = true,
    closed = false;
  let stationVisits = 0,
    cabinVisits = 0,
    darkVisits = 0,
    fieldVisits = 0;
  let current: Active | undefined,
    pending: Transport | undefined,
    retiring: Transport | undefined;
  let requested: string | undefined,
    generation = 0;
  let fadeEnd = 0,
    combatEnd = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function tick() {
    clearTimeout(timer);
    const now = ctx.currentTime;
    if (combatEnd && now >= combatEnd) {
      combatEnd = 0;
      if (current?.layer === "ready") current.player.setState("calm");
    }
    if (fadeEnd && now >= fadeEnd) {
      fadeEnd = 0;
      retiring?.dispose();
      retiring = undefined;
      fallback?.dispose();
      fallback = undefined;
      initial.disconnect();
      choose();
    }
    const next = Math.min(fadeEnd || Infinity, combatEnd || Infinity);
    if (Number.isFinite(next))
      timer = setTimeout(tick, Math.max(100, (next - now) * 1000));
  }
  async function engage(active: Active) {
    if (
      !active.adaptive ||
      active.layer === "loading" ||
      override ||
      ctx.currentTime >= combatEnd
    )
      return;
    if (!active.layer) {
      active.layer = "loading";
      try {
        const score = await read(combat, true);
        const layers = score.recording!;
        // Keep both stems silent until the pair is complete. If a fetch fails,
        // retry from the first missing layer on the next disclosed combat event.
        if (layers.length !== 2) throw Error("Missing combat layers");
        while (active.attached < layers.length) {
          if (current !== active || closed) return;
          if (!(await active.player.addLayer(layers[active.attached]!))) {
            active.layer = undefined;
            return;
          }
          active.attached++;
        }
        // These release targets exist only once the two optional layers have
        // joined the playing section. Use the timing of the approved demo.
        if (active.loop?.transition)
          active.loop.transition.release = {
            Percussion: { delayBeats: 0, fadeBeats: 4 },
            Guitar: { delayBeats: 2, fadeBeats: 6 },
          };
        active.layer = "ready";
      } catch {
        active.layer = undefined;
        return;
      }
    }
    if (
      current === active &&
      !closed &&
      !override &&
      ctx.currentTime < combatEnd
    )
      active.player.setState("combat");
  }
  async function prepare(id: string, token: number) {
    let next: Transport | undefined;
    try {
      const score = await read(id);
      if (token !== generation) return;
      next = await factory(ctx, music, id);
      if (token !== generation) {
        next.dispose();
        return;
      }
      pending = next;
      const adaptive = [
        ...stations,
        flight,
        ...cabins,
        "21-station-v01",
      ].includes(id);
      const loop = score.sections?.find((part) => part.repeat);
      if (adaptive) {
        // Leave the underlying performance running during a fight. Its phrasing
        // and the combat layers share the same 20 bars, including on return.
        Object.assign(score.recording![0]!, { ceiling: 0.35, fadeBeats: 3 });
        if (loop) loop.transition = { leadBeats: 2, holdSeconds: 3 };
      }
      await next.load(score);
      if (token !== generation) return;
      const from =
        id === quantum && !override && state.jump === "travel" ? 16.8 : 0;
      const options = { repeat: true, intensity: 0, from };
      if (current) {
        const overlap = id === quantum || current.id === quantum ? 6 : 2;
        fadeEnd =
          current.player.transitionTo(next as Player, {
            ...options,
            overlap,
            quantize: "beat",
          }) + overlap;
        retiring = current.player;
      } else {
        next.play(options);
        const t = ctx.currentTime + 0.05;
        initial.gain.setTargetAtTime(0, t, 0.12);
        fadeEnd = t + 1;
      }
      current = { id, player: next, adaptive, attached: 0, loop };
      pending = undefined;
      tick();
      void engage(current);
    } catch {
      if (token === generation) {
        next?.dispose();
        pending = undefined;
      }
    }
  }
  function choose() {
    if (closed) return;
    const id =
      enabled && ctx.state === "running" ? (override ?? auto) : undefined;
    if (id === requested) return;
    generation++;
    pending?.dispose();
    pending = undefined;
    requested = undefined;
    if (!id || fadeEnd) return;
    requested = id;
    if (id !== current?.id) void prepare(id, generation);
  }
  ctx.addEventListener?.("statechange", choose);
  return {
    update(next: State) {
      if (closed) return;
      if (next.musicZone !== state.musicZone) {
        if (next.musicZone === "station") stationVisits++;
        if (next.musicZone === "cabin") cabinVisits++;
        if (next.musicZone === "dark") darkVisits++;
        if (next.musicZone === "field") fieldVisits++;
      }
      state = next;
      fallback?.update(state);
      if (state.scene === "menu") {
        auto = title;
        combatEnd = 0;
      } else if (state.jump) auto = quantum;
      else if (state.musicZone === "dark")
        auto = dark[(darkVisits - 1) % dark.length]!;
      else if (state.musicZone === "field")
        auto = field[(fieldVisits - 1) % field.length]!;
      else if (state.musicZone === "station")
        auto = stations[(stationVisits - 1) % stations.length]!;
      else if (state.musicZone === "cabin")
        auto = cabins[(cabinVisits - 1) % cabins.length]!;
      else auto = flight;
      choose();
    },
    enable(value: boolean) {
      enabled = value;
      choose();
    },
    playMusic(id: string) {
      if (closed || !byId.has(id)) return false;
      override = id;
      if (current?.layer === "ready") current.player.setState("calm");
      choose();
      return true;
    },
    stopMusic() {
      override = undefined;
      choose();
      if (current) void engage(current);
    },
    combat() {
      if (
        closed ||
        override ||
        !enabled ||
        ctx.state !== "running" ||
        state.scene === "menu"
      )
        return;
      combatEnd = ctx.currentTime + 8;
      tick();
      if (current) void engage(current);
    },
    duck(seconds: number) {
      current?.player.duck(seconds, 0.72);
      retiring?.duck(seconds, 0.72);
    },
    dispose() {
      closed = true;
      ctx.removeEventListener?.("statechange", choose);
      generation++;
      clearTimeout(timer);
      pending?.dispose();
      current?.player.dispose();
      retiring?.dispose();
      fallback?.dispose();
      initial.disconnect();
    },
  };
}
