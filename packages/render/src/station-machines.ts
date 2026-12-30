/** The machines of a station move and shine by their state, as on ships (#858): the collars and the light
 * wave of a reactor by its load, the fans of pumps and air plants, the jaws of a shield generator. A room is
 * one mesh, so what stands still stays in it. Beside it a room has one mesh with all lamps of its machines and
 * one for each kind of moving part, however many machines stand there. */
import { Constants } from "@babylonjs/core/Engines/constants";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  stationFixtureSize,
  wingToStation,
} from "@sidereal/sim/station-structure";
import {
  phaseLevel,
  REACTOR_START_S,
  reactorGlow,
  reactorHeat,
  reactorTurnSpeed,
  reactorWaveSpeed,
  TRACE_SPEED,
  traceLight,
} from "./machine-lamps";
import { moldedImageProcessing } from "./molded-plastic";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "./pbr-light-budget";
import {
  STATION_MACHINES,
  stationFurnishRow,
  stationMachine,
} from "./station-furnish/furnish";
import { stationFurnishPiece } from "./station-furnish/game-furnish";
import { createStationKit, type StationKitPiece } from "./station-kit/kit-file";
import { dress } from "./station-shops/bake";
import { createStationGeometry, type StationSink } from "./station/geometry";
import { stationRoomRow } from "./station/materials";
import type { StationPieceSet } from "./station/pieces";
import type { StationView } from "./station/station-view";

/** As the server sends it, once for each change. No row: it runs. */
export interface StationMachineRow {
  deviceId: string;
  stationId: string;
  /** Switched on, whole, and with power. */
  running: boolean;
  /** Of a reactor: the part of its power that is in use, 0 to 1. */
  load: number;
}
const FAMILIES = [
  ...new Set(STATION_MACHINES.map((id) => id.split(".")[0]!)),
].filter((family) => family !== "battery");
/** Without a server: a quiet hour. */
const PLAIN_LOAD = 0.3;
/** Even light on what moves, as on the doors (station-ways-kit). */
const AMBIENT = 0.7;
/** What emergency light leaves of the lamps of a machine that still runs. */
const DARK_ROOM = 0.45;
/** Lamps that burn evenly: colours as on ships (orbital_kit.py). Blue burns less strongly here, for a
 * room has no soft glow behind it: more turns white and loses its colour. */
const STEADY: Record<string, readonly [Color3, number]> = {
  emit_a: [new Color3(0.05, 0.48, 1), 1.9],
  emit_b: [new Color3(1, 0.3, 0.025), 2.4],
  emit_g: [new Color3(0.55, 1, 0.3), 2.4],
  scr_blue: [new Color3(0.06, 0.35, 1), 2],
};
/** The running lights, for the same reason. */
const TRACE_SHARE = 0.6;
const STEPS: Record<string, number> = { low: 1.2, mid: 2.4 };
/** The strongest light that the small picture of the lamps can hold. */
const BRIGHTEST = 8;

/** Which lamps a machine has, by the names in its file. */
const CHANNELS = [
  ...["core", "trace"].flatMap((kind) =>
    [0, 1, 2, 3].map((n) => `${kind}-${n}`),
  ),
  "ion",
  "alarm",
  "emit_a",
  "emit_a@low",
  "emit_b",
  "emit_b@low",
  "emit_g@mid",
  "scr_blue@low",
  "scr_blue@mid",
] as const;
export const STATION_MACHINE_LAMPS: readonly string[] = CHANNELS;

/** What a machine shows at this moment. */
interface Shown {
  /** 0 to 1: how far it has come up to speed. */
  speed: number;
  load: number;
  /** Where the light wave of a reactor is, radians. */
  wave: number;
  seconds: number;
}
// The channel names come from the kit and do not change as the lamps animate.
function parseLamp(channel: string) {
  const [kind = "", phase] = channel.split("-");
  const [name = "", step] = kind.split("@");
  return { kind, phase: Number(phase ?? 0), name, step };
}
const lampsByChannel = new Map<string, ReturnType<typeof parseLamp>>(
  CHANNELS.map((channel) => [channel, parseLamp(channel)]),
);
/** Light of a lamp, linear, into `out`; returns its strength. */
export function stationMachineLamp(
  channel: string,
  { speed, load, wave, seconds }: Shown,
  out: Color3,
) {
  if (!speed) return 0;
  const { kind, phase, name, step } =
    lampsByChannel.get(channel) ?? parseLamp(channel);
  if (kind === "core" || kind === "ion" || kind === "alarm") {
    reactorHeat(load, out);
    return speed * reactorGlow(kind, load, phaseLevel(wave, phase));
  }
  if (kind === "trace")
    return (
      TRACE_SHARE *
      speed *
      traceLight(phaseLevel(seconds * TRACE_SPEED, phase), out)
    );
  const [color, strength] = STEADY[name]!;
  out.copyFrom(color);
  return speed * (step ? STEPS[step]! : strength);
}

const UP = new Vector3(0, 1, 0),
  /** Along the front of a machine, and out of its back. */
  ACROSS = new Vector3(1, 0, 0),
  AHEAD = new Vector3(0, 0, 1);
/** Axis and turn of a moving part, as on ships (orbital-parts). `angle` is what a rotor has turned. */
export function stationMachineTurn(joint: string, seconds: number) {
  const kind = joint.replace(/\d+$/, ""),
    index = Number(joint.slice(kind.length) || 0),
    way = index % 2 ? -1 : 1;
  switch (kind) {
    case "fan":
      return { axis: UP, angle: seconds * way * 6.71 };
    case "blower":
      return {
        axis: AHEAD,
        angle: seconds * way * 6.71,
      };
    case "field":
      return { axis: UP, angle: -seconds * 0.86 };
    case "louver":
      return {
        axis: ACROSS,
        angle: 0.58 + 0.52 * Math.sin(seconds * 2.6 - index * 0.21),
      };
    // The seconds of a rotor are the radians it has turned.
    default:
      return { axis: ACROSS, angle: seconds };
  }
}

/** The rooms draw the machines without what moves and shines. */
export function stationPiecesWithoutMachineParts(
  given: Partial<StationPieceSet>,
): Partial<StationPieceSet> {
  const fixture = { ...given.fixture };
  for (const family of FAMILIES) {
    const kind = `equipment:${family}`,
      draw = fixture[kind];
    if (draw)
      fixture[kind] = (sink, spec) => draw(sink, { ...spec, ownLamps: true });
  }
  return given.fixture ? { ...given, fixture } : given;
}

/** Station frame to the renderer's: x, up, -y. */
const turned = (list: ArrayLike<number>, by = 1) => {
  const out = new Array<number>(list.length);
  for (let i = 0; i < list.length; i += 3) {
    out[i] = list[i]! * by;
    out[i + 1] = list[i + 2]! * by;
    out[i + 2] = -list[i + 1]! * by;
  }
  return out;
};
/** `turn-<joint>` or `turn-<joint>.<lamp>`. */
const jointOf = (name: string) => {
  const [, joint, lamp] = /^turn-([^.]+)(?:\.(.+))?$/.exec(name) ?? [];
  return joint ? { joint, lamp } : undefined;
};

export function attachStationMachines(
  scene: Scene,
  view: Pick<StationView, "input" | "station" | "rooms" | "materials">,
  read: (id: string) => Promise<StationKitPiece | undefined> = (id) =>
    stationFurnishPiece(id),
) {
  const { plan } = view.station,
    files = new Map<string, StationKitPiece | undefined>();
  const machines = plan.fixtures
    .filter(({ kind }) => FAMILIES.some((f) => kind === `equipment:${f}`))
    .map((fixture, row) => {
      const wing = plan.wings.find(({ id }) => id === fixture.wing)!,
        [x, y] = wingToStation(wing, fixture.at),
        turn = ((wing.angleDeg + (fixture.rotationDeg ?? 0)) * Math.PI) / 180;
      return {
        id: fixture.id,
        room: fixture.room,
        row,
        model: stationMachine(
          fixture.kind.slice("equipment:".length),
          stationFixtureSize(fixture)?.[0],
        ),
        place: Matrix.RotationY(turn).multiply(
          Matrix.Translation(x, fixture.raisedM ?? 0, -y),
        ),
        /** Below 0: seen for the first time, it shows as it is. */
        speed: -1,
        load: PLAIN_LOAD,
        wave: 0,
        turned: 0,
        seconds: 0,
      };
    });
  type Machine = (typeof machines)[number];
  const rooms = new Map<string, Machine[]>();
  for (const m of machines)
    rooms.set(m.room, [...(rooms.get(m.room) ?? []), m]);
  /** Lamps that move along are one mesh for a room: a row for each such room, after the machines. */
  const movers = new Map(
    [...rooms.keys()].map((id, i) => [id, machines.length + i]),
  );

  const WIDE = CHANNELS.length,
    HIGH = Math.max(1, machines.length + rooms.size),
    light = new Uint8Array(WIDE * HIGH * 4).fill(255);
  for (let i = 0; i < light.length; i++) if (i % 4 < 3) light[i] = 0;
  let picture: RawTexture | undefined, material: PBRMaterial | undefined;
  const lampMaterial = () => {
    if (material) return material;
    picture = RawTexture.CreateRGBATexture(
      light,
      WIDE,
      HIGH,
      scene,
      false,
      false,
      Constants.TEXTURE_NEAREST_SAMPLINGMODE,
    );
    picture.name = "station-machine-lamps";
    material = new PBRMaterial("station-machine-lamps", scene);
    // Graded like a ship, or the strong light would burn out to white.
    material.imageProcessingConfiguration = moldedImageProcessing(scene);
    material.albedoColor.set(0.012, 0.022, 0.045);
    material.emissiveTexture = picture;
    material.emissiveColor = Color3.White();
    material.emissiveIntensity = BRIGHTEST;
    material.metallic = 0;
    material.roughness = 0.3;
    setPbrLightBudget(material, GAME_PBR_LIGHT_LIMIT);
    return material;
  };

  /** Lamps of one or more machines in one mesh. */
  function lampMesh(
    name: string,
    lamps: readonly {
      parts: StationKitPiece["moving"][string];
      channel: string;
      row: number;
      place?: Matrix;
    }[],
  ) {
    const positions: number[] = [],
      normals: number[] = [],
      uvs: number[] = [],
      indices: number[] = [];
    for (const { parts, channel, row, place } of lamps) {
      const column = (CHANNELS as readonly string[]).indexOf(channel);
      if (column < 0) throw new Error(`Unknown lamp ${channel}`);
      for (const part of parts!.parts) {
        const first = positions.length / 3,
          at = turned(part.positions),
          to = turned(part.normals);
        const v = new Vector3(),
          n = new Vector3();
        for (let i = 0; i < at.length; i += 3) {
          n.set(to[i]!, to[i + 1]!, to[i + 2]!);
          // A hair before the dark glass that moving lamps have behind them.
          v.set(at[i]!, at[i + 1]!, at[i + 2]!);
          if (!place) v.addInPlace(n.scale(0.002));
          else {
            Vector3.TransformCoordinatesToRef(v, place, v);
            Vector3.TransformNormalToRef(n, place, n);
          }
          positions.push(v.x, v.y, v.z);
          normals.push(n.x, n.y, n.z);
          uvs.push((column + 0.5) / WIDE, (row + 0.5) / HIGH);
        }
        for (const i of part.indices) indices.push(first + i);
      }
    }
    if (!indices.length) return undefined;
    const mesh = new Mesh(name, scene),
      data = new VertexData();
    Object.assign(data, { positions, normals, uvs, indices });
    data.applyToMesh(mesh);
    mesh.sideOrientation = Material.CounterClockWiseSideOrientation;
    mesh.material = lampMaterial();
    dress(mesh);
    return mesh;
  }

  interface Movers {
    meshes: Mesh[];
    matrices: Float32Array;
    slots: { machine: Machine; joint: string; pivot: Matrix }[];
    /** They are away while the machine rests; dark glass stays. */
    lamp: boolean;
  }
  const drawn = new Map<string, { node: TransformNode; movers: Movers[] }>();

  function build(id: string, node: TransformNode, own: readonly Machine[]) {
    const row = stationRoomRow(
        plan,
        plan.rooms.find((r) => r.id === id)!,
      ),
      lamps: Parameters<typeof lampMesh>[1][number][] = [],
      kinds = new Map<
        string,
        Pick<Movers, "slots" | "lamp"> & {
          model: string;
          names: string[];
        }
      >();
    for (const machine of own) {
      const piece = files.get(machine.model)!;
      for (const [name, parts] of Object.entries(piece.moving)) {
        if (name.startsWith("lamp-"))
          lamps.push({
            parts,
            channel: name.slice("lamp-".length),
            row: machine.row,
            place: machine.place,
          });
        const moves = jointOf(name);
        if (!moves) continue;
        // All fans of a pump have one shape, and so on.
        const kind = `${machine.model}:${moves.joint.replace(/\d+$/, "")}${moves.lamp ? `.${moves.lamp}` : ""}`,
          known = kinds.get(kind),
          { pivot } = parts!,
          slot = {
            machine,
            joint: moves.joint,
            pivot: Matrix.Translation(pivot[0], pivot[2], -pivot[1]),
          };
        if (known) known.slots.push(slot);
        else
          kinds.set(kind, {
            model: machine.model,
            // The glass of its lamps goes with it.
            names: moves.lamp
              ? [name]
              : Object.keys(piece.moving).filter(
                  (n) => jointOf(n)?.joint === moves.joint,
                ),
            lamp: !!moves.lamp,
            slots: [slot],
          });
      }
    }
    const made: Movers[] = [];
    const shining = lampMesh(`station-machines:${id}:lamps`, lamps);
    if (shining) {
      shining.parent = node;
      shining.computeWorldMatrix(true);
      shining.freezeWorldMatrix();
    }
    for (const [kind, { model, names, slots, lamp }] of kinds) {
      const piece = files.get(model)!,
        name = `station-machines:${id}:${kind}`;
      let mesh: Mesh | undefined;
      if (lamp)
        mesh = lampMesh(name, [
          {
            parts: piece.moving[names[0]!],
            channel: jointOf(names[0]!)!.lamp!,
            row: movers.get(id)!,
          },
        ]);
      else {
        const geometry = createStationGeometry(row),
          kit = createStationKit([piece], stationFurnishRow),
          glass: StationSink = {
            ...geometry,
            mesh: (part) =>
              geometry.mesh({ ...part, slot: "dark", palette: undefined }),
            at: () => glass,
          };
        for (const part of names)
          kit.stamp(jointOf(part)!.lamp ? glass : geometry, model, 0, 0, 0, 0, {
            moving: part,
          });
        geometry.light([], AMBIENT);
        mesh = geometry.build(name, scene);
        if (mesh) {
          mesh.material = view.materials.solid;
          dress(mesh);
        }
      }
      if (!mesh) continue;
      mesh.parent = node;
      mesh.computeWorldMatrix(true);
      mesh.freezeWorldMatrix();
      const matrices = new Float32Array(slots.length * 16);
      made.push({ meshes: [mesh], matrices, slots, lamp });
    }
    return { node, movers: made };
  }

  const spin = new Matrix(),
    moved = new Matrix(),
    none = Matrix.Scaling(0, 0, 0),
    color = new Color3();
  function place(room: { movers: Movers[] }) {
    for (const { meshes, matrices, slots, lamp } of room.movers) {
      slots.forEach(({ machine, joint, pivot }, i) => {
        if (lamp && !machine.speed) {
          none.copyToArray(matrices, i * 16);
          return;
        }
        const { axis, angle } = stationMachineTurn(
          joint,
          joint.startsWith("rotor") ? machine.turned : machine.seconds,
        );
        Matrix.RotationAxisToRef(axis, angle, spin);
        spin.multiplyToRef(pivot, moved);
        moved.multiplyToRef(machine.place, moved);
        moved.copyToArray(matrices, i * 16);
      });
      for (const mesh of meshes)
        if (mesh.thinInstanceCount) mesh.thinInstanceBufferUpdated("matrix");
        else {
          mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
          mesh.thinInstanceRefreshBoundingInfo(true);
        }
    }
  }
  function copyLamps(to: number, from: number) {
    const bytes = WIDE * 4;
    light.copyWithin(to * bytes, from * bytes, (from + 1) * bytes);
  }
  const channelByte = (value: number) =>
    Math.round(255 * Math.min(1, Math.max(0, value)) ** (1 / 2.2));
  function shine(row: number, shown: Shown, part: number) {
    CHANNELS.forEach((channel, column) => {
      const strength =
          (stationMachineLamp(channel, shown, color) * part) / BRIGHTEST,
        at = (row * WIDE + column) * 4;
      light[at] = channelByte(color.r * strength);
      light[at + 1] = channelByte(color.g * strength);
      light[at + 2] = channelByte(color.b * strength);
    });
  }

  const lastLight = new Uint8Array(light.length);
  let uploadedLight = false;

  return {
    /** True when the picture has to be put together anew. */
    update(
      rows: readonly StationMachineRow[] | undefined,
      now: {
        dt: number;
        /** Rooms on emergency lamps. */
        dark: ReadonlySet<string>;
        /** Nothing moves. */
        still?: boolean;
      },
    ) {
      let changed = false,
        lit = false;
      const dt = now.still ? 0 : Math.min(0.1, Math.max(0, now.dt));
      for (const [id, own] of rooms) {
        const node = view.rooms.node(id);
        if (!node) continue;
        for (const { model } of own)
          if (!files.has(model)) {
            files.set(model, undefined);
            void read(model).then((piece) => files.set(model, piece));
          }
        if (own.some(({ model }) => !files.get(model))) continue;
        let room = drawn.get(id);
        // A room that was far away comes back as a new one, without its machines' parts.
        const fresh = room?.node !== node;
        if (fresh) {
          drawn.set(id, (room = build(id, node, own)));
          changed = true;
        }
        if (!view.rooms.visible.has(id)) continue;
        let moves = fresh;
        const dim = now.dark.has(id) ? DARK_ROOM : 1;
        let previous: Machine | undefined;
        for (const machine of own) {
          const row = rows?.find(
              (r) => r.deviceId === machine.id && r.stationId === view.input.id,
            ),
            runs = row?.running ?? true,
            before = machine.speed,
            step = dt / REACTOR_START_S;
          machine.speed =
            before < 0 || now.still
              ? Number(runs)
              : runs
                ? Math.min(1, before + step)
                : Math.max(0, before - step);
          const load = row?.load ?? PLAIN_LOAD,
            goal = Math.min(1, Math.max(0, load));
          // A new load is not a jump.
          const was = machine.load;
          machine.load =
            before < 0 || now.still
              ? goal
              : was + Math.max(-step, Math.min(step, goal - was));
          machine.seconds += dt * machine.speed;
          machine.turned += dt * machine.speed * reactorTurnSpeed(machine.load);
          machine.wave += dt * reactorWaveSpeed(machine.load);
          if (
            machine.speed !== before ||
            machine.load !== was ||
            (dt && machine.speed)
          )
            moves = true;
          // While it rests its lamps are off, once.
          if (moves || machine.speed) {
            // Neighbours on the same load often run in lockstep. Only reuse a
            // finished row in this room, this frame, with identical lamp inputs.
            if (
              previous &&
              previous.speed === machine.speed &&
              previous.load === machine.load &&
              previous.wave === machine.wave &&
              previous.seconds === machine.seconds
            )
              copyLamps(machine.row, previous.row);
            else shine(machine.row, machine, dim);
            previous = machine;
          }
        }
        const running = own.find(({ speed }) => speed);
        if (running) copyLamps(movers.get(id)!, running.row);
        lit = true;
        if (moves) {
          place(room!);
          if (now.still) changed = true;
        }
      }
      if (lit && picture) {
        let lightDirty = !uploadedLight;
        if (!lightDirty) {
          for (let i = 0; i < light.length; i++) {
            if (light[i] !== lastLight[i]) {
              lightDirty = true;
              break;
            }
          }
        }
        if (lightDirty) {
          lastLight.set(light);
          uploadedLight = true;
          picture.update(light);
        }
      }
      return changed;
    },
    dispose() {
      material?.dispose();
      picture?.dispose();
    },
  };
}
export type AttachedStationMachines = ReturnType<typeof attachStationMachines>;
