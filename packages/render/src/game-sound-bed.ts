import type { Player, SongSource } from "soundplan";
import type { SoundState } from "./game-sound";
import catalogue from "./music-catalogue.json";
import { createFallback } from "./music-fallback";

const title = "06-theme-finale-v02b";
const stations = ["25-station-synth-v01", "25-station-synth-a2-v01"];
const flight = "26-flight-synth-v01";
const cabins = ["21-station-quiet-v03", "25-cabin-a3-v01"];
const combat = "19-riff-combat-v02";
const quantum = "22-quantum-v03";
const jumpFade = 6;
const gateCharge = 4;
const gateFade = 2.5;
const restSeconds = 90;
const dark = ["24-dark-bass-v03b", "24-dark-pulse-v05"];
const field = ["23-uneasy-v01", "23-detuned-violin-v01", "23-close-v01"];
const systemFlights = new Map(
  catalogue.flatMap((row) =>
    (row.flightSystems ?? []).map((system) => [system, row.id] as const),
  ),
);
const byId = new Map(catalogue.map((row) => [row.id, row]));
export function listMusic() {
  return catalogue.map(
    ({ id, title, tag, seconds, bytes, format, tracker, phrases }) => ({
      id,
      title,
      tag,
      seconds,
      bytes:
        bytes + (phrases?.bytes ?? 0) + (tracker?.enabled ? tracker.bytes : 0),
      format: phrases || tracker?.enabled ? "tracker" : format,
    }),
  );
}
type State = Pick<
  SoundState,
  "scene" | "musicZone" | "musicSystemId" | "jump" | "jumpDrive"
>;
type Transport = Pick<
  Player,
  | "load"
  | "play"
  | "duck"
  | "layerInput"
  | "setState"
  | "nextBoundary"
  | "tap"
  | "transitionTo"
  | "dispose"
>;
type Active = {
  id: string;
  player: Transport;
  adaptive: boolean;
  travelFrom?: number;
  endsAt?: number;
  start: number;
  fight?: Transport;
  releaseAt?: number;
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
async function readScore(id: string): Promise<SongSource> {
  const row = byId.get(id);
  const file = row?.score;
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
  if (row?.phrases) {
    try {
      const { PhrasePlayer } = await import("./music-phrases");
      const file = row.phrases.file;
      return new PhrasePlayer(
        ctx,
        output,
        resolve,
        budget,
        (signal) => musicBytes(file, signal),
        10 ** (row.gainDb / 20),
        id === title,
      );
    } catch {
      // Keep the recording available across a partial deployment.
    }
  }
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
    retiring: Active | undefined;
  let requested: string | undefined,
    generation = 0;
  let fadeEnd = 0,
    combatEnd = 0,
    travelAt = 0,
    restUntil = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function tick() {
    clearTimeout(timer);
    const now = ctx.currentTime;
    if (travelAt && now >= travelAt - 0.008 && current?.travelFrom) {
      // play() releases the old sources in 24 ms. The travel loop has its
      // own 24 ms attack. Keep the incoming six-second fade on short charges.
      const at = Math.max(now, travelAt);
      current.player.play({
        at,
        from: current.travelFrom,
        repeat: true,
        intensity: 0,
      });
      if (fadeEnd > at && retiring) {
        const gain = current.player.tap(0).gain;
        gain.setValueAtTime(
          Math.cos((Math.min(1, (fadeEnd - at) / jumpFade) * Math.PI) / 2),
          at,
        );
        gain.linearRampToValueAtTime(1, fadeEnd);
      }
      current.travelFrom = undefined;
      travelAt = 0;
    }
    if (current?.endsAt && now >= current.endsAt) {
      restUntil = current.endsAt + restSeconds;
      current.player.dispose();
      current = undefined;
      requested = undefined;
      choose();
    }
    if (restUntil && now >= restUntil) {
      restUntil = 0;
      choose();
    }
    if (combatEnd && now >= combatEnd) {
      combatEnd = 0;
      releaseCombat();
      choose();
    }
    if (current?.releaseAt && now >= current.releaseAt) {
      current.fight?.dispose();
      current.fight = undefined;
      current.layer = undefined;
      current.releaseAt = undefined;
    }
    if (fadeEnd && now >= fadeEnd) {
      fadeEnd = 0;
      retiring?.fight?.dispose();
      retiring?.player.dispose();
      retiring = undefined;
      fallback?.dispose();
      fallback = undefined;
      initial.disconnect();
      choose();
    }
    const next = Math.min(
      fadeEnd || Infinity,
      combatEnd || Infinity,
      current?.endsAt ?? Infinity,
      current?.releaseAt ?? Infinity,
      restUntil || Infinity,
      travelAt ? travelAt - 0.008 : Infinity,
    );
    if (Number.isFinite(next))
      timer = setTimeout(
        tick,
        Math.max(
          travelAt && ctx.state === "running" ? 2 : 100,
          (next - now) * 1000,
        ),
      );
  }
  function releaseCombat() {
    if (current?.layer !== "ready" || current.releaseAt) return;
    current.player.setState("calm");
    // Every adaptive bed uses four beats at 80 BPM. Let its bar fade finish.
    current.releaseAt = current.player.nextBoundary("bar") + 3.1;
  }
  async function engage(active: Active) {
    const wanted = () =>
      current === active &&
      !closed &&
      enabled &&
      !override &&
      !state.jump &&
      ctx.currentTime < combatEnd;
    if (!active.adaptive || active.layer === "loading" || !wanted()) return;
    if (active.layer === "ready") {
      active.releaseAt = undefined;
      active.player.setState("combat");
      return;
    }
    active.layer = "loading";
    try {
      const score = await read(combat);
      if (!wanted()) return;
      const fight = await factory(ctx, active.player.layerInput(1), combat);
      active.fight = fight;
      if (!wanted()) return;
      await fight.load(score);
      if (!wanted()) return;
      // Use the same clock reading for both boundaries. The calm transport
      // may still be waiting to start after a transition out of deep space.
      const now = Math.max(ctx.currentTime + 0.05, active.start);
      const at = active.player.nextBoundary("bar", now);
      fight.play({ at, intensity: 1, repeat: true });
      active.player.setState("combat", now);
      active.layer = "ready";
    } catch {
      // Stay calm on a missing recording. Retry on the next combat event.
    } finally {
      if (active.layer === "loading") {
        active.fight?.dispose();
        active.fight = undefined;
        active.layer = undefined;
      }
    }
  }
  async function prepare(id: string, token: number) {
    let next: Transport | undefined;
    try {
      let score = await read(id);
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
        "21-station-v02",
      ].includes(id);
      const loop = score.sections?.find((part) => part.repeat);
      if (adaptive) {
        // Leave the underlying performance running during a fight. Its phrasing
        // and the combat recording share the same 20 bars, including on return.
        Object.assign(score.recording![0]!, {
          ceiling: 0.35,
          fadeBeats: 4,
          quantize: "bar",
        });
        // A silent input costs no combat requests. The outer envelope also
        // applies to the recording if individual phrases fail.
        score = {
          ...score,
          recording: [
            ...score.recording!,
            {
              name: "Combat",
              clips: [],
              floor: 0,
              quantize: "bar",
              fadeBeats: 4,
            },
          ],
        };
        if (loop)
          loop.transition = {
            leadBeats: 0,
            holdSeconds: 3,
            release: { Combat: { delayBeats: 0, fadeBeats: 4 } },
          };
      }
      await next.load(score);
      if (token !== generation) return;
      const travel =
        id === quantum && !override && loop
          ? (loop.entry * score.beatsPerBar * 60) / score.bpm
          : undefined;
      const charging = travel && state.jump === "build-up";
      // A gate can use the last four seconds of the recorded rise and
      // continue straight through the travel loop, without a timer or seek.
      // A ship drive has a variable, power-limited countdown instead.
      const gate =
        charging &&
        state.jumpDrive?.phase !== "charging" &&
        state.jumpDrive?.phase !== "opening";
      const drive = charging && !gate;
      // Player snapshots the repeat bounds at play(). Hold the build-up
      // for as many passes as needed, then restore the authored travel loop.
      const original = drive && loop ? { ...loop } : undefined;
      if (original && loop)
        Object.assign(loop, { entry: 0, exit: original.entry });
      const once = !override && field.includes(id);
      const options = {
        repeat: !once,
        intensity: 0,
        from:
          gate && travel
            ? Math.max(0, travel - gateCharge)
            : charging
              ? 0
              : (travel ?? 0),
      };
      let start = ctx.currentTime + 0.05;
      if (current) {
        const overlap = gate
          ? gateFade
          : id === quantum || current.id === quantum
            ? jumpFade
            : 2;
        start = current.player.transitionTo(next as Player, {
          ...options,
          overlap,
          quantize: "beat",
        });
        fadeEnd = start + overlap;
        retiring = current;
      } else {
        next.play(options);
        const t = ctx.currentTime + 0.05;
        initial.gain.setTargetAtTime(0, t, 0.12);
        fadeEnd = t + 1;
      }
      if (original && loop) Object.assign(loop, original);
      current = {
        id,
        player: next,
        adaptive,
        start,
        travelFrom: drive ? travel : undefined,
        endsAt: once ? start + byId.get(id)!.seconds : undefined,
      };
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
    const wild = field.includes(auto);
    // A new scene, a jump or a fight can interrupt a quiet interval.
    if (!wild || override || combatEnd) restUntil = 0;
    const automatic = combatEnd && wild ? flight : restUntil ? undefined : auto;
    const id =
      enabled && ctx.state === "running" ? (override ?? automatic) : undefined;
    if (state.jump !== "travel" || override || current?.id !== quantum)
      travelAt = 0;
    else if (current.travelFrom && !travelAt) {
      travelAt = current.player.nextBoundary("beat");
      tick();
    }
    if (id === requested) return;
    if (current?.endsAt && !override && state.musicZone === "station")
      current.player.duck(8, 0);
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
      } else if (state.jump) {
        // A recent hit must not pull combat back into hyperspace.
        combatEnd = 0;
        auto = quantum;
      } else if (state.musicZone === "dark")
        auto = dark[(darkVisits - 1) % dark.length]!;
      else if (state.musicZone === "field")
        auto = systemFlights.has(state.musicSystemId ?? "")
          ? field[1 + ((fieldVisits - 1) % 2)]!
          : field[(fieldVisits - 1) % field.length]!;
      else if (state.musicZone === "station")
        auto = stations[(stationVisits - 1) % stations.length]!;
      else if (state.musicZone === "cabin")
        auto = cabins[(cabinVisits - 1) % cabins.length]!;
      else
        auto =
          state.scene === "helm"
            ? (systemFlights.get(state.musicSystemId ?? "") ?? flight)
            : flight;
      choose();
    },
    enable(value: boolean) {
      enabled = value;
      choose();
    },
    playMusic(id: string) {
      if (closed || !byId.has(id)) return false;
      override = id;
      releaseCombat();
      tick();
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
        state.scene === "menu" ||
        state.jump
      )
        return;
      combatEnd = ctx.currentTime + 8;
      if (current?.endsAt) current.player.duck(8, 0);
      choose();
      tick();
      if (current) void engage(current);
    },
    duck(seconds: number) {
      current?.player.duck(seconds, 0.72);
      retiring?.player.duck(seconds, 0.72);
    },
    dispose() {
      closed = true;
      ctx.removeEventListener?.("statechange", choose);
      generation++;
      clearTimeout(timer);
      pending?.dispose();
      current?.fight?.dispose();
      current?.player.dispose();
      retiring?.fight?.dispose();
      retiring?.player.dispose();
      fallback?.dispose();
      initial.disconnect();
    },
  };
}
