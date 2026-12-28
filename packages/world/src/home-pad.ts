/** Stamp the shared pad plan onto the fixed bow of an XL player station. */
import { HOME_PAD, HOME_PAD_PLAN, homePadId } from "@sidereal/content/home-pad";
import {
  defineSetting,
  economyFactors,
} from "@sidereal/content/economy-factors";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { stationToWorld, worldToStation } from "@sidereal/sim/station-docking";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
import { walkFrom } from "@sidereal/sim/ship-build-check";
import { shipSizeProblem } from "./hull-plans";
import { connectedActor } from "./cargo-containers";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { atStationBuilder } from "./station-builder";
import { availableMaterials, takeMaterials } from "./ship-build-queue";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, shipMotionsIn, type ShipMotionRow } from "./ship-motion";
import {
  writeStation,
  placeOnStation,
  returnToShip,
} from "./station-plan-host";
import { rockInCircle } from "./asteroid-fields";
import { wakeShipPower } from "./ship-rest";
import { roomForPad } from "./ship-power";
import { placedTileSize } from "@sidereal/content/construction-grammar";
import { padDemandW, padInstalled } from "./home-pad-power";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
const stock = Object.entries({
  "metal-frame": 300,
  "alloy-sheet": 600,
  servo: 60,
  "logic-board": 30,
  "battery-cell": 60,
}).map(([id, base]) => ({
  id,
  price: defineSetting({
    id: "home-pad:" + id,
    group: "Station hangar",
    name: "Pad and hangar · " + id.replaceAll("-", " "),
    unit: "units",
    base,
    min: 1,
    max: 100000,
  }),
}));
export const padBill = () =>
  Object.fromEntries(
    stock.map(({ id, price }) => [id, price.read(economyFactors())]),
  );
const { coreEnd, stern, halfWidth, lobbyHalf, length } = HOME_PAD;
export const BOW_BUSY =
  "Clear the bow for the hangar and the passage from Build Control";
export function padOverlap(design: ShipPrefabDocumentV1) {
  // Checking every volume also protects the three levels below the bay and the deck above.
  return (
    design.volumes.some((v) =>
      v.tiles.some((tile) => {
        const [dx, dy] = placedTileSize(tile);
        return (
          (tile.x + dx > stern &&
            tile.y < halfWidth &&
            tile.y + dy > -halfWidth) ||
          (tile.x + dx > coreEnd &&
            tile.y < lobbyHalf &&
            tile.y + dy > -lobbyHalf)
        );
      }),
    ) ||
    design.mounts.some(
      ({ at: [x, y] }) =>
        (x >= stern && Math.abs(y) <= halfWidth) ||
        (x >= coreEnd && Math.abs(y) <= lobbyHalf),
    )
  );
}
export function padInWay(db: Db, shipId: string, design: ShipPrefabDocumentV1) {
  if (
    padInstalled(db, shipId) &&
    (padOverlap(design) || !passageClear(db, shipId, design))
  )
    throw new SenderError(BOW_BUSY);
}
function passageClear(db: Db, id: string, design: ShipPrefabDocumentV1) {
  const binding = shipPrefabBinding(db, id);
  return (
    binding &&
    walkFrom(prefabWalkFrame(design, binding.catalog), [0, -6.5]).some(
      ([x, y]) => Math.abs(x - 2) <= 0.8 && y >= 6.4 && y <= 7,
    )
  );
}
function padPose(motion: ShipMotionRow, design: ShipPrefabDocumentV1) {
  const [ox, oy] = prefabOrigin(design);
  const [x, y] = stationToWorld(motion, [oy, length - ox]);
  return {
    x,
    y,
    heading: motion.heading - Math.PI / 2,
    systemId: motion.systemId,
  };
}
export function blocksPad(
  host: { x: number; y: number; heading: number },
  point: { x: number; y: number },
  radius: number,
) {
  const [x, y] = worldToStation(host, [point.x, point.y]);
  // Keep the bay mouth clear for the whole length of an approaching S hull.
  return (
    Math.hypot(
      Math.max(-HOME_PAD_PLAN.rooms[0]!.rect[2] - x, 0, x - (length - stern)),
      Math.max(0, Math.abs(y) - halfWidth),
    ) < radius ||
    Math.hypot(
      Math.max(length - stern - x, 0, x - HOME_PAD.passage),
      Math.max(0, Math.abs(y) - lobbyHalf),
    ) < radius
  );
}
function siteProblem(
  ctx: Context,
  actorId: string,
  id: string,
  design: ShipPrefabDocumentV1,
) {
  const { db } = ctx;
  if (
    design.id !== "ind.s.station-core" ||
    shipSizeProblem(ctx, actorId, undefined, "XL")
  )
    return "Learn the XL hull plan to fit a landing pad";
  if (
    db.shipBuildQueue.shipId.find(id) ||
    [...db.shipBuildQueue.by_character.filter(actorId)].some(
      (q) => q.stationId === id,
    )
  )
    return "Finish construction here first";
  if (padOverlap(design) || !passageClear(db, id, design)) return BOW_BUSY;
  if (!roomForPad(ctx, id))
    return "Provide " + padDemandW() / 1000 + " kW spare on the station grid";
  const motion = shipMotionOf<ShipMotionRow>(db, id)!;
  const host = padPose(motion, design);
  for (const other of shipMotionsIn<ShipMotionRow>(db, host.systemId)) {
    if (
      other.shipId === id ||
      Math.hypot(other.x - host.x, other.y - host.y) > 250
    )
      continue;
    if (
      blocksPad(
        host,
        other,
        shipPrefabBinding(db, other.shipId)?.eva.radiusM ?? 10,
      )
    )
      return "Move the ship beside the bow or in the approach";
  }
  for (const x of [-20, 20]) {
    const [a, b] = stationToWorld(host, [x, 0]);
    if (
      rockInCircle(db, host.systemId, { x: a, y: b }, Math.hypot(22, halfWidth))
    )
      return "A rock blocks this bay or its approach";
  }
}
export function homePadQuote(
  ctx: Context,
  actorId: string,
  shipId: string,
  design: ShipPrefabDocumentV1,
) {
  if (padInstalled(ctx.db, shipId)) return;
  const bill = padBill(),
    kw = padDemandW() / 1000;
  const problem = siteProblem(ctx, actorId, shipId, design);
  const have = availableMaterials(ctx, actorId, shipId, "");
  const short = Object.entries(bill)
    .filter(([id, n]) => (have.get(id) ?? 0) < n)
    .map(([id, n]) => n - (have.get(id) ?? 0) + " " + id.replaceAll("-", " "));
  return {
    bill,
    kw,
    problem:
      problem ??
      (short.length ? "Bring to a cargo grid · " + short.join(", ") : ""),
  };
}
export function stampHomePad(
  ctx: Context,
  args: {
    shipId: string;
    expectedRevision: bigint;
    quote: string;
    operationId: string;
  },
) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    { shipId, expectedRevision } = args;
  const operationId = "home-pad:" + args.operationId,
    request = JSON.stringify([shipId, String(expectedRevision), args.quote]);
  const receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  if (!atStationBuilder(db, actor.id, shipId))
    throw new SenderError("Use your own station build console");
  const design = shipPrefabBinding(db, shipId)?.doc;
  if (
    !design ||
    db.constructionInstance.id.find(shipId)?.revision !== expectedRevision
  )
    throw new SenderError("Read the station plan again");
  const offer = homePadQuote(ctx, actor.id, shipId, design);
  if (!offer) throw new SenderError("The station has a landing pad already");
  if (offer.problem) throw new SenderError(offer.problem);
  if (args.quote !== JSON.stringify(offer))
    throw new SenderError("Check the new hangar bill first");
  const stationId = homePadId(shipId);
  if (db.stationPlanHost.stationId.find(stationId))
    throw new SenderError("The bay is occupied");
  takeMaterials(ctx, actor, shipId, "", offer.bill);
  writeStation(ctx, {
    ...padPose(shipMotionOf<ShipMotionRow>(db, shipId)!, design),
    stationId,
    planId: HOME_PAD_PLAN.id,
    planRevision: HOME_PAD_PLAN.revision,
    name: db.ship.id.find(shipId)!.name.slice(0, 48) + " · Hangar",
    factionId: "industrial",
    stage: "found",
  });
  wakeShipPower(db, shipId);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    operationId,
    stationId,
    kind: "home-pad",
    request,
    targetId: shipId,
    creditsDelta: 0n,
    resultingRevision: expectedRevision,
  });
}

/** The lobby ends at the fore bulkhead of Build Control. Only a step
 * through that two metre opening changes the character's deck authority. */
export function crossHomePad(
  ctx: Context,
  actor: ReturnType<typeof connectedActor>,
  command: { dx: number; dy: number },
) {
  const { db } = ctx;
  if (!actor.connected) return false;
  const { shipId, localX: x, localY: y } = actor;
  if (shipId.startsWith("pad-")) {
    if (command.dx <= 0 || x < HOME_PAD.passage - 0.6 || Math.abs(y - 2) > 0.8)
      return false;
    const core = shipId.slice(4),
      visit = db.stationVisit.characterId.find(actor.id);
    if (
      visit?.deck !== HOME_PAD.deck ||
      visit.linkId ||
      visit.hangarId ||
      db.ownStation.shipId.find(core)?.characterId !== actor.id ||
      !padInstalled(db, core)
    )
      return false;
    return returnToShip(ctx, actor.id, { shipId: core, x: 2, y: 6 });
  }
  if (
    command.dy <= 0 ||
    Math.abs(x - 2) > 0.8 ||
    y < 6.4 ||
    y > 7 ||
    !atStationBuilder(db, actor.id, shipId) ||
    !padInstalled(db, shipId)
  )
    return false;
  if (
    db.station.shipId.find(shipId)?.occupantId === actor.id ||
    db.constructionPilotSeat.characterId.find(actor.id) ||
    db.couchSeat.characterId.find(actor.id)
  )
    return false;
  return placeOnStation(ctx, actor.id, homePadId(shipId), {
    deck: HOME_PAD.deck,
    x: HOME_PAD.passage - 1,
    y: 2,
  });
}
