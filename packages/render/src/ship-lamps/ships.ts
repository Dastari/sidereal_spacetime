/** The lamps of the ships near by: where each stands, where it shines now, and the hulls that stop its light. */
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { outline, polygon } from "./shadow-outlines";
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
import type { Lamp, LampBlocker, LampOutline, Point3 } from "./types";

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
const hulls = new WeakMap<ShipPrefabDocumentV1, LampOutline>();
function hullOutline(doc: ShipPrefabDocumentV1) {
  let shape = hulls.get(doc);
  if (!shape) {
    const [ox, oy] = prefabOrigin(doc),
      edges: number[] = [];
    for (const volume of doc.volumes) {
      const { outline: rim } = volumeGeometry(volume);
      if (!rim) continue;
      for (const loop of [rim.outer, ...rim.holes])
        polygon(
          edges,
          loop.map(([x, y]) => [oy - y, x - ox]),
        );
    }
    hulls.set(doc, (shape = outline(edges)));
  }
  return shape;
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
            source: place.out === undefined ? ship.root : undefined,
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
        const m = root.computeWorldMatrix(true).m,
          scale = shareOf(root);
        if (!scale) continue;
        yield {
          source: root,
          outline: hullOutline(doc),
          x: m[12],
          z: m[14],
          cos: m[0],
          sin: m[2],
          scale,
        };
      }
    },
  };
}
