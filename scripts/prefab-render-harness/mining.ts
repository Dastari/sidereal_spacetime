/**
 * Review of mining in space with the real game renderer: every vein, the floating ore, the crate, and
 * a ship that cuts a rock down to nothing. No server; the rows are written here.
 *   ?prefab=ind.m.mule-plan&w=1280&h=720
 *   __mining.bodies = [...]; __mining.camera = {at: [x, y, height], radius, beta, alpha}
 *   __mining.others = [{id, prefab, x, y, heading}] are ships of others; `&berth=NAME` puts Keystone at 0, 0 and
 *   __mining.facing(metres) gives the place of a ship that looks at that berth from there.
 *   __mining.course(t) sets one moment of the ship that mines; `__mining.plain` is the plain version.
 */
import {
  createWorld,
  type SceneState,
  type ShipLampState,
} from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shipToWorld } from "@sidereal/sim/eva";
import { berthFrame } from "@sidereal/sim/station-docking";
import { miningLasers, miningPiecePosition } from "@sidereal/sim/mining";
import {
  ROCK_RULES,
  bite,
  breakLines,
  cellsFor,
  driftApart,
  packCells,
  unpackCells,
  rockGrid,
  shareUnits,
} from "@sidereal/sim/rock-pieces";
import { groups, partCircle } from "@sidereal/sim/rock-pieces";
import { CARVING, nextCell, rockInside } from "@sidereal/sim/rock-carving";
import { toldOre } from "@sidereal/sim/rock-sight";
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

/** Every cell of a way that a laser clears through a massive rock, from `from` past `aim`, and what comes
 * loose. The laser follows `behind` metres after the head of its tunnel, as a player flies in. */
function carved(
  whole: Body,
  minerals: string,
  ways: readonly {
    from: { x: number; y: number };
    aim: { x: number; y: number };
    cells: number;
    halfWay?: number;
  }[],
) {
  const { grid, vein } = rockInside(
      whole.seed,
      whole.radius,
      minerals.split(","),
    ),
    R = whole.radius,
    left = grid.solid.slice(),
    loose: MinedRock[] = [],
    looseBodies: Body[] = [],
    out: {
      ship: { x: number; y: number; heading: number };
      at?: { x: number; y: number };
      cellsLeft: string;
      bodies: Body[];
      rocks: MinedRock[];
    }[] = [];
  const form = (cells: Uint8Array, frame: { x: number; y: number }) => ({
    ...{ cellsLeft: packCells(cells), rockRadius: R, minerals },
    ...toldOre(vein, grid, cells),
    ...{ frameX: frame.x, frameY: frame.y, fromX: whole.x, fromY: whole.y },
  });
  for (const { from, aim, cells, halfWay = 12.5 } of ways) {
    const dx = aim.x - from.x,
      dy = aim.y - from.y,
      far = Math.hypot(dx, dy),
      heading = Math.atan2(-dx, dy);
    let gone = 0;
    for (let i = 0; i < cells; i++) {
      const ship = {
          x: from.x + (dx / far) * gone,
          y: from.y + (dy / far) * gone,
          heading,
        },
        k = nextCell(
          left,
          grid.n,
          { x: (ship.x - whole.x) / R, y: (ship.y - whole.y) / R },
          {
            x: (ship.x + dx - whole.x) / R,
            y: (ship.y + dy - whole.y) / R,
          },
          halfWay / R,
          4,
        );
      if (k < 0) break;
      const at = {
        x: whole.x + ((((k % grid.n) + 0.5) * 2) / grid.n - 1) * R,
        y: whole.y + (((Math.floor(k / grid.n) + 0.5) * 2) / grid.n - 1) * R,
      };
      const ahead = ((at.x - from.x) * dx + (at.y - from.y) * dy) / far - 24;
      gone += Math.max(0, Math.min(0.7, ahead - gone));
      out.push({
        ...{ ship, at, cellsLeft: packCells(left) },
        ...{ bodies: [...looseBodies], rocks: [...loose] },
      });
      left[k] = 0;
      const [main, ...others] = groups(left, grid.n);
      for (const cells of others) {
        for (const c of cells) left[c] = 0;
        if (cells.length < CARVING.crumbCells) continue;
        const part = partCircle(cells, grid.n, R),
          rest = partCircle(main!, grid.n, R),
          away = Math.hypot(part.x - rest.x, part.y - rest.y) || 1,
          step = Math.min(9, 4 + part.radius * 0.3) / away,
          frame = {
            x: whole.x + (part.x - rest.x) * step,
            y: whole.y + (part.y - rest.y) * step,
          },
          own = new Uint8Array(left.length),
          id = `${whole.id}~${out.length}.0`;
        for (const c of cells) own[c] = 1;
        looseBodies.push({
          ...whole,
          ...{ id, radius: part.radius },
          ...{ x: frame.x + part.x, y: frame.y + part.y },
        });
        loose.push({ id, left: 100, total: 100, form: form(own, frame) });
      }
    }
  }
  return out.map((moment) => ({
    ...moment,
    bodies: [whole, ...moment.bodies],
    rocks: [
      {
        ...{ id: whole.id, left: 100, total: 100 },
        form: {
          ...form(unpackCells(moment.cellsLeft, grid), whole),
        },
      },
      ...moment.rocks,
    ],
  }));
}

async function main() {
  const plan = prefabById(q.get("prefab") ?? "ind.m.mule-plan")!,
    // `fit`: parts put on that plan, `[{"id":"lamp","component":"front-light.sm",...}]`.
    doc = {
      ...plan,
      mounts: [...plan.mounts, ...JSON.parse(q.get("fit") ?? "[]")],
    } as typeof plan,
    ship = prefabConstructionDocument(doc, defaultPrefabComponentCatalog()),
    lasers = miningLasers(doc),
    dock = KEYSTONE_PLAN.berths.find(({ id }) => id === q.get("berth")),
    berth = dock && berthFrame(KEYSTONE_PLAN, dock);
  /** Whoever wants to know of other ships. */
  const listeners = new Set<() => void>();
  let scene: Scene, played: { key: string; moments: Moment[] } | undefined;
  const mining = {
    bodies: [] as Body[],
    piles: [] as Pile[],
    beams: [] as NonNullable<SceneState["mining"]>["beams"],
    rocks: [] as NonNullable<SceneState["mining"]>["rocks"],
    ship: { x: 0, y: 0, heading: 0 },
    others: [] as {
      id: string;
      prefab: string;
      x: number;
      y: number;
      heading: number;
    }[],
    facing(metres: number) {
      const {
        at,
        out: [nx, ny],
      } = berth!;
      return {
        x: at[0] + nx * metres,
        y: at[1] + ny * metres,
        heading: Math.atan2(nx, -ny),
      };
    },
    /** Lamps by ship, `own` for the ship on the page: `{front, spot, heading}`. */
    lamps: new Map<string, ShipLampState>(),
    /** Fog as the game has it: a field round the ship. */
    region: undefined as SceneState["spaceRegion"],
    vista: undefined as string | undefined,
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
        spaceRegion: mining.region,
        vistaId: mining.vista,
        mining: { beams: mining.beams, rocks: mining.rocks },
        stations: berth && [
          {
            ...{ id: "keystone", planId: KEYSTONE_PLAN.id },
            ...{ planRevision: KEYSTONE_PLAN.revision },
            ...{ factionId: "federation", x: 0, y: 0, heading: 0 },
          },
        ],
      });
      world.update({ ...state });
      for (const listener of listeners) listener();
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
  let quarry: ReturnType<typeof carved> = [];
  Object.assign(mining, {
    /** Sets up a massive rock; answers how many cells its ways take. */
    plan(...all: Parameters<typeof carved>) {
      quarry = carved(...all);
      return quarry.length;
    },
    /** The moment before cell `i` is through; the laser is on it. */
    carve(i: number, on = true) {
      const { ship, at, bodies, rocks } =
        quarry[Math.max(0, Math.min(quarry.length - 1, i))]!;
      mining.ship = ship;
      mining.bodies = bodies;
      mining.rocks = rocks;
      mining.piles = [];
      mining.beams =
        on && at
          ? lasers.map(({ mountId, at: seat }) => {
              const [x, y] = shipToWorld(ship, seat);
              return {
                ...{ id: mountId, shipId: "own", mountId },
                ...{ rockId: bodies[0]!.id, rock: at, from: { x, y } },
              };
            })
          : [];
      mining.show();
    },
    rock: reviewRock,
  });
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: {
      bodies: () => mining.bodies,
      lamps: () => mining.lamps,
      ships: {
        localShipId: () => "own",
        store: {
          getSnapshot: () => ({
            epoch: 1,
            shipMotion: mining.others.map(({ id }) => ({ shipId: id })),
            shipDescription: mining.others.map(({ id, prefab }) => ({
              shipId: id,
              publishedExteriorAssetId: `prefab:${prefab}`,
              appearanceRevision: BigInt(prefabById(prefab)!.revision),
            })),
          }),
          subscribeTable: (_table, listener) => {
            listeners.add(listener);
            return () => void listeners.delete(listener);
          },
          sampleShip: (id) => mining.others.find((o) => o.id === id),
        },
      },
    },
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
  // The cursor of the pilot, in pixels of the picture.
  page.__mining = Object.assign(mining, { cursor: world.setAimPointer });
  mining.show();
  await scene!.whenReadyAsync();
  page.__ready = true;
}
main().catch((error) => (page.__error = String(error?.stack ?? error)));
