import { qualityOf } from "../quality-presets";
/**
 * Per-actuator ship exhaust (FLIGHT-IFCS, 2026-09-29; owner: "The engines on my Wren don't seem to
 * show plumes when I accelerate", RCS "don't seem to fire"). Presentation only.
 *
 * Every jet is driven by the server's ACHIEVED command for that actuator (`actuator_output`, the
 * allocation result), never by the pilot's keys: main drives burn a faceted plume whose length and
 * width follow the throttle, reversers flare two short jets forward-outward at the drive's nozzle,
 * and RCS nozzles puff small cold-gas jets. An actuator the server is not firing draws nothing.
 *
 * Reusable ship-exterior interface (for remote prefab exteriors, VIS-1): `createShipExhaust(scene,
 * shipFrame)` attaches to any TransformNode whose local frame is the ship-local game frame
 * rendered as Babylon (x, height, -y) (the prefab `PrefabShipView.root`). Feed it `ExhaustJet`
 * rows each frame. Two adapters build rows:
 * - `prefabExhaustJets(doc, catalog, actuators)`: own ship, from `own_authored_flight_actuators`
 *   rows (compiled nozzle geometry + throttle, keyed by `placedObjectId`);
 * - `prefabNozzleLayout(doc, catalog)` + `jetsFromLayout(layout, throttleBySource)`: any ship whose
 *   prefab document is known, with throttles keyed by flight source id (`mount-<id>[#suffix]`).
 */
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { canAppear } from "../appear-fade";
import { buildWhenQuiet } from "../shader-keeping";
import { registerExhaustBatch } from "./exhaust-batching";
import { registerExhaustInstanceSetting } from "./exhaust-settings";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Constants } from "@babylonjs/core/Engines/constants";
import { advanceIonHeat, ionColour } from "./ion-colour";
import {
  driveProfiles,
  driveShells,
  type DriveProfile,
  type PlumeShell,
} from "./drive-technology";
import { fogShine } from "../environment/fog-shine";
import { fogStir } from "../environment/fog-stir";
import { engineLight } from "../structure/switch";
import { shipFx } from "../ship-breaks";
import {
  EMBER_DENSITY,
  EMBER_LAMP,
  EMBER_LENGTH,
  emberColour,
  toDark,
} from "./running-dark";
import { isWayfarerDisabledActuator } from "@sidereal/content/wayfarer-authored-gameplay";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
  ShipThemeId,
} from "@sidereal/content/ship-prefab";
import {
  transformFlightVector,
  type ActuatorDefinition,
} from "@sidereal/sim/flight-definition";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";

export type ExhaustKind = "main" | "reverser" | "rcs";
/** One jet in the ship-local game frame (x starboard, y fore, height up; metres). */
export interface ExhaustJet {
  /** Stable per actuator (e.g. `mount-main-c`, `mount-rcs-bow-s#fore`). */
  id: string;
  kind: ExhaustKind;
  /** Nozzle exit radius (m); jets scale from it. */
  radius: number;
  nozzleX: number;
  nozzleY: number;
  height: number;
  /** Unit exhaust direction (plan). */
  exhaustX: number;
  exhaustY: number;
  /** Achieved command 0..1. */
  throttle: number;
  /** Longer than an engine of this size, for a flame of the overdrive. */
  stretch?: number;
}
/** Below this achieved throttle nothing is drawn. */
export const EXHAUST_VISIBLE_THROTTLE = 0.01;

export interface PrefabActuatorRow {
  placedObjectId?: string;
  nozzleX: number;
  nozzleY: number;
  height: number;
  exhaustX: number;
  exhaustY: number;
  throttle: number;
}

export interface CompiledPrefabExhaustBindings {
  resolve(sourceId: string): { kind: ExhaustKind; radius: number } | undefined;
  fillJets(
    actuators: readonly PrefabActuatorRow[],
    target: ExhaustJet[],
  ): number;
}

const compiledBindingsCache = new WeakMap<
  ShipPrefabDocumentV1,
  WeakMap<PrefabComponentCatalog, CompiledPrefabExhaustBindings>
>();

/** Compile and cache propulsion mount bindings once per (doc, catalog) layout. */
export function compilePrefabExhaustBindings(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): CompiledPrefabExhaustBindings {
  let byCatalog = compiledBindingsCache.get(doc);
  if (!byCatalog) {
    byCatalog = new WeakMap();
    compiledBindingsCache.set(doc, byCatalog);
  }
  let cached = byCatalog.get(catalog);
  if (cached) return cached;

  const mountPropulsion = new Map<
    string,
    { mainRadius?: number; rcsRadius?: number }
  >();
  for (let i = 0; i < doc.mounts.length; i++) {
    const mount = doc.mounts[i];
    const spec = catalog.get(mount.component);
    if (!spec || spec.category !== "propulsion") continue;
    const entry: { mainRadius?: number; rcsRadius?: number } = {};
    if ((spec.maneuverThrustN ?? 0) > 0)
      entry.rcsRadius = spec.sizeClass === "SM" ? 0.09 : 0.14;
    if ((spec.thrustN ?? 0) > 0) {
      const size = Math.max(1, Math.min(spec.cells[0], spec.cells[1]));
      entry.mainRadius = 0.26 * size;
    }
    mountPropulsion.set(mount.id, entry);
  }

  const sourceCache = new Map<
    string,
    { kind: ExhaustKind; radius: number } | null
  >();
  const placedCache = new Map<
    string,
    { id: string; kind: ExhaustKind; radius: number } | null
  >();

  const resolve = (
    sourceId: string,
  ): { kind: ExhaustKind; radius: number } | undefined => {
    const hit = sourceCache.get(sourceId);
    if (hit !== undefined) return hit ?? undefined;
    let resolved: { kind: ExhaustKind; radius: number } | null = null;
    if (
      !isWayfarerDisabledActuator(doc, sourceId) &&
      sourceId.startsWith("mount-")
    ) {
      const rest = sourceId.slice("mount-".length);
      const hash = rest.indexOf("#");
      const mountId = hash < 0 ? rest : rest.slice(0, hash);
      const suffix = hash < 0 ? "" : rest.slice(hash + 1);
      const info = mountPropulsion.get(mountId);
      if (info) {
        if (info.rcsRadius !== undefined && suffix)
          resolved = { kind: "rcs", radius: info.rcsRadius };
        else if (info.mainRadius !== undefined)
          resolved = {
            kind: suffix === "reverser" ? "reverser" : "main",
            radius: info.mainRadius,
          };
      }
    }
    sourceCache.set(sourceId, resolved);
    return resolved ?? undefined;
  };

  const resolvePlaced = (
    placedObjectId: string,
  ): { id: string; kind: ExhaustKind; radius: number } | undefined => {
    const hit = placedCache.get(placedObjectId);
    if (hit !== undefined) return hit ?? undefined;
    const at = placedObjectId.indexOf(":mount-");
    let resolved: { id: string; kind: ExhaustKind; radius: number } | null =
      null;
    if (at >= 0) {
      const id = placedObjectId.slice(at + 1);
      const spec = resolve(id);
      if (spec) resolved = { id, kind: spec.kind, radius: spec.radius };
    }
    placedCache.set(placedObjectId, resolved);
    return resolved ?? undefined;
  };

  cached = {
    resolve,
    fillJets(actuators, target) {
      let count = 0;
      for (let i = 0; i < actuators.length; i++) {
        const a = actuators[i];
        if (!a.placedObjectId) continue;
        const binding = resolvePlaced(a.placedObjectId);
        if (!binding) continue;
        let slot = target[count];
        if (!slot) {
          slot = {
            id: binding.id,
            kind: binding.kind,
            radius: binding.radius,
            nozzleX: a.nozzleX,
            nozzleY: a.nozzleY,
            height: a.height,
            exhaustX: a.exhaustX,
            exhaustY: a.exhaustY,
            throttle: a.throttle,
          };
          target[count] = slot;
        } else {
          slot.id = binding.id;
          slot.kind = binding.kind;
          slot.radius = binding.radius;
          slot.nozzleX = a.nozzleX;
          slot.nozzleY = a.nozzleY;
          slot.height = a.height;
          slot.exhaustX = a.exhaustX;
          slot.exhaustY = a.exhaustY;
          slot.throttle = a.throttle;
        }
        count++;
      }
      target.length = count;
      return count;
    },
  };
  byCatalog.set(catalog, cached);
  return cached;
}

/** Reusable per-ship exhaust jet buffer updating achieved throttles in place. */
export function createPrefabExhaustBuffer(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const bindings = compilePrefabExhaustBindings(doc, catalog);
  const raw: ExhaustJet[] = [];
  const mapped: ExhaustJet[] = [];
  let activeMapFn: ((jets: ExhaustJet[]) => ExhaustJet[]) | undefined;
  const mappedBySource = new Map<
    string,
    {
      nozzleX: number;
      nozzleY: number;
      height: number;
      radius: number;
      ports: readonly {
        id: string;
        kind: ExhaustKind;
        radius: number;
        nozzleX: number;
        nozzleY: number;
        height: number;
      }[];
    }
  >();
  const singleScratch: [ExhaustJet] = [
    {
      id: "",
      kind: "main",
      radius: 0,
      nozzleX: 0,
      nozzleY: 0,
      height: 0,
      exhaustX: 0,
      exhaustY: 0,
      throttle: 0,
    },
  ];
  return {
    update(
      actuators: readonly PrefabActuatorRow[],
      mapExhaust?: (jets: ExhaustJet[]) => ExhaustJet[],
    ): readonly ExhaustJet[] {
      const count = bindings.fillJets(actuators, raw);
      if (!mapExhaust) return raw;
      if (activeMapFn !== mapExhaust) {
        activeMapFn = mapExhaust;
        mappedBySource.clear();
      }
      let outCount = 0;
      for (let i = 0; i < count; i++) {
        const src = raw[i];
        let cached = mappedBySource.get(src.id);
        if (
          !cached ||
          cached.nozzleX !== src.nozzleX ||
          cached.nozzleY !== src.nozzleY ||
          cached.height !== src.height ||
          cached.radius !== src.radius
        ) {
          const s = singleScratch[0];
          s.id = src.id;
          s.kind = src.kind;
          s.radius = src.radius;
          s.nozzleX = src.nozzleX;
          s.nozzleY = src.nozzleY;
          s.height = src.height;
          s.exhaustX = src.exhaustX;
          s.exhaustY = src.exhaustY;
          s.throttle = src.throttle;
          const expanded = mapExhaust(singleScratch);
          cached = {
            nozzleX: src.nozzleX,
            nozzleY: src.nozzleY,
            height: src.height,
            radius: src.radius,
            ports: expanded.map((p) => ({
              id: p.id,
              kind: p.kind,
              radius: p.radius,
              nozzleX: p.nozzleX,
              nozzleY: p.nozzleY,
              height: p.height,
            })),
          };
          mappedBySource.set(src.id, cached);
        }
        const ports = cached.ports;
        for (let p = 0; p < ports.length; p++) {
          const port = ports[p];
          let dst = mapped[outCount];
          if (!dst) {
            dst = {
              id: port.id,
              kind: port.kind,
              radius: port.radius,
              nozzleX: port.nozzleX,
              nozzleY: port.nozzleY,
              height: port.height,
              exhaustX: src.exhaustX,
              exhaustY: src.exhaustY,
              throttle: src.throttle,
            };
            mapped[outCount] = dst;
          } else {
            dst.id = port.id;
            dst.kind = port.kind;
            dst.radius = port.radius;
            dst.nozzleX = port.nozzleX;
            dst.nozzleY = port.nozzleY;
            dst.height = port.height;
            dst.exhaustX = src.exhaustX;
            dst.exhaustY = src.exhaustY;
            dst.throttle = src.throttle;
          }
          outCount++;
        }
      }
      mapped.length = outCount;
      return mapped;
    },
  };
}

/** Mount id and exhaust kind of a prefab flight source id (`mount-<id>[#suffix]`). */
export function prefabExhaustActuator(
  sourceId: string,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): { kind: ExhaustKind; radius: number } | undefined {
  return compilePrefabExhaustBindings(doc, catalog).resolve(sourceId);
}

/** Width of a jet in nozzle radii. */
export function exhaustWidth(kind: ExhaustKind, t: number) {
  if (kind === "rcs") return 1.5 + 0.7 * t;
  if (kind === "reverser") return 0.55 + 0.25 * t;
  return 0.82 + 0.4 * Math.sqrt(t);
}
/** Length of a jet in nozzle radii. Full thrust stands out from half: the flame grows faster than the throttle. */
export function exhaustLength(kind: ExhaustKind, t: number) {
  if (kind === "rcs") return 6 + 17 * t;
  if (kind === "reverser") return 1.5 + 4 * t;
  return 2 + 8 * t + 9 * t * t;
}

/** The nozzles in the bow are the same on every ship. Their flame is wider and longer the larger her engines are,
 * or it would be lost beside a long hull. `engine`: nozzle of a small ship's engine (m). */
const BOOST = { radius: 1.6, stretch: 1.9, engine: 0.52 },
  BOOSTED = "boost:";
/**
 * The small jets in the bow that brake a ship and push it backwards are cold gas. While the overdrive
 * drives them, a flame of the engines stands in each one that pushes, as hard as it pushes. `heat` is how
 * far the overdrive has come up, 0 to 1. With the main engines lit the ship goes ahead, and no flame.
 */
export function boostedBow(
  jets: readonly ExhaustJet[],
  heat: number,
  on: boolean,
): readonly ExhaustJet[] {
  if (heat <= 0 || jets.some((j) => j.kind === "main" && j.throttle > 0.1))
    return jets;
  const bow = jets.filter((j) => j.kind === "rcs" && j.exhaustY > 0.75);
  let engine = BOOST.engine;
  for (const j of jets)
    if (j.kind === "main") engine = Math.max(engine, j.radius);
  const larger = Math.min(1, engine / BOOST.engine - 1);
  return bow.length
    ? [
        ...jets,
        ...bow.map((j) => ({
          ...j,
          id: BOOSTED + j.id,
          kind: "main" as const,
          radius: j.radius * BOOST.radius * (1 + 0.4 * larger),
          stretch: BOOST.stretch * (1 + 0.3 * larger),
          throttle: on ? j.throttle * heat : 0,
        })),
      ]
    : jets;
}

/** Own ship: `own_authored_flight_actuators` rows (placedObjectId `<shipId>:<sourceId>`). */
export function prefabExhaustJets(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  actuators: readonly PrefabActuatorRow[],
): ExhaustJet[] {
  const jets: ExhaustJet[] = [];
  compilePrefabExhaustBindings(doc, catalog).fillJets(actuators, jets);
  return jets;
}

/** Nozzle geometry of every prefab actuator (same compile as the server's flight definition). */
export function prefabNozzleLayout(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): Omit<ExhaustJet, "throttle">[] {
  const model = prefabFlightModel(doc, catalog);
  const defs = new Map(model.catalog.definitions.map((d) => [d.id, d]));
  const out: Omit<ExhaustJet, "throttle">[] = [];
  for (const part of model.parts) {
    const d = defs.get(part.definitionId);
    if (d?.kind !== "actuator") continue;
    const a = d as ActuatorDefinition;
    const kind = prefabExhaustActuator(part.sourceId, doc, catalog);
    if (!kind) continue;
    const n = transformFlightVector(a.nozzleOffset, part.rotation, false);
    const f = transformFlightVector(a.forceAxis, part.rotation, false);
    out.push({
      id: part.sourceId,
      ...kind,
      nozzleX: part.position[0] + n[0],
      nozzleY: part.position[1] + n[1],
      height: part.position[2] + a.nozzleHeight,
      exhaustX: -f[0],
      exhaustY: -f[1],
    });
  }
  return out;
}
export const jetsFromLayout = (
  layout: readonly Omit<ExhaustJet, "throttle">[],
  throttleBySource: ReadonlyMap<string, number>,
): ExhaustJet[] =>
  layout.map((n) => ({ ...n, throttle: throttleBySource.get(n.id) ?? 0 }));

/** The mouths of the main engines and the colour of their light, for the simple version
 * of a ship (`reliefMesh`). */
export function enginePoints(
  scene: Scene,
  doc: Pick<ShipPrefabDocumentV1, "theme">,
  nozzles: readonly Omit<ExhaustJet, "throttle">[],
  mapExhaust: (jets: ExhaustJet[]) => ExhaustJet[] = (jets) => jets,
) {
  return {
    jets: mapExhaust(nozzles.map((n) => ({ ...n, throttle: 1 }))).filter(
      ({ kind }) => kind === "main",
    ),
    colour: ionColour(new Color3(), 0, engineLight(scene, doc)),
  };
}

function plumeShells(shells: readonly PlumeShell[]) {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  for (const { core, rings, phase } of shells) {
    const start = positions.length / 3;
    for (const [z, r, a] of rings) {
      const row = positions.length / 3;
      for (let j = 0; j < 8; j++) {
        const theta = (Math.PI * j) / 4;
        const x = Math.cos(theta),
          y = Math.sin(theta);
        positions.push(x * r, y * r, z);
        normals.push(x, y, 0);
        // The live emissive colour provides the hue, including the glow mask.
        // A ring carries its phase in the otherwise white RGB channels.
        colors.push(phase === undefined ? 1 : 0, phase ?? 1, 1, a);
        if (row === start) continue;
        const u = row + j,
          v = row + ((j + 1) % 8);
        indices.push(u - 8, v - 8, u, v - 8, v, u);
      }
    }
    if (core) {
      const cap = positions.length / 3;
      positions.push(0, 0, 0);
      normals.push(0, 0, -1);
      colors.push(1, 1, 1, 0.98);
      for (let j = 0; j < 8; j++)
        indices.push(cap, start + ((j + 1) % 8), start + j);
    }
  }
  const data = new VertexData();
  Object.assign(data, { positions, normals, colors, indices });
  return data;
}

/** Three octagonal shells share the same stationary nozzle, with an inner
 * white-hot throat and a slower, translucent falloff along the outside.
 * A short diffuse shell widens the bloom without shortening the jet.
 * Keep the unit length for glow admission, sort order and instancing. */
const ION_SHELLS: readonly PlumeShell[] = [
  {
    rings: [
      [0, 1.75, 0.09],
      [0.085, 1.53, 0.13],
      [0.34, 1.04, 0],
    ],
  },
  {
    rings: [
      [0, 1, 0.62],
      [0.18, 0.91, 0.28],
      [0.49, 0.64, 0.102],
      [1, 0.06, 0],
    ],
  },
  {
    core: true,
    rings: [
      [0, 0.68, 0.95],
      [0.09, 0.46, 0.78],
      [0.24, 0.55, 0.48],
      [0.4, 0.32, 0.26],
      [0.76, 0.025, 0],
    ],
  },
];
/** Cold gas of a steering jet: it spreads and thins out instead of burning to a
 * point, and only its throat is dense. */
const GAS_SHELLS: readonly PlumeShell[] = [
  {
    rings: [
      [0, 0.95, 0.3],
      [0.2, 1.3, 0.2],
      [0.55, 1.75, 0.075],
      [1, 2, 0],
    ],
  },
  {
    core: true,
    rings: [
      [0, 0.6, 0.72],
      [0.16, 0.66, 0.4],
      [0.45, 0.6, 0.12],
      [0.8, 0.3, 0],
    ],
  },
];

// One phase per hot bank, with local travel along each jet regardless of
// world orientation. Keep the stock StandardMaterial and glow ownership.
// The projected radial normal softens the silhouette of the octagonal shells.
// No per-frame mesh or texture uploads.
class IonFlow extends MaterialPluginBase {
  phase = 0;
  travel = 0;
  density = 1;
  /** `ionExhaust`: the glow layer raises this plume and no other. */
  constructor(material: StandardMaterial, ionExhaust: boolean) {
    super(material, "IonFlow", 187, {}, true, true);
    material.metadata = {
      ...material.metadata,
      mutableMaterial: true,
      ionExhaust,
    };
    this.doNotSerialize = true;
  }
  override getClassName() {
    return "IonFlow";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: "ionPhase", size: 1, type: "float" },
        { name: "ionDensity", size: 1, type: "float" },
        { name: "ringTravel", size: 1, type: "float" },
      ],
      vertex:
        language === ShaderLanguage.GLSL
          ? "uniform float ionPhase, ionDensity, ringTravel;"
          : "",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat("ionPhase", this.phase);
    buffer.updateFloat("ringTravel", this.travel);
    buffer.updateFloat("ionDensity", this.density);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const wgsl = language === ShaderLanguage.WGSL;
    const vector = wgsl ? "vec4f" : "vec4";
    const varying = wgsl ? "varying vJetRim: vec3f;" : "varying vec3 vJetRim;";
    if (type === "fragment") {
      const rim = wgsl ? "fragmentInputs.vJetRim" : "vJetRim";
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: varying,
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: `alpha *= 0.08 + 1.08 * smoothstep(0.0,0.78,abs(dot(viewDirectionW, ${rim})));`,
        // Add white only at the dense throat, leaving saturated, translucent edges.
        CUSTOM_FRAGMENT_BEFORE_FOG: `color = ${vector}(mix(color.rgb, ${wgsl ? "vec3f" : "vec3"}(1.0), 0.72 * smoothstep(0.50, 1.02, color.a)), color.a);`,
      };
    }
    if (type !== "vertex") return null;
    const color = wgsl ? "vertexOutputs.vColor" : "vColor";
    const phase = wgsl ? "uniforms.ionPhase" : "ionPhase";
    const density = wgsl ? "uniforms.ionDensity" : "ionDensity";
    return {
      CUSTOM_VERTEX_DEFINITIONS: varying,
      CUSTOM_VERTEX_UPDATE_POSITION: `
        #ifdef VERTEXCOLOR
        if(colorUpdated.r < 0.5) {
          ${wgsl ? "let travel =" : "float travel ="} fract(colorUpdated.g + ${wgsl ? "uniforms.ringTravel" : "ringTravel"});
          positionUpdated.z += (travel-colorUpdated.g)*.96 - travel*.08;
          positionUpdated.x *= 1.0 - travel*.46;
          positionUpdated.y *= 1.0 - travel*.46;
          colorUpdated.r = 1.0;
          colorUpdated.g = 1.0;
          colorUpdated.a *= smoothstep(0.0,.09,travel) * (1.0 - smoothstep(.72,1.0,travel));
        }
        #endif`,
      CUSTOM_VERTEX_MAIN_END: `
        ${wgsl ? "vertexOutputs." : ""}vJetRim = normalize((finalWorld * ${vector}(positionUpdated.xy, -0.0001, 0.0)).xyz);
        #ifdef VERTEXCOLOR
        ${color}.a *= ${density};
        ${color}.a *= 0.95 + 0.30 * smoothstep(0.02, 0.26, positionUpdated.z)
             * cos(13.0 * positionUpdated.z - ${phase});
        #endif`,
    };
  }
}

function unitPlume(
  scene: Scene,
  name: string,
  material: StandardMaterial,
  data: VertexData,
) {
  const mesh = canAppear(new Mesh(name, scene));
  data.applyToMesh(mesh);
  mesh.hasVertexAlpha = true;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

function jetMaterial(scene: Scene, name: string, colour: Color3) {
  const m = new StandardMaterial(name, scene);
  m.disableLighting = true;
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  m.emissiveColor = colour;
  m.alphaMode = Constants.ALPHA_ADD;
  m.backFaceCulling = false;
  m.disableDepthWrite = true;
  return m;
}

/** Seconds in which a flame grows and dies away; steering jets are short puffs. */
const FLAME_S = { main: [0.09, 0.2], rcs: [0.02, 0.07] } as const,
  KICK_S = 0.22;
/** The flame follows the throttle; returns what burns now. */
export function burn(
  e: { kind: ExhaustKind; throttle: number; shown: number; kick: number },
  dt: number,
) {
  const [up, down] = FLAME_S[e.kind === "rcs" ? "rcs" : "main"],
    gap = e.throttle - e.shown;
  e.kick *= Math.exp(-dt / KICK_S);
  if (e.kind === "main" && gap > 0.3 && dt > 0)
    e.kick = Math.max(e.kick, Math.min(1, gap * 1.2));
  e.shown =
    Math.abs(gap) < 0.004
      ? e.throttle
      : e.shown + gap * (1 - Math.exp(-dt / (gap > 0 ? up : down)));
  return e.shown;
}

export interface ShipExhaust {
  /** Apply the latest achieved outputs (call every frame; `nowMs` drives a small flicker). */
  update(
    jets: readonly ExhaustJet[],
    nowMs: number,
    redline?: boolean,
    /** How far the ship has gone dark, 0 to 1 (running-dark.ts). */
    dark?: number,
  ): void;
  /** Jet meshes created so far (emissive; add to a glow layer). */
  meshes(): AbstractMesh[];
  /** Hidden render owners plus placed handles for both stock and custom glow admission. */
  glowMeshes(): AbstractMesh[];
  /** Count of currently lit jets without allocating a diagnostic array. */
  litCount(): number;
  /** Currently lit jets (diagnostics and review harnesses). */
  lit(): { id: string; kind: ExhaustKind; throttle: number }[];
  dispose(): void;
}

export function createShipExhaust(
  scene: Scene,
  shipFrame: TransformNode,
  theme: ShipThemeId,
  options: {
    /** Private experiment; defaults to the established individual plume path. */
    instances?: boolean;
    mounts?: ShipPrefabDocumentV1["mounts"];
    /** The light of the engines, when it is not blue. */
    plume?: Color3;
    onGlowMesh?: (mesh: AbstractMesh) => void;
  } = {},
): ShipExhaust {
  const root = new TransformNode("ship-exhaust", scene);
  root.parent = shipFrame;
  const hot = jetMaterial(
    scene,
    `ship-exhaust-${theme}`,
    ionColour(new Color3(), 0, options.plume),
  );
  // Steering jets are nearly white, with a breath of the light of the engines.
  const cold = jetMaterial(
    scene,
    "ship-rcs-puff",
    options.plume
      ? Color3.Lerp(Color3.White(), options.plume, 0.45)
      : new Color3(0.85, 0.95, 1),
  );
  const flow = new IonFlow(hot, true),
    // The same soft edge for the cold gas.
    gas = new IonFlow(cold, false);
  const shells = (layers: readonly PlumeShell[]) =>
    plumeShells(qualityOf(scene).exhaust ? layers : layers.slice(-1));
  const templates = {
    hot: unitPlume(scene, "ship-exhaust:hot", hot, shells(ION_SHELLS)),
    cold: unitPlume(scene, "ship-exhaust:cold", cold, shells(GAS_SHELLS)),
  };
  const profiles = driveProfiles(options.mounts ?? []);
  const upgraded = new Map<string, Mesh>();
  for (const profile of profiles.values()) {
    if (upgraded.has(profile.key)) continue;
    upgraded.set(
      profile.key,
      unitPlume(
        scene,
        "ship-exhaust:" + profile.key,
        profile.cold ? cold : hot,
        shells(driveShells(profile.stage)),
      ),
    );
  }
  const sources = [templates.hot, templates.cold, ...upgraded.values()];
  for (const source of sources) source.parent = root;
  const forget = buildWhenQuiet(scene, () => sources);
  let useInstances = false;
  let disposed = false;
  const entries = new Map<
    string,
    {
      kind: ExhaustKind;
      source: Mesh;
      profile?: DriveProfile;
      node: TransformNode;
      jets: AbstractMesh[];
      clones: AbstractMesh[];
      instances?: AbstractMesh[];
      throttle: number;
      /** What burns in the picture: it follows the throttle like a real flame. */
      shown: number;
      /** The gulp of fuel when an engine is lit or pushed hard, 1 to 0. */
      kick: number;
      lit: boolean;
      seenStamp: number;
      sides: number[];
      phases: number[];
      batched: boolean;
    }
  >();
  let phase = 0,
    updateStamp = 0,
    activeLitCount = 0;
  const announced = new Set<AbstractMesh>();
  const announce = (mesh: AbstractMesh) => {
    if (announced.has(mesh)) return;
    announced.add(mesh);
    options.onGlowMesh?.(mesh);
    mesh.onDisposeObservable.addOnce(() => announced.delete(mesh));
  };
  const createJet = (
    source: Mesh,
    node: TransformNode,
    side: number,
    phaseValue: number,
    name: string,
    batched: boolean,
  ): AbstractMesh => {
    const mesh = batched
      ? new InstancedMesh(name, source)
      : source.clone(name, node);
    mesh.parent = node;
    // Else the shader is built again for stretched normals, which it does not use.
    mesh.ignoreNonUniformScaling = true;
    mesh.setEnabled(true);
    mesh.isVisible = true;
    mesh.isPickable = false;
    mesh.layerMask = source.layerMask;
    mesh.alphaIndex = source.alphaIndex;
    mesh.cullingStrategy = source.cullingStrategy;
    mesh.hasVertexAlpha = source.hasVertexAlpha;
    mesh.useVertexColors = source.useVertexColors;
    mesh.rotation.y = side * 1.22;
    mesh.metadata = { ...source.metadata, exhaustPhase: phaseValue };
    announce(mesh);
    return mesh;
  };
  let releaseBatches: (() => void)[] = [];
  function setInstances(enabled: boolean) {
    const next = enabled && !!scene.getEngine().getCaps().instancedArrays;
    if (disposed || next === useInstances) return;
    useInstances = next;
    if (!next) {
      releaseBatches.forEach((release) => release());
      releaseBatches = [];
      for (const entry of entries.values()) {
        if (!entry.batched) continue;
        entry.clones.forEach((mesh, i) => {
          mesh.scaling.copyFrom(entry.jets[i].scaling);
          mesh.setEnabled(true);
          mesh.computeWorldMatrix(true);
        });
        entry.jets.forEach((mesh) => mesh.setEnabled(false));
        entry.jets = entry.clones;
        entry.batched = false;
      }
      for (const source of sources) source.setEnabled(false);
      return;
    }
    for (const source of sources) {
      source.isVisible = false;
      if (entries.size) announce(source);
    }
    releaseBatches = sources.map((source) => {
      const status = { stable: 0 };
      return registerExhaustBatch(scene, {
        source,
        jets: () =>
          [...entries.values()]
            .filter((entry) => entry.source === source)
            .flatMap((entry) => entry.jets),
        handles: () =>
          [...entries.values()]
            .filter((entry) => entry.source === source)
            .flatMap((entry) => [...entry.clones, ...(entry.instances ?? [])]),
        allow(allowed) {
          if (disposed) return;
          if (!allowed) status.stable = 0;
          else status.stable++;
          const next = allowed && status.stable >= 3;
          source.setEnabled(next);
          for (const [id, entry] of entries) {
            if (entry.source !== source || entry.batched === next) continue;
            const old = entry.jets;
            // Keep prepared clones for immediate fallback. Effect/helper
            // registrations may be deferred, so creating a replacement at
            // fallback time could omit it from that frame's capture pass.
            const target = next
              ? (entry.instances ??= entry.clones.map((_, i) =>
                  createJet(
                    source,
                    entry.node,
                    entry.sides[i],
                    entry.phases[i],
                    `ship-exhaust:${id}:${i}:instance`,
                    true,
                  ),
                ))
              : entry.clones;
            target.forEach((mesh, i) => {
              mesh.scaling.copyFrom(old[i].scaling);
              mesh.setEnabled(true);
              mesh.computeWorldMatrix(true);
            });
            old.forEach((mesh) => mesh.setEnabled(false));
            entry.jets = target;
            entry.batched = next;
          }
        },
      });
    });
  }
  const releaseSetting = registerExhaustInstanceSetting(
    scene,
    setInstances,
    options.instances,
  );
  const ownerDisposed = root.onDisposeObservable.addOnce(() => dispose());
  function dispose() {
    forget();
    if (disposed) return;
    disposed = true;
    releaseSetting();
    releaseBatches.forEach((release) => release());
    root.onDisposeObservable.remove(ownerDisposed);
    root.dispose();
    hot.dispose();
    cold.dispose();
    entries.clear();
    announced.clear();
    activeLitCount = 0;
  }

  let lastMs: number | undefined,
    heat = 0,
    ember = 0;
  const puff = cold.emissiveColor.clone();
  const fx = shipFx(scene),
    stern = qualityOf(scene).exhaust;
  const shine = fogShine(scene),
    stir = fogStir(scene),
    middle = new Vector3(),
    blown = new Vector3();
  /** One light for all main engines of the ship, behind them. */
  function shineIntoFog(jets: readonly ExhaustJet[]) {
    let x = 0,
      y = 0,
      z = 0,
      sum = 0,
      size = 0,
      toX = 0,
      toZ = 0,
      wide = 0;
    for (const j of jets) {
      if (j.kind === "rcs" || !(j.throttle > EXHAUST_VISIBLE_THROTTLE))
        continue;
      const w = j.throttle * j.radius * j.radius,
        back = j.radius * 7 * j.throttle;
      x += (j.nozzleX + j.exhaustX * back) * w;
      y += j.height * w;
      z -= (j.nozzleY + j.exhaustY * back) * w;
      sum += w;
      size += w;
      toX += j.exhaustX * w;
      toZ -= j.exhaustY * w;
      wide = Math.max(wide, Math.abs(j.nozzleX) + j.radius);
    }
    if (!sum) return;
    middle.set(x / sum, y / sum, z / sum);
    Vector3.TransformCoordinatesToRef(middle, root.getWorldMatrix(), middle);
    if (stir.on) {
      // All of them blow the fog back as one stream, as wide as they stand.
      blown.set(toX / sum, 0, toZ / sum);
      Vector3.TransformNormalToRef(blown, root.getWorldMatrix(), blown);
      const force = Math.min(1, Math.sqrt(size) / 2),
        far = 8 + 22 * force;
      stir.jet(
        ...([middle.x, middle.z] as const),
        ...([middle.x + blown.x * far, middle.z + blown.z * far] as const),
        Math.min(9, 1.5 + wide * 0.8),
        (10 + 18 * force) * (1 - 0.8 * ember),
        (0.35 + 0.65 * force) * (1 - ember),
      );
    }
    const c = hot.emissiveColor,
      top = Math.max(0.001, c.r, c.g, c.b);
    shine.add(
      ...([middle.x, middle.y, middle.z] as const),
      30 + Math.min(90, Math.sqrt(size) * 34),
      [c.r / top, c.g / top, c.b / top],
      // A ship that runs dark does not give itself away in the fog.
      (0.25 + 0.6 * Math.min(1, Math.sqrt(size))) * (1 - ember),
    );
  }
  return {
    update(jets, nowMs, redline = false, dark = 0) {
      if (disposed) return;
      const first = lastMs === undefined,
        dt = Math.max(0, (nowMs - (lastMs ?? nowMs)) / 1000);
      const next = advanceIonHeat(heat, redline, dt);
      lastMs = nowMs;
      if (next !== heat || dark !== ember) {
        heat = next;
        ember = dark;
        emberColour(ionColour(hot.emissiveColor, heat, options.plume), dark);
        flow.density = toDark(1, EMBER_DENSITY, dark);
        puff.scaleToRef(toDark(1, EMBER_LAMP, dark), cold.emissiveColor);
      }
      gas.travel = flow.travel = (nowMs * 0.000332) % 1;
      gas.phase = flow.phase = (nowMs * 0.014) % (Math.PI * 2);
      if (!dark) jets = boostedBow(jets, heat, redline);
      const stamp = ++updateStamp;
      const previousSize = entries.size;
      let matchedExisting = 0;
      for (let idx = 0; idx < jets.length; idx++) {
        const j = jets[idx];
        if (
          !j.id ||
          !Number.isFinite(j.radius) ||
          !Number.isFinite(j.nozzleX) ||
          !Number.isFinite(j.nozzleY) ||
          !Number.isFinite(j.height) ||
          !Number.isFinite(j.exhaustX) ||
          !Number.isFinite(j.exhaustY) ||
          !Number.isFinite(j.throttle)
        )
          continue;
        let e = entries.get(j.id);
        if (!e) {
          const node = new TransformNode(`ship-exhaust:${j.id}`, scene);
          node.parent = root;
          const profile =
            j.kind === "reverser"
              ? undefined
              : profiles.get(j.id.split("#", 1)[0]!);
          const template = profile
            ? upgraded.get(profile.key)!
            : j.kind === "rcs"
              ? templates.cold
              : templates.hot;
          const sides = j.kind === "reverser" ? [-1, 1] : [0];
          const phases = sides.map(() => (phase += 1.7));
          // Start with the established representation; admission occurs in
          // the pre-evaluation phase once the current scene has been checked.
          const batched = false;
          if (useInstances) {
            announce(template);
          }
          const meshes = sides.map((side, i) =>
            createJet(
              template,
              node,
              side,
              phases[i],
              `ship-exhaust:${j.id}:${i}`,
              batched,
            ),
          );
          e = {
            kind: j.kind,
            source: template,
            profile,
            node,
            jets: meshes,
            clones: meshes,
            throttle: 0,
            // Who comes into view with burning engines does not light them again.
            shown: first ? j.throttle : 0,
            kick: 0,
            lit: false,
            seenStamp: stamp,
            sides,
            phases,
            batched,
          };
          entries.set(j.id, e);
        } else if (e.seenStamp !== stamp) {
          e.seenStamp = stamp;
          matchedExisting++;
        }
        e.throttle = Math.max(0, Math.min(1, j.throttle));
        const t = burn(e, dt);
        // It grows with the overdrive and never jumps.
        if (j.stretch) e.kick = 0;
        const on = t > EXHAUST_VISIBLE_THROTTLE;
        if (e.lit !== on) {
          e.lit = on;
          activeLitCount += on ? 1 : -1;
        }
        if (e.node.isEnabled(false) !== on) e.node.setEnabled(on);
        if (!on) continue;
        e.node.position.set(j.nozzleX, j.height, -j.nozzleY);
        // Local +Z (the jet) points along the plan exhaust (x, y) -> Babylon (x, -y).
        e.node.rotation.y = Math.atan2(j.exhaustX, -j.exhaustY);
        let shapeWidth = exhaustWidth(j.kind, t),
          shapeLength = exhaustLength(j.kind, t);
        if (e.profile) {
          shapeLength *= e.profile.length;
          shapeWidth *= e.profile.width;
        }
        if (dark && j.kind !== "rcs")
          shapeLength = toDark(
            shapeLength,
            Math.min(shapeLength, EMBER_LENGTH),
            dark,
          );
        // It swells out of the nozzle and shrinks back into it.
        const out = Math.min(1, t / 0.14);
        if (j.stretch) shapeLength *= j.stretch;
        const w = j.radius * shapeWidth * (0.5 + 0.5 * out + 0.22 * e.kick);
        const baseLen = j.radius * shapeLength * out * (1 + 0.32 * e.kick);
        // Its light lies on the stern and on whatever is near.
        if (stern && j.kind !== "reverser") {
          const c = (j.kind === "rcs" ? cold : hot).emissiveColor,
            size = j.kind === "rcs" ? w * 7 : w * 3.1 + baseLen * 0.22;
          if (size > 0.5)
            fx.lamp(
              shipFrame,
              ...([j.nozzleX + j.exhaustX * baseLen * 0.16, j.height] as const),
              -(j.nozzleY + j.exhaustY * baseLen * 0.16),
              ...([size, c] as const),
              (j.kind === "rcs" ? 0.3 : 0.2 + 0.24 * t + 0.2 * e.kick) *
                (1 - 0.9 * dark),
            );
        }
        const timePhase = nowMs * 0.037;
        for (let k = 0; k < e.jets.length; k++) {
          const jet = e.jets[k];
          const flicker =
            1 + (e.profile?.ripple ?? 0.08) * Math.sin(timePhase + e.phases[k]);
          jet.scaling.set(w, w, baseLen * flicker);
        }
      }
      if (shine.on && activeLitCount) shineIntoFog(jets);
      if (matchedExisting < previousSize) {
        for (const [id, e] of entries) {
          if (e.seenStamp !== stamp) {
            if (e.lit) activeLitCount--;
            e.node.dispose();
            entries.delete(id);
          }
        }
      }
    },
    meshes: () => [...entries.values()].flatMap((e) => e.jets),
    glowMeshes: () => [
      ...(useInstances ? sources : []),
      ...[...entries.values()].flatMap((e) => [
        ...e.clones,
        ...(e.instances ?? []),
      ]),
    ],
    litCount: () => activeLitCount,
    lit: () => {
      if (activeLitCount === 0) return [];
      const out: { id: string; kind: ExhaustKind; throttle: number }[] = [];
      for (const [id, e] of entries)
        if (e.lit) out.push({ id, kind: e.kind, throttle: e.throttle });
      return out;
    },
    dispose,
  };
}
