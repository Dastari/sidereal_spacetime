/**
 * Hands at work, for other people's eyes: a push on a button, typing, mending, going through a
 * crate. The client says what its player's body does; nothing is decided by it. The work itself has
 * its own reducers and rules.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { visibleBodiesToDraw } from "./construction-passenger-views";
import { seesOutside } from "./eva";
import { spaceObserver } from "./shared-world-views";
import { shipMotionOf } from "./ship-motion";
import { worldToShip } from "@sidereal/sim/eva";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
  projectCargoFootprintToShipLocal,
} from "@sidereal/sim/cargo-containers";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { shipPrefabBinding } from "./ship-logic";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** Part of the database: some callers and tests describe only the tables they use. */
type WorkDb = Partial<Pick<Context["db"], "crewWork">>;

export const CREW_WORK_KINDS: ReadonlySet<string> = new Set([
  "touch",
  "type",
  "search",
  "mend",
  "pick",
  "cut",
  /** With somebody, and before something to read. */
  "talk",
  "read",
]);
/** What only the server says: a load has gone into a storage or come out of it. */
export type LoadWork = "stow" | "fetch";
/** And a small thing, with one hand: up from where it was, or put there. */
export type HandWork = "take" | "give";
/** What is used up out of the bag goes to the mouth, or to the suit. */
export type UseAt = "mouth" | "suit";
/** Nobody works on something further away than this, metres. */
const REACH_M = 3.5,
  HIGHEST_M = 3;
/** Two starts closer together than this are one. */
const AGAIN_MICROS = 150_000n;

/** Where the body is, in the frame of its own ship: the places of its work are in that, outside too. */
function placeOf(
  ctx: Context,
  actor: { id: string; shipId: string; localX: number; localY: number },
) {
  const body = ctx.db.evaBody.characterId.find(actor.id);
  if (!body) return [actor.localX, actor.localY] as const;
  const ship = shipMotionOf(ctx.db, actor.shipId);
  if (!ship || ship.systemId !== body.systemId) return undefined;
  return worldToShip(ship, [body.x, body.y]);
}

export function setCrewWork(
  ctx: Context,
  args: { kind: string; x: number; y: number; heightM: number },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Enter the lab first");
  if (!args.kind) return endCrewWork(ctx, actor.id);
  const at = CREW_WORK_KINDS.has(args.kind) && placeOf(ctx, actor);
  if (
    !at ||
    !(Math.hypot(args.x - at[0], args.y - at[1]) <= REACH_M) ||
    !(args.heightM >= 0 && args.heightM <= HIGHEST_M)
  )
    throw new SenderError("Invalid input");
  const old = ctx.db.crewWork.characterId.find(actor.id);
  if (
    old?.kind === args.kind &&
    ctx.timestamp.microsSinceUnixEpoch < old.startedMicros + AGAIN_MICROS
  )
    return;
  beginCrewWork(ctx, actor, args.kind, [args.x, args.y], args.heightM);
}

/** Work that a rule of its own has begun: the server knows where. */
export function beginCrewWork(
  ctx: { db: WorkDb; timestamp: Context["timestamp"] },
  { id, shipId }: { id: string; shipId: string },
  kind: string,
  [x, y]: readonly [number, number],
  heightM: number,
) {
  const table = ctx.db.crewWork;
  if (!table) return;
  const startedMicros = ctx.timestamp.microsSinceUnixEpoch;
  const row = {
    ...{ characterId: id, shipId, kind, x, y, heightM, startedMicros },
    ...{ thing: "", passedMicros: 0n },
  };
  if (table.characterId.find(id)) table.characterId.update(row);
  else table.insert(row);
}

/** How high hands reach into furniture, metres over the floor. */
const SHELF_M = 0.9,
  /** As far as a load is in from the side of a crate. */
  EDGE_M = 0.25;
/** Where hands go to a storage: its nearest part, not its middle, for a long crate is served where the
 * body stands. */
export function placeAtStorage(
  ctx: Pick<Context, "db">,
  actor: { localX: number; localY: number },
  storageId: string,
) {
  const box = ctx.db.inventoryContainer.id.find(storageId),
    crate = ctx.db.shipCargoContainer?.id.find(storageId),
    spec = crate && cargoContainerSpec(crate.sizeClass);
  if (!box) return undefined;
  if (!crate || !spec)
    return { at: [box.localX, box.localY] as const, heightM: SHELF_M };
  const { width, height } = cargoFootprintForRotation(
      spec,
      crate.quarterTurns,
    )!,
    binding = shipPrefabBinding(ctx.db, crate.shipId),
    corners = projectCargoFootprintToShipLocal({
      ...{ x: crate.x, y: crate.y, width, height, quarterTurns: 0 },
      prefabOriginM: binding ? prefabOrigin(binding.doc) : undefined,
    }).cellPolygonM;
  const near = (axis: 0 | 1, n: number) => {
    const all = corners.map((c) => c[axis]);
    return Math.max(
      Math.min(...all) + EDGE_M,
      Math.min(Math.max(...all) - EDGE_M, n),
    );
  };
  return {
    at: [near(0, actor.localX), near(1, actor.localY)] as const,
    heightM: crate.baseZM + spec.heightM / 2,
  };
}

/** One shows what passes through the hands at most this often: a whole locker is emptied in one go. */
const PASS_MICROS = 700_000n;
/**
 * For everybody's eyes: a thing in the hand, out of a storage or into it, up from the floor or down to
 * it, over a counter. Whoever has a window open there stays at that; without one the body turns to the
 * place for a moment.
 */
export function showPassing(
  ctx: Context,
  actor: { id: string; shipId: string; localX: number; localY: number },
  way: HandWork,
  definitionId: string,
  place?: ReturnType<typeof placeAtStorage>,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    old = ctx.db.crewWork?.characterId.find(actor.id);
  if (!ctx.db.crewWork || (old && now < old.passedMicros + PASS_MICROS)) return;
  const passed = {
    thing: (way === "take" ? "+" : "-") + definitionId,
    passedMicros: now,
  };
  if (old && /^(search|type|talk|read)$/.test(old.kind)) {
    ctx.db.crewWork.characterId.update({ ...old, ...passed });
    return;
  }
  if (!place) return;
  beginCrewWork(ctx, actor, way, place.at, place.heightM);
  const row = ctx.db.crewWork.characterId.find(actor.id)!;
  ctx.db.crewWork.characterId.update({ ...row, ...passed });
}

/** For everybody's eyes: something out of the bag is swallowed, or goes into the suit. Hands that are at a
 * window or a tool stay at it. */
export function showUse(
  ctx: Context,
  actor: { id: string; shipId: string; localX: number; localY: number },
  definitionId: string,
  at: UseAt,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    old = ctx.db.crewWork?.characterId.find(actor.id);
  if (
    !ctx.db.crewWork ||
    (old && CREW_WORK_KINDS.has(old.kind) && old.kind !== "touch") ||
    (old && now < old.passedMicros + PASS_MICROS)
  )
    return;
  const place = placeOf(ctx, actor);
  if (!place) return;
  beginCrewWork(ctx, actor, "use", place, at === "mouth" ? 1.3 : 0.9);
  const row = ctx.db.crewWork.characterId.find(actor.id)!;
  ctx.db.crewWork.characterId.update({
    ...row,
    thing: "=" + definitionId,
    passedMicros: now,
  });
}

/** Hands down again: it is done, or the body walks on or falls. */
export function endCrewWork(ctx: { db: WorkDb }, characterId: string) {
  if (ctx.db.crewWork?.characterId.find(characterId))
    ctx.db.crewWork.characterId.delete(characterId);
}

export const crewWorkProjection = t.row("CrewWorkReading", {
  characterId: t.string().primaryKey(),
  kind: t.string(),
  x: t.f32(),
  y: t.f32(),
  heightM: t.f32(),
  startedMicros: t.u64(),
  thing: t.string(),
  passedMicros: t.u64(),
});
/** The own body and the others the caller sees. Reads nobody's position while nobody else there is
 * at work. */
export function visibleCrewWork(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const at = new Map(
    [...ctx.db.crewWork.by_ship.filter(actor.shipId)].map((row) => [
      row.characterId,
      row,
    ]),
  );
  const own = at.get(actor.id),
    rows = own ? [own] : [];
  if (own) at.delete(actor.id);
  if (at.size)
    for (const { body } of visibleBodiesToDraw(ctx)?.bodies ?? []) {
      const row = at.get(body.id);
      if (row && at.delete(body.id)) rows.push(row);
    }
  // Who is left may be at work outside, and is seen there or not.
  let origin: ReturnType<typeof spaceObserver>;
  for (const row of at.values()) {
    const body = ctx.db.evaBody.characterId.find(row.characterId);
    if (body && (origin ??= spaceObserver(ctx)) && seesOutside(origin, body))
      rows.push(row);
  }
  return rows.map(({ shipId: _, ...row }) => row);
}
