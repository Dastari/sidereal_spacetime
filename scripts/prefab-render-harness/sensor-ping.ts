/**
 * Review of a sensor ping in the real game renderer: the front, the holograms of what it meets and the light in
 * the fog. No server: a station, two ships, a wreck, a crate and the rocks of a field lie round the own ship.
 * Driven by sensor-ping-capture.mjs. Both clocks of the page go on only when `__ping.at` says so.
 *   ?w=960&h=540&graphics=high&ships=PREFAB,PREFAB,PREFAB
 */
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { DARK_FIELD, DARK_FIELD_AREA } from "@sidereal/content/mapped-fields";
import { ambienceLook, AMBIENCE_LOOKS } from "@sidereal/content/ambience";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import home from "../../packages/content/src/systems/home.json";
import { fieldRocksInCell } from "@sidereal/sim/asteroid-fields";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { spaceRegion } from "@sidereal/sim/space-background";
import { asteroidMineral } from "../../packages/render/src/environment/asteroid-voxel";
import type { JumpGateState } from "../../packages/render/src/jump-gate";
import type { RemoteShipSnapshot } from "../../packages/render/src/prefab-ship/remote-exteriors";

const q = new URLSearchParams(location.search),
  canvas = document.getElementById("view") as HTMLCanvasElement,
  page = window as unknown as Record<string, unknown>;
canvas.width = Number(q.get("w")) || 960;
canvas.height = Number(q.get("h")) || 540;
canvas.style.width = `${canvas.width}px`;
canvas.style.height = `${canvas.height}px`;

const START = 1_800_000_000_000,
  X = 599_880 + DARK_FIELD.x + 1500,
  Y = 554_185 + DARK_FIELD.y - 200,
  RANGE = Number(q.get("range")) || 4500,
  SPEED = RANGE / 2.25,
  asked = (q.get("ships") ?? "").split(",");
const map = home as unknown as SystemMapDocument;
type Body = NonNullable<SceneState["bodies"]>[number];

/** The rocks round the ship. Near the station there are none. */
function rocksNear(keep: (dx: number, dy: number) => boolean): Body[] {
  const field = { ...DARK_FIELD, x: X - 1500, y: Y + 200 },
    out: Body[] = [];
  for (let cx = Math.floor(X / 400) - 2; cx <= Math.floor(X / 400) + 2; cx++)
    for (let cy = Math.floor(Y / 400) - 2; cy <= Math.floor(Y / 400) + 2; cy++)
      for (const rock of fieldRocksInCell(field, undefined, cx, cy, {
        systemId: map.id,
      }))
        if (keep(rock.x - X, rock.y - Y))
          out.push({
            ...{ id: rock.id, x: rock.x, y: rock.y, height: rock.height },
            ...{ radius: rock.radius, seed: rock.seed, kind: "asteroid" },
            appearance: asteroidMineral(
              rock.veins[0]?.materialId.replace("water-", ""),
            ),
            ...{ vx: 0, vy: 0, heading: 0, omega: 0 },
          });
  return out;
}

let ms = 1_000_000,
  waiting: FrameRequestCallback[] = [];
async function main() {
  const doc = prefabById(q.get("prefab") ?? "ind.m.mule-plan")!,
    ship = prefabConstructionDocument(doc, defaultPrefabComponentCatalog()),
    ordinary = spaceRegion(map),
    regions = new Map(
      AMBIENCE_LOOKS.map(({ id }) => id).map((look) => [
        look,
        spaceRegion({
          ...map,
          zones: [
            ...(map.zones ?? []),
            {
              ...{ ...DARK_FIELD_AREA, x: X - 1500, y: Y + 200 },
              ambience: { look },
              backgroundId: ambienceLook(look)!.backgroundId,
            },
          ],
        }),
      ]),
    ),
    others = [
      { id: "trader", prefab: "fed.s.wren-plan", x: 70, y: 62, heading: 2.4 },
      { id: "raider", prefab: "ind.m.mule-plan", x: -128, y: 96, heading: -2 },
      { id: "far", prefab: "ind.m.mule-plan", x: 210, y: -120, heading: 1 },
    ].map((s, i) => ({ ...s, prefab: asked[i] || s.prefab })),
    snapshot: RemoteShipSnapshot = {
      epoch: 1,
      shipMotion: others.map(({ id }) => ({ shipId: id })),
      shipDescription: others.map(({ id, prefab }) => ({
        shipId: id,
        publishedExteriorAssetId: `prefab:${prefab}`,
        appearanceRevision: BigInt(prefabById(prefab)!.revision),
      })),
    };
  let scene: Scene,
    rocks: Body[] = [],
    gates: readonly JumpGateState[] = [];
  const state: SceneState = {
    ...{ heading: 0.35, x: X, y: Y, localX: 0, localY: 0 },
    ...{ interior: false, seated: true, grid: false, inspect: false },
    ...{ spaceRegion: ordinary, mountShipId: "own" },
    hostileShips: new Set(["raider"]),
    salvagePiles: [
      { id: "w1", x: X + 34, y: Y - 40, theme: "industrial", debris: "" },
      { id: "w2", x: X - 60, y: Y - 34, theme: "federation", debris: "" },
      {
        ...{ id: "c1", x: X - 32, y: Y + 40, theme: "industrial", debris: "" },
        find: "crate",
      },
    ],
  };
  const review = {
    view: "flight" as "flight" | "deck" | "helm" | "inside",
    half: 130,
    /** Seconds since the ping, below 0 before it. */
    pingS: -1,
    calm: false,
    /** The own ship flies on: metres a second ahead, and radians a second. */
    speedMs: 0,
    turn: 0,
    /** Ship id -> what a fight left on it, as the server writes it (`ship-wounds.ts`). */
    wounds: {} as Record<string, string>,
    /** Somebody else sent it. */
    by: "own",
    place(look: string) {
      const station = look === "clear",
        gate = look === "gate";
      state.x = X;
      state.y = Y;
      state.heading = 0.35;
      state.spaceRegion = regions.get(look) ?? ordinary;
      state.stations = station
        ? [
            {
              ...{ id: "station", planId: KEYSTONE_PLAN.id },
              planRevision: KEYSTONE_PLAN.revision,
              ...{ factionId: "federation", x: X + 60, y: Y + 235, heading: 0 },
            },
          ]
        : [];
      rocks = rocksNear(
        (x, y) =>
          Math.hypot(x, y) < 900 && !((station || gate) && y > 60 && x > -160),
      );
      gates = gate
        ? [
            {
              ...{ id: "gate", look: "ring", factionId: "federation" },
              ...{ x: X + 20, y: Y + 190, heading: 0.2, shipId: "" },
              ...{ phase: "idle", elapsed: 0, length: 1 },
              ...{ busy: false, arriving: 0 },
            },
          ]
        : [];
    },
    /** How long the work for each picture took, ms of the real clock: a warm-up step must not stand out. */
    took: [] as number[],
    /** Goes on until a strike beside the ship is so old. False: no lightning here. */
    async toStrike(ageS: number) {
      for (let i = 0; i < 1500; i++) {
        const strike = world.area?.strike;
        if (strike?.near && strike.age >= ageS && strike.age < ageS + 0.2)
          return true;
        await review.frame(strike?.near && strike.age < ageS ? 16 : 50);
      }
      return false;
    },
    /** One picture, `stepMs` after the one before. */
    async frame(stepMs: number, type?: string) {
      const real = page.__real as Performance,
        began = real.now();
      ms += stepMs;
      const by = stepMs / 1000;
      state.heading = (state.heading ?? 0) + review.turn * by;
      state.x -= Math.sin(state.heading) * review.speedMs * by;
      state.y += Math.cos(state.heading) * review.speedMs * by;
      state.reducedFlash = review.calm;
      state.interior = review.view === "inside";
      state.sensorPings =
        review.pingS < 0
          ? []
          : [
              {
                ...{ id: "p", shipId: review.by, holdSeconds: 3.75 },
                x: X + (review.by === "own" ? 0 : -128),
                y: Y + (review.by === "own" ? 0 : 96),
                startMs: START + ms - review.pingS * 1000,
                ...{ rangeM: RANGE, speedMs: SPEED },
              },
            ];
      world.update({ ...state });
      const run = waiting;
      waiting = [];
      for (const each of run) each(ms);
      review.took.push(real.now() - began);
      // Later the canvas may be empty again.
      const picture = type && canvas.toDataURL(type, 0.93);
      await new Promise((r) => setTimeout(r, 0));
      return picture;
    },
    facts() {
      const engine = scene.getEngine();
      return {
        rocks: rocks.length,
        draws: (engine as { _drawCalls?: { current: number } })._drawCalls
          ?.current,
        targets: scene.customRenderTargets.map((t) => [
          t.name,
          t.renderList?.length,
        ]),
        fog: world.area?.ambience.fog.density,
      };
    },
  };
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: {
      bodies: () => rocks,
      gates: () => ({ gates }),
      ships: {
        wounds: () => new Map(Object.entries(review.wounds)),
        localShipId: () => "own",
        store: {
          getSnapshot: () => snapshot,
          subscribeTable: () => () => {},
          sampleShip: (id) => {
            const other = others.find((s) => s.id === id);
            return other && { ...other, x: X + other.x, y: Y + other.y };
          },
        },
      },
    },
    construction: {
      instanceId: ship.layout.id,
      documentJson: JSON.stringify(ship),
      deckId: "deck-0",
    },
    onScene: (s) => (page.__scene = scene = s),
    onLoadError: (m) => (page.__error = m),
    blocksCameraInput: () => true,
    onFrameCamera: (camera) => {
      const { heading } = state,
        ahead = { x: -Math.sin(heading), z: -Math.cos(heading) };
      camera.alpha = Math.atan2(-ahead.z, -ahead.x);
      if (review.view === "helm") {
        camera.target.set(ahead.x * 60, -3, ahead.z * 60);
        Object.assign(camera, { radius: 44, beta: 1.44 });
        return;
      }
      camera.target.set(0, 0, 0);
      camera.radius = review.half / Math.tan(camera.fov / 2);
      camera.beta = review.view === "deck" ? 0.6 : 0.015;
    },
  });
  Object.assign(page, { __ping: review, __world: world });
  review.place("clear");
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
