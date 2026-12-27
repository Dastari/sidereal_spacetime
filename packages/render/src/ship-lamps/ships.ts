/** The lamps of the ships near by: where each stands, where it shines now, and the hulls that stop its light. */
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { TEXEL } from "@sidereal/content/construction-grammar";
import {
  LAMP_COLOUR,
  LAMP_DIP_DEG,
  SPOT_TURN_DEG_S,
} from "@sidereal/content/ship-lamps";
import {
  prefabOrigin,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  isLampPlace,
  shipHeadPlaces,
  shipLampPlaces,
  turnLamp,
  type ShipHeadPlace,
  type ShipLampPlace,
} from "@sidereal/sim/ship-lamps";
import { cameraHeading } from "@sidereal/content/ship-cameras";
import { shareOf } from "../appear-fade";
import { prefabFrameMatrix, transformPoint } from "../prefab-ship/frames";
import type { Lamp, LampBlocker, Point3 } from "./types";

/** What the server says of a ship's lamps. */
export interface ShipLampState {
  readonly front: boolean;
  readonly spot: boolean;
  /** Where the pilot points the spot light, ship-local: 0 ahead, to port positive. */
  readonly heading: number;
  /** Mounts whose lamp is broken or has no power. */
  readonly out?: ReadonlySet<string>;
}
/** Every ship starts like this. */
export const NEW_SHIP_LAMPS: ShipLampState = {
  front: true,
  spot: false,
  heading: 0,
};
/** A wreck, or a ship without power. */
export const NO_SHIP_LAMPS: ShipLampState = { ...NEW_SHIP_LAMPS, front: false };
export interface LampShip {
  readonly id: string;
  readonly doc: ShipPrefabDocumentV1;
  /** The ship's own node; its plan lies round it as in every ship view. */
  readonly root: TransformNode;
  readonly state: ShipLampState | undefined;
  readonly own?: boolean;
}
/** One lamp or outside camera of a ship as it is drawn. */
export interface ShownHead {
  readonly id: string;
  readonly ship: LampShip;
  readonly place: ShipHeadPlace;
  readonly lit: boolean;
  /** Ship-local direction of the head. */
  readonly angle: number;
}
export interface ShownLamp extends ShownHead {
  readonly place: ShipLampPlace;
}

const dip = (LAMP_DIP_DEG * Math.PI) / 180,
  FLAT = Math.cos(dip),
  DOWN = -Math.sin(dip),
  A = new Vector3(),
  B = new Vector3();
const frames = new WeakMap<ShipPrefabDocumentV1, number[]>();
/** Without the cameras. */
export const shownLamps = (heads: readonly ShownHead[]) =>
  heads.filter((head): head is ShownLamp => isLampPlace(head.place));

/** From the plan of a ship to its node. */
export function planFrame(doc: ShipPrefabDocumentV1) {
  let frame = frames.get(doc);
  if (!frame)
    frames.set(doc, (frame = prefabFrameMatrix(prefabOrigin(doc)) as number[]));
  return frame;
}
/** Where the first spot light of a ship stands, in its own frame: the pointer is seen from there. */
export function spotLightAt(doc: ShipPrefabDocumentV1) {
  const place = shipLampPlaces(doc, defaultPrefabComponentCatalog()).find(
    ({ spec }) => spec.kind === "spot",
  );
  if (!place) return;
  const [x, , z] = transformPoint(planFrame(doc), [...place.head]);
  return { x, y: -z };
}
interface HullBox {
  readonly middle: readonly [number, number];
  readonly half: readonly [number, number];
  readonly low: number;
  readonly high: number;
}
/** So many boxes at most stand for one part of a hull. */
const MOST_PIECES = 3;
type Side = readonly [from: number, to: number];
/** Where a line across the hull at `x` runs inside of its outline: twice, where a ship has two jaws. */
function across(outline: readonly (readonly [number, number])[], x: number) {
  const cuts = outline
    .flatMap((p, i) => {
      const q = outline[(i + 1) % outline.length]!;
      return p[0] <= x === q[0] <= x
        ? []
        : [p[1] + ((q[1] - p[1]) * (x - p[0])) / (q[0] - p[0])];
    })
    .sort((a, b) => a - b);
  return Array.from({ length: cuts.length >> 1 }, (_, i): Side => [
    cuts[i * 2]!,
    cuts[i * 2 + 1]!,
  ]);
}
const shared = (a: readonly Side[], b: readonly Side[]) =>
  a.flatMap((p) =>
    b.flatMap((q): Side[] => {
      const low = Math.max(p[0], q[0]),
        high = Math.min(p[1], q[1]);
      return high > low ? [[low, high]] : [];
    }),
  );
/** The largest rectangles inside of an outline, one after the other. They never stand out of it: a lamp
 * beside a narrow bow is outside of all of them. */
export function fillOutline(
  outline: readonly (readonly [number, number])[],
): { x: Side; y: Side }[] {
  const xs = outline.map((p) => p[0]),
    first = Math.floor(Math.min(...xs)),
    /** What is inside all along one metre. */
    metres = Array.from(
      { length: Math.ceil(Math.max(...xs)) - first },
      (_, i) =>
        [0.02, 0.5, 0.98]
          .map((k) => across(outline, first + i + k))
          .reduce(shared),
    ),
    boxes: { x: Side; y: Side }[] = [];
  while (boxes.length < MOST_PIECES) {
    let best = { area: 0, from: 0, to: 0, y: [0, 0] as Side };
    for (let from = 0; from < metres.length; from++) {
      let open: readonly Side[] = metres[from]!;
      for (let to = from + 1; open.length; to++) {
        for (const y of open) {
          const area = (to - from) * (y[1] - y[0]);
          if (area > best.area) best = { area, from, to, y };
        }
        open = shared(open, metres[to] ?? []);
      }
    }
    if (!best.area) break;
    const { from, to, y } = best;
    boxes.push({ x: [first + from, first + to], y });
    for (let i = from; i < to; i++)
      metres[i] = metres[i]!.filter((side) => !shared([side], [y]).length);
  }
  return boxes;
}
const hulls = new WeakMap<ShipPrefabDocumentV1, readonly HullBox[]>();
function hullBoxes(doc: ShipPrefabDocumentV1) {
  let boxes = hulls.get(doc);
  if (!boxes) {
    boxes = doc.volumes.flatMap((volume) => {
      const { outline, z } = volumeGeometry(volume);
      return fillOutline(outline?.outer ?? [])
        .filter(({ x, y }) => x[1] - x[0] > 0.5 && y[1] - y[0] > 0.5)
        .map(({ x, y }) => ({
          middle: [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2] as const,
          // A little smaller than the hull: its own outside stays lit.
          half: [(x[1] - x[0]) / 2 - 0.1, (y[1] - y[0]) / 2 - 0.15] as const,
          low: z[0] * TEXEL,
          high: z[1] * TEXEL - 0.1,
        }));
    });
    hulls.set(doc, boxes);
  }
  return boxes;
}

/** With the roof of the own ship cut away for whoever is aboard, its roof lamps go too. They still shine. */
export const withoutRoofLamps = (shown: readonly ShownHead[]) =>
  shown.filter(({ ship, place }) => !ship.own || place.out !== undefined);

export function createShipLampSources() {
  const catalog = defaultPrefabComponentCatalog();
  /** The heads that have been turned, by ship and mount. */
  let angles = new Map<string, number>();
  return {
    /** Turns the heads. Once a frame, for all ships at once. */
    step(
      ships: Iterable<LampShip>,
      dt: number,
      nowMs = Date.now(),
    ): ShownHead[] {
      const next = new Map<string, number>(),
        shown: ShownHead[] = [],
        turn = ((SPOT_TURN_DEG_S * Math.PI) / 180) * dt;
      for (const ship of ships)
        for (const place of shipHeadPlaces(ship.doc, catalog)) {
          const id = `${ship.id}/${place.mountId}`;
          if (!isLampPlace(place)) {
            const angle = cameraHeading(place.out, nowMs);
            shown.push({ id, ship, place, angle, lit: false });
            continue;
          }
          const wanted = ship.state?.heading ?? 0,
            before = angles.get(id),
            // A ship that comes into sight has its head where it belongs.
            angle = turnLamp(
              place,
              before ?? wanted,
              wanted,
              before === undefined ? Infinity : turn,
            );
          next.set(id, angle);
          shown.push({
            ...{ id, ship, place, angle },
            lit:
              !!ship.state?.[place.spec.kind] &&
              !ship.state.out?.has(place.mountId),
          });
        }
      angles = next;
      return shown;
    },
    lamps(shown: readonly ShownLamp[]): Lamp[] {
      return shown.flatMap(({ id, ship, place, lit, angle }) => {
        if (!lit) return [];
        const { spec, head } = place,
          frame = planFrame(ship.doc),
          world = ship.root.computeWorldMatrix(true),
          [cos, sin] = [Math.cos(angle) * FLAT, Math.sin(angle) * FLAT],
          at = transformPoint(frame, [
            head[0] + cos * spec.glassM,
            head[1] + sin * spec.glassM,
            head[2],
          ]),
          to = transformPoint(frame, [
            head[0] + cos * (spec.glassM + 1),
            head[1] + sin * (spec.glassM + 1),
            head[2] + DOWN,
          ]);
        Vector3.TransformCoordinatesFromFloatsToRef(...at, world, A);
        Vector3.TransformCoordinatesFromFloatsToRef(...to, world, B);
        B.subtractInPlace(A).normalize();
        return [
          {
            id,
            at: [A.x, A.y, A.z] as Point3,
            way: [B.x, B.y, B.z] as Point3,
            ...{ inner: spec.inner, outer: spec.outer, reach: spec.reach },
            darkReach: spec.darkReach,
            ...{ colour: LAMP_COLOUR, own: ship.own },
            strength: spec.strength * shareOf(ship.root),
          },
        ];
      });
    },
    *hulls(
      ships: Iterable<Pick<LampShip, "doc" | "root">>,
    ): Generator<LampBlocker> {
      for (const { doc, root } of ships) {
        const frame = planFrame(doc),
          world = root.computeWorldMatrix(true),
          // The shadow grows with the ship that fades in.
          share = shareOf(root);
        if (!share) continue;
        for (const { middle, half, low, high } of hullBoxes(doc)) {
          const [x, y] = middle;
          Vector3.TransformCoordinatesFromFloatsToRef(
            ...transformPoint(frame, [x, y, low]),
            world,
            A,
          );
          Vector3.TransformCoordinatesFromFloatsToRef(
            ...transformPoint(frame, [x + 1, y, low]),
            world,
            B,
          );
          yield {
            ...{ kind: "box", x: A.x, z: A.z },
            half: [half[0] * share, half[1] * share],
            way: [B.x - A.x, B.z - A.z],
            ...{ low: A.y, high: A.y + (high - low) * share },
          };
        }
      }
    },
  };
}
