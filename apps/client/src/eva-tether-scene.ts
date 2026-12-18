import { publishedExteriorModels } from "./eva";
import type {
  EvaCollarSceneState,
  EvaTetherSceneState,
} from "@sidereal/render";
import {
  EVA,
  shipToWorld,
  worldToShip,
  type ShipPose,
} from "@sidereal/sim/eva";

type Link = Omit<EvaTetherSceneState, "anchor"> & {
  systemId: string;
  revision: bigint;
  anchorLocalX: number;
  anchorLocalY: number;
};
type Motion = ShipPose & { shipId: string; systemId: string };

/** All crew visuals use the loaded ship's local frame, even in free EVA.
 * Never interpret a missing remote pose as an anchor on the player's ship. */
export function evaTethersForScene(
  frame: ShipPose & { id: string },
  systemId: string | undefined,
  visible: Iterable<Link>,
  own: Iterable<Link>,
  motions: Iterable<Motion>,
): EvaTetherSceneState[] {
  const links = new Map<string, Link>();
  for (const rows of [visible, own])
    for (const row of rows) {
      if (systemId && row.systemId !== systemId) continue;
      const previous = links.get(row.sourceCharacterId);
      if (!previous || row.revision > previous.revision)
        links.set(row.sourceCharacterId, row);
    }
  let ships: Map<string, Motion> | undefined;
  const out: EvaTetherSceneState[] = [];
  for (const link of links.values()) {
    const { sourceCharacterId, targetId, targetKind, mode, maxLengthM } = link;
    const common = {
      sourceCharacterId,
      targetId,
      targetKind,
      mode,
      maxLengthM,
    };
    if (targetKind === "eva_body") out.push(common);
    if (targetKind !== "ship_anchor") continue;
    let { anchorLocalX: localX, anchorLocalY: localY } = link;
    if (targetId !== frame.id) {
      if (!ships) {
        ships = new Map();
        for (const motion of motions) ships.set(motion.shipId, motion);
      }
      const pose = ships.get(targetId);
      if (!pose || pose.systemId !== link.systemId) continue;
      [localX, localY] = worldToShip(
        frame,
        shipToWorld(pose, [localX, localY]),
      );
    }
    out.push({ ...common, anchor: { localX, localY } });
  }
  return out;
}

type Dock = {
  id: string;
  revision: bigint;
  systemId: string;
  state: string;
  sealPressurized: boolean;
  shipAId: string;
  shipBId: string;
  entryAId: string;
  entryBId: string;
};
type Description = {
  shipId: string;
  publishedExteriorAssetId: string;
  appearanceRevision: bigint;
};

/** A confirmed collar spans the two hull planes. The exterior approach
 * points used for docking checks would leave a gap at each end. */
export function evaDockingForScene(
  frame: ShipPose & { id: string },
  systemId: string,
  visible: Iterable<Dock>,
  own: Iterable<Dock>,
  motions: Iterable<Motion>,
  descriptions: Iterable<Description>,
) {
  const links = new Map<string, Dock>();
  for (const list of [visible, own])
    for (const d of list) {
      if (d.systemId !== systemId) continue;
      const prev = links.get(d.id);
      if (!prev || prev.revision < d.revision) links.set(d.id, d);
    }
  if (!links.size) return undefined;
  const ships = new Map<string, ShipPose>([[frame.id, frame]]);
  for (const s of motions)
    if (s.systemId === systemId && s.shipId !== frame.id)
      ships.set(s.shipId, s);
  const models = new Map<string, Description>();
  for (const d of descriptions) models.set(d.shipId, d);
  function end(id: string, entryId: string) {
    const pose = ships.get(id),
      d = models.get(id);
    if (!pose || !d) return;
    const entry = publishedExteriorModels(
      d.publishedExteriorAssetId,
      d.appearanceRevision,
    )?.eva.entries.find((e) => e.airlock && e.id === entryId);
    if (!entry) return;
    const [localX, localY] =
      pose === frame
        ? entry.hatch
        : worldToShip(frame, shipToWorld(pose, entry.hatch));
    return {
      point: { localX, localY },
      half: entry.clearHalfM ?? EVA.doorwayHalfM,
    };
  }
  const collars: EvaCollarSceneState[] = [];
  const coupled = new Map<string, { x: number; y: number; heading: number }>();
  function bind(id: string) {
    const pose = ships.get(id)!;
    if (pose === frame) return;
    const [x, y] = worldToShip(frame, [pose.x, pose.y]);
    coupled.set(id, { x, y, heading: pose.heading - frame.heading });
  }
  for (const d of links.values()) {
    if (d.state !== "docked") continue;
    const a = end(d.shipAId, d.entryAId),
      b = end(d.shipBId, d.entryBId);
    if (!a || !b) continue;
    bind(d.shipAId);
    bind(d.shipBId);
    collars.push({
      id: d.id,
      a: a.point,
      b: b.point,
      pressurized: d.sealPressurized,
      widthM: 2 * Math.min(a.half, b.half),
    });
  }
  return collars.length ? { collars, coupled } : undefined;
}
