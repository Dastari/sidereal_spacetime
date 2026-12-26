/**
 * Where a new ship begins (#1491): the bare hull of an approved plan, without a room, a wall or a
 * machine in it. The hull belongs to a size of plan, and the bridge belongs to the hull: it fills the
 * bow, behind the window that the plan has there.
 */
import { G } from "./construction-grammar";
import type { ShipRoomStamp } from "./ship-room-stamps";
import { prefabById } from "./prefabs";
import {
  canopySegments,
  fixtureSize,
  PILOT_CHAIR,
  placeMount,
  readShipPrefab,
  volumeGeometry,
  type PrefabComponentCatalog,
  type PrefabFixture,
  type PrefabRoom,
  type ShipPrefabDocumentV1,
} from "./ship-prefab";
import { defaultPrefabComponentCatalog } from "./ship-prefab-catalog";

/** The ship every new captain starts in: the new Wren (owner, 2026-12-24). */
export const FIRST_SHIP = "fed.s.wren-plan";

/** The hulls one can begin with, the smallest first. */
export const SHIP_STARTS: readonly string[] = [
  "fed.s.shuttle-plan",
  "rj.s.shuttle-plan",
  "au.s.shuttle-plan",
  "ind.s.shuttle-plan",
  "cry.s.shuttle-plan",
  "fed.s.wren-plan",
  "rj.s.jackal-plan",
  "au.s.lumen-plan",
  "fed.s.petrel-plan",
  "fed.m.wayfarer-plan",
  "fed.m.crest-plan",
  "fed.m.heron-plan",
  "rj.m.marauder-plan",
  "au.m.crescent-plan",
  "ind.m.mule-plan",
  "cry.m.shard-plan",
  "fed.l.kestrel-plan",
  "fed.l.albatross-plan",
  "fed.l.bastion-plan",
  "rj.l.maw-plan",
  "au.l.cathedral-plan",
];

const starts = new Map<string, ShipPrefabDocumentV1>();
/** The bare hull. It has no name on it: that belongs to the ship it was planned for. */
export function shipStart(id: string): ShipPrefabDocumentV1 | undefined {
  const known = starts.get(id);
  if (known) return known;
  const plan = SHIP_STARTS.includes(id) ? prefabById(id) : undefined;
  if (!plan) return undefined;
  const {
    logic: _logic,
    wakeBeside: _bunk,
    authoredGameplay: _fixed,
    serviceLines: _lines,
    ...rest
  } = plan;
  const bare = readShipPrefab({
    ...rest,
    rooms: [],
    edges: [],
    mounts: [],
    mountTiles: [],
    fixtures: [],
    skylights: [],
    markings: { name: "", number: "", emblem: plan.markings.emblem },
  });
  starts.set(id, bare);
  return bare;
}

const PREFIX = "room.bridge.";
export const bridgeStampId = (hull: string) => `${PREFIX}${hull}`;
const bridges = new Map<string, ShipRoomStamp | undefined>();

/** The bridge of a hull as a room for the shelf: with helm, chair and computer core as in its plan.
 * Other machines that stand there in the plan are the player's to choose. */
export function bridgeStamp(id: string): ShipRoomStamp | undefined {
  if (!id.startsWith(PREFIX)) return undefined;
  if (bridges.has(id)) return bridges.get(id);
  const hull = id.slice(PREFIX.length),
    plan = SHIP_STARTS.includes(hull) ? prefabById(hull) : undefined,
    room = plan?.rooms.find((r) => G.roomTypes[r.type].control),
    stamp =
      plan && room
        ? stampOf(id, plan, room, defaultPrefabComponentCatalog())
        : undefined;
  bridges.set(id, stamp);
  return stamp;
}

function stampOf(
  id: string,
  plan: ShipPrefabDocumentV1,
  room: PrefabRoom,
  catalog: PrefabComponentCatalog,
): ShipRoomStamp {
  const [x0, y0, x1, y1] = room.rect;
  const inside = ([a, b, c, d]: readonly number[]) => {
    const [x, y] = [(a! + c!) / 2, (b! + d!) / 2];
    return x > x0 && x < x1 && y > y0 && y < y1;
  };
  const hull = plan.volumes.find((v) => v.kind === "hull" && v.deck === 0)!,
    outer = volumeGeometry(hull).outline!.outer;
  return {
    id,
    name: room.type === "cockpit" ? "Cockpit" : "Bridge",
    label: room.label,
    type: room.type,
    size: [x1 - x0, y1 - y0],
    ...(room.finish ? { finish: room.finish } : {}),
    fixtures: (plan.fixtures ?? [])
      .filter((f) => f.design === PILOT_CHAIR && inside(rectOf(f)))
      .map((f) => ({
        suffix: f.id,
        design: f.design,
        at: [f.at[0] - x0, f.at[1] - y0],
        facing: f.facing,
      })),
    mounts: plan.mounts
      .filter(
        (m) =>
          m.attach === "interior" &&
          (catalog.get(m.component)?.station === "pilot" ||
            m.component.startsWith("computer-core.")) &&
          inside(placeMount(m, catalog.get(m.component), [], plan).rect),
      )
      .map((m) => ({
        suffix: m.id,
        component: m.component,
        at: [m.at[0] - x0, m.at[1] - y0],
        facing: m.normal ?? "fore",
      })),
    bow: {
      hull: plan.id,
      at: [x0, y0],
      // Only the window of this room: another one belongs to a lounge or a sickbay.
      glass: plan.edges
        .filter(
          (e) =>
            G.edgeTypes[e.type].exterior &&
            canopySegments({ ...plan, edges: [e] }, outer).some(([a, b]) =>
              touches(room.rect, a, b),
            ),
        )
        .map(({ a, b, type }) => ({
          type,
          a: [a[0] - x0, a[1] - y0],
          b: [b[0] - x0, b[1] - y0],
        })),
    },
  };
}
const rectOf = (f: PrefabFixture) => {
  const [w, d] = fixtureSize(f);
  return [f.at[0], f.at[1], f.at[0] + w, f.at[1] + d];
};
const touches = (
  [x0, y0, x1, y1]: PrefabRoom["rect"],
  a: readonly number[],
  b: readonly number[],
) => {
  const [x, y] = [(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2];
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
};
