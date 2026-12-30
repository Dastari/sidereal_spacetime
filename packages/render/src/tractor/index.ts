import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { CargoContainerSizeClass } from "@sidereal/content/cargo-containers";
import type { AimedTool } from "../mining";
import { createFeelBatch, Shape, type FeelBatch } from "../weapon-feel/batch";
import { createTractorBeam, type BeamMoment, type Tint } from "./beam";
import {
  arrives,
  gently,
  placeOnWay,
  sameLoad,
  setsDown,
  setsOff,
  type WayPlace,
  type WayPoint,
} from "./way";
export type { WayPoint };

/** A load that a ship brings into its hold, as the server says (`pullPath`). */
export interface TractorLoadState {
  /** The pile (`salvagePiles`) that it is. */
  id: string;
  shipId: string;
  mountId: string;
  phase: "approach" | "hold" | "inside";
  points: readonly WayPoint[];
  /** Unrouted pulls (including wrapped cargo) have a world-space start and duration. */
  direct?: { x: number; y: number; seconds: number };
  /** When this phase began, by the clock of this page (ms). */
  startedMs: number;
  /** The way ends on a crate in the hold, which takes it in. Nobody else is told where that is. */
  stored?: boolean;
  /** A drone of the ship carries it, and no beam does: `mountId` is its bay. */
  drone?: boolean;
  /** The door it goes through: middle and outward direction, ship-local, and its opening (m). */
  door?: {
    x: number;
    y: number;
    nx: number;
    ny: number;
    wide: number;
    high: number;
  };
}
/** A load may wait on the deck until there is air again, and goes on into a crate behind the inner door:
 * the seconds of its way when it is put down and when it is taken up again. */
function onDeck({ phase, points }: TractorLoadState) {
  const first = phase === "inside" ? points.findIndex(({ h }) => h < 0.05) : -1;
  if (first < 0) return;
  let last = first;
  while (points[last + 1] && points[last + 1]!.h < 0.05) last++;
  return {
    down: points[first]!.s,
    up: points[last]!.s,
    last: !points[last + 1],
  };
}
/** A projector that is in the picture, whether it works or not. */
export interface TractorHeadState {
  shipId: string;
  mountId: string;
  lamp: "ready" | "working" | "off";
  /** The player looks for it: it is lit up on the ship. */
  marked?: boolean;
}
export interface TractorSceneState {
  loads: readonly TractorLoadState[];
  heads: readonly TractorHeadState[];
  tint?: Tint;
  /** Models to prepare for the local grid while the wrapped freight approaches. */
  incoming?: readonly CargoContainerSizeClass[];
}
/** Seconds: to reach out, to close round the load, to let go, and how quickly the beams at the door take over. */
const REACH_S = 0.3,
  GRIP_S = 0.4,
  GONE_S = 0.6,
  HANDS_S = 0.3,
  /** A load goes into its crate in so many seconds. */
  STORE_S = 0.3,
  /** In the rooms of a ship the corners of a way are cut by this much (m), or a load would touch the frame. */
  INDOORS_M = 0.2,
  /** Piles lie smaller on a deck than in space (`../salvage-piles`). */
  DECK_SIZE = 0.55,
  /** An automatic door opens so long before a load is there: its leaves take 0.7 s. */
  DOOR_AHEAD_S = 0.7,
  /** Everything outside floats at this height, and the middle of a load is so far over its foot. */
  FLOAT_M = 0.9,
  MIDDLE_M = 0.45;
export const TRACTOR_BLUE: Tint = [0.16, 0.5, 1.25];
const READY: Tint = [0.25, 1.05, 0.42],
  BROKEN: Tint = [1.15, 0.16, 0.05],
  LOAD_M = 1.15;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => clamp(v) ** 2 * (3 - 2 * clamp(v));

interface Held {
  state: TractorLoadState;
  /** Seconds since the beam went out, since the piece went in at the door, and since it was let go. */
  on: number;
  /** A direct pull has a duration but no server start stamp. Keep its first observation across row refreshes. */
  firstSeenMs: number;
  /** Seconds since this phase began. */
  since: number;
  inside: number;
  off: number;
  tool: AimedTool & { lanes: number };
  at: WayPlace;
  /** Scene metres. */
  place: Vector3;
  world: { x: number; y: number };
  turn: number;
  /** 1, and less while its crate takes it in. */
  size: number;
  /** How far the middle of a heap is over its foot by now: in space heaps float at their middle. */
  foot: number;
  seed: number;
}

/** Everything that the tractor projector of a ship shows: its head, its lamp, the beam, the way of the
 * load into the hold and the second beam at the door. Nothing is made before the first is in the picture. */
export function createTractor(scene: Scene, changed: () => void) {
  const held = new Map<string, Held>(),
    tools: AimedTool[] = [],
    active = new Map<string, Held["tool"]>(),
    idle = new Map<string, AimedTool>(),
    root = { matrix: Matrix.Identity(), yaw: 0 },
    from = new Vector3(),
    out = new Vector3(),
    along = new Vector3(),
    point = new Vector3(),
    side = new Vector3(),
    middle = new Vector3(),
    up = new Vector3(0, 1, 0),
    moment = { from, to: point } as BeamMoment;
  let batch: FeelBatch | undefined,
    node: TransformNode | undefined,
    state: TractorSceneState = { loads: [], heads: [] },
    time = 0,
    wasBusy = false;
  const fx = () =>
      (batch ??= createFeelBatch(
        scene,
        (node ??= new TransformNode("tractor-effects", scene)),
        // Two fully populated six-lane projectors and independent door grips.
        { soft: 4096, solid: 192 },
      )),
    beam = createTractorBeam(fx),
    key = (shipId: string, mountId: string) => `${shipId}/${mountId}`;

  /** Ship-local metres and height over the deck, in the scene. */
  function onShip(x: number, y: number, h: number, to: Vector3) {
    return Vector3.TransformCoordinatesFromFloatsToRef(
      ...([x, h, -y, root.matrix, to] as const),
    );
  }
  /** Loads that wait on the deck are in no beam. */
  function beams() {
    let n = 0;
    for (const { state: load, since } of held.values()) {
      const deck = onDeck(load);
      if (!deck || since < deck.down + 0.6 || (!deck.last && since > deck.up))
        n++;
    }
    return n;
  }
  function seat(ship: TransformNode) {
    root.matrix.copyFrom(ship.computeWorldMatrix(!ship.isSynchronized()));
    root.yaw = ship.rotation.y;
  }
  return {
    /** For the ships of this picture, which turn their projectors to the load. */
    tools: tools as readonly AimedTool[],
    /** First in a picture, before the piles are drawn: where every load is now. */
    begin(
      next: TractorSceneState | undefined,
      ship: (id: string) => TransformNode | undefined,
      origin: { x: number; y: number },
      nowMs: number,
      dt: number,
    ) {
      state = next ?? { loads: [], heads: [] };
      time += dt;
      tools.length = 0;
      const now = new Set<string>();
      for (const load of state.loads) {
        const hull = ship(load.shipId);
        if (!hull || (!load.direct && !load.points.length)) continue;
        // On the deck it has another ID, and the same beam lets go of it.
        const id = sameLoad(load.id);
        now.add(id);
        let one = held.get(id);
        const since = Math.max(0, (nowMs - load.startedMs) / 1000);
        if (
          !one ||
          one.state.shipId !== load.shipId ||
          one.state.mountId !== load.mountId ||
          !!one.state.direct !== !!load.direct ||
          one.off >= 0
        )
          held.set(
            id,
            (one = {
              state: load,
              // Who comes later sees the beam as it is by now.
              firstSeenMs: nowMs,
              on: load.direct ? 0 : load.phase === "approach" ? since : 9,
              ...{ since, inside: 0, off: -1, turn: 0, size: 1, foot: 0 },
              tool: {
                lanes: 0,
                shipId: load.shipId,
                mountId: load.mountId,
                projector: true,
                target: { x: 0, y: 0 },
              },
              at: { x: 0, y: 0, h: 0 },
              place: new Vector3(),
              world: { x: 0, y: 0 },
              seed:
                ([...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7) /
                  997) *
                6,
            }),
          );
        else if (load.direct)
          one.on = Math.max(0, (nowMs - one.firstSeenMs) / 1000);
        else one.on += dt;
        one.state = load;
        one.off = -1;
        one.since = since;
        one.inside = load.phase === "inside" ? since : 0;
        if (load.direct) {
          const { x, y } = load.direct;
          one.world.x = x;
          one.world.y = y;
          one.place.set(x - origin.x, FLOAT_M, origin.y - y);
          continue;
        }
        seat(hull);
        const end = load.points[load.points.length - 1]!.s,
          go = load.phase === "inside" ? setsOff(load.points) : undefined;
        placeOnWay(
          load.points,
          load.drone ? since : gently(load.points, since),
          one.at,
          load.drone ? 0 : go === undefined ? undefined : INDOORS_M,
        );
        one.foot = MIDDLE_M;
        if (load.phase === "approach" && !load.drone) {
          // It is lifted when it has been caught, not before.
          const lift =
              load.points.find(({ h }) => h > load.points[0]!.h)?.s ?? 0,
            up = smooth((since - REACH_S) / Math.max(0.1, lift - REACH_S));
          one.at.h =
            FLOAT_M +
            (Math.max(FLOAT_M, load.points[load.points.length - 1]!.h) -
              FLOAT_M) *
              up;
          one.foot *= up;
        }
        const deck = onDeck(load);
        // A wrapped storage crate becomes a physical grid placement, including
        // on top of another crate. Only its contents can disappear into a lid.
        const whole = id.startsWith("load:crate:");
        one.size =
          deck && !whole
            ? 1 - (1 - DECK_SIZE) * smooth((since - deck.down + 1) / 0.8)
            : 1;
        if (
          load.phase === "inside" &&
          load.stored &&
          !whole &&
          !deck?.last &&
          setsDown(load.points)
        )
          // Behind it comes the next one, so it goes in as soon as it is there.
          one.size *=
            go === undefined
              ? 1 - 0.85 * smooth((since - end + STORE_S) / STORE_S)
              : 1 - 0.99 * smooth((since - arrives(load.points)) / STORE_S);
        // It turns calmly, and lies straight at the door and when it is set down.
        const straight =
          load.phase === "inside" ? 1 : smooth((since - end + 0.9) / 0.9);
        one.turn =
          -root.yaw +
          (0.55 * Math.sin(one.on * 0.7 + one.seed) + 0.5) * (1 - straight);
        onShip(one.at.x, one.at.y, one.at.h, one.place);
        one.world.x = one.place.x + origin.x;
        one.world.y = origin.y - one.place.z;
      }
      for (const [id, one] of held)
        if (!now.has(id)) {
          one.off = one.off < 0 ? 0 : one.off + dt;
          if (one.off > GONE_S) held.delete(id);
        }
      active.clear();
      const ease = 1 - Math.exp(-dt * 7);
      for (const one of held.values()) {
        if (one.state.drone || one.off >= 0) continue;
        // At the door it hands over and is free for the next one.
        if (one.state.phase === "inside" && one.inside > GONE_S) continue;
        const id = key(one.state.shipId, one.state.mountId);
        // One physical head serves all concurrent loads on this fitting.
        // Average in world space, then let the mount pass turn and resolve
        // the shared lens once. Each lane keeps its own path and grip.
        let tool = active.get(id);
        if (!tool) {
          tool = one.tool;
          tool.lanes = 0;
          tool.ease = ease;
          tool.target.x = tool.target.y = 0;
          active.set(id, tool);
          tools.push(tool);
        }
        one.tool = tool;
        tool.lanes++;
        tool.target.x += (one.world.x - tool.target.x) / tool.lanes;
        tool.target.y += (one.world.y - tool.target.y) / tool.lanes;
      }
      for (const { shipId, mountId } of state.heads) {
        const id = key(shipId, mountId);
        if (active.has(id)) continue;
        let tool = idle.get(id);
        if (!tool)
          idle.set(
            id,
            (tool = {
              shipId,
              mountId,
              target: { x: 0, y: 0 },
              rests: true,
              projector: true,
            }),
          );
        tool.ease = ease;
        tools.push(tool);
      }
    },
    /** Direct pulls end at the socket resolved by this frame's mount pass, even during a turn. */
    afterAim(origin: { x: number; y: number }) {
      for (const one of held.values()) {
        const { direct } = one.state;
        const lens = one.tool.muzzle;
        if (!direct || !lens || one.off >= 0) continue;
        const t = clamp(one.on / Math.max(0.01, direct.seconds)) ** 1.5;
        Vector3.LerpToRef(one.place, lens, t, one.place);
        one.world.x = one.place.x + origin.x;
        one.world.y = origin.y - one.place.z;
        one.size = 1 - smooth((t - 0.8) / 0.2);
      }
    },
    /** Where automatic doors open for a load, ship-local: only while the server has it on its way to a
     * crate in another room. A load that waits on the deck opens nothing, and neither does one whose way
     * was stopped (no power, a door that is shut or locked): the server takes that leg away again. */
    atDoors(shipId: string) {
      const places: WayPlace[] = [];
      for (const { state: load, since, off } of held.values()) {
        if (off >= 0 || load.shipId !== shipId || load.phase !== "inside")
          continue;
        const go = setsOff(load.points),
          end = load.points[load.points.length - 1]!.s;
        if (go === undefined || since < go - DOOR_AHEAD_S || since > end)
          continue;
        for (const s of [since, since + DOOR_AHEAD_S])
          places.push(
            placeOnWay(load.points, gently(load.points, s), {
              x: 0,
              y: 0,
              h: 0,
            }),
          );
      }
      return places;
    },
    /** Where a pile is drawn, while a beam brings it: world metres, height in the scene, its turn. */
    lifted(id: string) {
      const one = held.get(sameLoad(id));
      return one && one.off < 0 && (!one.state.direct || one.tool.muzzle)
        ? {
            ...{ x: one.world.x, y: one.world.y, h: one.place.y },
            ...{ turn: one.turn, size: one.size },
            foot: one.foot * one.size,
          }
        : undefined;
    },
    /** Last in a picture. `detail` 0 is the plain beam for little power. */
    draw(
      ship: (id: string) => TransformNode | undefined,
      pixelsPerM: number,
      look: {
        plain: boolean;
        detail: number;
        /** The ship whose roof is open for a look inside. */
        open?: string;
      },
    ) {
      const scale = Math.min(2.2, Math.max(1, 15 / (pixelsPerM || 15))),
        tint = state.tint ?? TRACTOR_BLUE,
        // Several beams at once share what one picture may cost.
        detail = look.detail * (beams() > 2 ? 0.6 : 1);
      for (const one of held.values()) {
        const { state: load, tool } = one,
          hull = ship(load.shipId);
        if (!hull || (one.off >= 0 && !load.drone)) continue;
        seat(hull);
        const deck = onDeck(load);
        // At a pressure lock the drone can hand cargo directly to the
        // indoor hoist without first putting it on the deck.
        const go = load.phase === "inside" ? setsOff(load.points) : undefined;
        if (load.drone && go === undefined) continue;
        const gone = one.off < 0 ? 1 : 1 - one.off / GONE_S,
          reach = clamp(one.on / REACH_S),
          grip = smooth((one.on - REACH_S) / GRIP_S),
          passed =
            load.phase === "inside" && load.door
              ? 1 - smooth((one.inside - 0.15) / 0.35)
              : 1;
        const { door } = load,
          last = load.points.at(-1)?.s ?? 0,
          // Without a free place on the deck it hangs in the hold until there is air.
          rests =
            deck?.down ??
            (go === undefined
              ? last
              : load.points[load.points.findIndex(({ s }) => s === go) - 1]!.s),
          // Behind a shut door nothing takes hold of it.
          hands =
            door && load.phase === "inside" && !load.drone
              ? smooth(one.inside / HANDS_S) *
                (1 - smooth((one.inside - rests - 0.1) / 0.5))
              : 0,
          open = look.open === load.shipId;
        middle.copyFrom(one.place);
        middle.y += MIDDLE_M * one.size;
        Object.assign(moment, {
          ...{
            to: middle,
            loadM: LOAD_M * (0.4 + 0.6 * one.size),
            seed: one.seed,
            tint,
          },
          ...{ plain: look.plain, detail, lines: true, veil: 0 },
        });
        if (tool.muzzle && passed > 0 && load.mountId && !load.drone) {
          moment.from = tool.muzzle;
          moment.reach = reach;
          moment.grip = grip;
          moment.power = passed * gone * (load.direct ? one.size : 1);
          moment.lensShare = 1 / tool.lanes;
          moment.size = 1 / Math.sqrt(1 + 0.18 * (tool.lanes - 1));
          moment.holds = 1 - hands;
          moment.arch =
            Math.min(3.6, 0.09 * Vector3.Distance(tool.muzzle, middle)) + 0.6;
          if (open && !door) continue;
          if (open && tool.foot && door) {
            onShip(door.x, door.y, 0, along);
            moment.veil =
              1 + Math.hypot(along.x - tool.foot.x, along.z - tool.foot.z);
          }
          beam.draw(moment, time, scale);
          // Its light on the roof about the projector.
          if (tool.foot && !open) {
            out.set(tool.foot.x, tool.foot.y + 0.12, tool.foot.z);
            beam.patch(
              out,
              up,
              4.2,
              tint,
              0.32 * passed * gone * reach * moment.lensShare,
            );
          }
        }
        // Under a shut roof nobody sees it, and its ring would stick out.
        const depth = door
            ? (door.x - one.at.x) * door.nx + (door.y - one.at.y) * door.ny
            : 0,
          seen = open ? 1 : 1 - smooth((depth - 0.4) / 0.8),
          lit = hands * gone,
          power = lit * seen,
          // A whole crate can land on the floor at the END of a hoist leg.
          // Start the hoist when the drone releases it in the lock.
          taken = load.drone
            ? (go ?? Infinity)
            : deck
              ? deck.last
                ? Infinity
                : deck.up
              : rests,
          carried =
            load.phase === "inside" && one.inside > taken
              ? smooth((one.inside - taken) / GRIP_S) *
                (go === undefined
                  ? 1
                  : 1 -
                    smooth((one.inside - arrives(load.points) - 0.1) / 0.35)) *
                gone *
                seen
              : 0;
        if (!door || lit + carried <= 0.01) continue;
        moment.veil = 0;
        moment.lensShare = 1;
        // While it lets go, the field stays where the load is.
        moment.reach = carried || one.inside > rests ? 1 : clamp(hands * 1.6);
        moment.grip = carried || smooth((hands - 0.5) * 2);
        // One grip, along the way through the door.
        onShip(
          ...([one.at.x + door.nx * 3, one.at.y + door.ny * 3] as const),
          ...([one.at.h + MIDDLE_M, along] as const),
        );
        moment.from = along;
        moment.lines = false;
        moment.holds = 1;
        moment.power = Math.min(1, power + carried);
        moment.size = 0.75;
        moment.arch = 0;
        if (moment.power > 0.01) beam.draw(moment, time, scale);
        if (hands < 0.01) continue;
        // Two small heads on the inside of the frame hold it by its sides.
        const tx = -door.ny,
          ty = door.nx,
          half = door.wide / 2 - 0.1;
        moment.lines = true;
        moment.holds = 0;
        moment.reach = clamp(hands * 1.6);
        moment.size = 0.5;
        moment.arch = 0.1;
        moment.detail = detail * 0.5;
        moment.loadM = 0.4;
        moment.to = side;
        for (const s of power > 0.01 ? [-1, 1] : []) {
          onShip(
            ...([door.x + tx * half * s - door.nx * 0.45] as const),
            door.y + ty * half * s - door.ny * 0.45,
            Math.min(1.45, door.high * 0.62),
            along,
          );
          emitter(along);
          along.subtractToRef(middle, side);
          side
            .normalize()
            .scaleInPlace(0.8 * one.size)
            .addInPlace(middle);
          moment.power = power * 0.85;
          moment.seed = one.seed + s;
          beam.draw(moment, time, scale);
        }
        // The sill and the frame are lit while it goes through.
        const near = Math.exp(
          -(Math.hypot(one.at.x - door.x, one.at.y - door.y) ** 2) / 14,
        );
        onShip(door.x, door.y, 0.24, along);
        beam.patch(along, up, 0.75 * door.wide, tint, 0.6 * near * lit);
        // Where it will stand.
        if (load.phase === "inside") {
          const spot = load.points[load.points.length - 1]!;
          onShip(spot.x, spot.y, 0.24, along);
          beam.patch(along, up, 1.9, tint, 0.55 * power);
        }
      }
      for (const { shipId, mountId, lamp, marked } of state.heads) {
        const tool = tools.find(
          (t) => t.shipId === shipId && t.mountId === mountId,
        );
        if (!tool?.foot || !tool.muzzle || look.open === shipId) continue;
        head(tool, lamp, !!marked, tint, scale, look.plain);
      }
      const drawn = batch?.flush(time),
        busy = !!drawn && drawn.soft + drawn.solid > 0;
      if (busy || busy !== wasBusy) changed();
      wasBusy = busy;
      return drawn;
    },
    dispose() {
      held.clear();
      active.clear();
      batch?.dispose();
      node?.dispose();
    },
  };
  /** A small head on the inside of a door frame: a dark case with a bright lens. */
  function emitter(at: Vector3) {
    fx().solid(
      ...([at.x, at.y - 0.02, at.z, 0.17, 0.36] as const),
      ...([0.7071, 0, 0, 0.7071] as const),
      ...([0.1, 0.12, 0.17] as const),
      false,
    );
  }
  /** The lamp behind the head, and the ring that shows where the projector is. */
  function head(
    { foot, muzzle }: AimedTool,
    lamp: TractorHeadState["lamp"],
    marked: boolean,
    tint: Tint,
    scale: number,
    plain: boolean,
  ) {
    const colour =
        lamp === "ready" ? READY : lamp === "working" ? tint : BROKEN,
      // Working breathes slowly; without power it winks once in two seconds.
      beat = plain
        ? 0.85
        : lamp === "working"
          ? 0.75 + 0.25 * Math.sin(time * 4)
          : lamp === "off"
            ? 0.25 + 0.75 * smooth(4 * Math.sin(time * Math.PI))
            : 0.9,
      dx = foot!.x - muzzle!.x,
      dz = foot!.z - muzzle!.z,
      l = Math.hypot(dx, dz) || 1;
    along.set(
      foot!.x + (dx / l) * 0.6,
      muzzle!.y + 0.45,
      foot!.z + (dz / l) * 0.6,
    );
    // A mast, a dark dish that keeps the light its own colour over a red or white plate, and the glass.
    const bar = (y: number, radius: number, long: number, c: Tint) =>
      fx().solid(
        ...([along.x, y, along.z, radius, long, 0.7071, 0, 0, 0.7071] as const),
        ...c,
        false,
      );
    bar(along.y - 0.25, 0.05, 0.36, [0.16, 0.18, 0.24]);
    bar(along.y - 0.06, 0.27 * scale, 0.05, [0.03, 0.035, 0.05]);
    bar(along.y + 0.04, 0.1 * Math.min(1.5, scale), 0.2, [
      0.05 + colour[0] * beat,
      0.05 + colour[1] * beat,
      0.05 + colour[2] * beat,
    ]);
    along.y += 0.06;
    beam.light(Shape.Glow, along, 0.42 * scale, colour, 0.8 * beat, 0.25);
    if (!marked) return;
    const wave = plain ? 0 : 0.06 * Math.sin(time * 3.2);
    // Over the parts beside it, so that nothing cuts it.
    along.set(foot!.x, foot!.y + 1.7, foot!.z);
    out.set(1, 0, 0);
    from.set(0, 0, 1);
    beam.ring(
      ...([
        along,
        out,
        from,
        1.95 + wave,
        0.2 * scale,
        tint,
        0.85,
        1,
        28,
      ] as const),
    );
    along.y -= 1.4;
    beam.patch(along, up, 3.4, tint, 0.55);
  }
}
