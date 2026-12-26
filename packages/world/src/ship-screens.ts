/**
 * The camera screens inside a ship (#1761): which cameras a wall screen is connected to, which one each
 * screen shows, and which outside cameras work. The pictures are made by the client from what it is told
 * of the ship anyway, so nobody learns more through them. The rules are on the wiki:
 * Design/Features/Proposed/Screens in the World.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { isShipCamera } from "@sidereal/content/ship-cameras";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import {
  SCREEN_REACH_M,
  type StationScreen,
} from "@sidereal/content/station-screens";
import {
  MAX_WIRED_CAMERAS,
  shipCameras,
  shipScreens,
  type ShipCamera,
} from "@sidereal/sim/ship-cameras";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { isDead, prefabBindingOf } from "./combat-damage";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { reachNow } from "./seat-reach";
import { isShipCrew } from "./ship-crew-access";
import { mountsOut } from "./ship-lamps";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Row = NonNullable<
  ReturnType<Context["db"]["shipScreen"]["shipId"]["find"]>
>;
type Panel = Row["panels"][number];
interface Plan {
  readonly cameras: ReadonlyMap<string, ShipCamera>;
  readonly screens: ReadonlyMap<string, StationScreen>;
  /** Outside cameras that stand on a mount. */
  readonly mounts: readonly string[];
}
const plans = new WeakMap<ShipPrefabDocumentV1, Plan>();
function planOf(db: ReadContext["db"], shipId: string): Plan | undefined {
  const instance = db.constructionInstance.id.find(shipId),
    doc = instance && prefabBindingOf(instance)?.doc;
  if (!doc) return undefined;
  let plan = plans.get(doc);
  if (!plan)
    plans.set(
      doc,
      (plan = {
        cameras: new Map(shipCameras(doc).map((c) => [c.id, c])),
        screens: new Map(shipScreens(doc).map((s) => [s.id, s])),
        mounts: doc.mounts.flatMap(({ id, component }) =>
          isShipCamera(component) ? [id] : [],
        ),
      }),
    );
  return plan;
}

/** The ship whose screens the caller may read: aboard the own ship, or as its crew. */
function aboard(ctx: ReadContext, now?: bigint) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return undefined;
  const { id, shipId } = actor,
    visit = ctx.db.constructionLocation.characterId.find(id);
  if (visit?.instanceId !== shipId || ctx.db.evaBody.characterId.find(id))
    return undefined;
  const owns = ownedGameShipAccess(ctx, shipId, visit.deckId, now).useObjects;
  if (!owns && !isShipCrew(ctx, actor, shipId, now)) return undefined;
  const plan = planOf(ctx.db, shipId);
  return plan?.screens.size ? { actor, shipId, owns, plan } : undefined;
}

export function ownShipScreens(ctx: ReadContext) {
  const here = aboard(ctx);
  if (!here) return [];
  const { shipId } = here,
    row = ctx.db.shipScreen.shipId.find(shipId);
  return [row ?? { shipId, out: "", panels: [] }];
}

/** Whoever does something at a screen stands before it, or sits in its reach. */
function atScreen(ctx: Context, shipId: string, screenId: string) {
  const here = aboard(ctx, ctx.timestamp.microsSinceUnixEpoch);
  if (!here || here.shipId !== shipId || isDead(ctx, here.actor.id))
    throw new SenderError("Not possible now");
  const screen = here.plan.screens.get(screenId);
  if (!screen) throw new SenderError("There is no such screen");
  const { id, localX, localY } = here.actor,
    [x, y] = [localX - screen.at[0], localY - screen.at[1]],
    way = (screen.facingDeg * Math.PI) / 180;
  if (
    Math.hypot(x, y) > (reachNow(ctx, id, "screen", SCREEN_REACH_M) ?? -1) ||
    // Not through the wall it hangs on.
    x * Math.sin(way) + y * Math.cos(way) < 0
  )
    throw new SenderError("Go to the screen first");
  return { ...here, screen };
}
function save(
  { db }: Pick<Context, "db">,
  shipId: string,
  { cameras, screens }: Plan,
  next: Panel,
) {
  const row = db.shipScreen.shipId.find(shipId),
    // What has been taken out of the ship since goes with the next change.
    panels = [
      ...(row?.panels ?? []).filter(
        ({ screenId }) => screenId !== next.screenId && screens.has(screenId),
      ),
      next,
    ].map((panel) => ({
      ...panel,
      wired: panel.wired.filter((id) => cameras.has(id)),
      chosen: cameras.has(panel.chosen) ? panel.chosen : "",
    }));
  if (row) db.shipScreen.shipId.update({ ...row, panels });
  else db.shipScreen.insert({ shipId, out: "", panels });
}
const panelOf = (db: Context["db"], shipId: string, screenId: string): Panel =>
  db.shipScreen.shipId
    .find(shipId)
    ?.panels.find((panel) => panel.screenId === screenId) ?? {
    ...{ screenId, wired: [], chosen: "" },
  };

/** Puts another camera on a screen, for everybody aboard. */
export function chooseShipScreen(
  ctx: Context,
  {
    shipId,
    screenId,
    cameraId,
  }: { shipId: string; screenId: string; cameraId: string },
) {
  const { plan, screen, owns } = atScreen(ctx, shipId, screenId),
    camera = plan.cameras.get(cameraId),
    old = panelOf(ctx.db, shipId, screenId);
  if (
    !camera ||
    (screen.page === "cameras" && !old.wired.includes(cameraId)) ||
    // Crew have no picture of the rooms, so they do not take one away with them.
    (camera.room && !owns)
  )
    throw new SenderError("This screen does not show that camera");
  if (old.chosen !== cameraId)
    save(ctx, shipId, plan, { ...old, chosen: cameraId });
}

/** The owner connects a camera of the ship to a wall screen, or takes it off. */
export function wireShipScreen(
  ctx: Context,
  {
    shipId,
    screenId,
    cameraId,
    wired,
  }: { shipId: string; screenId: string; cameraId: string; wired: boolean },
) {
  const { plan, screen, owns } = atScreen(ctx, shipId, screenId);
  if (!owns) throw new SenderError("Only the owner connects cameras");
  if (screen.page !== "cameras")
    throw new SenderError("This screen has all cameras already");
  if (!plan.cameras.has(cameraId))
    throw new SenderError("There is no such camera");
  const old = panelOf(ctx.db, shipId, screenId),
    rest = old.wired.filter((id) => id !== cameraId && plan.cameras.has(id));
  if (old.wired.includes(cameraId) === wired) return;
  if (wired && rest.length >= MAX_WIRED_CAMERAS)
    throw new SenderError(
      `This screen takes ${MAX_WIRED_CAMERAS} cameras at most`,
    );
  save(ctx, shipId, plan, {
    screenId,
    wired: wired ? [...rest, cameraId] : rest,
    // The one just connected is the one to look at.
    chosen: wired ? cameraId : old.chosen === cameraId ? "" : old.chosen,
  });
}

/** After a power solve that changed: which outside cameras have a picture. */
export function noteCameraPower(db: Context["db"], shipId: string) {
  // The table is missing in the small databases of older tests.
  if (!db.shipScreen) return;
  const mounts = planOf(db, shipId)?.mounts ?? [],
    row = db.shipScreen.shipId.find(shipId),
    out = mountsOut(db, shipId, mounts).join();
  if (out === (row?.out ?? "")) return;
  if (row) db.shipScreen.shipId.update({ ...row, out });
  else db.shipScreen.insert({ shipId, out, panels: [] });
}
