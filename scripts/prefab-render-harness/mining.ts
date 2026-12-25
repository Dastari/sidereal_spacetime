/**
 * Review of mining in space with the real game renderer: every vein, the floating ore, the crate, and
 * a ship that cuts a rock down to nothing. No server; the rows are written here.
 *   ?prefab=ind.m.mule-plan&w=1280&h=720
 *   __mining.bodies = [...]; __mining.camera = {at: [x, y, height], radius, beta, alpha}
 *   __mining.course(t) sets one moment of the ship that mines; `__mining.plain` is the plain version.
 */
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { shipToWorld } from "@sidereal/sim/eva";
import { miningLasers, miningPiecePosition } from "@sidereal/sim/mining";
import {
  ROCK_RULES,
  bite,
  breakLines,
  cellsFor,
  driftApart,
  packCells,
  rockGrid,
  shareUnits,
} from "@sidereal/sim/rock-pieces";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";

const q = new URLSearchParams(location.search),
  canvas = document.getElementById("view") as HTMLCanvasElement,
  page = window as unknown as Record<string, unknown>;
canvas.width = Number(q.get("w")) || innerWidth;
canvas.height = Number(q.get("h")) || innerHeight;
canvas.style.width = `${canvas.width}px`;
canvas.style.height = `${canvas.height}px`;

type Body = NonNullable<SceneState["bodies"]>[number];
type Pile = NonNullable<SceneState["salvagePiles"]>[number];
export const reviewRock = (
  id: string,
  x: number,
  y: number,
  radius: number,
  appearance: string,
  seed = 1,
): Body => ({
  id,
  x,
  y,
  radius,
  appearance,
  seed,
  kind: "asteroid",
  vx: 0,
  vy: 0,
  heading: 0,
  omega: 0,
  height: 0,
});

interface Moment {
  rocks: { body: Body; amount: MinedRock }[];
  target?: string;
  piles: { x: number; y: number }[];
}
type MinedRock = NonNullable<SceneState["mining"]>["rocks"][number];
/** Every chunk of a rock until nothing is left of it, seen from a ship below it. */
function mined(whole: Body, units = 150): Moment[] {
  const from = { x: whole.x - 14, y: whole.y - 34 },
    grid = rockGrid(whole.seed, whole.radius),
    out: Moment[] = [],
    live = [
      {
        body: whole,
        ...{ left: units, total: units, cells: grid.solid.slice() },
        at: { x: whole.x, y: whole.y },
        was: { x: whole.x, y: whole.y },
      },
    ];
  const keep = (target?: string, pile?: { x: number; y: number }) =>
    out.push({
      target,
      piles: [...(out.at(-1)?.piles ?? []), ...(pile ? [pile] : [])].slice(-9),
      rocks: live.map(({ body, left, total, cells, at, was }) => ({
        body,
        amount: {
          ...{ id: body.id, left, total },
          form: {
            cellsLeft: packCells(cells),
            rockRadius: whole.radius,
            ...{ frameX: at.x, frameY: at.y, fromX: was.x, fromY: was.y },
          },
        },
      })),
    });
  keep(whole.id);
  while (live.length) {
    const far = ({ body }: (typeof live)[number]) =>
      Math.hypot(body.x - from.x, body.y - from.y) - body.radius;
    const rock = live[0]!,
      { body, cells, at } = rock,
      chunk = Math.min(5, rock.left),
      local = (p: { x: number; y: number }) => ({
        x: (p.x - at.x) / whole.radius,
        y: (p.y - at.y) / whole.radius,
      });
    const count = cells.reduce((sum, cell) => sum + cell, 0);
    rock.cells = cells.slice();
    bite(
      rock.cells,
      grid.n,
      local(from),
      local(body),
      cellsFor(count, rock, chunk),
    );
    rock.left -= chunk;
    if (
      body.radius >= ROCK_RULES.minRadiusM &&
      rock.left >= ROCK_RULES.minUnits &&
      rock.left <= rock.total * (1 - ROCK_RULES.breakAt)
    ) {
      const parts = breakLines(rock.cells, grid.n, {
          id: body.id,
          middle: local(body),
          size: body.radius / whole.radius,
          radiusM: body.radius,
        }),
        shares = shareUnits(
          rock.left,
          parts.map(({ length }) => length),
        );
      live.shift();
      driftApart(parts, grid.n, whole.radius).forEach((part, i) => {
        const now = { x: at.x + part.dx, y: at.y + part.dy },
          own = new Uint8Array(cells.length);
        for (const k of parts[i]!) own[k] = 1;
        live.push({
          body: {
            ...body,
            id: body.id === whole.id ? `${body.id}~0.${i}` : `${body.id}.${i}`,
            ...{ x: now.x + part.x, y: now.y + part.y, radius: part.radius },
          },
          ...{ left: shares[i]!, total: shares[i]!, cells: own },
          ...{ at: now, was: at },
        });
      });
      live.sort((a, b) => far(a) - far(b));
    } else if (!rock.left) live.shift();
    keep(live[0]?.body.id, miningPiecePosition(body, from, out.length));
  }
  return out;
}

async function main() {
  const doc = prefabById(q.get("prefab") ?? "ind.m.mule-plan")!,
    ship = prefabConstructionDocument(doc, defaultPrefabComponentCatalog()),
    lasers = miningLasers(doc);
  let scene: Scene, played: { key: string; moments: Moment[] } | undefined;
  const mining = {
    bodies: [] as Body[],
    piles: [] as Pile[],
    beams: [] as NonNullable<SceneState["mining"]>["beams"],
    rocks: [] as NonNullable<SceneState["mining"]>["rocks"],
    ship: { x: 0, y: 0, heading: 0 },
    plain: false,
    camera: { at: [0, 0, 0], radius: 60, beta: 0.5, alpha: -Math.PI / 2 },
    lasers,
    show() {
      const { x, y, heading } = mining.ship;
      Object.assign(state, {
        x,
        y,
        heading,
        reducedMotion: mining.plain,
        salvagePiles: mining.piles,
        mountShipId: "own",
        mining: { beams: mining.beams, rocks: mining.rocks },
      });
      world.update({ ...state });
    },
    /** `look`: the ore. From second 1.2 on a chunk is cut every `every` seconds, by the rules of the
     * server: the rock breaks into real pieces, and the laser goes on with the nearest one. */
    course(t: number, look = "crystal", radius = 11, seed = 1, every = 0.55) {
      const key = [look, radius, seed].join();
      if (key !== played?.key)
        played = {
          key,
          moments: mined(reviewRock("rock", 7, 36, radius, look, seed)),
        };
      const { moments } = played,
        n = Math.max(
          0,
          Math.min(moments.length - 1, Math.floor((t - 1.2) / every)),
        ),
        { rocks, target, piles } = moments[n]!,
        aim = rocks.find(({ body }) => body.id === target);
      mining.ship = {
        x: -9 + 3.2 * Math.min(1, t / 9),
        y: 2 + 2.4 * Math.sin(Math.min(1, t / 7) * 1.57),
        heading: -0.12 + 0.05 * Math.sin(t * 0.5),
      };
      mining.bodies = [
        ...rocks.map(({ body }) => body),
        reviewRock("a", -29, 35, 4.2, "iron", 5),
        reviewRock("b", 38, 19, 5, "copper", 3),
        reviewRock("d", -17, 58, 5.5, "none", 6),
      ];
      mining.rocks = rocks.map(({ amount }) => amount);
      mining.beams =
        aim && t >= 1.2
          ? lasers.map(({ mountId, at }) => {
              const [x, y] = shipToWorld(mining.ship, at);
              return {
                id: mountId,
                shipId: "own",
                mountId,
                rockId: aim.body.id,
                rock: { x: aim.body.x, y: aim.body.y },
                from: { x, y },
              };
            })
          : [];
      mining.piles = piles.map((at, i) => ({
        id: `piece-${i}`,
        ...at,
        theme: look,
        debris: "hull:2",
        find: "ore" as const,
      }));
      mining.show();
    },
  };
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: { bodies: () => mining.bodies },
    construction: {
      instanceId: ship.layout.id,
      documentJson: JSON.stringify(ship),
      deckId: "deck-0",
    },
    onScene: (s) => {
      page.__scene = scene = s;
    },
    onLoadError: (m) => (page.__error = m),
    blocksCameraInput: () => true,
    onFrameCamera: (camera) => {
      const { at, radius, beta, alpha } = mining.camera,
        { x, y } = mining.ship;
      camera.target.set(at[0]! - x, at[2]!, y - at[1]!);
      Object.assign(camera, { radius, beta, alpha });
    },
  });
  const state: SceneState = {
    heading: 0,
    x: 0,
    y: 0,
    localX: 0,
    localY: 0,
    interior: false,
    seated: true,
    grid: false,
    inspect: false,
  };
  page.__mining = mining;
  mining.show();
  await scene!.whenReadyAsync();
  page.__ready = true;
}
main().catch((error) => (page.__error = String(error?.stack ?? error)));
