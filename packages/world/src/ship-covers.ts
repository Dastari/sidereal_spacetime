/**
 * Covers on ships (`content/ship-covers.ts`): looks only. A fitted one is no item row, its id stands in
 * `ship_cover`, so it is never in two places. Taken off, it is the same item again.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  coverKindsFor,
  SHIP_COVERS,
  shipCover,
} from "@sidereal/content/ship-covers";
import { isTestCopy } from "./armoury";
import { prefabBindingOf } from "./combat-damage";
import { transaction } from "./inventory";
import { detachCarried, returnToBags } from "./item-fitting";
import { recordLifecycleEvent } from "./lifecycle";
import { visibleShipIds } from "./shared-world-views";
import { requireAuthorizedShipActor } from "./ship-mounts";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Mutation = Parameters<typeof transaction>[1];
function fail(message: string): never {
  throw new SenderError(message);
}
const keyOf = (shipId: string, kind: string) => `${shipId}/${kind}`;

/** Fit a carried cover to the own ship, or take the one it has off again. */
export function fitShipCover(
  ctx: Context,
  args: Mutation & { shipId: string; kind: string; on: boolean },
) {
  const cover = shipCover(args.kind) ?? fail("No such cover");
  transaction(
    ctx,
    args,
    "fit-ship-cover",
    [args.shipId, args.kind, String(args.on)],
    (a) => {
      const { instance } = requireAuthorizedShipActor(ctx, args.shipId);
      const key = keyOf(args.shipId, cover.kind),
        row = ctx.db.shipCover.key.find(key);
      const note = (id: string, now: string) =>
        recordLifecycleEvent(
          ctx,
          {
            objectId: id,
            objectKind: "item",
            definitionRef: cover.id,
            frameId: args.shipId,
          },
          "object.updated",
          {
            causationId: a.causationId ?? `ship-cover:${a.actor.id}`,
            actorId: a.actor.id,
          },
          { cover: now, ship: args.shipId },
        );
      if (!args.on) {
        if (!row) fail("The ship has no such cover");
        returnToBags(
          ctx,
          a,
          row.itemId,
          cover.id,
          cover.name.toLowerCase(),
          row.source,
        );
        ctx.db.shipCover.key.delete(key);
        note(row.itemId, "off");
        return;
      }
      if (row) fail("The ship has them already");
      const components =
        (instance && prefabBindingOf(instance))?.doc.mounts.map(
          (m) => m.component,
        ) ?? [];
      if (!coverKindsFor(components).includes(cover.kind))
        fail("Nothing on this ship takes them");
      const item =
        a.data.items.find(
          (i) =>
            i.definitionId === cover.id &&
            a.carriedContainer(i.containerId) &&
            !isTestCopy(ctx, i.id),
        ) ?? fail(`Carry the ${cover.name.toLowerCase()} first`);
      const source = detachCarried(ctx, a.actor.id, item.id);
      ctx.db.shipCover.insert({
        key,
        shipId: args.shipId,
        kind: cover.kind,
        itemId: item.id,
        fittedMicros: ctx.timestamp.microsSinceUnixEpoch,
        source,
      });
      note(item.id, "on");
    },
  );
}

/** For everybody who sees the ship from near by, and the people aboard: its look, no item ids. */
export function visibleShipCovers(ctx: ReadContext) {
  return visibleShipIds(ctx).flatMap((shipId) => {
    const on = new Set(
      [...ctx.db.shipCover.by_ship.filter(shipId)].map((row) => row.kind),
    );
    const kinds = SHIP_COVERS.map((c) => c.kind).filter((kind) => on.has(kind));
    return kinds.length ? [{ shipId, kinds: kinds.join(",") }] : [];
  });
}
