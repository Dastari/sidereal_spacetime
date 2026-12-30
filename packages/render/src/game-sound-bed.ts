import type { Player, SongSource } from "soundplan";
import {
  JUMP_DRIVE_MIN_POWER_KW,
  JUMP_DRIVE_OPENING_MICROS,
  jumpDriveChargeDurationS,
} from "@sidereal/sim/jump-drive";
import type { SoundState } from "./game-sound";
import catalogue from "./music-catalogue.json";
import { createFallback } from "./music-fallback";

const title = "finale-foundry-29";
const station = "25-station-long-v01";
const flight = "26-flight-long-v01";
const cabin = "21-cabin-long-v01";
const combat = "19-riff-combat-v02";
const quantum = "22-hyperspace-long-v01";
const dark = ["24-dark-bass-long-v01", "24-dark-pulse-long-v01"];
const field = "23-field-long-v01";
/** What stays of a piece under a fight. The dark pieces run at another tempo. */
const underCombat = new Map([
  [station, 0.35],
  [flight, 0.35],
  [cabin, 0.35],
  [field, 0],
  ...dark.map((id) => [id, 0] as const),
]);
const combatFade = 4;
const jumpFade = 6;
const gateCharge = 4;
const gateFade = 2.5;
/** Phrases of a long piece are fetched this many seconds before they sound. */
const ahead = 12;
/** How close the bows of the field come. They stay below the level of a fight. */
const near = { helm: 0, deck: 0.4, eva: 0.8 };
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
/** A line of a conversation that has music. */
export type TalkStep = { music: string; cue: string };
/** The part that closes a conversation. The zone comes back under its end. */
const farewell = "farewell";
const farewellSeconds = 9;
const farewellFade = 4;
/** The part before rings on for this long under the first note of the next. */
const partFade = 0.8;
/** The part of a story is named after the piece: 28-conversation-v01#news. */
const partOf = (step: TalkStep) => `${step.music}#${step.cue}`;
/** The seconds until a ship's own drive leaves. A gate has no such state. */
function driveSeconds(drive: SoundState["jumpDrive"]) {
  const opening = Number(JUMP_DRIVE_OPENING_MICROS) / 1e6;
  if (drive?.phase === "opening") return opening;
  if (drive?.phase !== "charging") return undefined;
  const power = Math.max(JUMP_DRIVE_MIN_POWER_KW, drive.powerKw);
  return (
    opening + (1 - drive.charge) * jumpDriveChargeDurationS(drive.size, power)
  );
}
/** Come back to a piece at the head of the phrase after the one that was left. */
function resumeAt(score: SongSource, position: number) {
  const beat = 60 / score.bpm;
  const loop = score.sections?.find((part) => part.repeat);
  const end = (loop?.exit ?? score.loopBars) * score.beatsPerBar * beat;
  const next = score
    .recording![0]!.clips.map((clip) => (clip.step / score.stepsPerBeat) * beat)
    .find((at) => at >= position && at < end);
  return next ?? (loop?.entry ?? 0) * score.beatsPerBar * beat;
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
  | "position"
  | "stinger"
  | "holding"
  | "fadeOut"
  | "dispose"
>;
type Active = {
  id: string;
  player: Transport;
  /** The silent input for the fight. */
  combat?: number;
  release: number;
  near: number;
  resume: boolean;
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
  if (!/^[a-f0-9]{64}\.(bank|opus|song\.json|tracker\.json)$/.test(file))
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
  if (row.bank) {
    const { foundryScore } = await import("./music-foundry");
    return foundryScore(score);
  }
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
  if (row?.bank) {
    const { foundryPlayer } = await import("./music-foundry");
    return foundryPlayer(ctx, output, await musicBytes(row.bank));
  }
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
    override: string | undefined,
    yields = false;
  let enabled = true,
    closed = false;
  let talk: TalkStep | undefined;
  const warmed = new Set<string>();
  let darkVisits = 0;
  const places = new Map<string, number>();
  let current: Active | undefined,
    pending: Transport | undefined,
    retiring: Active | undefined;
  let requested: string | undefined,
    generation = 0;
  let fadeEnd = 0,
    combatEnd = 0,
    travelAt = 0;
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
      current.endsAt = undefined;
      talk = undefined;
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
    // Let the fade after the bar finish.
    current.releaseAt = current.player.nextBoundary("bar") + current.release;
  }
  /** The far music never stops. The bows come close outside the hull. */
  function approach(seconds: number) {
    if (!current || current.near < 0 || state.scene === "menu") return;
    const scene = state.scene === "training" ? "deck" : state.scene;
    current.player
      .layerInput(current.near)
      .gain.setTargetAtTime(near[scene], ctx.currentTime, seconds);
  }
  async function engage(active: Active) {
    const wanted = () =>
      current === active &&
      !closed &&
      enabled &&
      !override &&
      !state.jump &&
      ctx.currentTime < combatEnd;
    const input = active.combat;
    if (input === undefined || active.layer === "loading" || !wanted()) return;
    if (active.layer === "ready") {
      active.releaseAt = undefined;
      active.player.setState("combat");
      return;
    }
    active.layer = "loading";
    try {
      const score = await read(combat);
      if (!wanted()) return;
      const fight = await factory(ctx, active.player.layerInput(input), combat);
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
  const inTalk = () => !!talk && !!current?.id.startsWith(talk.music + "#");
  /** Fetch the first bars of every other part, so that an answer finds them
   * ready. A slow connection belongs to the part that sounds, so this waits
   * until that one goes round. */
  async function warm(music: string, score: SongSource) {
    if (warmed.has(music)) return;
    warmed.add(music);
    const step = score.stepsPerBeat * score.beatsPerBar;
    const heads = new Set(score.sections?.map(({ entry }) => entry * step));
    for (const layer of score.recording!)
      for (const clip of layer.clips)
        if (heads.has(clip.step)) {
          while (inTalk() && !current?.player.holding && !closed)
            await new Promise((r) => setTimeout(r, 500));
          if (!inTalk() || closed) return void warmed.delete(music);
          await musicBytes(clip.file).catch(() => {});
        }
  }
  /** One part of a story. It waits in its last bars until the talk goes on. */
  async function speak(step: TalkStep, token: number) {
    let next: Transport | undefined;
    try {
      const score = await read(step.music);
      if (token !== generation) return;
      next = pending = await factory(ctx, music, step.music);
      await next.load(score, { ahead: 6, section: step.cue });
      if (token !== generation) return next.dispose();
      const from = current?.player;
      const rule = !inTalk() || from?.holding ? "beat" : "bar";
      let at = ctx.currentTime + 0.05;
      if (from) {
        // The player may click on again before the bar ends. Only the last
        // answer counts, so nothing is scheduled until just before.
        at = from.nextBoundary(rule);
        const wait = at - ctx.currentTime - 0.15;
        if (wait > 0) await new Promise((r) => setTimeout(r, wait * 1000));
        if (token !== generation) return next.dispose();
        if (at < ctx.currentTime + 0.02) at = from.nextBoundary(rule);
      }
      next.play({ at, section: step.cue, repeat: true, intensity: 0 });
      let fade = 1;
      if (current) {
        // The first note of a part keeps its attack. Only the old one fades.
        fade = inTalk() ? partFade : 2;
        if (current.resume) places.set(current.id, current.player.position);
        current.player.fadeOut(at, fade);
        retiring = current;
      } else initial.gain.setTargetAtTime(0, at, 0.12);
      fadeEnd = at + fade;
      current = {
        id: partOf(step),
        player: next,
        release: 0,
        near: -1,
        resume: false,
        start: at,
        endsAt: step.cue === farewell ? at + farewellSeconds : undefined,
      };
      pending = undefined;
      tick();
      void warm(step.music, score);
    } catch {
      next?.dispose();
      if (token !== generation) return;
      pending = undefined;
      // Without its farewell a part would wait for ever.
      if (step.cue !== farewell) return;
      talk = undefined;
      choose();
    }
  }
  async function prepare(id: string, token: number) {
    // The recording takes the place of a long piece that cannot be fetched.
    for (const source of [id, byId.get(id)?.recording])
      if (source && token === generation && (await begin(id, source, token)))
        return;
  }
  async function begin(id: string, source: string, token: number) {
    let next: Transport | undefined;
    try {
      let score = await read(source);
      if (token !== generation) return false;
      next = await factory(ctx, music, source);
      if (token !== generation) {
        next.dispose();
        return false;
      }
      pending = next;
      const loop = score.sections?.find((part) => part.repeat);
      const ceiling = underCombat.get(id);
      if (ceiling !== undefined) {
        // Leave the underlying performance running during a fight, so it
        // returns on the same clock. A silent input costs no combat requests.
        const shared = { quantize: "bar", fadeBeats: combatFade } as const;
        const transition = {
          leadBeats: 0,
          holdSeconds: 3,
          release: { Combat: { delayBeats: 0, fadeBeats: combatFade } },
        };
        score = {
          ...score,
          sections: score.sections?.map((part) => ({ ...part, transition })),
          recording: [
            ...score.recording!.map((layer) => ({
              ...layer,
              floor: 1,
              ceiling,
              ...shared,
            })),
            { name: "Combat", clips: [], floor: 0, ...shared },
          ],
        };
      }
      const travel =
        id === quantum && !override && loop
          ? (loop.entry * score.beatsPerBar * 60) / score.bpm
          : undefined;
      // A gate can use the last four seconds of the rise and continue
      // straight through the travel loop, without a timer or seek. A ship
      // drive knows its power and charge, so its rise ends with the count.
      const drive =
        travel && state.jump === "build-up"
          ? driveSeconds(state.jumpDrive)
          : undefined;
      const gate = travel && state.jump === "build-up" && drive === undefined;
      const resume = !override && ceiling !== undefined;
      const left = resume ? places.get(id) : undefined;
      const from = travel
        ? Math.max(0, travel - (gate ? gateCharge : (drive ?? 0)))
        : left === undefined
          ? 0
          : resumeAt(score, left);
      const asked = ctx.currentTime;
      await next.load(
        score,
        byId.get(source)?.recording ? { ahead, from } : undefined,
      );
      if (token !== generation) return false;
      // Building the title's 14 instrument chains can take longer than
      // the default 50 ms lead. Give the opening piano attacks time to queue.
      const options = {
        ...(source === title ? { at: ctx.currentTime + 0.5 } : {}),
        repeat: true,
        intensity: 0,
        // The count went on while the phrases were fetched.
        from:
          travel && drive !== undefined
            ? Math.min(travel, from + ctx.currentTime - asked)
            : from,
      };
      let start = options.at ?? ctx.currentTime + 0.05;
      if (current) {
        if (current.resume) places.set(current.id, current.player.position);
        const overlap = gate
          ? gateFade
          : current.id.endsWith("#" + farewell)
            ? farewellFade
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
        const t = start;
        initial.gain.setTargetAtTime(0, t, 0.12);
        fadeEnd = t + 1;
      }
      current = {
        id,
        player: next,
        combat: ceiling === undefined ? undefined : score.recording!.length - 1,
        release: (combatFade * 60) / score.bpm + 0.1,
        near: score.recording!.findIndex((layer) => layer.name === "near"),
        resume,
        start,
        travelFrom: drive === undefined ? undefined : travel,
      };
      pending = undefined;
      approach(0.01);
      tick();
      void engage(current);
      return true;
    } catch {
      next?.dispose();
      if (token === generation) pending = undefined;
      return false;
    }
  }
  function choose() {
    if (closed) return;
    // A fight or a jump took the place of the farewell.
    if (talk?.cue === farewell && !inTalk()) talk = undefined;
    // A preview comes first, then a fight, a jump and the menu.
    const step =
      (override && !yields) || combatEnd || state.jump || state.scene === "menu"
        ? undefined
        : talk;
    const id =
      enabled && ctx.state === "running"
        ? step
          ? partOf(step)
          : (override ?? auto)
        : undefined;
    if (state.jump !== "travel" || override || current?.id !== quantum)
      travelAt = 0;
    else if (current.travelFrom && !travelAt) {
      // The rise usually ends with the count. Skip only what is left of it.
      if (current.player.position < current.travelFrom - 1) {
        travelAt = current.player.nextBoundary("beat");
        tick();
      } else current.travelFrom = undefined;
    }
    if (id === requested) return;
    generation++;
    pending?.dispose();
    pending = undefined;
    requested = undefined;
    if (!id || fadeEnd) return;
    requested = id;
    if (id === current?.id) return;
    if (step) void speak(step, generation);
    else void prepare(id, generation);
  }
  ctx.addEventListener?.("statechange", choose);
  return {
    update(next: State) {
      if (closed) return;
      if (next.musicZone !== state.musicZone && next.musicZone === "dark")
        darkVisits++;
      if (
        state.jump === "travel" &&
        !next.jump &&
        next.scene !== "menu" &&
        !override &&
        current?.id === quantum
      )
        current.player.stinger("arrival");
      const moved = next.scene !== state.scene;
      state = next;
      if (moved) approach(1.5);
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
      else if (state.musicZone === "field") auto = field;
      else if (state.musicZone === "station") auto = station;
      else if (state.musicZone === "cabin") auto = cabin;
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
    /** `underTalk` leaves the place to the music of a conversation. */
    playMusic(id: string, underTalk = false) {
      if (closed || !byId.has(id)) return false;
      override = id;
      yields = underTalk;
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
    /** Each line of a conversation has its part. Nothing closes the piece. */
    talkMusic(step: TalkStep | undefined) {
      if (closed) return;
      if (step) talk = step;
      else if (talk && inTalk()) talk = { music: talk.music, cue: farewell };
      else talk = undefined;
      choose();
    },
    combat(active = true) {
      if (!active) {
        if (closed || !combatEnd) return;
        combatEnd = 0;
        releaseCombat();
        choose();
        return;
      }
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
