/**
 * Does anything in space snap into or out of the picture (#1841)? Each kind of thing comes into sight and goes
 * again in the real game renderer, without a server, and the page tells how much of that happens in one picture.
 * Driven by into-sight.mjs. Both clocks of the page go on only when `__sight.frame` says so.
 */
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import home from "../../packages/content/src/systems/home.json";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { spaceRegion } from "@sidereal/sim/space-background";
import { prefabNozzleLayout } from "../../packages/render/src/prefab-ship/exhaust";
import type { StationDockingState } from "../../packages/render/src/station-docking";
import type { RemoteShipSnapshot } from "../../packages/render/src/prefab-ship/remote-exteriors";

const q = new URLSearchParams(location.search),
  canvas = document.getElementById("view") as HTMLCanvasElement,
  page = window as unknown as Record<string, unknown>;
canvas.width = Number(q.get("w")) || 480;
canvas.height = Number(q.get("h")) || 270;
canvas.style.width = `${canvas.width}px`;
canvas.style.height = `${canvas.height}px`;

const START = 1_800_000_000_000,
  X = 603_380,
  Y = 552_185,
  map = home as unknown as SystemMapDocument;
type Body = NonNullable<SceneState["bodies"]>[number];
type Gates = NonNullable<
  ReturnType<
    NonNullable<
      NonNullable<Parameters<typeof createWorld>[2]>["sharedWorld"]
    >["gates"] &
      object
  >
>["gates"];
let ms = 1_000_000,
  waiting: FrameRequestCallback[] = [];
const micros = (back = 0) =>
  BigInt(Math.round(START + ms) - back * 1000) * 1000n;

/** What the server would send while the thing is in sight. */
interface Told {
  ships: { id: string; prefab: string; x: number; y: number }[];
  bodies: Body[];
  gates: Gates[number][];
  docks: StationDockingState;
  /** All engines burn and all lamps shine. */
  burns: boolean;
  state: Partial<SceneState>;
}
/** Always there, far away: planets have their night side by it. */
const STAR = {
  ...{ vx: 0, vy: 0, heading: 0, omega: 0 },
  ...map.bodies.find(({ kind }) => kind === "star"),
} as Body;
type Kind = (at: { x: number; y: number }) => Partial<Told>;
const body =
    (
      kind: Body["kind"],
      appearance: string,
      radius: number,
      height = 0,
    ): Kind =>
    (at) => ({
      bodies: [
        {
          ...{ id: `${kind}-${appearance}`, kind, appearance, radius, height },
          ...{ seed: 7, vx: 0, vy: 0, heading: 0, omega: 0, ...at },
        },
      ],
    }),
  gate =
    (look: string): Kind =>
    (at) => ({
      gates: [
        {
          ...{ id: `gate-${look}`, look, factionId: "federation", heading: 0 },
          // `?open`: the way is open, so its rings turn and shine.
          phase: q.has("open") ? "opening" : "standby",
          ...{ elapsed: 0, length: 0, busy: false },
          ...{ arriving: q.has("open") ? 1 : 0, shipId: "", ...at },
        },
      ],
    }),
  ship =
    (prefab: string): Kind =>
    (at) => ({ ships: [{ id: `ship-${prefab}`, prefab, ...at }] }),
  pile =
    (debris: string, find?: "ore" | "crate"): Kind =>
    (at) => ({
      state: {
        salvagePiles: [
          {
            id: `pile-${debris}${find}`,
            theme: "federation",
            debris,
            find,
            ...at,
          },
        ],
      },
    });
/** What stands and shines outside of a station, without the station. */
const docks: Kind = (at) => ({
    docks: {
      ...{ revision: "", stationId: "station", plan: KEYSTONE_PLAN },
      factionId: "federation",
      pose: { ...at, heading: 0 },
      traffic: { taken: new Set(), closed: new Set() },
      ...{ ships: [], inside: false },
    },
  }),
  person: Kind = (at) => ({
    state: {
      evaBodies: [
        {
          ...{ id: "outside", name: "", elevation: 0.2, connected: true },
          ...{ localX: at.x - X, localY: at.y - Y, sprinting: false },
          ...{ seated: false, dead: false, aimActive: false, aimAngle: 0 },
          ...{ shotSequence: 0n, appearance: {}, heldItem: null },
          eva: {
            ...{ phase: "free", localHeading: 0.6, forward: 0, strafe: 0 },
            ...{ turn: 0, walking: false, cycling: false },
          },
        },
      ] as never,
    },
  });
export const KINDS: Record<string, Kind> = {
  ship: ship("fed.s.wren-plan"),
  "large-ship": ship("fed.l.albatross-plan"),
  "burning-ship": (at) => ({ ...ship("fed.s.wren-plan")(at), burns: true }),
  docks,
  station: (at) => ({
    ...docks(at),
    state: {
      stations: [
        {
          ...{ id: "station", planId: KEYSTONE_PLAN.id, heading: 0 },
          ...{ planRevision: KEYSTONE_PLAN.revision, factionId: "federation" },
          ...at,
        },
      ],
    },
  }),
  gate: gate("halves"),
  ring: gate("ring"),
  "wild-gate": gate("wild"),
  wreck: pile(""),
  piece: pile("hull:3"),
  crate: pile("", "crate"),
  ore: pile("", "ore"),
  "air-cache": (at) => ({
    state: { airCaches: [{ id: "air", left: 2, ...at }] },
  }),
  rock: body("asteroid", "iron", 6),
  planet: body("planet", "desert-r014", 32, -81),
  ringed: body("planet", "gas-r005", 40, -100),
  moon: body("planet", "ice-moon-1-r002", 12, -60),
  person,
  tether: (at) => {
    const { state } = person(at);
    return {
      state: {
        ...state,
        evaTethers: [
          {
            ...{ sourceCharacterId: "outside", targetId: "own" },
            ...{ targetKind: "ship_anchor", mode: "slack", maxLengthM: 40 },
            anchor: { localX: at.x - X - 14, localY: at.y - Y - 6 },
          },
        ],
      },
    };
  },
  wake: (at) => ({
    state: {
      shipWakes: [
        { id: "wake", heading: 0.7, hull: "M", jumpedMicros: micros(), ...at },
      ],
    },
  }),
  buoys: () => ({ state: { practice: {} as never } }),
  drone: (at) => ({
    state: {
      salvageDrones: [
        {
          ...{ salvageId: "s", shipId: "x", mountId: "m", slot: 0 },
          ...{ fromX: at.x, fromY: at.y - 400, bayX: at.x, bayY: at.y - 400 },
          ...{ targetX: at.x, targetY: at.y, theme: "federation" },
          ...{ startMicros: micros(60_000), arriveMicros: micros(30_000) },
          ...{ departMicros: micros(-60_000), returnMicros: micros(-90_000) },
        },
      ],
    },
  }),
  missile: (at) => ({
    state: {
      missiles: [
        {
          ...{ id: "missile", payload: "blast", ...at, vx: 1, vy: 0.4 },
          ...{ launchedMicros: micros(4000), updatedMicros: micros() },
        },
      ],
    },
  }),
};

/** `planet:ice-r026` is any planet or moon of the catalogue. */
const kindOf = (name: string): Kind =>
  name.startsWith("planet:")
    ? body("planet", name.slice(7), 30, -81)
    : KINDS[name]!;

async function main() {
  const doc = prefabById(q.get("prefab") ?? "ind.m.mule-plan")!,
    own = prefabConstructionDocument(doc, defaultPrefabComponentCatalog());
  let scene: Scene,
    told: Partial<Told> = {},
    snapshot: RemoteShipSnapshot = {
      ...{ epoch: 1, shipMotion: [], shipDescription: [] },
    };
  const heard = new Set<() => void>();
  const state: SceneState = {
    ...{ heading: 0, x: X, y: Y, localX: 0, localY: 0 },
    ...{ interior: false, seated: true, grid: false, inspect: false },
    ...{ spaceRegion: spaceRegion(map), mountShipId: "own" },
  };
  const small = document.createElement("canvas"),
    ink = small.getContext("2d", { willReadFrequently: true })!;
  small.width = canvas.width >> 1;
  small.height = canvas.height >> 1;
  const sight = {
    kinds: Object.keys(KINDS),
    view: "flight" as "flight" | "helm",
    half: 200,
    /** Shows a kind so many metres from the ship, or nothing. */
    show(kind?: string, x = 0, y = 60) {
      told = kind ? kindOf(kind)({ x: X + x, y: Y + y }) : {};
      const ships = told.ships ?? [];
      snapshot = {
        epoch: 1,
        shipMotion: ships.map(({ id }) => ({ shipId: id })),
        shipDescription: ships.map(({ id, prefab }) => ({
          shipId: id,
          publishedExteriorAssetId: `prefab:${prefab}`,
          appearanceRevision: BigInt(prefabById(prefab)!.revision),
        })),
      } as RemoteShipSnapshot;
      for (const tell of heard) tell();
    },
    /** One picture, `stepMs` after the one before. */
    async frame(stepMs: number, type?: string) {
      ms += stepMs;
      world.update({ ...state, ...told.state });
      const run = waiting;
      waiting = [];
      for (const each of run) each(ms);
      const picture = type && canvas.toDataURL(type, 0.92);
      await new Promise((r) => setTimeout(r, 0));
      return picture;
    },
    /** The picture that was just drawn. Ask in the same task as the frame: later the canvas may be empty. */
    async look(stepMs: number) {
      ms += stepMs;
      world.update({ ...state, ...told.state });
      const run = waiting;
      waiting = [];
      for (const each of run) each(ms);
      ink.drawImage(canvas, 0, 0, small.width, small.height);
      const { data } = ink.getImageData(0, 0, small.width, small.height);
      await new Promise((r) => setTimeout(r, 0));
      return data;
    },
    /** Pictures until all has loaded: models come in real time. */
    async rest(seconds: number, realMs = 0) {
      const engine = scene.getEngine();
      engine.setHardwareScalingLevel(6);
      const until = (page.__real as Performance).now() + realMs;
      for (
        let i = 0;
        i < seconds * 12 || (page.__real as Performance).now() < until;
        i++
      ) {
        await sight.frame(83);
        if (realMs) await new Promise((r) => setTimeout(r, 25));
      }
      engine.setHardwareScalingLevel(1);
      for (let i = 0; i < 4; i++) await sight.frame(40);
    },
  };
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: {
      bodies: () => [STAR, ...(told.bodies ?? [])],
      gates: () => ({ gates: told.gates ?? [] }),
      docks: () => told.docks,
      lamps: () =>
        new Map(
          told.burns
            ? told.ships!.map(({ id }) => [
                id,
                { front: true, spot: true, heading: 0.4 },
              ])
            : [],
        ),
      ships: {
        exhaust: () =>
          new Map(
            told.burns
              ? told.ships!.map(({ id, prefab }) => [
                  id,
                  new Map(
                    prefabNozzleLayout(
                      prefabById(prefab)!,
                      defaultPrefabComponentCatalog(),
                    ).map((n) => [n.id, n.kind === "main" ? 1 : 0]),
                  ),
                ])
              : [],
          ),
        localShipId: () => "own",
        store: {
          getSnapshot: () => snapshot,
          subscribeTable: (_table: unknown, tell: () => void) => {
            heard.add(tell);
            return () => heard.delete(tell);
          },
          sampleShip: (id: string) => {
            const other = told.ships?.find((s) => s.id === id);
            return other && { ...other, heading: 0.7 };
          },
        } as never,
      },
    },
    construction: {
      instanceId: own.layout.id,
      documentJson: JSON.stringify(own),
      deckId: "deck-0",
    },
    onScene: (s) => (page.__scene = scene = s),
    onLoadError: (m) => (page.__error = m),
    blocksCameraInput: () => true,
    onFrameCamera: (camera) => {
      camera.alpha = Math.PI / 2;
      if (sight.view === "helm") {
        camera.target.set(0, -3, -60);
        Object.assign(camera, { radius: 44, beta: 1.44 });
        return;
      }
      camera.target.set(0, 0, 0);
      camera.radius = sight.half / Math.tan(camera.fov / 2);
      camera.beta = 0.015;
    },
  });
  Object.assign(page, {
    ...{ __sight: sight, __world: world },
    __shot: () => small.toDataURL("image/jpeg", 0.9),
  });
  world.update({ ...state });
  await scene!.whenReadyAsync();
  // From now on both clocks of the page stand still between two pictures.
  page.__real = { now: performance.now.bind(performance) };
  performance.now = () => ms;
  Date.now = () => START + ms;
  window.requestAnimationFrame = (run) => waiting.push(run);
  while (!waiting.length) await new Promise((r) => setTimeout(r, 10));
  page.__ready = true;
}
main().catch((error) => (page.__error = String(error?.stack ?? error)));
