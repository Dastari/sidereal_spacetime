/**
 * The way from a station core into the landing pad that its owner built at the bow. The bow wall of the
 * core is hull and stays hull; this door stands on its inner side, and only while the pad is there.
 * Presentation only: the server moves whoever walks into it (packages/world/src/home-pad.ts).
 */
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import type { ShipKitSlot } from "@sidereal/content/ship-kit";
import { slotMaterial } from "./materials";
import { setMeshRole } from "../mesh-roles";
import { DOOR_APPROACH_M, DOOR_FLOOR_M, stepDoor } from "./doors";

/** Middle of the door on the bow line of the core, ship frame. */
export const BOW_DOOR_AT = [2, 7] as const;
/** From the hull line to the face of the wall inside. */
const WALL_M = 0.3;
const HALF_M = 0.75,
  HIGH_M = 1.5;

interface Box {
  slot: ShipKitSlot;
  /** Middle: along the wall, above the floor, out of the wall. */
  at: readonly [u: number, v: number, w: number];
  size: readonly [u: number, v: number, w: number];
  /** Slides with this leaf. */
  leaf?: -1 | 1;
}
const leaf = (side: -1 | 1): Box[] => {
  const mid = (side * HALF_M) / 2,
    on = (slot: ShipKitSlot, at: Box["at"], size: Box["size"]): Box => ({
      slot,
      at: [mid + at[0], at[1], at[2]],
      size,
      leaf: side,
    });
  return [
    on("dark", [0, HIGH_M / 2, 0.07], [HALF_M - 0.02, HIGH_M, 0.08]),
    on("primary", [0, 0.36, 0.09], [HALF_M - 0.1, 0.6, 0.08]),
    on("primary", [0, 1.36, 0.09], [HALF_M - 0.1, 0.2, 0.08]),
    on("primary", [side * 0.26, 0.96, 0.09], [0.13, 0.62, 0.08]),
    on("primary", [-side * 0.26, 0.96, 0.09], [0.13, 0.62, 0.08]),
    // The window, as in the other doors on board.
    on("glass", [0, 0.96, 0.085], [0.39, 0.56, 0.08]),
    on("accent", [0, 0.2, 0.095], [HALF_M - 0.16, 0.1, 0.08]),
  ];
};
const BOXES: readonly Box[] = [
  // The lit passage behind the leaves.
  {
    slot: "secondary",
    at: [0, HIGH_M / 2, 0.01],
    size: [2 * HALF_M, HIGH_M, 0.02],
  },
  { slot: "metal", at: [0, 0.2, 0.02], size: [2 * HALF_M, 0.4, 0.02] },
  { slot: "emit_a", at: [0, 1.36, 0.02], size: [1.1, 0.06, 0.02] },
  ...([-1, 1] as const).flatMap((side): Box[] => [
    {
      slot: "dark",
      at: [side * (HALF_M + 0.12), 0.79, 0.09],
      size: [0.24, 1.58, 0.18],
    },
    {
      slot: "primary",
      at: [side * (HALF_M + 0.14), 0.79, 0.1],
      size: [0.12, 1.3, 0.19],
    },
    {
      slot: "emit_a",
      at: [side * (HALF_M + 0.04), 0.79, 0.185],
      size: [0.03, 1.1, 0.02],
    },
  ]),
  {
    slot: "dark",
    at: [0, HIGH_M + 0.09, 0.1],
    size: [2 * HALF_M + 0.5, 0.18, 0.2],
  },
  { slot: "emit_a", at: [0, HIGH_M + 0.1, 0.105], size: [0.9, 0.18, 0.21] },
  // The switch beside it; it also covers the rest of the screen that hangs there.
  { slot: "dark", at: [-HALF_M - 0.37, 0.95, 0.06], size: [0.26, 1.2, 0.12] },
  { slot: "metal", at: [-HALF_M - 0.37, 0.8, 0.125], size: [0.16, 0.24, 0.02] },
  {
    slot: "emit_a",
    at: [-HALF_M - 0.37, 1.15, 0.125],
    size: [0.12, 0.06, 0.02],
  },
  // The threshold on the floor.
  { slot: "metal", at: [0, 0.01, 0.35], size: [2 * HALF_M, 0.02, 0.4] },
  { slot: "accent", at: [0, 0.015, 0.52], size: [2 * HALF_M, 0.02, 0.06] },
  ...leaf(-1),
  ...leaf(1),
];

export function createBowDoor(
  scene: Scene,
  parent: TransformNode,
  theme: ShipThemeId,
) {
  const slots = [...new Set(BOXES.map(({ slot }) => slot))],
    meshes = new Map<ShipKitSlot, { mesh: Mesh; boxes: Box[] }>();
  for (const slot of slots) {
    const mesh = CreateBox(`bow-door:${slot}`, { size: 1 }, scene);
    mesh.parent = parent;
    mesh.material = slotMaterial(scene, theme, slot);
    mesh.isPickable = false;
    mesh.position.set(BOW_DOOR_AT[0], DOOR_FLOOR_M, -(BOW_DOOR_AT[1] - WALL_M));
    setMeshRole(mesh, "equipment");
    meshes.set(slot, { mesh, boxes: BOXES.filter((b) => b.slot === slot) });
  }
  let open = 0,
    stands = false,
    inside = false;
  const place = () => {
    for (const { mesh, boxes } of meshes.values()) {
      const list = new Float32Array(boxes.length * 16);
      boxes.forEach(({ at, size, leaf: side }, i) => {
        // A leaf goes into its jamb: what is past the opening is not drawn.
        const shift = side ? side * open * HALF_M : 0,
          a = Math.max(side ? -HALF_M : -Infinity, at[0] + shift - size[0] / 2),
          b = Math.min(side ? HALF_M : Infinity, at[0] + shift + size[0] / 2),
          wide = Math.max(0, b - a);
        list.set(
          [
            wide,
            0,
            0,
            0,
            0,
            wide && size[1],
            0,
            0,
            0,
            0,
            wide && size[2],
            0,
            (a + b) / 2,
            at[1],
            at[2],
            1,
          ],
          i * 16,
        );
      });
      mesh.thinInstanceSetBuffer("matrix", list, 16, false);
    }
  };
  const show = () => {
    for (const { mesh } of meshes.values()) mesh.setEnabled(stands && inside);
  };
  place();
  show();
  return {
    meshes: () => [...meshes.values()].map(({ mesh }) => mesh),
    /** Whether the pad is there. */
    setStands(next: boolean) {
      if (next === stands) return;
      stands = next;
      show();
    },
    setInside(next: boolean) {
      if (next === inside) return;
      inside = next;
      show();
    },
    update(actors: readonly { x: number; y: number }[], dt: number) {
      if (!stands || !inside) return;
      const near = actors.some(
          ({ x, y }) =>
            Math.hypot(x - BOW_DOOR_AT[0], y - BOW_DOOR_AT[1]) <
            DOOR_APPROACH_M,
        ),
        next = stepDoor(open, near ? 1 : 0, dt);
      if (next === open) return;
      open = next;
      place();
    },
    dispose() {
      for (const { mesh } of meshes.values()) mesh.dispose();
    },
  };
}
