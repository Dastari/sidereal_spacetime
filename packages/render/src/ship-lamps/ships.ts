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
  shipLampPlaces,
  turnLamp,
  type ShipLampPlace,
} from "@sidereal/sim/ship-lamps";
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
export interface LampShip {
  readonly id: string;
  readonly doc: ShipPrefabDocumentV1;
  /** The ship's own node; its plan lies round it as in every ship view. */
  readonly root: TransformNode;
  readonly state: ShipLampState | undefined;
  readonly own?: boolean;
}
/** One lamp of a ship as it is drawn. */
export interface ShownLamp {
  readonly id: string;
  readonly ship: LampShip;
  readonly place: ShipLampPlace;
  readonly lit: boolean;
  /** Ship-local direction of the head. */
  readonly angle: number;
}

const dip = (LAMP_DIP_DEG * Math.PI) / 180,
  FLAT = Math.cos(dip),
  DOWN = -Math.sin(dip),
  A = new Vector3(),
  B = new Vector3();
const frames = new WeakMap<ShipPrefabDocumentV1, number[]>();
/** From the plan of a ship to its node. */
export function planFrame(doc: ShipPrefabDocumentV1) {
  let frame = frames.get(doc);
  if (!frame)
    frames.set(doc, (frame = prefabFrameMatrix(prefabOrigin(doc)) as number[]));
  return frame;
}
interface HullBox {
  readonly middle: readonly [number, number];
  readonly half: readonly [number, number];
  readonly low: number;
  readonly high: number;
}
const hulls = new WeakMap<ShipPrefabDocumentV1, readonly HullBox[]>();
/** A box for each part of the hull, a little smaller than it: lamps stand on the outside. */
function hullBoxes(doc: ShipPrefabDocumentV1) {
  let boxes = hulls.get(doc);
  if (!boxes) {
    boxes = doc.volumes.flatMap((volume) => {
      const { outline, z } = volumeGeometry(volume);
      if (!outline) return [];
      const xs = outline.outer.map((p) => p[0]),
        ys = outline.outer.map((p) => p[1]),
        [x0, x1, y0, y1] = [
          Math.min(...xs),
          Math.max(...xs),
          Math.min(...ys),
          Math.max(...ys),
        ];
      return [
        {
          middle: [(x0 + x1) / 2, (y0 + y1) / 2] as const,
          half: [(x1 - x0) / 2 - 0.15, (y1 - y0) / 2 - 0.15] as const,
          low: z[0] * TEXEL,
          high: z[1] * TEXEL - 0.1,
        },
      ];
    });
    hulls.set(doc, boxes);
  }
  return boxes;
}

export function createShipLampSources() {
  const catalog = defaultPrefabComponentCatalog();
  /** The heads that have been turned, by ship and mount. */
  let angles = new Map<string, number>();
  return {
    /** Turns the heads. Once a frame, for all ships at once. */
    step(ships: Iterable<LampShip>, dt: number): ShownLamp[] {
      const next = new Map<string, number>(),
        shown: ShownLamp[] = [],
        turn = ((SPOT_TURN_DEG_S * Math.PI) / 180) * dt;
      for (const ship of ships)
        for (const place of shipLampPlaces(ship.doc, catalog)) {
          const id = `${ship.id}/${place.mountId}`,
            wanted = ship.state?.heading ?? 0,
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
            ...{ colour: LAMP_COLOUR, strength: spec.strength, own: ship.own },
          },
        ];
      });
    },
    *hulls(
      ships: Iterable<Pick<LampShip, "doc" | "root">>,
    ): Generator<LampBlocker> {
      for (const { doc, root } of ships) {
        const frame = planFrame(doc),
          world = root.computeWorldMatrix(true);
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
            ...{ kind: "box", x: A.x, z: A.z, half },
            way: [B.x - A.x, B.z - A.z],
            ...{ low: A.y, high: A.y + high - low },
          };
        }
      }
    },
  };
}
