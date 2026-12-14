import {
  terminalAudio,
  terminalSimulation,
  type TerminalMode,
  type FlightState,
} from "./station-systems";
export type { TerminalMode } from "./station-systems";
import { stationStock } from "./station-stock";
import {
  displayStock,
  type Displays,
  type Fixture,
} from "@sidereal/content/station-display";
import {
  stationDeck,
  stationDeckLights,
  deckUV,
  galleryDeck,
} from "./station-deck";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { MirrorTexture } from "@babylonjs/core/Materials/Textures/mirrorTexture";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type {
  StationLayout,
  StationPlacement,
} from "@sidereal/content/station-layout";
import type { LocalTemplate } from "./prefab-ship/ship-view";
import { loadAuthoredStudy } from "./prefab-ship/wayfarer-authored-study";
import { fittingUV, orbitalSurface } from "./prefab-ship/orbital-surface";
import { panelLayer } from "./prefab-ship/panel-coating";
import { cleanPanels, finishColour, type Finish } from "./atlas-paint";
import { createDistantStarfield } from "./environment/starfield";

export const stationCameras = [
  "Concourse",
  "Atrium",
  "Customs",
  "Departures",
  "Airbridge",
  "Promenade",
  "Mezzanine",
  "Outfitter",
  "Diner",
  "Freight",
  "Exterior",
  "Plan",
] as const;
export type StationCamera = (typeof stationCameras)[number];
export const stationLights = {
  terminal: {
    name: "Transit",
    sky: "#c2cfeb",
    sun: "#ffdcc4",
    level: 1,
    gloss: 0.78,
  },
  club: {
    name: "First class",
    sky: "#e4e8ff",
    sun: "#ffde97",
    level: 1.22,
    gloss: 0.43,
  },
  night: {
    name: "Night shift",
    sky: "#757ec4",
    sun: "#ff914a",
    level: 0.56,
    gloss: 1,
  },
};
export type StationLight = keyof typeof stationLights;
const dx = [1, 0, -1, 0],
  dy = [0, 1, 0, -1];

const shared = new Map<string, string>([
  ["planter", "prop.props_workrooms.planter_row"],
  ["plant", "prop.props_lounge.plant_tall"],
  ["parcel", "prop.props_workrooms.crate_yellow"],
  ["console", "prop.props_bridge.wall_console_low"],
  ...["ridge", "ramp", "clamp", "grille", "hatch", "railCap"].map(
    (k): [string, string] => [k, "dorsal." + (k === "railCap" ? "rail" : k)],
  ),
]);

function serviceBay(label?: string) {
  switch (label) {
    case "CAFÉ":
    case "CREW MESS":
    case "SKY BAR":
      return "station.canteen";
    case "OUTFITTER":
    case "BONDED GOODS":
    case "HAULAGE":
    case "FIELD KIT":
    case "SAMPLES":
    case "GALLERY":
      return "station.shop";
    default:
      return "station.desk";
  }
}

export function stationInstance(p: StationPlacement, index: number) {
  const c = dx[p.turn],
    s = dy[p.turn];
  // The upper 20 cm of each storey is the receiving slab. Floor-to-floor
  // parts (stairs) and the inset rail have independent end sockets.
  const height =
    p.part === "shop" ||
    p.part === "store" ||
    (p.layer === "gallery" &&
      ["wall", "window", "post", "arc"].includes(p.part))
      ? 0.95
      : 1;
  const piece =
    p.part === "shop"
      ? serviceBay(p.label)
      : (shared.get(p.part) ?? "station." + p.part);
  const cap = piece.startsWith("dorsal.");
  const length = cap ? 4 : 1;
  const width = p.part === "railCap" ? 1 : length;
  return {
    object: "bay-" + index,
    piece,
    role: "structure",
    matrix: [
      [c * length, -s * width, 0, p.x],
      [s * length, c * width, 0, p.y],
      [0, 0, height, p.z],
      [0, 0, 0, 1],
    ],
  };
}

function region(p: StationPlacement, plan: StationLayout, index: number) {
  if (p.part === "jetway") return "ground-shell";
  // These wrap both storeys. Hide them when cutting at the first slab.
  if (["facade", "intake", "plating", "bumper"].includes(p.part))
    return "gallery-shell";
  if (p.part === "globe") return "ground-projection";
  if (p.part === "shutter") return "ground-door-" + p.z;
  if (p.part === "parcel") return "ground-box-" + index;
  if (p.part === "belt") return "ground-belt-" + p.y;
  if (p.part === "beacon") return "roof-beacon";
  if (p.part === "stanchion") return "ground-scanner";
  if (p.part === "soffit") return "roof-inside";
  if (p.layer === "roof") return "roof";
  if (p.part === "array") return "solar";
  const exterior =
    p.part === "arc" ||
    p.part === "window" ||
    (["wall", "post", "conduit"].includes(p.part) &&
      (p.x === 0 || p.x === plan.width || p.y === 0 || p.y === plan.depth));
  return p.layer + (exterior ? "-shell" : "-inside");
}

// One texture and one geometry batch for all station sign faces on each level.
function signs(scene: Scene, plan: StationLayout, upper: boolean) {
  const data = new VertexData(),
    positions: number[] = [],
    indices: number[] = [],
    uvs: number[] = [];
  const texture = new DynamicTexture(
    "wayfinding",
    { width: 2048, height: 1024 },
    scene,
    true,
  );
  const ctx = texture.getContext() as unknown as CanvasRenderingContext2D;
  const board = (
    label: string,
    x: number,
    y: number,
    z: number,
    t: number,
    width: number,
    height: number,
  ) => {
    const n = indices.length / 6,
      u = n % 4,
      v = Math.floor(n / 4),
      base = positions.length / 3;
    const cx = u * 512,
      cy = v * 128;
    ctx.fillStyle = "#061027";
    ctx.fillRect(cx, cy, 512, 128);
    ctx.fillStyle = "#46deff";
    ctx.fillRect(cx + 8, cy + 8, 496, 5);
    ctx.font = "bold 55px sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#f1fcff";
    ctx.fillText(label, cx + 256, cy + 87, 470);
    for (const [i, j] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]) {
      const a = width * (i - 0.5);
      positions.push(
        plan.depth / 2 - y - dy[t] * a,
        z + height * (j - 0.5),
        plan.width / 2 - x - dx[t] * a,
      );
      uvs.push((u + 0.01 + 0.98 * i) / 4, 1 - (v + 0.02 + 0.96 * (1 - j)) / 8);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  let boardIndex = -1;
  for (const p of plan.pieces) {
    if (p.part === "board" && !upper) {
      boardIndex = indices.length / 6;
      board("", p.x + 2, p.y - 0.01, 2.67, 0, 3.68, 2.2);
    }
    if (
      upper &&
      (p.part === "locker" || p.part === "case" || p.part === "cubby")
    ) {
      const title = { locker: "LOCKERS", case: "DISPLAY", cubby: "COMPACT" }[
        p.part
      ];
      board(title, p.x + 1, p.y + 0.41, p.z + 2.82, 0, 1.33, 0.325);
    }
    if (!p.label || (p.layer === "gallery") !== upper) continue;
    const t = p.turn,
      gate = p.part === "check",
      front = gate ? 1.36 : -0.012;
    board(
      p.label,
      p.x + 2 * dx[t] - dy[t] * front,
      p.y + 2 * dy[t] + dx[t] * front,
      p.z + (gate ? 3.4 : 3.135),
      t,
      3,
      gate ? 0.48 : 0.66,
    );
  }
  if (upper)
    for (const p of plan.portals) {
      board(
        p.name,
        p.x + 0.23 * dy[p.turn],
        p.y - 0.23 * dx[p.turn],
        p.turn === 0 ? 3.31 : 4.52,
        p.turn,
        3.58,
        0.78,
      );
    }
  texture.update();
  const mat = new StandardMaterial("signs", scene);
  mat.emissiveTexture = texture;
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  const mesh = new Mesh("station-signs", scene);
  data.positions = positions;
  data.uvs = uvs;
  data.indices = indices;
  data.applyToMesh(mesh);
  mesh.material = mat;
  let previous = "";
  return {
    mesh,
    setState(status: FlightState, freight: string) {
      const key = status + freight;
      if (boardIndex < 0 || previous === key) return;
      previous = key;
      ctx.save();
      ctx.translate((boardIndex % 4) * 512, Math.floor(boardIndex / 4) * 128);
      ctx.fillStyle = "#040d21";
      ctx.fillRect(0, 0, 512, 128);
      ctx.textAlign = "left";
      ctx.font = "bold 14px sans-serif";
      const text = (value: string, x: number, y: number, width = 156) => {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(2.05, 1);
        ctx.fillText(value, 0, 0, width / 2.05);
        ctx.restore();
      };
      ctx.fillStyle = "#ffd879";
      text("DEPARTURES", 20, 20, 275);
      text("STATUS", 334, 20);
      const gates = plan.portals.filter((p) => p.name.startsWith("GATE"));
      gates.forEach((g, i) => {
        const y = 37 + i * 17;
        ctx.fillStyle = i % 2 ? "#102548" : "#113460";
        ctx.fillRect(12, y - 13, 488, 16);
        ctx.fillStyle = "#94e9ff";
        text(g.name, 20, y, 111);
        ctx.fillStyle = "#ffffff";
        text(["Helion", "Port Aster", "Kestrel", "Mirador"][i], 146, y);
        ctx.fillStyle = status === "Boarding" ? "#73ffde" : "#ffbd7b";
        text(status, 334, y);
      });
      ctx.fillStyle = "#88bdff";
      text("FREIGHT    /    " + freight.toUpperCase(), 20, 117, 469);
      ctx.restore();
      texture.update();
    },
  };
}

export async function stationPreview(
  canvas: HTMLCanvasElement,
  kit: LocalTemplate,
  plan: StationLayout,
  signal: AbortSignal,
  onReport?: (text: string) => void,
) {
  const engine = new Engine(canvas, true, {
    stencil: true,
    preserveDrawingBuffer: true,
  });
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.004, 0.009, 0.033, 1);
  const stop = () => {
    engine.stopRenderLoop();
    scene.dispose();
    engine.dispose();
  };
  try {
    const camera = new ArcRotateCamera(
      "inspection",
      0.35,
      0.9,
      70,
      Vector3.Zero(),
      scene,
    );
    camera.minZ = 0.09;
    camera.maxZ = 450;
    camera.lowerRadiusLimit = 2;
    camera.upperRadiusLimit = 245;
    camera.wheelDeltaPercentage = 0.06;
    camera.upperBetaLimit = 1.56;
    camera.attachControl(canvas, true);
    const sky = new HemisphericLight("sky", Vector3.Up(), scene);
    sky.groundColor.set(0.22, 0.2, 0.33);
    const sun = new DirectionalLight(
      "sun",
      new Vector3(-0.53, -0.82, 0.35),
      scene,
    );
    const pools = plan.boutiques.map(({ kind, x, y }) => {
      const lamp = new PointLight(
        kind,
        new Vector3(plan.depth / 2 - y - 4, 6.86, plan.width / 2 - x - 4),
        scene,
      );
      lamp.diffuse = Color3.FromHexString(
        kind === "diner" ? "#ff8739" : "#599bff",
      );
      lamp.range = 5.5;
      lamp.radius = 0.35;
      lamp.intensity = 9;
      return lamp;
    });
    const glow = new GlowLayer("bloom", scene, {
      mainTextureRatio: 0.35,
      blurKernelSize: 24,
    });
    glow.intensity = 0.28;
    createDistantStarfield(scene);
    const rows = plan.pieces.map(stationInstance);
    const parts = Array.from(new Set(rows.map((r) => r.piece)), (id) => {
      const entry = kit.pieces.get(id);
      if (!entry) throw Error("Missing station kit piece " + id);
      return {
        id,
        file: id + ".glb",
        triangles: entry.triangles,
        sha256: entry.sha256,
        frame: "piece-local" as const,
      };
    });
    const body = await loadAuthoredStudy(
      scene,
      parts,
      rows,
      {},
      [plan.width / 2, plan.depth / 2],
      async (p) => kit.pieces.get(p.id)!.bytes,
      {
        themed: true,
        batchRegions: new Map(
          rows.map((r, i) => [r.object, region(plan.pieces[i], plan, i)]),
        ),
        transformGeometry: (_, geometry, transform) => ({
          geometry: geometry.uvs
            ? { ...geometry, uvs: fittingUV(geometry.uvs) }
            : geometry,
          transform,
        }),
      },
    );
    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener("abort", stop, { once: true });
    const panels = panelLayer(scene, cleanPanels);
    const apply = orbitalSurface(scene, kit.maps);
    const materials = new Map<PBRMaterial, Color3>();
    const deck = stationDeck(scene, plan);
    deck.coordinatesIndex = 1;
    const inlays = stationDeckLights(scene, plan);
    const gallery = galleryDeck(scene, plan);
    // A single blurred reflection for the polished mezzanine. Reflect just
    // the static shop and ceiling batches. Cache until the camera or finish
    // changes and detach the target for wide views and other levels.
    const mirror = new MirrorTexture("gallery-polish", 384, scene, false);
    mirror.mirrorPlane = new Plane(0, -1, 0, 4.003);
    mirror.clearColor = new Color4(0, 0, 0, 1);
    mirror.renderParticles = false;
    mirror.blurKernel = 9;
    mirror.level = 0.45;
    mirror.refreshRate = 0;
    mirror.renderList = body.meshes.filter(
      (mesh) =>
        ["gallery-inside", "roof-inside"].includes(
          mesh.metadata.authoredStudy.receiverRegion,
        ) &&
        mesh.material?.name !== "deck" &&
        mesh.material?.name !== "glass_canopy",
    );
    camera.onViewMatrixChangedObservable.add(() =>
      mirror.resetRefreshCounter(),
    );
    const polished = new Map<PBRMaterial, PBRMaterial>();
    for (const mesh of body.meshes) {
      if (
        mesh.material?.name !== "deck" ||
        mesh.metadata.authoredStudy.receiverRegion !== "gallery-inside"
      )
        continue;
      const source = mesh.material as PBRMaterial;
      if (!polished.has(source)) polished.set(source, source.clone("deck"));
      mesh.material = polished.get(source)!;
    }
    for (const mesh of body.meshes) {
      const m = mesh.material as PBRMaterial;
      const upper =
        mesh.metadata.authoredStudy.receiverRegion === "gallery-inside";
      if (m.name === "deck") {
        const layer = mesh.metadata.authoredStudy.receiverRegion.split("-")[0];
        const pos = mesh.getVerticesData("position")!;
        const uv = [];
        for (let i = 0; i < pos.length; i += 3) {
          const x = plan.width / 2 - pos[i + 2],
            y = plan.depth / 2 - pos[i];
          uv.push(...(upper ? gallery.uv(x, y) : deckUV(plan, x, y, layer)));
        }
        mesh.setVerticesData("uv2", uv);
      }
      panels.apply(mesh, m);
      if (!materials.has(m)) {
        materials.set(m, m.albedoColor.clone());
        apply(mesh, m);
        if (m.name === "deck") {
          m.albedoTexture = upper ? gallery.deck : deck;
          m.emissiveTexture = upper ? gallery.inlays : inlays;
          m.emissiveColor.set(1, 1, 1);
          m.emissiveIntensity = 1.45;
          m.useParallax = false;
        }
        if (m.name === "glass_canopy") {
          m.backFaceCulling = false;
          m.alpha = 0.29;
        }
      }
    }
    // Transparent panes sort independently indoors. From outside, a single
    // opaque reflective shell both seals the cutaway and avoids per-pane draws.
    const glass = body.meshes.filter(
      (m) =>
        m.material?.name === "glass_canopy" &&
        m.metadata.authoredStudy.receiverRegion.endsWith("shell"),
    );
    const shell = Mesh.MergeMeshes(glass as Mesh[], false, true);
    if (shell) {
      const outer = new PBRMaterial("outer-glazing", scene);
      outer.albedoColor.set(0.034, 0.088, 0.22);
      outer.emissiveColor.set(0.006, 0.035, 0.12);
      outer.roughness = 0.22;
      outer.backFaceCulling = false;
      shell.material = outer;
    }
    const stock = await stationStock(scene, plan, signal);
    if (signal.aborted) return;
    for (const m of stock.mats) materials.set(m, m.albedoColor.clone());
    let contents = displayStock,
      showStock = false;
    const lowerSigns = signs(scene, plan, false),
      upperSigns = signs(scene, plan, true);
    const observer = new ResizeObserver(() => engine.resize());
    observer.observe(canvas);
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
    const sim = terminalSimulation(plan);
    let audio: ReturnType<typeof terminalAudio> | undefined;
    signal.addEventListener("abort", () => audio?.dispose(), { once: true });
    const pivot = new Vector3(
      plan.depth / 2 - plan.atrium.y,
      2.6,
      plan.width / 2 - plan.atrium.x,
    );
    const projection = body.meshes.filter(
      (m) => m.metadata.authoredStudy.receiverRegion === "ground-projection",
    );
    for (const mesh of projection) mesh.setPivotPoint(pivot);
    const movers = body.meshes
      .map((mesh) => {
        const area: string = mesh.metadata.authoredStudy.receiverRegion;
        const id = Number(area.split("-").at(-1));
        if (area.startsWith("ground-door-"))
          return (lift: number) => {
            mesh.position.y = (2.655 - id) * lift;
          };
        if (area.startsWith("ground-box-")) {
          const p = plan.pieces[id],
            key = sim.parcelIds.get(id);
          const lane = sim.lanes.find((l) => l.y + 1 === p.y)!;
          return () => {
            const box = lane.state.parcels.find((b) => b.id === key);
            mesh.isVisible = !!box;
            if (box) mesh.position.z = p.x - box.centerM;
          };
        }
      })
      .filter((fn) => fn !== undefined);
    const alerts = body.meshes.flatMap((mesh) => {
      const area: string = mesh.metadata.authoredStudy.receiverRegion;
      const belt = area.startsWith("ground-belt-"),
        scanner = area === "ground-scanner",
        beacon = area === "roof-beacon";
      if (
        !(belt || scanner || beacon) ||
        mesh.material?.name !== (beacon ? "emit_b" : "emit_a")
      )
        return [];
      const mat = (mesh.material as PBRMaterial).clone("signal-" + area);
      mesh.material = mat;
      const lane = sim.lanes.find((l) => area === "ground-belt-" + l.y);
      return [
        (status: FlightState, t: number, reduced: boolean) => {
          const light =
            lane?.state.indicator ??
            (beacon
              ? "red"
              : status === "Boarding"
                ? "green"
                : status === "Sealed"
                  ? "red"
                  : "amber");
          mat.emissiveColor.copyFrom(
            Color3.FromHexString(
              {
                red: "#ff301b",
                green: "#28ffbc",
                off: "#000000",
                amber: "#ffa833",
              }[light],
            ),
          );
          mat.emissiveIntensity =
            light === "off"
              ? 0
              : reduced
                ? 1.2
                : beacon
                  ? 1.4 + Math.sin(3 * t)
                  : lane
                    ? 1.3 + 0.65 * Math.sin(lane.state.beltPhaseM * Math.PI)
                    : 1.4;
        },
      ];
    });
    let mode: TerminalMode = "normal",
      boarding = true,
      elapsed = 0,
      level = 1,
      lit = 1;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const lightLevel = (fraction: number) => {
      mirror.resetRefreshCounter();
      for (const light of pools) light.intensity = fraction < 1 ? 0 : 4 * level;
      sky.intensity = level * 0.86 * fraction;
      sun.intensity = level * 1.08 * fraction;
      for (const [m] of materials)
        if (m.name === "deck")
          m.emissiveIntensity = fraction === 1 ? 0.84 * lit : 0;
        else if (m.name.startsWith("emit_"))
          m.emissiveIntensity = fraction === 1 ? lit : 0.04;
    };
    let report = "";
    engine.runRenderLoop(() => {
      const dt = Math.min(0.25, engine.getDeltaTime() / 1000);
      elapsed += dt;
      const gate = sim.tick(mode, boarding, dt);
      audio?.update(gate.status);
      for (const mesh of projection) {
        mesh.isVisible = mode !== "outage";
        if (mesh.isVisible && !reduced.matches) mesh.rotation.y += dt * 0.18;
      }
      for (const move of movers) move(gate.lift);
      for (const alert of alerts) alert(gate.status, elapsed, reduced.matches);
      const lane = sim.lanes[0].state;
      const count = sim.lanes.reduce((n, l) => n + l.count, 0);
      const freight =
        lane.status.replaceAll("-", " ") + " · " + count + " delivered";
      lowerSigns.setState(gate.status, freight);
      const message = gate.status + " · " + freight;
      if (message !== report) {
        report = message;
        onReport?.(report);
      }
      scene.render();
    });
    return {
      sound(enabled: boolean) {
        audio?.dispose();
        audio = enabled ? terminalAudio() : undefined;
      },
      operate(state: TerminalMode, request: boolean) {
        mode = state;
        boarding = request;
        lightLevel(mode === "outage" ? 0.22 : 1);
      },
      inventory(value: Displays) {
        contents = value;
        stock.update(value, showStock);
      },
      paint(finish: Finish, light: StationLight) {
        panels.update(finish.panels ?? cleanPanels);
        const { sky: fill, sun: key, gloss } = stationLights[light];
        level = stationLights[light].level;
        lit = light === "night" ? 2.6 : 1.5;
        sky.diffuse = Color3.FromHexString(fill);
        sun.diffuse = Color3.FromHexString(key);
        lightLevel(mode === "outage" ? 0.22 : 1);
        for (const [mat, initial] of materials) {
          if (mat.name === "glass_canopy") continue;
          const dye = finishColour(finish, mat.name);
          mat.albedoColor.copyFrom(
            dye ? Color3.FromHexString(dye).toLinearSpace() : initial,
          );
          if (mat.name === "deck") {
            mat.albedoColor = Color3.Lerp(
              mat.albedoColor,
              new Color3(0.38, 0.4, 0.43),
              0.52,
            );
          }
          if (mat.bumpTexture) mat.roughness = gloss;
        }
      },
      focus(view: StationCamera, fixture?: Fixture, ceiling = false) {
        const { depth: d, width: w, freightWidth: f, landing: l } = plan;
        const exterior = view === "Exterior",
          ground = view === "Plan" || view === "Customs" || view === "Freight";
        const navigate = (
          x: number,
          y: number,
          z: number,
          a: number,
          b: number,
          r: number,
        ) => {
          camera.setTarget(new Vector3(d / 2 - y, z, w / 2 - x));
          camera.alpha = a;
          camera.beta = b;
          camera.radius = r;
        };
        const mid = plan.portals[0].x;
        switch (view) {
          case "Outfitter":
          case "Diner": {
            const shop = plan.boutiques.find(
              (b) => b.kind === view.toLowerCase(),
            )!;
            if (fixture) {
              const row = plan.pieces.find((p) => p.part === fixture)!;
              navigate(row.x + 1.73, row.y, 5.24, 0.014, 1.49, 3.1);
            } else if (view === "Outfitter")
              navigate(shop.x + 3.8, shop.y + 4.8, 5.48, 0.15, 1.48, 5.36);
            else navigate(shop.x + 4, shop.y + 5, 5.4, 0.07, 1.48, 4.9);
            break;
          }
          case "Atrium":
            navigate(plan.atrium.x, plan.atrium.y, 1.76, -0.37, 1.23, 10.75);
            break;
          case "Airbridge":
            navigate(w + 6, plan.portals[1].y, 1.34, Math.PI / 2, 1.505, 7.8);
            break;
          case "Departures":
            navigate(mid - 6, 17, 2.23, -0.19, 1.44, 5.25);
            break;
          case "Customs":
            navigate(mid, 12, 1.76, -0.21, 1.36, 9);
            break;
          case "Promenade":
            navigate(f + 12, d - 7, 5.15, 0.29, 1.42, 12);
            break;
          case "Mezzanine":
            navigate(w - 9, d - 7, 5.3, 0.82, 1.28, 12);
            break;
          case "Freight":
            navigate(
              (f - 4) / 2,
              10,
              0.84,
              -0.28,
              0.67,
              Math.max(20, (f - 4) * 1.16),
            );
            break;
          case "Plan":
            navigate(
              w / 2,
              d / 2,
              0,
              0,
              0.01,
              Math.max(w / engine.getAspectRatio(camera), d) * 1.36,
            );
            break;
          case "Exterior":
            navigate(
              w / 2,
              d / 2,
              3,
              3.56,
              1.06,
              Math.max((w + 36) / engine.getAspectRatio(camera), d + 14) * 1.45,
            );
            break;
          default:
            navigate(
              (w + f) / 2,
              l - 7,
              2,
              0.37,
              0.81,
              Math.max(36, (w - f) * 0.93),
            );
        }
        const interior =
          view === "Outfitter" ||
          view === "Diner" ||
          view === "Promenade" ||
          view === "Airbridge";
        for (const mat of polished.values())
          mat.reflectionTexture =
            interior && view !== "Airbridge" ? mirror : null;
        mirror.resetRefreshCounter();
        showStock = !ground && !exterior;
        stock.update(contents, showStock);
        shell?.setEnabled(exterior);
        upperSigns.mesh.setEnabled(!ground && !exterior);
        lowerSigns.mesh.setEnabled(!exterior);
        for (const mesh of body.meshes) {
          const area = mesh.metadata.authoredStudy.receiverRegion;
          mesh.setEnabled(
            exterior
              ? (area === "solar" ||
                  (area.startsWith("roof") && area !== "roof-inside") ||
                  area.endsWith("shell") ||
                  area.startsWith("ground-door-")) &&
                  !(shell && glass.includes(mesh))
              : ((interior && ceiling) || !area.startsWith("roof")) &&
                  (!ground || area.startsWith("ground")),
          );
        }
        const active = scene.meshes.filter(
          (m) => m.isEnabled() && m.isVisible && m.getTotalIndices() > 0,
        );
        return {
          batches: active.length,
          triangles: active.reduce((n, m) => n + m.getTotalIndices() / 3, 0),
        };
      },
    };
  } catch (error) {
    stop();
    throw error;
  }
}
