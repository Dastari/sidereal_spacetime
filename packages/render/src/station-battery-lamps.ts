/** The lamps of a station's batteries show their charge, as on ships (#1453): bars that burn from
 * the bottom, amber and red when little is left, a light that runs up while it fills. The room is
 * one mesh, so these bars are a small mesh of their own, out of the same file. */
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  stationFixtureSize,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { moldedImageProcessing } from "./molded-plastic";
import { playback, type StoreCharge } from "./orbital-motion";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "./pbr-light-budget";
import { storeLights } from "./prefab-ship/store-lights";
import { stationMachine } from "./station-furnish/furnish";
import { stationFurnishPiece } from "./station-furnish/game-furnish";
import { dress } from "./station-shops/bake";
import type { StationKitPiece } from "./station-kit/kit-file";
import type { StationPieceSet } from "./station/pieces";
import type { StationView } from "./station/station-view";

/** As the server sends it, once for each change of what flows. */
export interface StationBatteryRow {
  deviceId: string;
  stationId: string;
  charge: number;
  perSecond: number;
  sinceMicros: bigint;
  working: boolean;
}
const BATTERY = "equipment:battery";
/** Name of the lamp on ships, and of this part in the file. */
const LAMP = "emit_g";
/** The lamp of the ships' batteries (`emit_g` in orbital_kit.py). */
const GREEN = new Color3(0.75, 1, 0.45),
  STRENGTH = 3,
  /** The rooms of a station are lit much brighter than a deck: pale glass would turn white. */
  GLASS = 0.3;

/** What it holds at this moment. */
export const stationBatteryCharge = (
  row: StationBatteryRow,
  nowMs: number,
): StoreCharge => {
  const seconds = Math.max(0, nowMs - Number(row.sinceMicros) / 1000) / 1000,
    level = row.charge + (row.perSecond && row.perSecond * seconds);
  return {
    level: Math.min(1, Math.max(0, level)),
    charging: row.perSecond > 0 && level < 1,
  };
};

/** The rooms draw a battery without its bars. */
export function stationPiecesWithBatteryLamps(
  given: Partial<StationPieceSet>,
): Partial<StationPieceSet> {
  const battery = given.fixture?.[BATTERY];
  return battery
    ? {
        ...given,
        fixture: {
          ...given.fixture,
          [BATTERY]: (sink, spec) => battery(sink, { ...spec, ownLamps: true }),
        },
      }
    : given;
}

function lampMesh(scene: Scene, id: string, piece: StationKitPiece) {
  const part = piece.moving[LAMP]?.parts[0];
  if (!part) return undefined;
  const mesh = new Mesh(`station-battery:${id}`, scene),
    data = new VertexData(),
    // Station frame to the renderer's: x, up, -y.
    turned = (list: readonly number[]) =>
      list.map((_, i) => {
        const at = i - (i % 3);
        return [list[at]!, list[at + 2]!, -list[at + 1]!][i % 3]!;
      });
  data.positions = turned(part.positions);
  data.normals = turned(part.normals);
  data.indices = [...part.indices];
  data.applyToMesh(mesh, true);
  const lamp = new PBRMaterial(LAMP, scene);
  // Graded like a ship, or the strong light would burn out to white.
  lamp.imageProcessingConfiguration = moldedImageProcessing(scene);
  GREEN.scaleToRef(GLASS, lamp.albedoColor);
  lamp.emissiveColor.copyFrom(GREEN);
  lamp.emissiveIntensity = STRENGTH;
  lamp.metallic = 0;
  lamp.roughness = 0.3;
  setPbrLightBudget(lamp, GAME_PBR_LIGHT_LIMIT);
  mesh.material = lamp;
  mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
  dress(mesh);
  mesh.metadata = { ...mesh.metadata, chargeLamp: id };
  mesh.onDisposeObservable.addOnce(() => lamp.dispose());
  return mesh;
}

export function attachStationBatteryLamps(
  scene: Scene,
  view: Pick<StationView, "input" | "station" | "rooms">,
  read: (id: string) => Promise<StationKitPiece | undefined> = (id) =>
    stationFurnishPiece(id),
) {
  const { plan } = view.station,
    files = new Map<string, StationKitPiece | undefined>();
  const batteries = plan.fixtures
    .filter(({ kind }) => kind === BATTERY)
    .map((fixture) => {
      const wing = plan.wings.find(({ id }) => id === fixture.wing)!,
        [x, y] = wingToStation(wing, fixture.at);
      return {
        id: fixture.id,
        room: fixture.room,
        model: stationMachine("battery", stationFixtureSize(fixture)?.[0]),
        at: [x, fixture.raisedM ?? 0, -y] as const,
        turn: ((wing.angleDeg + (fixture.rotationDeg ?? 0)) * Math.PI) / 180,
        controls: {
          ...playback(),
          charge: new Map<string, StoreCharge>(),
          mountFaults: new Map<string, "off">(),
        },
        node: undefined as TransformNode | undefined,
        advance: undefined as ReturnType<typeof storeLights>,
      };
    });
  return {
    /** True when the picture has to be put together anew. */
    update(
      rows: readonly StationBatteryRow[] | undefined,
      now: {
        dt: number;
        nowMs: number;
        /** Rooms on emergency lamps. */
        dark: ReadonlySet<string>;
        /** Nothing runs. */
        still?: boolean;
      },
    ) {
      let changed = false;
      for (const battery of batteries) {
        const { id, model, controls } = battery,
          node = view.rooms.node(battery.room);
        if (!node) continue;
        if (!files.has(model)) {
          files.set(model, undefined);
          void read(model).then((piece) => files.set(model, piece));
        }
        // A room that was far away comes back as a new one, without its lamps.
        if (battery.node !== node) {
          const piece = files.get(model),
            mesh = piece && lampMesh(scene, id, piece);
          if (!mesh) continue;
          battery.node = node;
          mesh.parent = node;
          mesh.position.set(...battery.at);
          mesh.rotation.y = battery.turn;
          battery.advance = storeLights([mesh], controls);
          changed = true;
        }
        if (!view.rooms.visible.has(battery.room)) continue;
        // Nobody told us about it: full, as in a picture of the station.
        const row = rows?.find(
          (r) => r.deviceId === id && r.stationId === view.input.id,
        );
        if (row) controls.charge.set(id, stationBatteryCharge(row, now.nowMs));
        else controls.charge.delete(id);
        if (row && !row.working) controls.mountFaults.set(id, "off");
        else controls.mountFaults.delete(id);
        controls.darkRooms = now.dark.has(battery.room) ? 1 : 0;
        controls.paused = !!now.still;
        // Pictures that are kept have to be taken again. While things move there are none.
        if (battery.advance?.(now.dt) && now.still) changed = true;
      }
      return changed;
    },
  };
}
