import { setRockRim } from "../ship-lamps/shadow-outlines";
import { appearFades } from "../appear-fade";
import type { createRockFades } from "../environment/rock-fades";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { CARVING, isMassive } from "@sidereal/sim/rock-carving";
import {
  ROCK_RULES,
  bareStone,
  breakLines,
  cellAt,
  cellOnLine,
  partCircle,
  rockGrid,
  unpackCells,
  type RockGrid,
} from "@sidereal/sim/rock-pieces";
import { rockHash, type AsteroidMineral } from "@sidereal/sim/rock-shape";
import { oreInCuts, unpackOre } from "@sidereal/sim/rock-sight";
import {
  createCarvedPicture,
  type CarvedPicture,
  type CarvedState,
} from "./look/carved";
import { cornersOf } from "./look/job";
import { COOLING_S, rockLookOf, rockMesh } from "./look/material";
import { madeFor, mineralOf, rockModel, stepFor, veinOf } from "./look/models";
import { rockBuilderOf } from "./look/rock-builder";

/** A rock that has lost ore: how much is left of how much. */
export interface MinedRock {
  id: string;
  left: number;
  total: number;
  /** Which cells are left, once a laser has been on it or it broke off from a larger rock. */
  form?: RockForm;
}
export interface RockForm {
  cellsLeft: string;
  /** The rock whose grid it is: its radius, where its middle is for what is left, and where that was
   * before this piece broke off. World metres. */
  rockRadius: number;
  frameX: number;
  frameY: number;
  fromX: number;
  fromY: number;
  /** For a rock that is carved and for its pieces: what its ores look like, "" for those that nobody has
   * seen, where the first comes up to the skin, and what lies in and round the cuts (`rock-sight.ts`). */
  minerals?: string;
  skin?: string;
  ore?: string;
}
export interface RockBody {
  id: string;
  kind: string;
  x: number;
  y: number;
  height: number;
  radius: number;
  seed: number;
  heading: number;
  appearance?: string;
}
type Spot = { x: number; y: number };
/** Rocks farther than this, and all but the nearest few, are drawn whole. */
const NEAR_M = 500;
const MOST = 64;
/** A large rock is prepared for a cut when the ship is so near to it. */
const PREPARE_M = 60;
/** The last bit of a rock falls to dust in this time, in so many pieces at most. */
const DUST_S = 4;
const CRUMBS = 6;
/** Heat of a cut is gone, and a fresh piece is at its place, after so long. */
const COLD_S = 7;
const DRIFT_S = 8;
/** What part of the ore has gone when a rock begins to crack that is too small to break. */
const CRACK = 0.38;
/** A rock that broke stays in the picture until its pieces are made, but never longer. */
const HOLD_S = 1.5;
/** The high part of a large rock opens so far round the ship, from so near on, at so many metres a second. */
const OPEN_M = 46;
const OPEN_FROM_M = 25;
const OPEN_SPEED = 60;
const NEVER = -99;

interface Worked {
  body: RockBody;
  mineral: AsteroidMineral;
  left: number;
  total: number;
  form: RockForm;
  grid: RockGrid;
  cells: Uint8Array;
  /** Per cell the number of its ore, -1 for bare rock. Not for one that is carved: there the server tells
   * what was cut free. */
  vein?: Int8Array;
  /** Ships fly into it: a low part and a high one that opens. */
  layered: boolean;
  /** Per cell the second when it was cut. */
  cutAt: Float32Array;
  hotUntil: number;
  /** Middle of the last cut, in metres from the middle of the body. */
  last?: Spot;
  /** Seconds: the last moment a beam was on it, when it last lost a piece, and when it broke off. */
  lit: number;
  cutTime: number;
  born: number;
  /** It replaces a visible parent even when reduced motion disables drift. */
  broke: boolean;
  /** The rock that it broke off from is still in the picture. */
  waitsFor?: string;
  /** 0 to 1: how far it is to the break, as it is drawn, and the part of each cell. */
  crack: number;
  parts?: Uint8Array;
  root: TransformNode;
  picture: CarvedPicture;
  step: number;
  /** The same finer or coarser, until it is made. */
  next?: { picture: CarvedPicture; step: number };
  previous?: { picture: CarvedPicture; step: number };
  /** It is gone from the world: since when, and what is still shown. */
  gone?: number;
  /** Direct children reported by the body view. Their cut surfaces can arrive later. */
  split?: string[];
  crumbs?: {
    at: number;
    pieces: { node: TransformNode; x: number; y: number; spin: number }[];
    push: Spot;
  };
  /** Takes back the order for its crumbs. */
  stop?: () => void;
}
/** The rock that a piece broke off from. */
const parentOf = (id: string) => id.replace(/(~\d+)?\.\d+$/, "");
const isPiece = (id: string) => parentOf(id) !== id;
const wholeForm = ({ x, y, radius }: RockBody): RockForm => ({
  cellsLeft: "",
  rockRadius: radius,
  ...{ frameX: x, frameY: y, fromX: x, fromY: y },
});
/** A rock that is carved, not broken. The small pieces of one break like any other. */
const isCarved = (body: RockBody, form: RockForm) =>
  isMassive(form.rockRadius) && body.radius > CARVING.pieceRadiusM;
/** Middle of the body in the frame of the rock whose grid it has, whose radius is 1. */
const middleOf = ({ body, form }: Pick<Worked, "body" | "form">) => ({
  x: (body.x - form.frameX) / form.rockRadius,
  y: (body.y - form.frameY) / form.rockRadius,
});
/** Between the world and the frame of a rock, whose radius is 1. */
function inFrame({ body, form }: Worked, at: Spot): Spot {
  const c = Math.cos(body.heading),
    s = Math.sin(body.heading),
    [dx, dy] = [at.x - body.x, at.y - body.y],
    middle = middleOf({ body, form });
  return {
    x: middle.x + (dx * c + dy * s) / form.rockRadius,
    y: middle.y + (dy * c - dx * s) / form.rockRadius,
  };
}

/** From the frame of a rock into the world. */
export function outOf({ x, y, heading }: RockBody, lx: number, ly: number) {
  const c = Math.cos(heading),
    s = Math.sin(heading);
  return { x: x + lx * c - ly * s, y: y + lx * s + ly * c };
}
/** The cells that are `gone`, and those of them that were `hit`: the others left with a part that came
 * loose, which is a rock of its own on the same grid. */
export function cutCells(
  before: Uint8Array,
  now: Uint8Array,
  grid: RockGrid,
  loose: readonly string[],
) {
  const gone: number[] = [];
  now.forEach((there, k) => {
    if (!there && before[k]) gone.push(k);
  });
  const parts = gone.length ? loose.map((p) => unpackCells(p, grid)) : [];
  return { gone, hit: gone.filter((k) => !parts.some((part) => part[k])) };
}
/** The crumbs that the last bit of a rock falls into: per cell the number of its own, from 1 on. */
export function crumbsOf(
  cells: Uint8Array,
  n: number,
  seed: number,
  middle: Spot,
  /** Radius of the bit. */
  size: number,
) {
  const hearts = Array.from({ length: CRUMBS }, (_, i) => {
      const a =
          ((i + 0.6 * rockHash(seed, i, 71)) * 2 * Math.PI) / (CRUMBS - 1),
        far = i ? size * (0.45 + 0.25 * rockHash(seed, i, 72)) : 0;
      return {
        x: middle.x + Math.cos(a) * far,
        y: middle.y + Math.sin(a) * far,
      };
    }),
    of = new Uint8Array(cells.length),
    names = new Map<number, number>();
  cells.forEach((there, k) => {
    if (!there) return;
    const { x, y } = cellAt(k, n);
    let best = 0,
      least = Infinity;
    hearts.forEach((heart, i) => {
      const apart = Math.hypot(x - heart.x, y - heart.y);
      if (apart < least) [least, best] = [apart, i];
    });
    let name = names.get(best);
    if (!name) names.set(best, (name = names.size + 1));
    of[k] = name;
  });
  return of;
}
/** Cells at a line between two parts that was not there before, or is there no more. */
function movedLines(
  before: Uint8Array | undefined,
  now: Uint8Array | undefined,
  n: number,
) {
  const moved: number[] = [],
    line = (parts: Uint8Array | undefined, k: number, to: number) =>
      !!parts?.[k] && !!parts[to] && parts[k] !== parts[to];
  for (let k = 0; k < n * n; k++)
    for (const to of [(k + 1) % n ? k + 1 : k, k + n < n * n ? k + n : k])
      if (line(before, k, to) !== line(now, k, to)) moved.push(k);
  return moved;
}

/** Rocks under a mining beam, and all that are cut. While one is here, the environment does not draw it. */
export function createWorkedRocks(
  scene: Scene,
  changed: () => void,
  fades?: ReturnType<typeof createRockFades>,
) {
  // A split may dispose its parent before the corresponding salvage rows arrive.
  // Keep only recent cut locations, never the pictures or their cell grids.
  const breaks: { at: number; body: RockBody; cut: Spot }[] = [];
  const retiring = new Map<string, Worked>();
  const worked = new Map<string, Worked>(),
    look = () => rockLookOf(scene);
  let time = 0,
    pixelsPerM = 13,
    opened = 0,
    beamsOn: ReadonlyMap<string, unknown> = new Map(),
    eye: Spot = { x: 0, y: 0 };
  const apart = ({ x, y }: Spot) => Math.hypot(x - eye.x, y - eye.y),
    pictures = ({ picture, next }: Worked) =>
      next ? [picture, next.picture] : [picture];
  function stateOf(rock: Worked, now: number): CarvedState {
    const { cells, cutAt, crack, parts, body, form } = rock,
      hot = rock.hotUntil > now;
    return {
      left: cells,
      told: toldOf(rock),
      ores: modelOf(rock, 1).ores,
      ...(hot && {
        heat: Float32Array.from(cutAt, (at) =>
          at > NEVER ? Math.exp(-Math.max(0, now - at) / COOLING_S) : 0,
        ),
      }),
      // A part that came loose from a large rock is no tower as high as that.
      ...(isPiece(body.id) &&
        isMassive(form.rockRadius) && { pieceM: body.radius }),
      ...(crack && parts && { cracks: { parts, far: crack } }),
    };
  }
  /** In the metres for which the picture is made. */
  const sizeOf = ({ form }: Worked) =>
    form.rockRadius / madeFor(form.rockRadius);
  function modelOf({ body, form, mineral }: Worked, step: number) {
    const { minerals, skin } = form;
    return rockModel(
      {
        ...{ seed: body.seed, radius: form.rockRadius, appearance: mineral },
        ...(minerals && { minerals }),
        skin,
      },
      step,
    );
  }
  const toldOf = ({ vein, form, grid, cells }: Worked) =>
    vein
      ? oreInCuts(vein, grid.solid, cells, grid.n)
      : unpackOre(form.ore, grid.n);
  function pictureOf(rock: Worked, step: number) {
    const { body, form } = rock,
      picture = createCarvedPicture(
        scene,
        modelOf(rock, step),
        rock.layered,
        (now) => stateOf(rock, now),
        // Before all that is not cut; first what a beam is on, and pieces that one waits for.
        () =>
          (beamsOn.has(body.id) || rock.waitsFor
            ? -2e6
            : picture.ready
              ? -1.5e6
              : -1e6) + apart(rock.body),
        changed,
      );
    const middle = middleOf(rock);
    picture.root.parent = rock.root;
    picture.root.scaling.setAll(sizeOf(rock));
    picture.root.position.set(
      -middle.x * form.rockRadius,
      0,
      middle.y * form.rockRadius,
    );
    return picture;
  }
  const stepOf = ({ body, form }: Worked, now?: number) => {
    // For a piece by its own size, not by that of the rock it came from.
    const own = isPiece(body.id) ? body.radius : madeFor(form.rockRadius);
    return stepFor(own, body.radius * pixelsPerM, now);
  };
  function measure(rock: Worked, amount: MinedRock | undefined) {
    const { cells, grid, body, form } = rock,
      { left, total } =
        !amount || amount.total
          ? { left: amount?.left ?? 1, total: Math.max(1, amount?.total ?? 1) }
          : // Stone without ore cracks by what is chipped off.
            bareStone(cells, grid, body.radius, form.rockRadius);
    rock.left = left;
    rock.total = total;
  }
  function add(
    body: RockBody,
    form: RockForm,
    amount: MinedRock | undefined,
    broke: boolean,
    waitsFor: string | undefined,
    still: boolean,
  ) {
    const grid = rockGrid(body.seed, form.rockRadius),
      mineral = mineralOf(body.appearance),
      cells = unpackCells(form.cellsLeft, grid),
      rock: Worked = {
        ...{ body, form, grid, mineral, cells },
        ...{ left: 1, total: 1, crack: 0 },
        ...(!isMassive(form.rockRadius) && {
          vein: veinOf(body.seed, form.rockRadius, mineral),
        }),
        layered: isMassive(form.rockRadius) && !isPiece(body.id),
        cutAt: new Float32Array(cells.length).fill(NEVER),
        ...{ hotUntil: NEVER, lit: NEVER, cutTime: NEVER },
        born: broke && !still ? time : NEVER,
        broke,
        waitsFor,
        root: new TransformNode("worked-rock", scene),
        ...{ step: 0, picture: undefined as never },
      };
    if (rock.born > NEVER) {
      // The sides of a fresh piece glow.
      rock.cutAt.forEach((_, k) => {
        if (grid.solid[k] && !cells[k]) rock.cutAt[k] = time;
      });
      rock.hotUntil = time + COLD_S;
    }
    measure(rock, amount);
    const { crack, parts } = cracks(rock);
    if (parts) Object.assign(rock, { crack, parts });
    rock.step = stepOf(rock);
    rock.picture = pictureOf(rock, rock.step);
    setRockRim(
      rock.root,
      cells,
      form.rockRadius,
      body.x - form.frameX,
      body.y - form.frameY,
    );
    worked.set(body.id, rock);
    return rock;
  }
  /** How far it is to the break, 0 to 1, and where the lines will run. */
  function cracks(rock: Worked): { crack: number; parts?: Uint8Array } {
    const { body, form, grid, cells, total } = rock,
      gone = 1 - rock.left / total;
    if (isCarved(body, form)) return { crack: 0 };
    const breaks = body.radius >= ROCK_RULES.minRadiusM,
      [from, to] = breaks
        ? [ROCK_RULES.crackAt, ROCK_RULES.breakAt]
        : [CRACK, 1],
      crack = Math.max(
        0,
        Math.min(1, Math.round(((gone - from) / (to - from)) * 8) / 8),
      ),
      middle = middleOf(rock),
      size = body.radius / form.rockRadius;
    if (!crack) return { crack };
    if (!breaks)
      return { crack, parts: crumbsOf(cells, grid.n, body.seed, middle, size) };
    const lines = breakLines(cells, grid.n, {
      ...{ id: body.id, middle, size, radiusM: body.radius },
    });
    if (lines.length < 2) return { crack: 0 };
    const parts = new Uint8Array(cells.length);
    lines.forEach((each, i) => each.forEach((k) => (parts[k] = i + 1)));
    return { crack, parts };
  }
  function drop(rock: Worked) {
    fades?.forgetCut(rock.body.id, rock.root);
    retiring.delete(rock.body.id);
    rock.previous?.picture.dispose();
    rock.stop?.();
    for (const picture of pictures(rock)) picture.dispose();
    for (const { node } of rock.crumbs?.pieces ?? []) node.dispose();
    rock.root.dispose();
    if (worked.get(rock.body.id) === rock) worked.delete(rock.body.id);
    changed();
  }
  /** The last bit of a rock was cut: it flies apart as soon as its crumbs are made. */
  function shatter(rock: Worked, push: Spot, broke: () => void) {
    const { body, form, grid, cells } = rock,
      middle = middleOf(rock),
      of = crumbsOf(
        cells,
        grid.n,
        body.seed,
        middle,
        body.radius / form.rockRadius,
      ),
      model = modelOf(rock, rock.step);
    let done = false;
    const back = rockBuilderOf(scene).build(
      {
        ...{ kind: "pieces", rock: model, of },
        told: toldOf(rock),
      },
      () => -3e6,
      (made) => {
        done = true;
        rock.stop = undefined;
        if (rock.crumbs) return;
        for (const picture of pictures(rock)) picture.root.setEnabled(false);
        rock.crumbs = { at: time, pieces: [], push };
        made.forEach((packed, i) => {
          if (!packed || cornersOf(packed) < 12) return;
          const own: number[] = [];
          of.forEach((name, k) => name === i + 1 && own.push(k));
          const at = partCircle(own, grid.n, 1),
            node = new TransformNode("rock-crumb", scene),
            mesh: Mesh = rockMesh(packed, look().stone),
            size = form.rockRadius;
          node.parent = rock.root;
          mesh.parent = node;
          // It turns about its own middle.
          mesh.position.set(-at.x * model.radius, 0, at.y * model.radius);
          node.scaling.setAll(sizeOf(rock));
          node.position.set(
            (at.x - middle.x) * size,
            0,
            -(at.y - middle.y) * size,
          );
          rock.crumbs!.pieces.push({
            ...{
              node,
              x: (at.x - middle.x) * size,
              y: (at.y - middle.y) * size,
            },
            spin: 2 * rockHash(body.seed, i, 73) - 1,
          });
        });
        broke();
        changed();
      },
    );
    if (!done) rock.stop = back;
  }
  /** What is left of a small rock, `age` seconds after its last ore was cut. */
  function drift(rock: Worked, age: number, still: boolean) {
    const { pieces, push } = rock.crumbs!,
      { radius } = rock.body,
      // Off with a jerk, then on and on ever slower.
      way = still ? 0 : 0.5 * (1 - Math.exp(-2.6 * age)) + 0.12 * age,
      size =
        sizeOf(rock) * Math.min(1, ((DUST_S - age) / (DUST_S * 0.45)) ** 0.8);
    for (const { node, x, y, spin } of pieces) {
      const far = Math.max(0.3 * radius, Math.hypot(x, y)),
        [fx, fy] = [
          (0.75 * x) / far + push.x * 0.3,
          (0.75 * y) / far + push.y * 0.3,
        ];
      node.position.set(
        x + fx * way * radius,
        still ? 0 : spin * way * radius * 0.12,
        -(y + fy * way * radius),
      );
      node.rotation.y = spin * way * 1.6;
      node.rotation.x = still ? 0 : fy * way * 0.5;
      node.scaling.setAll(Math.max(0.001, size));
    }
  }
  /** Takes in what the server says of a rock. Answers the middle of what was cut. */
  function take(
    rock: Worked,
    body: RockBody,
    amount: MinedRock | undefined,
    form: RockForm,
    loose: () => readonly string[],
  ) {
    const { grid } = rock,
      middle = middleOf({ body, form });
    let cut: (Spot & { cells: number }) | undefined,
      touched: number[] = [];
    const before = rock.left / rock.total;
    rock.body = body;
    if (form.cellsLeft !== rock.form.cellsLeft) {
      const cells = unpackCells(form.cellsLeft, grid),
        { gone, hit } = cutCells(rock.cells, cells, grid, loose());
      rock.cells = cells;
      setRockRim(
        rock.root,
        cells,
        form.rockRadius,
        body.x - form.frameX,
        body.y - form.frameY,
      );
      touched = gone;
      for (const k of hit) rock.cutAt[k] = time;
      if (hit.length) {
        rock.hotUntil = time + COLD_S;
        const at = partCircle(hit, grid.n, form.rockRadius);
        rock.last = {
          x: at.x - middle.x * form.rockRadius,
          y: at.y - middle.y * form.rockRadius,
        };
        cut = { ...rock.last, cells: hit.length };
      }
    }
    rock.form = form;
    measure(rock, amount);
    if (touched.length || rock.left / rock.total !== before) {
      const { crack, parts } = cracks(rock);
      if (rock.crack && touched.length)
        touched = [...touched, ...movedLines(rock.parts, parts, grid.n)];
      rock.parts = parts;
      if (touched.length)
        for (const picture of pictures(rock)) picture.touch(touched);
      // First the hole; how far the cracks are open is another picture of the whole rock.
      if (crack !== rock.crack && !(crack && !parts)) {
        rock.crack = crack;
        for (const picture of pictures(rock)) picture.renew();
      }
    }
    return cut;
  }
  /** Finer or coarser, as it is nearer or farther. */
  function detail(rock: Worked) {
    const transition = appearFades(scene);
    // Finish the change of the rock itself before changing its detail.
    // The worker may already have finished a picture ordered before it.
    if (transition?.fades(rock.root)) {
      rock.next?.picture.root.setEnabled(false);
      return;
    }
    if (rock.next && rock.next.step !== stepOf(rock, rock.step)) {
      rock.next.picture.dispose();
      rock.next = undefined;
    }
    if (rock.previous && rock.previous.step === stepOf(rock, rock.step)) {
      rock.next = rock.previous;
      rock.previous = undefined;
    }
    if (!rock.next && !rock.previous && rock.picture.ready) {
      const step = stepOf(rock, rock.step);
      if (step !== rock.step)
        rock.next = { step, picture: pictureOf(rock, step) };
    }
    for (const each of pictures(rock)) each.order();
    if (rock.next?.picture.ready) {
      rock.next.picture.root.setEnabled(true);
      const last = { picture: rock.picture, step: rock.step };
      Object.assign(rock, { ...rock.next, next: undefined, previous: last });
      const done = () => {
        last.picture.dispose();
        rock.previous = undefined;
        changed();
      };
      if (!transition || transition.still) done();
      else transition.swap(last.picture.root, rock.picture.root, done);
      changed();
    }
  }
  /** Its first ore was not told yet. Its picture stays until there is one that shows it. */
  function learn(rock: Worked, body: RockBody, form: RockForm) {
    rock.mineral = mineralOf(body.appearance);
    rock.form = { ...rock.form, minerals: form.minerals, skin: form.skin };
    rock.next?.picture.dispose();
    rock.next = { step: rock.step, picture: pictureOf(rock, rock.step) };
  }
  function oreAt(id: string, at: Spot): AsteroidMineral | undefined {
    const rock = worked.get(id);
    if (!rock || rock.vein) return rock?.mineral;
    const { n } = rock.grid,
      { x, y } = inFrame(rock, at),
      [i, j] = [((x + 1) * n) / 2, ((y + 1) * n) / 2].map(Math.floor) as [
        number,
        number,
      ],
      vein = i < 0 || j < 0 || i >= n || j >= n ? -1 : toldOf(rock)[j * n + i]!;
    return vein < 0 ? "none" : mineralOf(rock.form.minerals?.split(",")[vein]);
  }
  return {
    /** Takes in what the server says; returns the bodies that the environment still draws, and tells
     * of every cut and of a rock that broke. */
    update<T extends RockBody>(
      bodies: readonly T[],
      mined: readonly MinedRock[],
      beams: ReadonlyMap<string, Spot>,
      origin: Spot,
      now: number,
      still: boolean,
      told: (
        kind: "cut" | "break",
        rock: {
          body: RockBody;
          mineral: AsteroidMineral;
          /** Where it was hit, in metres from its middle. */
          last?: { x: number; y: number; cells?: number };
        },
      ) => void,
    ): readonly T[] {
      const dt = Math.max(0, now - time);
      time = now;
      beamsOn = beams;
      eye = origin;
      const known = new Map(mined.map((rock) => [rock.id, rock] as const)),
        near = bodies
          .filter(
            (body) =>
              body.kind === "asteroid" &&
              (known.get(body.id)?.form ||
                // A retargeted beam can also arrive before the shape. A piece
                // cannot be built on a fresh grid of its own radius.
                ((beams.has(body.id) ||
                  (isMassive(body.radius) &&
                    apart(body) < body.radius + PREPARE_M)) &&
                  !isPiece(body.id))) &&
              apart(body) < NEAR_M + body.radius,
          )
          .sort(
            (a, b) =>
              Number(beams.has(b.id)) - Number(beams.has(a.id)) ||
              apart(a) - apart(b),
          )
          .slice(0, MOST);
      if (!near.length && !worked.size) return bodies;
      look().setClock(time);
      const formOf = (id: string) => known.get(id)?.form;
      // Shared bodies are read directly at render time. Shapes, beams and piles
      // are delivered together by the scene update, sometimes a frame behind.
      function childrenOf(id: string) {
        const ids: string[] = [];
        for (const body of bodies)
          if (
            body.kind === "asteroid" &&
            body.id !== id &&
            body.id.startsWith(id) &&
            parentOf(body.id) === id
          )
            ids.push(body.id);
        return ids;
      }
      for (const body of near) {
        const form = formOf(body.id) ?? wholeForm(body);
        let rock = worked.get(body.id);
        if (!rock && (rock = retiring.get(body.id))) {
          retiring.delete(body.id);
          worked.set(body.id, rock);
        }
        // Another rock by the same name.
        if (
          rock &&
          (rock.gone !== undefined ||
            rock.body.seed !== body.seed ||
            rock.form.rockRadius !== form.rockRadius)
        ) {
          drop(rock);
          rock = undefined;
        }
        if (!rock) {
          const from = parentOf(body.id),
            parent = from !== body.id ? worked.get(from) : undefined,
            waits = parent && !bodies.some(({ id }) => id === from);
          // The whole body can leave a frame before even the first child arrives.
          // Real pieces take over any pending or already drifting dust.
          if (waits && parent.gone !== undefined && !parent.split) {
            parent.stop?.();
            parent.stop = undefined;
            parent.split = childrenOf(from);
            parent.gone = time;
          }
          rock = add(
            ...([body, form, known.get(body.id), !!parent] as const),
            // A large rock that lost a part is still there.
            waits ? from : undefined,
            still,
          );
        } else if (
          !rock.vein &&
          (form.skin !== rock.form.skin ||
            form.minerals?.split(",")[0] !== rock.form.minerals?.split(",")[0])
        )
          learn(rock, body, form);
        if (beams.has(body.id)) rock.lit = time;
        const cut = take(rock, body, known.get(body.id), form, () =>
          mined.flatMap(({ id, form }) =>
            form && id !== body.id && parentOf(id) === body.id
              ? [form.cellsLeft]
              : [],
          ),
        );
        if (cut) {
          rock.cutTime = time;
          // A laser or a shot: what is left at the end falls to dust in either case.
          rock.lit = time;
          told("cut", {
            body,
            mineral: oreAt(body.id, outOf(body, cut.x, cut.y)) ?? "none",
            last: cut,
          });
        }
        detail(rock);
      }
      const here = new Set(near.map(({ id }) => id));
      for (const [id, rock] of worked) {
        if (here.has(id)) continue;
        if (rock.crumbs && !rock.split) {
          const age = time - rock.crumbs.at;
          if (age >= DUST_S || age < -1) drop(rock);
          else drift(rock, age, still);
          continue;
        }
        if (rock.gone === undefined) {
          const lost = !bodies.some((body) => body.id === id);
          const pieces = lost ? childrenOf(id) : [];
          if (pieces.length || (lost && time - rock.lit < 2.5 && !still)) {
            rock.gone = time;
            if (!isCarved(rock.body, rock.form)) {
              while (
                breaks.length &&
                (time - breaks[0]!.at > HOLD_S || breaks.length >= MOST)
              )
                breaks.shift();
              const { body, last } = rock;
              breaks.push({
                at: time,
                body,
                cut: last ? outOf(body, last.x, last.y) : body,
              });
            }
            if (pieces.length) rock.split = pieces;
            else {
              const cut = rock.last ?? { x: 0, y: 1 },
                d = Math.hypot(cut.x, cut.y) || 1;
              shatter(rock, { x: -cut.x / d, y: -cut.y / d }, () =>
                told("break", rock),
              );
              if (rock.crumbs) drift(rock, 0, still);
              continue;
            }
          } else {
            // Gone out of view is not cut to the end: it was under a beam a moment ago.
            if (!fades || !rock.picture.ready || rock.waitsFor) drop(rock);
            else {
              worked.delete(id);
              retiring.set(id, rock);
              fades.retireCut(id, !lost && !(isPiece(id) && formOf(id)), () =>
                drop(rock),
              );
            }
            continue;
          }
        }
        if (
          time - rock.gone < HOLD_S &&
          (rock.split
            ? rock.split.some(
                (child) =>
                  !worked.get(child)?.picture.ready &&
                  bodies.some((body) => body.id === child),
              )
            : rock.stop)
        )
          continue;
        if (rock.split && !rock.crumbs) told("break", rock);
        drop(rock);
      }
      let opens = false;
      for (const rock of worked.values()) {
        const { body, form, root, picture } = rock,
          { frameX, frameY, fromX, fromY } = form;
        if (rock.waitsFor && !worked.has(rock.waitsFor)) {
          rock.waitsFor = undefined;
          if (rock.born > NEVER) rock.born = time;
        }
        root.setEnabled(!rock.waitsFor);
        if (fades && picture.ready && !rock.waitsFor && rock.gone === undefined)
          fades.cut(
            body.id,
            {
              node: root,
              x: body.x,
              y: body.y,
              radius: body.radius,
            },
            rock.broke,
          );
        opens ||=
          rock.layered &&
          picture.ready &&
          apart(body) < body.radius + OPEN_FROM_M;
        const age = time - rock.born,
          large = isCarved(body, form),
          // Off with a jerk, then ever slower to where the server has it from the start.
          way = age < DRIFT_S ? Math.exp((large ? -0.9 : -1.7) * age) : 0,
          tilt =
            way * (large ? 0.05 : 0.16) * Math.sin((large ? 1.3 : 2.3) * age),
          shake =
            still || large || rock.gone !== undefined || !beams.has(body.id)
              ? 0
              : 0.0035;
        root.position.set(
          body.x + (fromX - frameX) * way - origin.x,
          body.height,
          origin.y - body.y - (fromY - frameY) * way,
        );
        root.rotation.set(
          shake * Math.sin(time * 57) + tilt * Math.sign(fromY - frameY),
          body.heading + shake * Math.sin(time * 71),
          tilt * Math.sign(fromX - frameX),
        );
      }
      // The ship is where the picture has its origin.
      const to = opens ? OPEN_M : 0,
        far = still ? OPEN_M : dt * OPEN_SPEED;
      opened += Math.max(-far, Math.min(far, to - opened));
      look().lid.setOpen(0, 0, opened);
      return bodies.filter(({ id }) => {
        const rock = worked.get(id);
        // The environment knows only whole rocks, and would draw a piece as one.
        const parent = parentOf(id);
        return (
          !rock?.picture.ready &&
          !(parent !== id && (formOf(id) || worked.get(parent)?.split))
        );
      });
    },
    /** How large a metre is in the picture. */
    zoom(pixels: number) {
      if (pixels > 0) pixelsPerM = pixels;
    },
    /** The ore at a point of a rock, in world metres. */
    oreAt,
    /** Where a beam on its way to a cell meets a rock, in world metres. */
    contact(id: string, from: Spot, to: Spot): Spot | undefined {
      const rock = worked.get(id);
      if (!rock || rock.gone !== undefined) return undefined;
      const { grid, cells, form } = rock,
        [a, b] = [inFrame(rock, from), inFrame(rock, to)],
        met = cellOnLine(cells, grid.n, a, b, 0.4);
      if (met < 0) return undefined;
      const at = cellAt(met, grid.n),
        far = Math.hypot(b.x - a.x, b.y - a.y) || 1,
        // The near side of that cell.
        t = Math.max(
          0,
          ((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / far -
            1 / grid.n,
        ),
        middle = middleOf(rock);
      return outOf(
        rock.body,
        (a.x + ((b.x - a.x) * t) / far - middle.x) * form.rockRadius,
        (a.y + ((b.y - a.y) * t) / far - middle.y) * form.rockRadius,
      );
    },
    rock: (id: string) => {
      const rock = worked.get(id);
      return rock?.gone === undefined ? rock : undefined;
    },
    /** Where a beam has cut in the last seconds. */
    freshCut(x: number, y: number, now: number, oreRock?: string) {
      // The view may withhold provenance. Use proximity only when it does.
      const matches = (id: string) =>
        !oreRock || id === oreRock || id.startsWith(oreRock + "~");
      for (const { body, last, cutTime, form } of worked.values()) {
        if (!last || now - cutTime > HOLD_S || !matches(body.id)) continue;
        const at = outOf(body, last.x, last.y);
        if (
          isCarved(body, form)
            ? Math.hypot(at.x - x, at.y - y) < 8
            : Math.hypot(body.x - x, body.y - y) <= body.radius * 2 + 30
        )
          return { ...at, height: body.height };
      }
      for (let i = breaks.length - 1; i >= 0; i--) {
        const { at, body, cut } = breaks[i]!;
        if (now - at > HOLD_S) break;
        // The server scatters a cut up to 8.3 m beyond the rim.
        if (
          matches(body.id) &&
          Math.hypot(body.x - x, body.y - y) <= body.radius + 9
        )
          return { x: cut.x, y: cut.y, height: body.height };
      }
      return undefined;
    },
    /** Something here changes from picture to picture. */
    get busy() {
      if (opened > 0 && opened < OPEN_M) return true;
      for (const rock of worked.values())
        if (rock.crumbs || rock.hotUntil > time || time - rock.born < DRIFT_S)
          return true;
      return false;
    },
    dispose() {
      for (const rock of [...worked.values(), ...retiring.values()]) drop(rock);
    },
  };
}
