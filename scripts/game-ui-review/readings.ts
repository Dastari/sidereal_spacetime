/** Invented readings for the maps, the diagnostics windows and the training
 * station. The fields are those the client builds. */
import type { GameUIActions } from "../../packages/canvas-ui/src/index";
import type { FlightReading } from "../../packages/canvas-ui/src/flight-diagnostics-model";
import type { NetworkReading } from "../../packages/canvas-ui/src/network-diagnostics";
import type {
  ChartContact,
  Survey,
} from "../../packages/canvas-ui/src/tactical-map";
import type { TrainingState } from "../../packages/canvas-ui/src/training";
import type { RenderDiagnostics } from "../../packages/render/src/diagnostics";
import {
  QUALITY,
  type RenderQuality,
} from "../../packages/render/src/quality-presets";

const beat = (seconds: number, phase = 0) =>
  Math.sin((performance.now() / 1000 / seconds) * Math.PI * 2 + phase);

/** The left half of a small freighter, from the bow round to the stern. */
const half: [number, number][] = [
  [-2, 15],
  [-4, 13],
  [-5, 6],
  [-9, 1],
  [-10, -7],
  [-6, -8],
  [-5, -14],
];
export const hullOutline: [number, number][] = [
  ...half,
  ...half.map(([x, y]): [number, number] => [-x, y]).reverse(),
];
const part = (
  id: string,
  name: string,
  [x, y, w, h]: number[],
  more: Partial<FlightReading["systems"][number]> = {},
): FlightReading["systems"][number] => ({
  id,
  name,
  attach: "interior",
  drive: false,
  weapon: false,
  draw: 12,
  thermal: 4,
  broken: false,
  throttle: 0,
  x,
  y,
  w,
  h,
  ...more,
});
const drive = { drive: true, attach: "hull", draw: 90, thermal: 60 };
const gun = { weapon: true, attach: "hull", draw: 40, thermal: 24 };
export function flightReading(damaged = false): FlightReading {
  const burn = 0.5 + 0.4 * beat(9);
  return {
    id: "wayfarer",
    status: "Compiled",
    plan: {
      length: 29,
      beam: 20,
      dry: 171_300,
      cx: 0,
      cy: 0.5,
      hulls: [{ plate: false, rings: [hullOutline] }],
    },
    systems: [
      part("mount-main-p", "Main drive", [-4.6, -11.5, 3, 3], {
        ...drive,
        throttle: burn,
      }),
      part("mount-main-s", "Main drive", [1.6, -11.5, 3, 3], {
        ...drive,
        throttle: burn,
      }),
      part("mount-rcs-bow-p", "Bow thruster", [-4.4, 11, 1.2, 1.2], drive),
      part("mount-rcs-bow-s", "Bow thruster", [3.2, 11, 1.2, 1.2], drive),
      part("mount-gun-p", "Rail turret", [-8.6, 0.5, 2, 2], gun),
      part("mount-gun-s", "Rail turret", [6.6, 0.5, 2, 2], {
        ...gun,
        broken: damaged,
      }),
      part("reactor", "Fusion reactor", [-1.5, -5, 3, 3], {
        draw: 0,
        thermal: 210,
      }),
      part("radiator", "Radiator", [-9, -4.5, 2, 3], { attach: "hull" }),
      part("battery", "Battery bank", [2.4, -4, 2, 2]),
      part("life", "Life support", [-4.2, -0.5, 1.6, 1.6]),
      ...["Pilot seat", "Scanner", "Shield emitter", "Airlock", "Cargo rack"]
        .concat("Sprinkler", "Door motor", "Lamp ring", "Galley", "Bunk")
        .map((name, i) =>
          part("fitting-" + i, name, [
            -3 + (i % 5) * 1.3,
            5 + (i % 3) * 2,
            1,
            1,
          ]),
        ),
    ],
    installed: 48,
    flight: {
      mass: 186_400,
      cx: 0.32,
      cy: -1.4,
      force: [2_140_000, 1_020_000, 480_000, 470_000],
      acceleration: [11.48, 5.47, 2.57, 2.52],
      cw: 3_120_000,
      ccw: 3_080_000,
      half: 8.4,
      full: 14.9,
      speed: 160,
    },
    speed: 142.6 + 4 * beat(12),
    turn: 1.8 * beat(7),
    power: {
      generation: damaged ? 410 : 940,
      demand: 612 + 60 * beat(6),
      stored: 318,
      storage: 480,
      online: true,
      brownout: damaged,
    },
    signal: {
      mass: 0.61,
      thermal: 0.74 + 0.1 * beat(8),
      em: 0.42 + 0.05 * beat(5),
    },
    heat: 540 + 70 * beat(6, 1),
    rejection: 780,
    weaponHeat: 96,
    weaponCapacity: 640,
    nozzles: 14,
    firing: 6,
  };
}
export const networkReading = (): NetworkReading => ({
  id: 1,
  source: "ship",
  slotMs: 50,
  server: {
    tickHz: 19.8 + 0.3 * beat(7),
    meanMs: 50.5 + beat(6),
    peakMs: 71 + 9 * beat(9),
    missedTicks: 1,
    overloadedSteps: 0,
    bodies: 8,
    impacts: 2,
    physicsHz: 59.2 + 0.6 * beat(5),
  },
  reportAge: 340,
  age: 18,
  hz: 19.6,
  interval: 51 + 6 * beat(3),
  ticks: 1,
  p95: 68 + 3 * beat(8),
  jitter: 4.1,
  gaps: 3,
  stalls: 0,
  regressions: 0,
  pending: 2,
  oldest: 31 + 5 * beat(4),
  ack: 36 + 7 * beat(4, 2),
  ackAge: 12,
  ack95: 58,
  accepted: 196,
  rejected: 0,
});
const flags = {
  lighting: true,
  equipment: true,
  shadows: true,
  glow: true,
  planets: true,
  characters: true,
  globalIllumination: true,
  skeleton: false,
  lightBounds: false,
  collision: false,
  captureListCache: false,
  captureOnMotion: false,
  captureGlobalsOnly: false,
  exhaustInstances: false,
};
let quality: RenderQuality = { ...QUALITY.high };
const changeQuality = (patch: Partial<RenderQuality>) => {
  quality = { ...quality, ...patch };
};
export const renderReading = () =>
  ({
    fps: 118.4 + 3 * beat(5),
    frameMs: 8.44,
    frameCpuMs: 6.1,
    updateCpuMs: 1.9 + 0.3 * beat(5),
    renderCpuMs: 3.72 + 0.4 * beat(4),
    gpuFrameMs: 4.9 + 0.5 * beat(6),
    drawCalls: 412,
    planetBuild: { lastBuildMs: 18.2, pendingBuilds: 0 },
    activeMeshes: 318,
    totalMeshes: 1204,
    meshesByRole: {
      hull: { active: 42, total: 96 },
      floor: { active: 18, total: 40 },
      equipment: { active: 121, total: 388 },
      character: { active: 7, total: 9 },
    },
    activeIndices: 1_284_000,
    materials: 186,
    textures: 142,
    lights: 9,
    shadowMaps: 2,
    localLightBudget: {
      limit: "all",
      eligibleLights: 14,
      enabledLights: 14,
      enabledShadowLights: 2,
    },
    allocatedShadowMaps: 2,
    transparentMeshes: 37,
    renderWidth: 1920,
    renderHeight: 1080,
    hardwareScale: 1,
    environmentTexturePresent: true,
    cameraPostProcesses: ["fxaa", "glow"],
    customRenderTargets: 1,
    renderBackend: "webgl",
    snapshotRendering: { enabled: false, armed: false, reason: "WebGL" },
    cameraRadius: 38,
    cameraElevationDegrees: 52,
    debugFeatures: flags,
    renderQuality: quality,
  }) as unknown as RenderDiagnostics;

/** Two marks for the hulls the client paints from the ship models. */
function hullPicture(color: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 60;
  const c = canvas.getContext("2d")!;
  c.translate(30, 31);
  c.beginPath();
  for (const [x, y] of hullOutline) c.lineTo(x * 1.8, -y * 1.8);
  c.closePath();
  c.fillStyle = color;
  c.fill();
  return canvas;
}
const contact = (
  shipId: string,
  name: string,
  x: number,
  y: number,
  more: Partial<ChartContact> = {},
): ChartContact => ({
  shipId,
  name,
  x,
  y,
  faction: "Independent",
  hostile: false,
  atWar: false,
  heading: 0.6,
  ...more,
});
const near = [
  contact("northwind", "Northwind", 1820, -120, { heading: 2.2 }),
  contact("raider", "Raider", 960, 260, {
    faction: "Drift Clans",
    hostile: true,
  }),
];
function survey(): Survey {
  // A round, half explored patch around the ship.
  const chunk = (x: number, y: number) =>
    Uint8Array.from({ length: 128 }, (_, i) => {
      let bits = 0;
      for (let b = 0; b < 8; b++) {
        const cx = x * 32 + ((i * 8 + b) % 32),
          cy = y * 32 + Math.floor((i * 8 + b) / 32);
        if (Math.hypot(cx - 5, cy + 2) < 24 + 5 * Math.sin(cx * 0.7 + cy))
          bits |= 1 << b;
      }
      return bits;
    });
  const cells = [-1, 0].flatMap((x) =>
    [-1, 0].map((y): [string, Uint8Array] => [x + "," + y, chunk(x, y)]),
  );
  return {
    ready: true,
    giants: [
      {
        id: "survey-example",
        x: -1300,
        y: -1850,
        seenMicros: 1798329600000000n,
      },
    ],
    detail: new Map(cells),
    overview: new Map(cells),
    focus() {},
    dispose() {},
    scanner: {
      arcs: [
        { x: 0, y: 14, arcDeg: 120, boresightRad: 0, rangeM: 6000 },
        { x: 0, y: 0, arcDeg: 360, boresightRad: 0, rangeM: 2200 },
      ],
      echoes: [
        {
          contactId: "far",
          x: 3100,
          y: 3400,
          faction: "Unknown",
          hostile: false,
          atWar: false,
          platform: false,
          station: false,
          channel: "EM",
        },
      ],
      gravity: [{ bodyId: "body-1", kind: "planet", x: 48200, y: -21000 }],
    },
  };
}
const hulls = new Map<string, HTMLCanvasElement>();
export const readingActions: Pick<
  GameUIActions,
  "chart" | "chartContacts" | "chartHull" | "chartPings"
> &
  Record<string, unknown> = {
  chart: () => survey(),
  chartContacts: () => near,
  // "?ping=1800": a sensor ping that has come so far (m).
  chartPings: () => {
    const front = Number(
      new URLSearchParams(globalThis.location?.search).get("ping"),
    );
    return front ? [{ x: 0, y: 0, front, light: 0.8 }] : [];
  },
  chartHull: (kind) => {
    if (!hulls.has(kind))
      hulls.set(kind, hullPicture(kind === "ship" ? "#8fe9ff" : "#9fe6b4"));
    return hulls.get(kind);
  },
  diagnostics: (on: boolean) => (on ? renderReading() : undefined),
  diagnosticsToggle: (key: keyof typeof flags) => {
    flags[key] = !flags[key];
  },
  diagnosticsReset() {},
  diagnosticsQuality: changeQuality,
  readQuality: () => ({
    ...{ value: quality, pending: false, queued: false, scale: 1 },
    ...{ fps: 118, cpu: 6.1, gpu: 4.9, change: changeQuality, find() {} },
  }),
  frameCapture: {
    start() {},
    remainingMs: () => 0,
    json: () => "{}",
    download() {},
  },
};

const outfits = [
  ["Base", ["Uniform", "Work clothes", "Medical", "Command"]],
  ["EVA", ["Scout suit", "Survey suit", "Heavy suit"]],
  [
    "Epic sets",
    ["Ashfall", "Bulwark", "Nightglass", "Rimewalker", "Sunspear", "Tidecaller"]
      .concat("Verdant Order", "Wolfpack", "Ironvein", "Lanternguard")
      .concat("Quiet Hand", "Stormline"),
  ],
  [
    "Legendary sets",
    ["Aurelion", "Black Meridian", "Cinder Saint", "Deepwarden", "Eidolon"]
      .concat("First Light", "Gravemark", "Halcyon", "Ivory Tribune")
      .concat("Last Horizon", "Oathkeeper", "Paragon"),
  ],
] as const;
export const outfitList = outfits.flatMap(([group, names]) =>
  names.map((label) => ({
    group,
    label,
    id: label.toLowerCase().replaceAll(" ", "-"),
  })),
);
export const trainingState = (
  patch: Partial<TrainingState> = {},
): TrainingState => ({
  kit: [
    ["compact-carbine", "Compact carbine"],
    ["marksman-rifle", "Marksman rifle"],
    ["scatter-gun", "Scatter gun"],
    ["plasma-cutter", "Plasma cutter"],
    ["scanner", "Hand scanner"],
  ].map(([id, label]) => ({ id, label })),
  lanes: ["Range", "Ramps", "Stairs", "Factory"],
  lane: "Range",
  rate: 1,
  selected: "compact-carbine",
  worn: "bulwark",
  outfits: outfitList,
  visor: false,
  combat: true,
  crouch: false,
  flashlight: false,
  feedback: "",
  status: "Compact carbine  ·  24/30  ·  90 spare",
  nearby: "",
  targets: [100, 62, 0],
  ...patch,
});
export const factoryState = {
  speed: 2,
  powered: true,
  shut: false,
  made: "Hull plate 14  ·  Power cell 6",
};
