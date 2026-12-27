/**
 * Which seen areas are drawn on the floor (#728), and how: pure. A player who
 * sneaks sees where every watcher near by looks. Others see only the watcher
 * who begins to notice them, so the floor stays calm for everybody else.
 */
import type { PrefabBeamModel } from "@sidereal/sim/prefab-beam";
import { beamAround, type CameraWatch } from "@sidereal/sim/station-cameras";
import {
  conspicuous,
  CROUCHED_M,
  MEMORY,
  noticeLevel,
  noticeStage,
  seenFan,
  SIGHT,
  sightRange,
  STANDING_M,
  type Conduct,
  type NoticeStage,
  type SightKind,
  type SightProfile,
  type Watcher,
} from "@sidereal/sim/watch-sight";

/** A row of `own_station_notices`. */
export interface OwnNotice {
  id: string;
  group: string;
  level: number;
  rate: number;
  atMs: number;
  seen: boolean;
  alerted: boolean;
  watcherId: string;
  watcherKind: string;
  reason?: string;
}
/** A row of `visible_watching_cameras`. */
export interface CameraFollows extends CameraWatch {
  cameraId: string;
  /** "" when this player does not see whom it follows. */
  characterId: string;
}
/** What the client hands over with the scene. */
export interface StationWatchState {
  notices: readonly OwnNotice[];
  cutCameras?: boolean;
  /** Cameras that do not work. */
  broken: readonly string[];
  /** Cameras that look after somebody instead of swinging. */
  watching?: readonly CameraFollows[];
  /** How the player behaves, as far as the client knows. */
  conduct: Conduct;
}
export interface Noticed {
  /** 0..1 now. */
  level: number;
  stage: NoticeStage;
}
export const noticedNow = (n: OwnNotice, nowMs: number): Noticed => {
  const memory = n.group === "arena" ? MEMORY.arena : MEMORY.security,
    /** A clock a little behind must not make a fresh row old or new. */
    at = Math.max(nowMs, n.atMs),
    notice = { ...n, x: 0, y: 0 };
  return {
    level: noticeLevel(notice, memory, at),
    stage: noticeStage(notice, memory, at),
  };
};

/** In an open fight in the arena everybody knows where everybody is: no news,
 * and a red floor would hide the fight. Sneaking there is another matter. */
export const isNews = (n: OwnNotice, now: Noticed, conduct: Conduct) =>
  now.level > 0 &&
  (n.group !== "arena" ||
    (n.seen && now.stage !== "alerted") ||
    !!conduct.crouched);

export interface SeenArea {
  watcher: Watcher;
  quiet?: boolean;
  /** How far it sees this player now. */
  reachM: number;
  bodyM: number;
  level: number;
  stage: NoticeStage;
}
/** So many at a time, the nearest first. */
export const SHOWN_AREAS = 5;
/** Shown from this far outside of the area. */
const AHEAD_M = 4;

export function shownAreas(
  watchers: readonly Watcher[],
  watch: StationWatchState,
  at: { x: number; y: number },
  nowMs: number,
): SeenArea[] {
  const by = new Map<string, Noticed>();
  for (const n of watch.notices) {
    const now = noticedNow(n, nowMs);
    if (n.seen && isNews(n, now, watch.conduct)) by.set(n.watcherId, now);
  }
  const careful = !!watch.conduct.crouched;
  if (!careful && !by.size) return [];
  const shows = conspicuous(watch.conduct),
    bodyM = careful ? CROUCHED_M : STANDING_M;
  return watchers
    .flatMap((watcher) => {
      const noticed = by.get(watcher.id),
        away = Math.hypot(watcher.x - at.x, watcher.y - at.y),
        reachM = sightRange(SIGHT[watcher.kind], shows);
      if (!noticed && (!careful || away > reachM + AHEAD_M)) return [];
      return [
        {
          away: noticed ? -1 : away,
          area: {
            watcher,
            reachM,
            bodyM,
            level: noticed?.level ?? 0,
            stage: noticed?.stage ?? ("unaware" as const),
          },
        },
      ];
    })
    .sort((a, b) => a.away - b.away)
    .slice(0, SHOWN_AREAS)
    .map(({ area }) => area);
}

/** What walls and cover hide, for every direction an eye can turn to while it
 * stays: rays from `from` to `to`, `steps` out to `reachM`. */
export interface SeenMask {
  from: number;
  to: number;
  rays: number;
  steps: number;
  reachM: number;
  data: Uint8Array;
}
export function seenMask(
  beam: PrefabBeamModel,
  eye: { x: number; y: number; kind: SightKind },
  span: { from: number; to: number },
  reachM: number,
  bodyM: number,
): SeenMask {
  const rays = Math.min(
      128,
      Math.max(24, Math.ceil(((span.to - span.from) * 180) / Math.PI / 1.4)),
    ),
    steps = Math.min(48, Math.max(12, Math.ceil(reachM / 0.32))),
    fan = { ...span, rays, steps, rangeM: reachM };
  return {
    ...span,
    rays,
    steps,
    reachM,
    data: seenFan(
      beamAround(beam, eye.x, eye.y, reachM),
      { x: eye.x, y: eye.y, eyeM: SIGHT[eye.kind].eyeM },
      fan,
      bodyM,
    ),
  };
}

/** Soft edges: a shadow of cover comes in steps of a ray and of a ring. */
export function softMask({ rays, steps, data }: SeenMask): Uint8Array {
  const at = (r: number, s: number) =>
      data[
        Math.max(0, Math.min(rays - 1, r)) * steps +
          Math.max(0, Math.min(steps - 1, s))
      ]!,
    out = new Uint8Array(rays * steps),
    part = [1, 2, 1];
  for (let r = 0; r < rays; r++)
    for (let s = 0; s < steps; s++) {
      let sum = 0;
      for (let i = -1; i < 2; i++)
        for (let k = -1; k < 2; k++)
          sum += at(r + i, s + k) * part[i + 1]! * part[k + 1]!;
      out[r * steps + s] = Math.round((sum * 255) / 16);
    }
  return out;
}

/** Corners of the drawn fan: a grid in polar form, as shares of its half angle
 * and of its reach. */
export const FAN = { turns: 24, rings: 14 } as const;
/** How bright the floor is there, 0..1: as strongly as the eye notices, with a
 * line that marks where it ends. `off` -1..1 across, `out` 0..1 along. */
export function fanLight(
  p: SightProfile,
  reachM: number,
  off: number,
  out: number,
) {
  const d = out * reachM,
    blind = p.blindM ?? 0,
    // The rule sees from here on, at once; the picture fades in behind it.
    near = blind ? Math.max(0, Math.min(1, (d - blind) / 0.5)) : 1,
    side = Math.min(1, (1 - Math.abs(off)) / 0.07),
    end = Math.min(1, ((1 - out) * reachM) / 0.45),
    rim = Math.max(
      Math.exp(-(((1 - Math.abs(off)) / 0.09 - 0.9) ** 2)),
      Math.exp(-((((1 - out) * reachM) / 0.4 - 1) ** 2)),
    );
  return near * side * end * Math.min(1, 0.62 * (1 - 0.6 * out) + 0.4 * rim);
}
