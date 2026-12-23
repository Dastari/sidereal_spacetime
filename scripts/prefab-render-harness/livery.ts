/**
 * Livery review page: one prefab ship in a draft faction livery, with a checker band rule in the
 * hull paint, a large roof number and a light bar. Evidence renders only; nothing here is game
 * content, and the draft is handed in by the capture script (`window.__livery`). Without a draft the
 * ship wears its own theme, marks and light bar, as in the game.
 *
 * Query: ?prefab=<id> &ms=<server time> &reduced=1 &w=..&h=..
 *        &dir=x,y,z &at=x,y,z &zoom=<factor>
 */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FxaaPostProcess } from "@babylonjs/core/PostProcesses/fxaaPostProcess";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { prefabById } from "@sidereal/content/prefabs";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createGraphicsSettings } from "@sidereal/render/graphics-settings";
import {
  applyShipGlowProfile,
  createGlowOccluders,
  SHIP_GLOW_PROFILE,
} from "@sidereal/render/ship-glow-profile";
import { createPrefabShipView } from "@sidereal/render/prefab-ship";
import { drawTextMask } from "../../packages/render/src/prefab-ship/decal-art";
import { createShipLightBars } from "../../packages/render/src/prefab-ship/light-bars";
import { PATTERN_ATTRIBUTE } from "../../packages/render/src/surface-pattern";
import {
  createSignalBars,
  signalLevels,
  type SignalState,
} from "../../packages/render/src/signal-lights";
import { applySurfaceFinish } from "../../packages/render/src/molded-plastic";
import {
  createPbrLightBudget,
  protectPbrLight,
} from "../../packages/render/src/pbr-light-budget";

type Vec3 = [number, number, number];
/** All lengths in prefab metres: x fore, y port, z up. */
interface LiveryFit {
  /** Big number on the roof: centre and size. */
  number?: { at: Vec3; size: [number, number]; text: string }[];
  /** Light bar: where it stands. */
  bar?: Vec3;
}
interface Livery {
  paint: Record<string, string>;
  ink: { onDark: string; onLight: string };
  pattern?: { a: string; b: string; rows: number; cell: number };
  lights: { left: string; right: string; centre: string };
  emblem?: string;
  fit: LiveryFit;
  signal: SignalState;
  second?: { prefab: string; a: string; b: string; at: Vec3; turn: number };
  name?: string;
  number?: string;
}
declare global {
  interface Window {
    __livery?: Livery;
    __prefabReady?: boolean;
    __prefabMetrics?: unknown;
    __prefabError?: string;
    __setTime?: (ms: number) => void;
  }
}

const q = new URLSearchParams(location.search);
const linear = (hex: string): Vec3 =>
  [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as Vec3;

async function main() {
  const draft = window.__livery;
  const livery: Livery = draft ?? {
    paint: {},
    ink: { onDark: "#ffffff", onLight: "#000000" },
    lights: { left: "#000000", right: "#000000", centre: "#000000" },
    fit: {},
    signal: "off",
  };
  const width = Number(q.get("w")) || window.innerWidth;
  const height = Number(q.get("h")) || window.innerHeight;
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  Object.assign(canvas, { width, height });
  const engine = new Engine(canvas, true, {
    preserveDrawingBuffer: true,
    stencil: true,
  });
  engine.setSize(width, height);
  const scene = new Scene(engine);
  const lights = createPbrLightBudget(scene);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.035, 0.035, 0.06, 1);
  scene.environmentTexture = new HDRCubeTexture(
    "/assets/materials/frontier-workshop.hdr",
    scene,
    128,
    false,
    true,
    false,
    true,
  );
  scene.environmentIntensity = 0.55;
  const image = scene.imageProcessingConfiguration;
  image.toneMappingEnabled = true;
  image.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  image.exposure = 1.35;
  const hemi = new HemisphericLight("fill", new Vector3(0.2, 1, 0.1), scene);
  hemi.intensity = 0.75;
  hemi.groundColor = new Color3(0.22, 0.12, 0.35);
  const key = new DirectionalLight("key", new Vector3(0.45, -1, 0.3), scene);
  key.intensity = 2.4;
  protectPbrLight(key, 0);
  protectPbrLight(hemi, 1);
  const camera = new FreeCamera("camera", new Vector3(0, 30, 30), scene);
  camera.fov = 0.5;
  camera.minZ = 0.1;
  camera.maxZ = 2000;
  new FxaaPostProcess("fxaa", 1, camera);
  createGraphicsSettings(scene, {
    getItem: () => null,
    setItem: () => undefined,
  }).set({ saturation: 1.3, contrast: 0.94, gamma: 1.06 });

  // The draft theme: the paint table over the nine slots, on Federation's surface response.
  const source = prefabById(q.get("prefab") ?? "fed.s.wren");
  if (!source) throw Error("unknown prefab");
  const id = draft ? ("livery-draft" as ShipThemeId) : source.theme;
  const base = SHIP_THEMES.federation;
  const p = livery.paint;
  const put = (slot: keyof typeof base.slots, hex: string) => ({
    ...base.slots[slot],
    colour: linear(hex),
  });
  const themes = SHIP_THEMES as Record<
    string,
    (typeof SHIP_THEMES)[ShipThemeId]
  >;
  if (draft)
    themes[id] = {
      ...base,
      id,
      label: "Draft",
      slots: {
        primary: put("primary", p.suit_primary),
        secondary: put("secondary", p.suit_secondary),
        accent: put("accent", p.accent),
        trim: put("trim", p.trim),
        metal: put("metal", p.metal),
        dark: put("dark", p.dark),
        emit_a: put("emit_a", p.emit),
        emit_b: base.slots.emit_b,
        glass: base.slots.glass,
      },
      inkOnDark: linear(livery.ink.onDark),
      inkOnLight: linear(livery.ink.onLight),
      pattern: livery.pattern && {
        kind: "checker",
        a: linear(livery.pattern.a),
        b: linear(livery.pattern.b),
        rows: livery.pattern.rows,
        cell: {
          ship: livery.pattern.cell,
          drone: 0.04,
          crew: 0.0625,
          station: 0.25,
        },
      },
    };

  const doc = !draft
    ? source
    : {
        ...source,
        markings: {
          ...source.markings,
          name: livery.name ?? "REVIEW",
          number: livery.number ?? "RV-07",
        },
      };
  const view = await createPrefabShipView(scene, doc, {
    catalog: defaultPrefabComponentCatalog(),
    view: "flight",
    theme: id,
    batch: true,
    roomLights: 0,
  });
  // A second ship in another draft, beside and turned: the bands must not mix or slide.
  if (livery.second) {
    const other = "livery-second" as ShipThemeId;
    themes[other] = {
      ...themes[id],
      id: other,
      pattern: {
        ...themes[id].pattern!,
        a: linear(livery.second.a),
        b: linear(livery.second.b),
      },
    };
    const beside = await createPrefabShipView(
      scene,
      prefabById(livery.second.prefab)!,
      {
        catalog: defaultPrefabComponentCatalog(),
        view: "flight",
        theme: other,
        batch: true,
        roomLights: 0,
      },
    );
    beside.root.position.set(...livery.second.at);
    beside.root.rotation.y = livery.second.turn;
  }
  // The prefab frame is the parent of the baked hull (x fore, y port, z up).
  const decal = scene.meshes.find((m) => m.name.startsWith("prefab-decal-"));
  if (!decal?.parent) throw Error("no prefab frame");
  const frame = decal.parent as TransformNode;
  frame.computeWorldMatrix(true);
  // The draft emblem replaces the stock one on its own decal textures.
  if (livery.emblem) {
    const art = new Image();
    art.src = livery.emblem;
    await art.decode();
    for (const m of scene.meshes) {
      if (!/^prefab-decal-.*-emblem-/.test(m.name)) continue;
      const map = (m.material as PBRMaterial).albedoTexture as DynamicTexture;
      const { width: w, height: h } = map.getSize();
      const ctx = map.getContext() as unknown as CanvasRenderingContext2D;
      const s = Math.min(w, h) * 0.92;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(art, (w - s) / 2, (h - s) / 2, s, s);
      map.update(true);
    }
  }
  for (const [i, n] of (livery.fit.number ?? []).entries()) {
    const map = new DynamicTexture(
      `number-${i}`,
      { width: 1024, height: Math.round((1024 * n.size[1]) / n.size[0]) },
      scene,
      true,
    );
    map.hasAlpha = true;
    const ctx = map.getContext() as unknown as CanvasRenderingContext2D;
    drawTextMask(ctx, map.getSize().width, map.getSize().height, n.text);
    map.update(true);
    const m = new PBRMaterial(`number-${i}`, scene);
    m.albedoTexture = map;
    m.albedoColor = new Color3(...linear(livery.ink.onDark));
    m.useAlphaFromAlbedoTexture = true;
    m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    m.metallic = 0;
    m.roughness = 0.55;
    applySurfaceFinish(m, "plastic-light");
    m.zOffset = -2;
    const quad = new Mesh(`number-${i}`, scene);
    const data = new VertexData();
    // Read from starboard, like the stock plate number: right is fore (+x), up is port (+y).
    const [x, y, z] = n.at;
    const [w, h] = [n.size[0] / 2, n.size[1] / 2];
    data.positions = [
      [x - w, y - h, z],
      [x + w, y - h, z],
      [x + w, y + h, z],
      [x - w, y + h, z],
    ].flat();
    data.normals = [0, 1, 2, 3].flatMap(() => [0, 0, 1]);
    data.uvs = [0, 0, 1, 0, 1, 1, 0, 1];
    data.indices = [0, 1, 2, 0, 2, 3];
    data.applyToMesh(quad);
    quad.material = m;
    m.backFaceCulling = false;
    quad.parent = frame;
  }

  // The game's own light bar, and one real light for the whole ship.
  const colours = {
    left: linear(livery.lights.left),
    right: linear(livery.lights.right),
    centre: linear(livery.lights.centre),
  };
  const bars = createSignalBars(scene, colours);
  const lamp = new PointLight("bar-light", new Vector3(0, 0, 0), scene);
  lamp.parent = frame;
  lamp.range = 11;
  protectPbrLight(lamp, 2);
  const at = livery.fit.bar;
  if (at) {
    // Model (+x left, -y forward) into the prefab frame (x fore, y port).
    const onShip = Matrix.RotationZ(Math.PI / 2).multiply(
      Matrix.Translation(...at),
    );
    bars.set([
      {
        matrix: onShip.multiply(frame.getWorldMatrix()),
        state: livery.signal,
      },
    ]);
    lamp.position.set(at[0], at[1], at[2] + 1.6);
  }
  const reduced = q.get("reduced") === "1";
  const own = createShipLightBars(scene, (mesh) => ownLamps.push(mesh as Mesh));
  const ownLamps: Mesh[] = [];
  const setTime = (ms: number) => {
    if (!draft) own.update([{ doc, root: view.root }], ms, reduced);
    bars.update(ms, reduced);
    const level = signalLevels(livery.signal, ms, reduced);
    const mix = [0, 1, 2].map(
      (i) =>
        colours.left[i] * level[0] +
        colours.right[i] * level[1] +
        colours.centre[i] * level[2],
    );
    const power = Math.max(...mix);
    lamp.setEnabled(!!at && power > 0.01);
    lamp.intensity = power * 26;
    if (power)
      lamp.diffuse = lamp.specular = Color3.FromArray(mix).scale(1 / power);
  };
  setTime(Number(q.get("ms")) || 0);

  const vec = (k: string) => {
    const v = q.get(k)?.split(",").map(Number);
    return v?.length === 3 && v.every(Number.isFinite)
      ? new Vector3(...(v as Vec3))
      : null;
  };
  const [x0, y0, x1, y1] = view.dressed.bounds;
  const radius = Math.hypot((x1 - x0) / 2, (y1 - y0) / 2, 2);
  const target = vec("at") ?? new Vector3(0, 1.2, 0);
  const fit =
    (radius / Math.sin(camera.fov / 2) / Math.min(1, width / height)) * 0.92;
  camera.position = target.add(
    (vec("dir") ?? new Vector3(-0.78, 0.95, -0.52))
      .normalize()
      .scale(fit / (Number(q.get("zoom")) || 1)),
  );
  camera.setTarget(target);

  const glow = new GlowLayer("glow", scene, {
    mainTextureFixedSize: SHIP_GLOW_PROFILE.mainTextureFixedSize,
    blurKernelSize: SHIP_GLOW_PROFILE.blurKernelSize,
  });
  applyShipGlowProfile(glow);
  bars.glowIn(glow);
  const emitters = [...(view.emissiveMeshes() as Mesh[]), ...ownLamps];
  for (const m of emitters) glow.addIncludedOnlyMesh(m);
  for (const m of ownLamps) glow.referenceMeshToUseItsOwnMaterial(m);
  const lit = new Set<unknown>(emitters);
  const occluders = createGlowOccluders(glow);
  occluders.set(
    view.root.getChildMeshes().filter((m) => !lit.has(m) && m.isEnabled()),
  );
  const render = () => {
    lights.update(camera.getTarget());
    scene.render();
  };
  lights.update(camera.getTarget());
  await scene.whenReadyAsync();
  for (let i = 0; i < 3; i++) {
    render();
    await new Promise((r) => setTimeout(r, 0));
  }
  window.__setTime = (ms) => {
    setTime(ms);
    render();
  };
  const b = view.root.getHierarchyBoundingVectors(true);
  window.__prefabMetrics = {
    ...view.metrics(),
    bounds: view.dressed.bounds,
    world: [b.min.asArray(), b.max.asArray()],
    banded: scene.meshes.filter((m) =>
      m.isVerticesDataPresent(PATTERN_ATTRIBUTE),
    ).length,
  };
  window.__prefabReady = true;
}

main().catch((e) => {
  console.error(e);
  window.__prefabError = String(e?.stack ?? e);
  window.__prefabReady = true;
});
