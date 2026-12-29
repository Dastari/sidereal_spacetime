/** Private radio traffic. Sight belongs to the observer until the transmission
 * completes. A dispatch contains the place seen, never a tracking device. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { lockRules } from "@sidereal/content/station-panels";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { stationPosts } from "@sidereal/sim/station-posts";
import { postNow } from "@sidereal/sim/station-visitors";
import { bearing } from "@sidereal/sim/station-arena";
import { inView, type Watcher } from "@sidereal/sim/watch-sight";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import {
  bodyInSight,
  conductOf,
  deckBeam,
  droneWatcher,
  eyeLine,
  isDark,
  workingCameras,
  deskOperator,
} from "./station-sight";
import {
  upOnGantryM,
  stationPlaceOf,
  type StationPlace,
} from "./station-visit";
import { stationEvacuated } from "./station-state";
import { watchFloors } from "./station-watch";
import { hears, type Heard } from "./station-hearing";
import { isDead } from "./combat-damage";
import { stationPower } from "./station-power";
import { stationShop } from "@sidereal/content/station-shops";
import { SCAN_LINES, PATROL_SCAN_M, type ScanKind } from "./contraband-places";
import { shopKeyOf } from "./station-economy";

type Context = ReducerCtx<InferSchema<typeof world>>;
export type Report = NonNullable<
  ReturnType<Context["db"]["witnessReport"]["id"]["find"]>
>;
export const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
/** People behind counters, who tell the Watch what they see. */
const keepers = new WeakMap<
  CompiledStation,
  readonly (Watcher & { deck: number })[]
>();
function keepersOf(station: CompiledStation) {
  let list = keepers.get(station);
  if (!list) {
    list = [...npcPlaces(station).values()].flatMap((npc) => {
      // Guards and dock staff only look the part (station-posts).
      if (!npc.shopId) return [];
      const [fx, fy] = npc.faces;
      return {
        id: npc.pieceId,
        kind: "keeper",
        deck: npc.deck,
        // They look over their counter. The eye is in front of their own body,
        // which is solid.
        x: (npc.x + fx) / 2,
        y: (npc.y + fy) / 2,
        yaw: bearing(fx - npc.x, fy - npc.y),
      };
    });
    keepers.set(station, list);
  }
  return list;
}
/** People of the station whom its plan gave eyes and ears, where they are now (#876). */
const guardsOn = (station: CompiledStation, deck: number, now: number) =>
  stationPosts(station.plan).flatMap((post) => {
    const at =
      !post.cameraDesk &&
      !post.asleep &&
      post.watches &&
      postNow(station, post, now);
    return at && at.deck === deck
      ? [{ ...at, id: post.id, ...post.watches! }]
      : [];
  });
const guardWatcher = (guard: ReturnType<typeof guardsOn>[number]): Watcher => ({
  ...{ id: `post:${guard.id}`, kind: "guard", x: guard.x, y: guard.y },
  yaw: -guard.facing,
  own: {
    rangeM: guard.seesM,
    halfAngle: (guard.angleDeg * Math.PI) / 360,
  },
});
/** Somebody at a post without eyes of their own sees as a shopkeeper does. */
const handWatcher = (id: string, at: NonNullable<ReturnType<typeof postNow>>) =>
  ({
    ...{ id: "post:" + id, kind: "keeper", x: at.x, y: at.y },
    yaw: -at.facing,
  }) satisfies Watcher;
/** Everybody who works at a post on this deck and is awake, and which of them are guards. */
export const crewOn = (station: CompiledStation, deck: number, now: number) => [
  ...guardsOn(station, deck, now).map(guardWatcher),
  ...stationPosts(station.plan).flatMap((post) => {
    if (post.watches || post.cameraDesk || post.asleep) return [];
    const at = post.trade !== "visitor" && postNow(station, post, now);
    return at && at.deck === deck ? [handWatcher(post.id, at)] : [];
  }),
];
/** The eyes of security on a deck: its patrols, guards with eyes, and the cameras near a place. */
export function eyesOn(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  deck: number,
  places: readonly { x: number; y: number }[],
  now: number,
): Watcher[] {
  if (stationEvacuated(ctx, stationId)) return [];
  return [
    ...watchFloors(station, stationId, deck)
      .flatMap((id) => [...ctx.db.stationDrone.by_arena.filter(id)])
      .flatMap((d) => droneWatcher(d, "patrol")),
    ...guardsOn(station, deck, now).map(guardWatcher),
    ...workingCameras(ctx, stationId, station, deck, places, now),
  ];
}
/**
 * The drones and cameras of a station's security that see this person now. With
 * `counters` also people behind them. For everything that needs a witness: a
 * scan, a warning, a crime. Costs a few lines of sight: ask when it matters, not
 * in every step.
 */
export function witnesses(
  ctx: Context,
  characterId: string,
  counters = true,
  patrol?: readonly Parameters<typeof droneWatcher>[0][],
  /** Only these, the way they look now. */
  only?: readonly Watcher[],
): Watcher[] {
  const place = stationPlaceOf(ctx, characterId),
    body = ctx.db.character.id.find(characterId);
  if (!place || !body?.connected) return [];
  const { station, stationId, deck, x, y, room } = place,
    beam = deckBeam(ctx, stationId, station, deck);
  if (!beam) return [];
  const seen = bodyInSight(
      { x, y },
      conductOf(ctx, body, !!room && isDark(ctx, stationId, room)),
      Math.max(0, upOnGantryM(place)),
    ),
    line = eyeLine(beam);
  if (stationEvacuated(ctx, stationId)) return [];
  const these = only ?? patrol?.flatMap((d) => droneWatcher(d, "patrol"));
  if (these) return these.filter((w) => inView(w, seen) > 0 && line(w, seen));
  return [
    ...eyesOn(ctx, stationId, station, deck, [{ x, y }], nowMs(ctx)),
    // Dock workers and visitors at the port can speak for themselves.
    // Use the same sight as a shopkeeper, at the actual stop on their round.
    ...(counters && station.plan.id === "nelcynda" && !place.hangarId
      ? stationPosts(station.plan).flatMap((post): Watcher[] => {
          if (post.watches || post.cameraDesk || post.asleep) return [];
          const at = postNow(station, post, nowMs(ctx));
          return at && at.deck === deck ? [handWatcher(post.id, at)] : [];
        })
      : []),
    ...(counters
      ? keepersOf(station).filter(
          (k) => k.deck === deck && present(ctx, stationId, station, k),
        )
      : []),
  ].filter((w) => inView(w, seen) > 0 && line(w, seen));
}
type Eye = { id: string; kind: string };
function present(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  eye: Eye,
  deck = 0,
) {
  switch (eye.kind) {
    case "patrol": {
      const d = ctx.db.stationDrone.id.find(eye.id);
      return !!d && d.intent !== "dead" && d.intent !== "wake";
    }
    case "keeper": {
      const npc = [...npcPlaces(station).values()].find(
        (n) => n.pieceId === eye.id,
      );
      return (
        !!npc?.shopId &&
        !stationShop(npc.shopId, station.plan.id)?.closed &&
        ctx.db.stationShopState?.shopKey.find(shopKeyOf(stationId, npc.shopId))
          ?.open !== false
      );
    }
    case "guard":
      return guardsOn(station, deck, nowMs(ctx)).some(
        (g) => "post:" + g.id === eye.id,
      );
    case "desk":
      return deskOperator(ctx, stationId, station, nowMs(ctx))?.id === eye.id;
    case "arch":
      return (
        stationPower(ctx, stationId).room(eye.id).level === "mains" &&
        !!deskOperator(ctx, stationId, station, nowMs(ctx))
      );
    default:
      return false;
  }
}
/** The inspection arch sends a picture to the desk. A patrol scans in person. */
export function scanWitnesses(
  ctx: Context,
  place: StationPlace,
  characterId: string,
  kind: ScanKind,
): Eye[] {
  const { room, station, stationId } = place;
  if (kind === "patrol")
    return witnesses(ctx, characterId, false).filter(
      (w) =>
        w.kind === "patrol" &&
        Math.hypot(w.x - place.x, w.y - place.y) <= PATROL_SCAN_M,
    );
  if (!room || !SCAN_LINES[station.plan.id]?.some((l) => l.room === room))
    return [];
  const receiver = { kind: "arch", id: room };
  return present(ctx, stationId, station, receiver) ? [receiver] : [];
}
const key = (station: string, character: string, kind: string) =>
  JSON.stringify([station, character, kind]);
export function reportOf(
  ctx: Context,
  station: string,
  character: string,
  kind: string,
) {
  const r = ctx.db.witnessReport?.id.find(key(station, character, kind));
  return r && r.until > nowMs(ctx) ? r : undefined;
}
export function report(
  ctx: Context,
  place: StationPlace,
  characterId: string,
  kind: string,
  eyes: readonly Eye[],
  detail = "",
) {
  const { stationId, station, room, deck, x, y } = place;
  if (station.plan.id === "nelcynda" || !eyes.length || !ctx.db.witnessReport)
    return;
  const prior = reportOf(ctx, stationId, characterId, kind);
  if (prior && (!prior.sent || prior.room === (room ?? ""))) return prior;
  const list: Eye[] = [];
  for (const e of eyes) {
    if (e.kind === "camera") {
      const op = deskOperator(ctx, stationId, station, nowMs(ctx));
      if (op) list.push({ kind: "desk", id: op.id });
    } else if (present(ctx, stationId, station, e, deck))
      list.push({ kind: e.kind, id: e.id });
  }
  if (!list.length) return;
  const due = nowMs(ctx) + lockRules.reportSeconds * 1000;
  const row = {
    id: key(stationId, characterId, kind),
    stationId,
    characterId,
    kind,
    room: room ?? "",
    deck,
    x,
    y,
    eyes: JSON.stringify(list),
    detail,
    due,
    until: due + lockRules.searchSeconds * 1000,
    sent: false,
  };
  const t = ctx.db.witnessReport;
  if (t.id.find(row.id)) t.id.update(row);
  else t.insert(row);
  return row;
}
export function witnessWords(eye: Eye) {
  return eye.kind === "camera"
    ? "The operator saw you"
    : eye.kind === "guard"
      ? "A guard saw you"
      : eye.kind === "keeper"
        ? "Staff saw you"
        : "A drone saw you";
}
/** Recheck every sight beat, including before the deadline. A short stun interrupts a call too. */
export function receive(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  deliver: (r: Report) => boolean,
) {
  const t = ctx.db.witnessReport;
  if (!t) return;
  const now = nowMs(ctx);
  for (const r of [...t.by_station.filter(stationId)]) {
    if (r.until <= now || stationEvacuated(ctx, stationId)) {
      t.id.delete(r.id);
      continue;
    }
    if (r.sent) continue;
    if (!r.characterId) {
      // No identity is saved with a trace. A later look may find only the place.
      const beam = deckBeam(ctx, stationId, station, r.deck);
      const object = { x: r.x, y: r.y, heightM: 0.6, shows: 1 };
      if (
        beam &&
        eyesOn(ctx, stationId, station, r.deck, [r], now).some(
          (w) => inView(w, object) > 0 && eyeLine(beam)(w, object),
        )
      )
        t.id.update({
          ...r,
          sent: true,
          until: now + lockRules.searchSeconds * 1000,
        });
      continue;
    }
    const eyes = JSON.parse(r.eyes) as Eye[];
    const active = eyes.filter((e) =>
      present(ctx, stationId, station, e, r.deck),
    );
    const body = ctx.db.character.id.find(r.characterId);
    if (
      !active.length ||
      !body?.connected ||
      body.shipId !== stationId ||
      isDead(ctx, r.characterId)
    ) {
      t.id.delete(r.id);
      continue;
    }
    if (r.due > now) {
      if (active.length !== eyes.length)
        t.id.update({ ...r, eyes: JSON.stringify(active) });
      continue;
    }
    if (deliver(r)) t.id.update({ ...r, sent: true });
    else t.id.delete(r.id);
  }
}

export function heardByStaff(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  bang: Heard,
) {
  if (stationEvacuated(ctx, stationId)) return false;
  const hear = hears(ctx, stationId);
  const { deck } = bang;
  return (
    guardsOn(station, deck, nowMs(ctx)).some(
      (g) =>
        g.hearsM > 0 &&
        hear({ ...bang, metres: Math.min(g.hearsM, bang.metres) }, g),
    ) ||
    keepersOf(station).some(
      (k) =>
        k.deck === deck && present(ctx, stationId, station, k) && hear(bang, k),
    ) ||
    watchFloors(station, stationId, deck).some((id) =>
      [...ctx.db.stationDrone.by_arena.filter(id)].some(
        (d) =>
          d.intent !== "dead" &&
          d.intent !== "wake" &&
          hear(bang, { ...d, deck }),
      ),
    )
  );
}
/** The radio carries a room, never a suspect. Unheard traces await an actual look. */
export function investigate(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  at: { x: number; y: number; deck: number; room?: string },
  why: "lock" | "camera" | "trace" | "report",
  metres = 0,
) {
  const t = ctx.db.witnessReport;
  if (station.plan.id === "nelcynda" || !t || stationEvacuated(ctx, stationId))
    return false;
  const { deck, x, y } = at,
    now = nowMs(ctx),
    room = at.room ?? station.roomAt(deck, x, y)?.id ?? "";
  const sent =
    why === "report" ||
    (why !== "trace" &&
      (!!deskOperator(ctx, stationId, station, now) ||
        (metres > 0 &&
          heardByStaff(ctx, stationId, station, {
            x,
            y,
            deck,
            metres,
            atMs: now,
          }))));
  if (!sent && why !== "trace") return false;
  const kind = why + ":" + room,
    id = key(stationId, "", kind),
    old = t.id.find(id);
  if (old && old.until > now) return sent;
  const row = {
    id,
    stationId,
    characterId: "",
    kind,
    room,
    deck,
    x,
    y,
    eyes: "[]",
    detail: "",
    due: now,
    until: now + lockRules.searchSeconds * 1000,
    sent,
  };
  if (old) t.id.update(row);
  else t.insert(row);
  return sent;
}
