/**
 * Wall button panels of a prefab ship's logic (wiki `Systems/Ship Logic`). Presentation only: the
 * server owns presses, light states and doors; this draws each panel where the logic model puts it
 * and tints its status light from `visible_ship_logic`.
 *
 * Art: `ship-logic/r001/logic.button.wall.glb` when published (panel frame: origin at the back-face
 * centre, +X along the wall, +Y out of the wall, +Z up; the status light is the primitive whose
 * material is `status_light`), else a box stand-in with the same proportions. Every part is a thin
 * instance of one mesh per material; the light is one mesh per light colour.
 * Frame: the view `root` (ship-local game frame: Babylon X = game x, Y up, Z = -game y).
 */
import type { Scene } from "@babylonjs/core/scene";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import "@babylonjs/core/Meshes/instancedMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreateBoxVertexData } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Constants } from "@babylonjs/core/Engines/constants";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
  ShipThemeId,
} from "@sidereal/content/ship-prefab";
import type { ShipKitSlot } from "@sidereal/content/ship-kit";
import {
  LOGIC_PANEL_HEIGHT_M,
  shipLogicModel,
  type LogicPanel,
} from "@sidereal/sim/ship-logic-model";
import { plainHullButton } from "@sidereal/sim/structure/from-ship";
import { slotMaterial, slotOfMaterialName } from "./materials";
import { canAppear } from "../appear-fade";
import { setMeshRole } from "../mesh-roles";
import { buildWhenQuiet } from "../shader-keeping";
import { loadGlbGeometry, type GlbGeometry } from "./glb-library";
import { DOOR_FLOOR_M } from "./doors";

export const LOGIC_PANEL_GLB = "/assets/ship-logic/r001/logic.button.wall.glb";
export const LIGHT_COLOURS: Readonly<Record<string, [number, number, number]>> =
  {
    off: [0.08, 0.08, 0.09],
    green: [0.25, 1, 0.45],
    amber: [1, 0.62, 0.08],
    red: [1, 0.14, 0.1],
  };
/** A press pushes the button in for this long (ms), presentation feedback. */
const PRESS_FLASH_MS = 350;

type Part = {
  slot: ShipKitSlot | "light";
  /** Stand-in box centre in the panel frame (x along, y out of wall, z up) and size. */
  c: [number, number, number];
  s: [number, number, number];
};
/** Box stand-in (used until the Blender panel GLB is published). */
const STANDIN: readonly Part[] = [
  { slot: "dark", c: [0, 0.02, 0], s: [0.28, 0.04, 0.36] },
  { slot: "trim", c: [0, 0.045, -0.155], s: [0.22, 0.012, 0.025] },
  { slot: "accent", c: [0, 0.055, -0.03], s: [0.14, 0.03, 0.14] },
  { slot: "light", c: [0, 0.047, 0.12], s: [0.09, 0.015, 0.035] },
];
/** Behind a panel whose wall is uneven: one metre deep, and as deep as the gap when it is placed. */
const HOUSING: Part = {
  slot: "dark",
  c: [0, -0.5, 0],
  s: [0.24, 1, 0.32],
};

type HullButtonRule =
  (typeof import("@sidereal/sim/structure/button"))["hullButton"];
/** The rules that ships are drawn from load later than the first picture. */
const hullButtonRule = () =>
  import("@sidereal/sim/structure/button").then(
    (m) => m.hullButton,
    () => plainHullButton,
  );

type Mat = number[];
/** Row-major instance matrix: panel frame (x along, y out, z up) into the view root frame. */
export function panelMatrix(
  panel: LogicPanel,
  pushIn = 0,
  height = LOGIC_PANEL_HEIGHT_M,
): Mat {
  const [nx, ny] = panel.normal;
  // Babylon basis (right-handed): X along the wall, Y up, Z = X × Y pointing into the wall.
  const X = [ny, 0, nx];
  const Z = [-nx, 0, ny];
  const t = [
    panel.surface[0] - nx * pushIn,
    // Partition lamp housings project 125 mm from the wall and start at
    // 1.16 m. Fit the 360 mm plate below them, on the flat service band.
    DOOR_FLOOR_M + (panel.wall === "partition" ? 0.95 : height),
    -(panel.surface[1] - ny * pushIn),
  ];
  // glTF panel art: x along, y up, z into the wall (part +Y out of the wall is glTF -Z).
  return [...X, 0, 0, 1, 0, 0, ...Z, 0, ...t, 1];
}

/** The local thin-instance buffers and the shared exterior geometry have
 * separate owners. Only vertex/material construction is common. */
function buildPanelParts(
  scene: Scene,
  doc: ShipPrefabDocumentV1,
  theme: ShipThemeId,
  geom: GlbGeometry | null,
  finish: (mesh: Mesh) => void,
) {
  const bodies: { mesh: Mesh; button: boolean }[] = [];
  const lightMeshes = new Map<string, Mesh>();
  let lightPart: Part | GlbGeometry["primitives"][number] | undefined;
  const lightMaterial = (key: string) => {
    const m = new StandardMaterial(`logic-light:${doc.id}:${key}`, scene);
    const c = LIGHT_COLOURS[key] ?? LIGHT_COLOURS.off;
    m.diffuseColor = new Color3(0.05, 0.05, 0.05);
    m.emissiveColor = new Color3(...c);
    m.disableLighting = true;
    return m;
  };
  const geometryMesh = (
    name: string,
    g: {
      positions: ArrayLike<number>;
      normals: ArrayLike<number>;
      indices: ArrayLike<number>;
    },
  ) => {
    const mesh = new Mesh(name, scene);
    const vd = new VertexData();
    vd.positions = Float32Array.from(g.positions);
    vd.normals = Float32Array.from(g.normals);
    vd.indices = Uint32Array.from(g.indices);
    vd.applyToMesh(mesh, false);
    mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
    return mesh;
  };
  const boxMesh = (name: string, p: Part) => {
    const mesh = new Mesh(name, scene);
    const data = CreateBoxVertexData({
      width: p.s[0],
      height: p.s[2],
      depth: p.s[1],
    });
    // Match the housing to the imported panel before uploading its indices.
    // Reverse only the order of each triangle, keeping the outward normals.
    if (
      geom &&
      mesh.sideOrientation !==
        Constants.MATERIAL_CounterClockWiseSideOrientation
    ) {
      const indices = data.indices!;
      for (let i = 0; i < indices.length; i += 3) {
        const second = indices[i + 1]!;
        indices[i + 1] = indices[i + 2]!;
        indices[i + 2] = second;
      }
      mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
    }
    data.applyToMesh(mesh);
    // Box in the panel frame: x along, y up (z of the part), z into the wall (-y of the part).
    mesh.bakeTransformIntoVertices(Matrix.Translation(p.c[0], p.c[2], -p.c[1]));
    return mesh;
  };
  if (geom) {
    geom.primitives.forEach((p, i) => {
      if (/status_light/i.test(p.material)) {
        lightPart = p;
        return;
      }
      const mesh = geometryMesh(`logic-panel:${doc.id}:${p.material || i}`, p);
      mesh.material = slotMaterial(
        scene,
        theme,
        slotOfMaterialName(p.material) ?? "primary",
      );
      finish(mesh);
      bodies.push({ mesh, button: /accent/.test(p.material) });
    });
  } else
    for (const p of STANDIN) {
      if (p.slot === "light") {
        lightPart = p;
        continue;
      }
      const mesh = boxMesh(`logic-panel:${doc.id}:${p.slot}`, p);
      mesh.material = slotMaterial(scene, theme, p.slot);
      finish(mesh);
      bodies.push({ mesh, button: p.slot === "accent" });
    }
  for (const key of Object.keys(LIGHT_COLOURS)) {
    if (!lightPart) break;
    const mesh =
      "positions" in lightPart
        ? geometryMesh(`logic-light:${doc.id}:${key}`, lightPart)
        : boxMesh(`logic-light:${doc.id}:${key}`, lightPart);
    mesh.material = lightMaterial(key);
    finish(mesh);
    lightMeshes.set(key, mesh);
  }

  const housing = boxMesh(`logic-panel:${doc.id}:housing`, HOUSING);
  housing.material = slotMaterial(scene, theme, "dark");
  finish(housing);
  return { bodies, lightMeshes, housing };
}

export function createLogicPanels(
  scene: Scene,
  parent: TransformNode,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  theme: ShipThemeId = doc.theme,
  options: {
    url?: string | null;
    /** The meshes come later than the panels; before they are drawn. */
    finish?: (meshes: Mesh[]) => void;
  } = {},
) {
  const model = shipLogicModel(doc, catalog);
  const panels = model?.panels ?? [];
  let outside: HullButtonRule = plainHullButton;
  /** Pushed in by some metres. */
  const place = (p: LogicPanel, pushIn = 0) => {
    if (p.side !== "exterior") return panelMatrix(p, pushIn);
    const { out, height } = outside(doc, catalog, p);
    return panelMatrix(p, pushIn - out, height);
  };
  let view: "deck" | "flight" = "deck";
  let lights = new Map<string, { light: string; pressedMicros: number }>();
  /** Meshes: body parts (drawn per panel) and one light mesh per colour. */
  const bodies: { mesh: Mesh; button: boolean }[] = [];
  const lightMeshes = new Map<string, Mesh>();
  let housing: Mesh | undefined;
  let disposed = false;
  let visible: ((x: number, y: number) => boolean) | undefined;
  const finish = (mesh: Mesh) => {
    mesh.parent = parent;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    setMeshRole(mesh, "equipment");
    mesh.thinInstanceCount = 0;
  };

  function build(geom: GlbGeometry | null) {
    if (disposed) return;
    const parts = buildPanelParts(scene, doc, theme, geom, finish);
    bodies.push(...parts.bodies);
    for (const [key, mesh] of parts.lightMeshes) lightMeshes.set(key, mesh);
    housing = parts.housing;
    options.finish?.([
      ...bodies.map((b) => b.mesh),
      ...lightMeshes.values(),
      housing,
    ]);
    rebuild(Date.now());
  }

  function rebuild(nowMs: number) {
    const shown = panels.filter(
      (p) =>
        (view === "deck" || p.side === "exterior") &&
        (!visible ||
          p.side === "exterior" ||
          // The button belongs to the room its face looks into.
          visible(
            p.surface[0] + p.normal[0] * 0.3,
            p.surface[1] + p.normal[1] * 0.3,
          )),
    );
    const body: number[] = [];
    const pressedBody: number[] = [];
    const housings: number[] = [];
    const byLight = new Map<string, number[]>();
    // A hidden mesh keeps one empty copy: its shader is then built for copies
    // ahead of time, and not when the first button comes into view.
    const copies = (m: number[]) => new Float32Array(m.length ? m : 16);
    for (const p of shown) {
      const state = lights.get(p.deviceId);
      const pressed =
        !!state?.pressedMicros &&
        nowMs - state.pressedMicros / 1000 < PRESS_FLASH_MS;
      body.push(...place(p));
      const { gap } =
        p.side === "exterior" ? outside(doc, catalog, p) : { gap: 0 };
      if (gap)
        housings.push(
          ...place(p).map((v, i) => (i > 7 && i < 11 ? v * gap : v)),
        );
      // The button protrudes only 10 mm beyond the authored faceplate.
      pressedBody.push(...place(p, pressed ? 0.006 : 0));
      const key = state && LIGHT_COLOURS[state.light] ? state.light : "off";
      const list = byLight.get(key) ?? [];
      list.push(...place(p));
      byLight.set(key, list);
    }
    for (const b of bodies) {
      const m = b.button ? pressedBody : body;
      b.mesh.thinInstanceSetBuffer("matrix", copies(m), 16, false);
      b.mesh.setEnabled(m.length > 0);
    }
    housing?.thinInstanceSetBuffer("matrix", copies(housings), 16, false);
    housing?.setEnabled(housings.length > 0);
    for (const [key, mesh] of lightMeshes) {
      const m = byLight.get(key) ?? [];
      mesh.thinInstanceSetBuffer("matrix", copies(m), 16, false);
      mesh.setEnabled(m.length > 0);
    }
  }

  // Without a button too: a guest may not have seen the room with the first yet.
  const url = options.url === undefined ? LOGIC_PANEL_GLB : options.url;
  if (url)
    void Promise.all([loadGlbGeometry(scene, url), hullButtonRule()]).then(
      ([geom, rule]) => {
        outside = rule;
        build(geom);
      },
    );
  else build(null);

  let hasInitialized = false;
  let lastFlashBucket = -1;
  const meshes = () => [
    ...bodies.map((b) => b.mesh),
    ...lightMeshes.values(),
    ...(housing ? [housing] : []),
  ];
  // They come later than the ship behind the hatch, whose shaders are ready by then.
  const forget = buildWhenQuiet(scene, meshes);
  return {
    panels: () => panels,
    setView(next: "deck" | "flight") {
      if (next === view) return;
      view = next;
      rebuild(Date.now());
    },
    /** Which cabin buttons a visitor may see (ship-local metres); all of them when absent. */
    setShown(next: typeof visible) {
      if (!next && !visible) return;
      visible = next;
      rebuild(Date.now());
    },
    /** Light and press state by button device id (from `visible_ship_logic`). */
    update(
      next:
        | ReadonlyMap<string, { light: string; pressedMicros: number }>
        | undefined,
      nowMs: number,
    ) {
      const incomingSize = next?.size ?? 0;
      let changed = !hasInitialized || incomingSize !== lights.size;
      let flashing = false;
      if (next) {
        for (const [id, entry] of next) {
          if (
            entry.pressedMicros &&
            nowMs - entry.pressedMicros / 1000 < PRESS_FLASH_MS + 50
          )
            flashing = true;
          if (!changed) {
            const prev = lights.get(id);
            if (
              !prev ||
              prev.light !== entry.light ||
              prev.pressedMicros !== entry.pressedMicros
            )
              changed = true;
          }
        }
      }
      const flashBucket = flashing ? Math.floor(nowMs / 50) : -1;
      if (!changed && flashBucket === lastFlashBucket) return;
      hasInitialized = true;
      lastFlashBucket = flashBucket;
      if (changed) lights = new Map(next ?? []);
      rebuild(nowMs);
    },
    meshes,
    dispose() {
      disposed = true;
      forget();
      for (const b of bodies) b.mesh.dispose();
      housing?.dispose();
      for (const m of lightMeshes.values()) {
        m.material?.dispose();
        m.dispose();
      }
      bodies.length = 0;
      lightMeshes.clear();
    },
  };
}
export type LogicPanels = ReturnType<typeof createLogicPanels>;

/** Fleet panels have no private cabin or press animation. All ships of a
 * theme can submit their exterior wall controls in one draw per material.
 * Per-ship parents keep motion, culling and revocation independent. */
export function createExteriorPanelLibrary(
  scene: Scene,
  url: string | null = LOGIC_PANEL_GLB,
) {
  const banks = new Map<ShipThemeId, ReturnType<typeof buildPanelParts>>();
  let closed = false;
  function attach(
    parent: TransformNode,
    doc: ShipPrefabDocumentV1,
    catalog: PrefabComponentCatalog,
  ) {
    const panels =
      shipLogicModel(doc, catalog)?.panels.filter(
        (p) => p.side === "exterior",
      ) ?? [];
    const controls: {
      root: TransformNode;
      deviceId: string;
      lights: Map<string, InstancedMesh>;
      current?: string;
    }[] = [];
    let disposed = false;
    let status: ReadonlyMap<string, { light: string }> | undefined;
    function update(next: typeof status) {
      status = next;
      for (const control of controls) {
        const value = next?.get(control.deviceId)?.light;
        const key = value && control.lights.has(value) ? value : "off";
        if (control.current === key) continue;
        control.current = key;
        for (const [name, light] of control.lights)
          light.setEnabled(key === name);
      }
    }
    function mount(geom: GlbGeometry | null, rule: HullButtonRule) {
      if (disposed || closed || scene.isDisposed || parent.isDisposed()) return;
      let bank = banks.get(doc.theme);
      if (!bank) {
        bank = buildPanelParts(scene, doc, doc.theme, geom, (mesh) => {
          mesh.isPickable = false;
          mesh.isVisible = false;
          canAppear(setMeshRole(mesh, "equipment"));
        });
        banks.set(doc.theme, bank);
      }
      for (const panel of panels) {
        const { height, out, gap } = rule(doc, catalog, panel);
        const root = new TransformNode("remote-panel:" + panel.deviceId, scene);
        root.parent = parent;
        root.setPreTransformMatrix(
          Matrix.FromArray(panelMatrix(panel, -out, height)),
        );
        function instance(source: Mesh) {
          const mesh = source.createInstance(source.name);
          mesh.parent = root;
          mesh.isPickable = false;
          mesh.isVisible = true;
          setMeshRole(mesh, "equipment");
          return mesh;
        }
        for (const { mesh } of bank.bodies) instance(mesh);
        if (gap) instance(bank.housing).scaling.z = gap;
        const lights = new Map(
          [...bank.lightMeshes].map(([key, source]) => [key, instance(source)]),
        );
        controls.push({ root, deviceId: panel.deviceId, lights });
      }
      update(status);
    }
    if (panels.length) {
      if (url)
        void Promise.all([loadGlbGeometry(scene, url), hullButtonRule()]).then(
          ([geom, rule]) => mount(geom, rule),
        );
      else mount(null, plainHullButton);
    }
    return {
      update,
      dispose() {
        disposed = true;
        for (const c of controls) c.root.dispose();
        controls.length = 0;
        status = undefined;
      },
    };
  }
  return {
    attach,
    dispose() {
      closed = true;
      for (const bank of banks.values()) {
        for (const { mesh } of bank.bodies) mesh.dispose();
        bank.housing.dispose();
        for (const mesh of bank.lightMeshes.values()) {
          mesh.material?.dispose();
          mesh.dispose();
        }
      }
      banks.clear();
    },
  };
}
