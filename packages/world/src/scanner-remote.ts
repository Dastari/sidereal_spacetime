/** The map asks for a page, never a source or a target. A share is separate
 * from cargo access and expires with precisely that revision of the grant. */
import {
  SenderError,
  t,
  table,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { ownWorldAdmission } from "./shared-world-views";
import { ownScannerPlot } from "./ship-mount-activation";
import { shipToWorld } from "@sidereal/sim/eva";
import { poweredBeacon, beaconPlot } from "./scanner-beacon";
import { scannerMarks } from "./scanner-marks";
import { lastStepMicros } from "./world-clock";
import { signalsFor } from "./scanner-signals";
import {
  EXPLORATION_CHUNK_M,
  EXPLORATION_PAGE_CHUNKS,
} from "@sidereal/sim/exploration";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Grant = NonNullable<
  ReturnType<Read["db"]["shipInventoryGrant"]["id"]["find"]>
>;
const shareFields = () => ({
  grantId: t.string().primaryKey(),
  revision: t.u64(),
});
export const scannerShare = table(
  { name: "scanner_share" },
  { ...shareFields(), expiresMicros: t.u64() },
);
export const grantProjection = t.row("SharedScanner", shareFields());
function live(ctx: Read, g: Grant) {
  const given = ctx.db.scannerShare.grantId.find(g.id);
  return (
    given?.expiresMicros === g.expiresMicros &&
    g.capability === "inventory.transfer" &&
    !g.revoked &&
    ctx.db.ship.id.find(g.shipId)?.owner.isEqual(g.owner) &&
    given.revision === g.revision &&
    (lastStepMicros(ctx.db) ?? g.expiresMicros) < g.expiresMicros
  );
}
export function setScannerShare(
  ctx: Context,
  {
    grantId,
    revision,
    allow,
  }: { grantId: string; revision: bigint; allow: boolean },
) {
  const g = ctx.db.shipInventoryGrant.id.find(grantId),
    a = activeCharacterFor(ctx.db, ctx.sender);
  if (
    !a?.connected ||
    !g ||
    !g.owner.isEqual(ctx.sender) ||
    !ctx.db.ship.id.find(g.shipId)?.owner.isEqual(ctx.sender) ||
    g.revoked ||
    g.capability !== "inventory.transfer" ||
    g.revision !== revision ||
    g.expiresMicros <= ctx.timestamp.microsSinceUnixEpoch ||
    a.shipId !== g.shipId
  )
    throw new SenderError("Choose a current grant aboard your ship");
  const shares = ctx.db.scannerShare,
    had = shares.grantId.find(grantId);
  if (!allow) {
    if (had) shares.grantId.delete(grantId);
    return;
  }
  if (!had)
    shares.insert({ grantId, revision, expiresMicros: g.expiresMicros });
  else if (had.revision !== revision || had.expiresMicros !== g.expiresMicros)
    shares.grantId.update({
      grantId,
      revision,
      expiresMicros: g.expiresMicros,
    });
}
export function ownScannerShares(ctx: Read) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];
  const out = [];
  for (const g of ctx.db.shipInventoryGrant.by_owner.filter(ctx.sender))
    if (live(ctx, g)) out.push({ grantId: g.id, revision: g.revision });
  return out;
}
const PAGE = EXPLORATION_CHUNK_M * EXPLORATION_PAGE_CHUNKS;
export function onPage(
  focus: { pageX: number; pageY: number; systemId: string } | null | undefined,
  point: { x: number; y: number; systemId: string },
) {
  return (
    !!focus &&
    point.systemId === focus.systemId &&
    Math.abs(Math.floor(point.x / PAGE) - focus.pageX) <= 1 &&
    Math.abs(Math.floor(point.y / PAGE) - focus.pageY) <= 1
  );
}
export function remoteReturns(
  ctx: Read,
  scenes = new Map<string, ReturnType<typeof signalsFor>>(),
) {
  const [a] = ownWorldAdmission(ctx);
  if (!a) return [];
  const { characterId, systemId } = a,
    focus = ctx.db.explorationFocus.characterId.find(characterId);
  if (!focus || focus.systemId !== systemId) return [];
  const tab = ctx.db.authSession.connectionId.find(focus.connectionId);
  if (!tab?.game || !tab.owner.isEqual(ctx.sender)) return [];
  const sources = new Set<string>();
  const station = ctx.db.ownStation.characterId.find(characterId);
  if (station && ctx.db.ship.id.find(station.shipId)?.owner.isEqual(ctx.sender))
    sources.add(station.shipId);
  for (const ship of ctx.db.gameShipAccess.by_owner.filter(ctx.sender)) {
    if (
      ship.lifecycle === "active" &&
      ship.characterId === characterId &&
      ship.owner.isEqual(ctx.sender) &&
      ctx.db.ship.id.find(ship.shipId)?.owner.isEqual(ctx.sender)
    )
      sources.add(ship.shipId);
  }
  for (const grant of ctx.db.shipInventoryGrant.by_grantee.filter(ctx.sender)) {
    if (
      grant.granteeId === characterId &&
      grant.granteeOwner.isEqual(ctx.sender) &&
      live(ctx, grant)
    )
      sources.add(grant.shipId);
  }
  sources.delete(a.shipId);
  const b = poweredBeacon(ctx, characterId);
  if (!sources.size && (!b || !onPage(focus, b))) return [];
  let scene = scenes.get(systemId);
  if (!scene) {
    scene = signalsFor(ctx, systemId);
    scenes.set(systemId, scene);
  }
  const out = [];
  if (b && onPage(focus, b)) {
    const plot = beaconPlot(ctx, characterId, b, scene);
    if (plot) out.push(plot);
  }
  for (const id of sources) {
    const at = scene.ships.find((s) => s.shipId === id);
    if (!at || !onPage(focus, at)) continue;
    const plot = ownScannerPlot(ctx, scenes, {
      shipId: id,
      characterId,
      systemId,
    })[0];
    const mark = scannerMarks(ctx.db, characterId, id);
    if (!plot || !mark) continue;
    const arcs = plot.arcs.map((a) => {
      const [x, y] = shipToWorld(at, [a.x, a.y]);
      return {
        ...a,
        x: Math.round(x / 100) * 100,
        y: Math.round(y / 100) * 100,
        boresightRad: a.boresightRad + at.heading,
      };
    });
    out.push({
      sourceId: mark("source"),
      systemId,
      arcs,
      gravity: [],
      echoes: plot.echoes
        .filter((e) => onPage(focus, { ...e, systemId }))
        .slice(0, 32)
        .map((e) => ({
          ...e,
          faction: "Unknown",
          hostile: false,
          atWar: false,
          platform: false,
        })),
    });
    if (out.length >= 8) break;
  }
  return out;
}
