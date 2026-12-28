/** Where hands reach into a line: the large crates open at the side that somebody stands at, and the
 * feed gates of a small machine, which is worked by hand, lift while somebody is at it. */
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  machineCells,
  machinePorts,
  type FactoryLayout,
} from "@sidereal/sim/conveyor-layout";
import type { createFloorView } from "../conveyor/floor-view";
import {
  offerPieces,
  openPiece,
  type Piece,
  type PieceHooks,
} from "../open-piece";
import { openings, type Opening } from "../openings";

/** Its ends and its sides, between the posts (`store` of the conveyor kit). */
const END: Piece = {
    exact: true,
    ...{ w: 1.24, top: 1.47, front: 0.92, back: 0.36 },
    ...{ opens: "doors", behind: "face", from: 0.545, to: 0.968 },
    doors: [
      { hinge: -0.61, region: [-0.61, 0.545, 0, 0.968] },
      { hinge: 0.61, region: [0, 0.545, 0.61, 0.968] },
    ],
    shelves: [],
    bay: [0.55, 0.95],
  },
  SIDE: Piece = {
    exact: true,
    ...{ w: 1.84, top: 1.47, front: 0.62, back: 0.08 },
    ...{ opens: "doors", behind: "face", from: 0.56, to: 0.968 },
    // Straight out: the posts stand beside it.
    ...{ one: true, turns: Math.PI / 2 },
    doors: [
      { hinge: -0.855, region: [-0.855, 0.56, -0.185, 1.062] },
      { hinge: 0.855, region: [0.185, 0.56, 0.855, 1.062] },
    ],
    shelves: [],
    bay: [0.57, 0.95],
  },
  WHOLE: Piece = { ...END, w: 1.96, front: 0.98, back: -0.98 };
/** The hands are at most so far from the machine, metres. */
const NEAR_M = 0.5;
/** The hole behind a gate. */
const GATE = { half: 0.27, low: 0.6, high: 0.93, deep: 0.45 };

export function offerLine(
  root: TransformNode,
  layout: FactoryLayout,
  view: ReturnType<typeof createFloorView>,
  hooks: PieceHooks,
) {
  const scene = root.getScene(),
    stores = layout.stores.map((spot) => ({
      ...{ piece: WHOLE, parent: root, spot },
      place: view.storeMatrix(spot),
    }));
  const crates = offerPieces(
    scene,
    () => (root.isEnabled() ? stores : []),
    ({ spot, place }, at, from, finish) => {
      const body = Vector3.TransformCoordinates(
          from,
          Matrix.Invert(place.multiply(root.computeWorldMatrix(true))),
        ),
        side = Math.abs(body.x) > Math.abs(body.z),
        turn = side ? (body.x > 0 ? 1 : 3) : body.z > 0 ? 0 : 2;
      return openPiece(
        {
          piece: side ? SIDE : END,
          sources: view.storeSources(place.multiply(root.getWorldMatrix())),
          place: Matrix.RotationY((turn * Math.PI) / 2).multiply(place),
          ...{ parent: root, at, from },
        },
        finish,
        hooks,
        (_, __, on) => view.leaveOut(spot.id, on),
      );
    },
  );

  const gates = new Map<string, Opening>();
  const machines = layout.machines.flatMap((spot) => {
    const ports = spot.size === "sm" ? machinePorts(spot) : undefined;
    if (!ports?.length) return [];
    const cells = machineCells(spot),
      xs = cells.map(({ x }) => x),
      ys = cells.map(({ y }) => y);
    return [
      {
        box: [
          ...[Math.min(...xs), Math.min(...ys)],
          ...[Math.max(...xs) + 1, Math.max(...ys) + 1],
        ] as [number, number, number, number],
        ports: ports.map(({ name, fx, fy, heading }) => {
          const a = (heading * Math.PI) / 2,
            [nx, ny] = [Math.cos(a), Math.sin(a)];
          return {
            key: `${spot.id} ${name}`,
            x: fx / 2,
            y: fy / 2,
            place: Matrix.RotationY(Math.atan2(nx, -ny)).multiply(
              Matrix.Translation(fx / 2, 0, -fy / 2),
            ),
          };
        }),
      },
    ];
  });
  const stopOffering = openings(scene).offer((at) => {
    if (!machines.length || !root.isEnabled()) return undefined;
    const p = Vector3.TransformCoordinates(
        at,
        Matrix.Invert(root.computeWorldMatrix(true)),
      ),
      [x, y] = [p.x, -p.z];
    if (p.y < -0.2 || p.y > 2) return undefined;
    const off = ([x0, y0, x1, y1]: readonly [number, number, number, number]) =>
      Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
    const near = machines
      .filter(({ box }) => off(box) < NEAR_M)
      .reduce<(typeof machines)[number] | undefined>(
        (a, b) => (a && off(a.box) <= off(b.box) ? a : b),
        undefined,
      );
    if (!near) return undefined;
    const gap = (port: (typeof near.ports)[number]) =>
        Math.hypot(port.x - x, port.y - y),
      { key, place } = near.ports.reduce((a, b) => (gap(b) < gap(a) ? b : a));
    let gate = gates.get(key);
    if (!gate) {
      const { half, low, high, deep } = GATE;
      gates.set(
        key,
        (gate = {
          frame: () => place.multiply(root.computeWorldMatrix(true)),
          way: "front",
          hollow: { min: [-half, low, -deep], max: [half, high, 0] },
          part: () => view.gatePart(key),
          hold: () => view.holdGate(key, 1),
          release: () => view.holdGate(key, -1),
        }),
      );
    }
    return gate;
  });
  return {
    dispose() {
      stopOffering();
      crates.dispose();
    },
  };
}
