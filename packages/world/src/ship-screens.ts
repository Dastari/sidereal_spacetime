/**
 * The camera screens inside a ship (#1761): which cameras a wall screen is connected to, which one each
 * screen shows, and which outside cameras work. A crew member at a powered screen may see its selected room
 * only for the duration of the visit. The rules are on the wiki:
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
  turnedCamera,
  type StationScreen,
} from "@sidereal/content/station-screens";
import {
  MAX_WIRED_CAMERAS,
  shipCameras,
  shipDeskGlasses,
  shipScreens,
  type ShipCamera,
} from "@sidereal/sim/ship-cameras";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { isShipPageScreen } from "@sidereal/sim/page-screens";
import { currentShipPower } from "./ship-power";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { isScreenBroken, SCREEN_BROKEN_NOTICE } from "./broken-screens";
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
  readonly doc: ShipPrefabDocumentV1;
  readonly desks: ReturnType<typeof shipDeskGlasses>;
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
        doc,
        desks: shipDeskGlasses(doc),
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
  return plan && (plan.screens.size || plan.desks.length)
    ? { actor, shipId, owns, plan, deckId: visit.deckId }
    : undefined;
}

type Aboard = NonNullable<ReturnType<typeof aboard>>;

/** The same test for the choice and the picture, including the side of the wall. */
function atGlass(
  ctx: ReadContext,
  { actor, plan, deckId }: Aboard,
  screen: Pick<StationScreen, "at" | "deck" | "facingDeg" | "room">,
) {
  const { id, localX, localY } = actor,
    x = localX - screen.at[0],
    y = localY - screen.at[1],
    distance = Math.hypot(x, y),
    way = (screen.facingDeg * Math.PI) / 180;
  if (
    distance > SCREEN_REACH_M ||
    distance > (reachNow(ctx, id, "screen", SCREEN_REACH_M) ?? -1) ||
    x * Math.sin(way) + y * Math.cos(way) < 0 ||
    ctx.db.constructionDeck.id.find(deckId)?.sourceDeckId !==
      `deck-${screen.deck}`
  )
    return false;
  const room = plan.doc.rooms.find(
    (r) => r.id === screen.room && r.deck === screen.deck,
  );
  if (!room) return false;
  const toShip = prefabToShipMetres(plan.doc),
    [a, b, c, d] = room.rect,
    [right, bottom] = toShip([a, b]),
    [left, top] = toShip([c, d]);
  return localX >= left && localX < right && localY >= bottom && localY < top;
}

/** Whether a ship screen page is currently broken for the caller. */
export function isShipPageBroken(ctx: ReadContext, id: string): boolean {
  const here = aboard(ctx);
  if (!here) return false;
  const desk = here.plan.desks.find((d) => d.id === id);
  if (desk)
    return isScreenBroken(ctx.db, here.shipId, here.deckId, desk.room, desk.id);
  const screen = here.plan.screens.get(
    id.startsWith("page:") ? id.slice(5) : id,
  );
  return (
    !!screen &&
    isScreenBroken(ctx.db, here.shipId, here.deckId, screen.room, screen.id)
  );
}

/** A presence lamp grants no access to the page or the selected room. */
export function shipPageInReach(ctx: ReadContext, id: string) {
  const here = aboard(ctx);
  if (!here || !currentShipPower(ctx, here.shipId)?.corePowered) return false;
  const desk = here.plan.desks.find((d) => d.id === id);
  if (desk)
    return (
      here.owns &&
      !isScreenBroken(ctx.db, here.shipId, here.deckId, desk.room, desk.id) &&
      Math.hypot(
        here.actor.localX - desk.at[0],
        here.actor.localY - desk.at[1],
      ) <= desk.reachM &&
      atGlass(ctx, here, desk)
    );
  const screen = here.plan.screens.get(
    id.startsWith("page:") ? id.slice(5) : id,
  );
  return (
    !!screen &&
    !isScreenBroken(ctx.db, here.shipId, here.deckId, screen.room, screen.id) &&
    Math.hypot(
      here.actor.localX - screen.at[0],
      here.actor.localY - screen.at[1],
    ) <= (screen.page ? 2.6 : 1.8) &&
    (screen.page
      ? screen.id
      : isShipPageScreen(screen.id)
        ? here.owns
          ? `page:${screen.id}`
          : ""
        : screen.id) === id &&
    atGlass(ctx, here, screen)
  );
}

/** The picture gives no reach into storage or controls. Only the room document
 * and the named glass use this permission. */
function watching(ctx: ReadContext, here: Aboard, panels: readonly Panel[]) {
  const seen = new Map<string, string>();
  if (here.owns || isDead(ctx, here.actor.id)) return seen;
  for (const screen of here.plan.screens.values()) {
    if (
      isShipPageScreen(screen.id) ||
      isScreenBroken(
        ctx.db,
        here.shipId,
        here.deckId,
        screen.room,
        screen.id,
      ) ||
      !atGlass(ctx, here, screen)
    )
      continue;
    const panel = panels.find((p) => p.screenId === screen.id);
    const id = panel?.chosen || panel?.wired[0] || screen.slots[0]?.camera;
    if (!id || (screen.page === "cameras" && !panel?.wired.includes(id)))
      continue;
    const room = here.plan.cameras.get(id)?.room;
    if (!room) continue;
    if (!seen.size && !currentShipPower(ctx, here.shipId)?.corePowered) break;
    seen.set(screen.id, room);
  }
  return seen;
}
export function crewCameraRooms(ctx: ReadContext, shipId: string) {
  const here = aboard(ctx);
  if (!here || here.shipId !== shipId) return new Set<string>();
  return new Set(
    watching(
      ctx,
      here,
      ctx.db.shipScreen.shipId.find(shipId)?.panels ?? [],
    ).values(),
  );
}

export function ownShipScreens(ctx: ReadContext) {
  const here = aboard(ctx);
  if (!here) return [];
  const { shipId } = here,
    row = ctx.db.shipScreen.shipId.find(shipId) ?? {
      shipId,
      out: "",
      panels: [],
    };
  return [
    { ...row, insideScreens: [...watching(ctx, here, row.panels).keys()] },
  ];
}

/** Whoever does something at a screen stands before it, or sits in its reach. */
function atScreen(ctx: Context, shipId: string, screenId: string) {
  const here = aboard(ctx, ctx.timestamp.microsSinceUnixEpoch);
  if (!here || here.shipId !== shipId || isDead(ctx, here.actor.id))
    throw new SenderError("Not possible now");
  const screen = here.plan.screens.get(screenId);
  if (!screen) throw new SenderError("There is no such screen");
  if (!atGlass(ctx, here, screen))
    throw new SenderError("Go to the screen first");
  if (isScreenBroken(ctx.db, shipId, here.deckId, screen.room, screen.id))
    throw new SenderError(SCREEN_BROKEN_NOTICE);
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
    old = panelOf(ctx.db, shipId, screenId);
  // The crew's copy of a refitted ship omits unseen rooms and their cameras.
  // Resolve a desk turn here without sending the other rooms' names or positions.
  if (!screen.page && (cameraId === "next" || cameraId === "previous"))
    cameraId =
      turnedCamera(
        [...plan.cameras.values()],
        old.chosen || screen.slots[0]!.camera,
        cameraId === "next" ? 1 : -1,
      ) ?? "";
  const camera = plan.cameras.get(cameraId);
  if (
    !camera ||
    (screen.page === "cameras" && !old.wired.includes(cameraId)) ||
    !currentShipPower(ctx, shipId)?.corePowered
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
  if (!currentShipPower(ctx, shipId)?.corePowered)
    throw new SenderError("The screen has no power");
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
