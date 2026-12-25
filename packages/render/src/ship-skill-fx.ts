/** What the skills of pilots show on their ships (#1465): the side burst of Break Lock
 * (`visible_ship_cues`) and the line between ships that work together (`visible_skill_pacts`). */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  prefabMountArcs,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { mountOrigins } from "./ship-activation";
import { setMeshRole } from "./mesh-roles";

export interface ShipCueState {
  key: string;
  shipId: string;
  ability: string;
  target: string;
  startedMicros: bigint;
  untilMicros: bigint;
}
export interface ShipPactState {
  key: string;
  kind: string;
  shipId: string;
  otherShipId: string;
}
/** A ship in the picture. */
interface Drawn {
  root: TransformNode;
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
}

/** The line of each kind of pact. */
export const PACT_LINES: Readonly<Record<string, string>> = {
  convoy: "#ffc21f",
  umbrella: "#2f9bff",
};
/** Overcharge: how hot the barrels look before, during and after it. */
export const GUN_HEAT: Readonly<Record<string, string>> = {
  glow: "#ff9a1f",
  fast: "#ffd23f",
  locked: "#e0241a",
};
const BURST = ["#fff3c4", "#ff9a1f", "#ff4a1f"] as const;
/** How long the burst itself lasts. The lock stays broken for longer. */
const BURST_MS = 900;

/** Metres from the middle of a hull to its sides and its ends, and to one side (1 or -1) at a row of tiles. */
function hullReach(doc: ShipPrefabDocumentV1) {
  const tiles = doc.volumes.flatMap((v) => (v.kind === "hull" ? v.tiles : []));
  let side = 2,
    end = 3;
  for (const { x, y } of tiles) {
    side = Math.max(side, Math.abs(x + 0.5) + 0.5);
    end = Math.max(end, Math.abs(y + 0.5) + 0.5);
  }
  return {
    side,
    end,
    edge: (to: number, row: number) =>
      tiles.reduce(
        (far, { x, y }) =>
          y === row ? Math.max(far, (x + 0.5) * to + 0.5) : far,
        1,
      ),
  };
}

/** The cable that takes somebody aboard. */
const SCOOP_LINE = "#5fe3ff";
/** A flat line one metre wide and long, from its own place along +Z. */
function strip(scene: Scene, name: string) {
  const mesh = new Mesh(name, scene);
  mesh.setVerticesData(
    VertexBuffer.PositionKind,
    [-0.5, 0, 0, 0.5, 0, 0, 0.5, 0, 1, -0.5, 0, 1],
  );
  mesh.setIndices([0, 1, 2, 0, 2, 3]);
  return mesh;
}
const HALO_SIDES = 20;
/** A soft round light over every weapon of a ship, in the space of the ship. */
function gunHalos(scene: Scene, { doc, catalog }: Drawn) {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [],
    guns = new Set(
      prefabMountArcs(doc, catalog)
        .filter((arc) => arc.category === "weapon" && arc.rangeM > 0)
        .map((arc) => arc.mount),
    );
  for (const [id, { x, y, z, tip }] of mountOrigins(doc, catalog).origins) {
    if (!guns.has(id)) continue;
    const first = positions.length / 3,
      reach = Math.max(1.1, tip * 1.15);
    positions.push(x, y + 0.35, z);
    colors.push(1, 1, 1, 0.95);
    for (let n = 0; n < HALO_SIDES; n++) {
      const angle = (n / HALO_SIDES) * Math.PI * 2;
      for (const [share, alpha] of [
        [0.45, 0.6],
        [1, 0],
      ] as const) {
        positions.push(
          x + Math.cos(angle) * reach * share,
          y + 0.35,
          z + Math.sin(angle) * reach * share,
        );
        colors.push(1, 1, 1, alpha);
      }
      const a = first + 1 + n * 2,
        b = first + 1 + ((n + 1) % HALO_SIDES) * 2;
      indices.push(first, a, b, a, a + 1, b + 1, a, b + 1, b);
    }
  }
  const mesh = new Mesh("gun-heat", scene);
  mesh.setVerticesData(VertexBuffer.PositionKind, positions);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.setIndices(indices);
  mesh.hasVertexAlpha = true;
  return mesh;
}

/** Flames in a row out of one side (1 or -1) of a hull, in the space of the ship. Every flame starts at
 * the wall beside it, however the hull bends. */
function flames(
  scene: Scene,
  doc: ShipPrefabDocumentV1,
  to: number,
  color: string,
  /** 0 for the core, more for the flames around it. */
  layer: number,
) {
  const { side, end, edge } = hullReach(doc),
    long = (0.75 + layer * 0.25) * Math.max(side, 5),
    apart = end * 1.7,
    wide = 0.09 + layer * 0.035;
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [],
    tone = Color3.FromHexString(color).toLinearSpace();
  for (let n = -2; n <= 2; n++) {
    const first = positions.length / 3,
      reach = 1 - Math.abs(n) * 0.17,
      z = n * 0.19,
      // +Y of a ship is -Z in the picture.
      wall = edge(to, Math.floor(-z * apart)) - 0.4;
    for (const [x, off, alpha] of [
      [0, -wide / 2, 1],
      [0, wide / 2, 1],
      [reach * 0.35, wide * 0.8, 0.8],
      [reach, 0, 0],
      [reach * 0.35, -wide * 0.8, 0.8],
    ] as const) {
      positions.push(to * (wall + x * long), 0, (z + off) * apart);
      colors.push(tone.r, tone.g, tone.b, alpha);
    }
    indices.push(first, first + 1, first + 2);
    indices.push(first, first + 2, first + 4);
    indices.push(first + 4, first + 2, first + 3);
  }
  const mesh = new Mesh("ship-burst", scene);
  mesh.setVerticesData(VertexBuffer.PositionKind, positions);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.setIndices(indices);
  mesh.hasVertexAlpha = true;
  return mesh;
}

export function createShipSkillFx(
  scene: Scene,
  options: {
    shipOf: (shipId: string) => Drawn | undefined;
    reducedMotion: () => boolean;
    nowMicros: () => number;
  },
) {
  const bursts = new Map<string, { meshes: Mesh[]; began: number }>(),
    lines = new Map<string, Mesh>(),
    halos = new Map<string, Mesh>(),
    materials = new Map<string, StandardMaterial>();
  const paint = (color?: string) => {
    let material = materials.get(color ?? "");
    if (!material) {
      material = new StandardMaterial("ship-skill", scene);
      material.disableLighting = true;
      material.backFaceCulling = false;
      material.disableDepthWrite = true;
      material.emissiveColor = color
        ? Color3.FromHexString(color).toLinearSpace()
        : Color3.White();
      materials.set(color ?? "", material);
    }
    return material;
  };
  const effect = (mesh: Mesh, color?: string) => {
    mesh.material = paint(color);
    mesh.isPickable = false;
    return setMeshRole(mesh, "effect") as Mesh;
  };
  const drop = <T>(map: Map<string, T>, id: string, meshes: Mesh[]) => {
    for (const mesh of meshes) mesh.dispose();
    map.delete(id);
  };
  return {
    update(
      cues: readonly ShipCueState[],
      pacts: readonly ShipPactState[],
      pixelsPerM: number,
    ) {
      if (
        ![cues.length, pacts.length, bursts.size, lines.size, halos.size].some(
          Boolean,
        )
      )
        return;
      const now = performance.now(),
        here = new Set<string>();
      for (const cue of cues) {
        if (cue.ability === "overcharge") {
          const ship = options.shipOf(cue.shipId);
          if (!ship) continue;
          here.add(cue.key);
          let halo = halos.get(cue.key);
          if (halo?.isDisposed()) halo = undefined;
          if (!halo) halos.set(cue.key, (halo = effect(gunHalos(scene, ship))));
          const lasted =
              (options.nowMicros() - Number(cue.startedMicros)) /
              Number(cue.untilMicros - cue.startedMicros),
            share = Math.max(0, Math.min(1, lasted));
          halo.parent = ship.root;
          halo.material = paint(GUN_HEAT[cue.target] ?? GUN_HEAT.glow);
          halo.visibility =
            cue.target === "glow"
              ? 0.3 + 0.7 * share
              : cue.target === "fast"
                ? options.reducedMotion()
                  ? 0.9
                  : 0.8 + 0.2 * Math.sin(now / 40)
                : 0.75 * (1 - share);
          continue;
        }
        if (cue.ability === "parting-shot") {
          const ship = options.shipOf(cue.shipId);
          if (!ship) continue;
          here.add(cue.key);
          let halo = halos.get(cue.key);
          if (halo?.isDisposed()) halo = undefined;
          if (!halo) halos.set(cue.key, (halo = effect(gunHalos(scene, ship))));
          halo.parent = ship.root;
          halo.material = paint(GUN_HEAT.glow);
          halo.visibility = options.reducedMotion()
            ? 0.75
            : 0.7 + 0.2 * Math.sin(now / 160);
          continue;
        }
        if (cue.ability === "scoop-cable") {
          const ship = options.shipOf(cue.shipId),
            [doorX, doorY, x, y] = cue.target.split(",").map(Number);
          if (!ship || ![doorX, doorY, x, y].every(Number.isFinite)) continue;
          here.add(cue.key);
          let cable = lines.get(cue.key);
          if (!cable) {
            cable = effect(strip(scene, "scoop-cable"), SCOOP_LINE);
            lines.set(cue.key, cable);
          }
          // The far end comes in to the door.
          const left =
              1 -
              Math.max(
                0,
                Math.min(
                  1,
                  (options.nowMicros() - Number(cue.startedMicros)) /
                    Number(cue.untilMicros - cue.startedMicros),
                ),
              ),
            right = (x! - doorX!) * left,
            ahead = (y! - doorY!) * left;
          cable.parent = ship.root;
          cable.position.set(doorX!, 1.1, -doorY!);
          cable.rotation.y = Math.atan2(right, -ahead);
          cable.scaling.set(
            Math.max(0.16, 2 / Math.max(1e-3, pixelsPerM)),
            1,
            Math.hypot(right, ahead),
          );
          cable.visibility = 0.95;
          continue;
        }
        if (cue.ability !== "break-lock") continue;
        const id = `${cue.key}@${cue.startedMicros}`,
          ship = options.shipOf(cue.shipId);
        here.add(id);
        let burst = bursts.get(id);
        if (!burst) {
          if (!ship) continue;
          // The jets blow away from where the ship goes.
          const to = cue.target === "-1" ? 1 : -1;
          // Whoever comes into view later does not see an old burst again.
          const age = (options.nowMicros() - Number(cue.startedMicros)) / 1000;
          burst = {
            began: now - (age > BURST_MS * 2 ? age : 0),
            meshes: BURST.map((color, n) =>
              effect(flames(scene, ship.doc, to, color, n)),
            ),
          };
          bursts.set(id, burst);
        }
        const share = (now - burst.began) / BURST_MS,
          seen = !!ship && share < 1;
        if (!ship || !seen) {
          for (const mesh of burst.meshes) mesh.setEnabled(false);
          continue;
        }
        const grown = options.reducedMotion()
          ? 0.8
          : Math.sin(share * Math.PI) ** 0.4;
        burst.meshes.forEach((mesh, n) => {
          mesh.setEnabled(true);
          mesh.parent = ship.root;
          mesh.position.y = 1.2 + n * -0.05;
          // They come out of the hull and go back into it.
          mesh.scaling.x = grown;
          mesh.visibility = 1 - share ** 3;
        });
      }
      for (const { key, kind, shipId, otherShipId } of pacts) {
        // Docked ships need no line to show that they work together.
        if (!PACT_LINES[kind]) continue;
        const from = options.shipOf(shipId)?.root.getAbsolutePosition(),
          to = options.shipOf(otherShipId)?.root.getAbsolutePosition();
        if (!from || !to) continue;
        here.add(key);
        let line = lines.get(key);
        if (!line) {
          line = strip(scene, "ship-pact");
          lines.set(key, effect(line, PACT_LINES[kind]));
        }
        line.position.set(from.x, 0.15, from.z);
        line.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
        line.scaling.set(
          Math.max(0.25, 2 / Math.max(1e-3, pixelsPerM)),
          1,
          Math.hypot(to.x - from.x, to.z - from.z),
        );
        line.visibility = 0.7;
      }
      for (const [id, { meshes }] of bursts)
        if (!here.has(id)) drop(bursts, id, meshes);
      for (const [id, mesh] of halos)
        if (!here.has(id)) drop(halos, id, [mesh]);
      for (const [id, mesh] of lines)
        if (!here.has(id)) drop(lines, id, [mesh]);
    },
    dispose() {
      for (const [id, { meshes }] of bursts) drop(bursts, id, meshes);
      for (const [id, mesh] of lines) drop(lines, id, [mesh]);
      for (const [id, mesh] of halos) drop(halos, id, [mesh]);
      for (const material of materials.values()) material.dispose();
    },
  };
}
