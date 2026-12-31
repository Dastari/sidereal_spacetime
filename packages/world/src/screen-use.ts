/** A public lamp, never a lock or a grant. The active page stays on its user's client. */
import {
  table,
  t,
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { linesInView } from "./factory-lines";
import { machineScreens, stationPageScreens } from "@sidereal/sim/page-screens";
import { canReachShop } from "@sidereal/sim/station-shops";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { activeCharacterFor } from "./active-character";
import { visibleBodiesToDraw } from "./construction-passenger-views";
import { isDead } from "./combat-damage";
import { stationPlace, upOnGantryM } from "./station-visit";
import { shopPlace } from "./station-shop-place";
import { isScreenIdBroken } from "@sidereal/sim/broken-screens";
import { reachNow } from "./seat-reach";
import {
  brokenScreensAt,
  isScreenBroken,
  SCREEN_BROKEN_NOTICE,
} from "./broken-screens";
import { isShipPageBroken, shipPageInReach } from "./ship-screens";

export const screenUse = table(
  {
    name: "screen_use",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    characterId: t.string().primaryKey(),
    shipId: t.string(),
    screenId: t.string(),
    x: t.f64(),
    y: t.f64(),
  },
);
export const busyGlass = t.row("BusyGlass", {
  screenId: t.string().primaryKey(),
});
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** Both the user and a neighbour must have sight of the actual line.
 * A busy lamp must not reveal a machine behind a closed door. */
function visibleMachines(
  ctx: Read,
  actor: NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>,
) {
  const here = stationPlace(ctx, actor);
  return machineScreens(
    [...linesInView(ctx)].map((line) => ({
      ...line,
      stateJson: ctx.db.factoryRun.lineId.find(line.id)?.stateJson,
    })),
    here?.deckId ??
      ctx.db.constructionLocation.characterId.find(actor.id)?.deckId,
    here?.deck ?? 0,
    here?.station,
  );
}
const machineId = (id: string) => id.startsWith("station:machine:");
function inReach(
  ctx: Read,
  actor: NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>,
  screenId: string,
) {
  if (!actor.connected || isDead(ctx, actor.id)) return false;
  const here = stationPlace(ctx, actor);
  if (machineId(screenId)) {
    const device = visibleMachines(ctx, actor).find((p) => p.id === screenId);
    const deckId =
      here?.deckId ??
      ctx.db.constructionLocation.characterId.find(actor.id)?.deckId;
    return (
      !!device &&
      !isScreenBroken(
        ctx.db,
        actor.shipId,
        deckId,
        device.room || undefined,
        screenId,
      ) &&
      (!here ||
        (here.room === device.room && Math.abs(upOnGantryM(here)) <= 0.6)) &&
      Math.hypot(actor.localX - device.at[0], actor.localY - device.at[1]) <=
        (reachNow(ctx, actor.id, "screen", device.reachM) ?? -1)
    );
  }
  if (!here) return shipPageInReach(ctx, screenId);
  const page = stationPageScreens(here.station).find((s) => s.id === screenId);
  if (
    !page?.reachM ||
    page.deck !== here.deck ||
    here.hangarId ||
    Math.abs(upOnGantryM(here)) > 0.6 ||
    isScreenBroken(ctx.db, here.stationId, here.deckId, page.room, screenId)
  )
    return false;
  const reach = reachNow(ctx, actor.id, "screen", page.reachM) ?? -1;
  if (
    (page.mount === "desk" && page.page !== "switches") ||
    (page.mount === "built" && page.page === "shop")
  ) {
    const place = shopPlace(ctx, actor),
      shop = stationShop(page.about, here.station.plan.id),
      layout = shop && shopLayout(here.station, shop);
    return !!(
      (page.mount === "desk" ||
        (here.room === page.room &&
          Math.hypot(here.x - page.at[0], here.y - page.at[1]) <= reach)) &&
      layout &&
      place?.visitor &&
      canReachShop(layout, place.visitor, undefined, reach)
    );
  }
  return (
    here.room === page.room &&
    Math.hypot(here.x - page.at[0], here.y - page.at[1]) <= reach
  );
}
function brokenForActor(
  ctx: Read,
  actor: NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>,
  screenId: string,
): boolean {
  const here = stationPlace(ctx, actor);
  if (machineId(screenId)) {
    const deckId =
      here?.deckId ??
      ctx.db.constructionLocation.characterId.find(actor.id)?.deckId;
    return isScreenBroken(ctx.db, actor.shipId, deckId, undefined, screenId);
  }
  if (!here) return isShipPageBroken(ctx, screenId);
  const page = stationPageScreens(here.station).find((s) => s.id === screenId);
  return (
    !!page &&
    page.deck === here.deck &&
    isScreenBroken(ctx.db, here.stationId, here.deckId, page.room, screenId)
  );
}
export function setScreenUse(ctx: Context, { screenId }: { screenId: string }) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return;
  const rows = ctx.db.screenUse,
    old = rows.characterId.find(actor.id);
  if (!screenId) {
    if (old) rows.characterId.delete(actor.id);
    return;
  }
  if (!inReach(ctx, actor, screenId)) {
    if (brokenForActor(ctx, actor, screenId))
      throw new SenderError(SCREEN_BROKEN_NOTICE);
    throw new SenderError("Go to the screen first");
  }
  if (old?.screenId === screenId && old.shipId === actor.shipId) return;
  const row = {
    characterId: actor.id,
    shipId: actor.shipId,
    screenId,
    x: actor.localX,
    y: actor.localY,
  };
  if (old) rows.characterId.update(row);
  else rows.insert(row);
}
export function checkScreenUse(ctx: Context) {
  const { db } = ctx;
  if (!db.screenUse) return;
  for (const row of [...db.screenUse.iter()]) {
    const actor = db.character.id.find(row.characterId);
    if (
      !actor ||
      actor.shipId !== row.shipId ||
      Math.hypot(actor.localX - row.x, actor.localY - row.y) > 0.4 ||
      !inReach({ db, sender: actor.owner }, actor, row.screenId)
    )
      db.screenUse.characterId.delete(row.characterId);
  }
}
export function visibleBusyScreens(ctx: Read) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || isDead(ctx, actor.id)) return [];
  const rows = [...ctx.db.screenUse.by_ship.filter(actor.shipId)].filter(
    (r) => r.characterId !== actor.id,
  );
  if (!rows.length) return [];
  const seen = new Set(
    visibleBodiesToDraw(ctx)?.bodies.map(({ body }) => body.id),
  );
  const ids = new Set(
    rows.filter((r) => seen.has(r.characterId)).map((r) => r.screenId),
  );
  const here = stationPlace(ctx, actor);
  const deckId =
    here?.deckId ??
    ctx.db.constructionLocation.characterId.find(actor.id)?.deckId;
  const broken = brokenScreensAt(ctx.db, actor.shipId, deckId);
  if (broken.size) {
    for (const id of [...ids]) if (isScreenIdBroken(broken, id)) ids.delete(id);
  }
  const machines = [...ids].filter(machineId);
  if (machines.length) {
    const visible = new Set(visibleMachines(ctx, actor).map((p) => p.id));
    for (const id of machines) if (!visible.has(id)) ids.delete(id);
  }
  return [...ids].map((screenId) => ({ screenId }));
}
