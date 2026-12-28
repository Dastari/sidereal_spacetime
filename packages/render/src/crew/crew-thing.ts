/**
 * A small thing in one hand on its way: up from the floor, out of a crate or over a counter and into
 * a pocket, or the same way back. The thing is seen until it is where it belongs.
 */
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { layDown, loadGroundItem } from "../ground-items";
import { loadHandover, type LoadBearer } from "../load-handover";
import type { Side } from "../station-people/hands";

export interface PassingThing {
  /** Its definition. */
  what: string;
  /** Into the hands, or out of them. */
  way: "take" | "give" | "use";
  /** Another one for each time. */
  key: string;
}
/** A row says `+` or `-` before the definition, or `=` for what is used up on the spot. */
export const readPassing = (
  thing: string | undefined,
  passedMicros: bigint | undefined,
): PassingThing | undefined =>
  thing
    ? {
        what: thing.slice(1),
        way: thing[0] === "+" ? "take" : thing[0] === "=" ? "use" : "give",
        key: String(passedMicros),
      }
    : undefined;

/** Seconds from the start: the hand is at the place, has the thing or lets go of it, is back at the
 * pocket, and free again. Down to the floor and up again takes longer. */
export const PASS = { there: 0.36, holds: 0.42, back: 0.9, over: 1 } as const,
  PASS_LOW = { there: 0.52, holds: 0.62, back: 1.18, over: 1.3 } as const,
  /** Out of the pocket, for a moment at the mouth or the suit, and the empty rest goes back. */
  PASS_USE = { there: 0.5, holds: 1.05, back: 1.45, over: 1.6 } as const;
const timesOf = ({ low, thing }: { low: boolean; thing: PassingThing }) =>
  thing.way === "use" ? PASS_USE : low ? PASS_LOW : PASS;
/** Below this height over the floor one goes down for it, metres. */
export const LOW_M = 0.42;
/** The pocket at the hip, in the frame of the body, for the right hand. */
const POCKET = [0.25, 0.68, -0.13] as const;
/** From the grip to the middle of what lies in the palm, metres. */
const IN_PALM = 0.05;
/** A bottle at the mouth lies in the air, its foot a little higher; at the valve of the suit it slants. */
const DRINKS = 1.85,
  FILLS = 1.05;
/** So small it is when it is quite in the pocket. */
const IN_POCKET = 0.3;
const smooth = (n: number) => {
  const c = Math.min(1, Math.max(0, n));
  return c * c * (3 - 2 * c);
};

export function createPassingThing(
  root: TransformNode,
  grips: Readonly<Record<Side, TransformNode>>,
  shown?: (meshes: AbstractMesh[]) => void,
) {
  const scene = root.getScene(),
    handover = loadHandover(scene);
  let now:
    | {
        thing: PassingThing;
        side: Side;
        t: number;
        low: boolean;
        abort: AbortController;
        node: TransformNode;
        /** Half its thickness, once it is there. */
        half?: number;
        /** Half its breadth, and whether it stands taller than that: a bottle, a flask. */
        wide?: number;
        tall?: boolean;
        /** Used at the mouth, not at the suit. */
        mouth: boolean;
        /** The floor draws it until the hand has it. */
        from?: { drawn: () => void };
        bearer?: LoadBearer;
        dispose?: () => void;
      }
    | undefined;
  let last: string | undefined;
  const stop = () => {
    if (!now) return;
    now.abort.abort();
    now.from?.drawn();
    now.bearer?.release();
    now.dispose?.();
    now.node.dispose();
    now = undefined;
  };
  function start(
    thing: PassingThing,
    side: Side,
    place: Vector3,
    low: boolean,
    mouth: boolean,
  ) {
    stop();
    const d = itemDefinitionOf({ definitionId: thing.what });
    if (!d) return;
    const node = new TransformNode("crew-thing", scene);
    node.parent = root.parent;
    node.rotationQuaternion = new Quaternion();
    node.setEnabled(false);
    const mine = (now = {
      ...{ thing, side, low, mouth, node, t: 0, abort: new AbortController() },
      from:
        thing.way === "take"
          ? handover.take("item", thing.what, place)
          : undefined,
      bearer:
        thing.way === "give"
          ? handover.bear("item", thing.what, () => place)
          : undefined,
    } as NonNullable<typeof now>);
    void loadGroundItem(scene, d)
      .then(({ asset, root: model }) => {
        const dispose = () => {
          model.dispose();
          asset.dispose();
        };
        if (now !== mine) return dispose();
        layDown(model, d);
        model.computeWorldMatrix(true);
        for (const mesh of model.getChildMeshes())
          mesh.computeWorldMatrix(true);
        const { min, max } = model.getHierarchyBoundingVectors(true);
        model.parent = node;
        // By its middle.
        model.position.subtractInPlace(min.add(max).scale(0.5));
        mine.half = (max.y - min.y) / 2;
        mine.wide = Math.max(max.x - min.x, max.z - min.z) / 2;
        mine.tall = mine.half > mine.wide;
        mine.dispose = dispose;
        for (const mesh of model.getChildMeshes()) {
          mesh.isPickable = false;
          mesh.metadata = { ...mesh.metadata, partId: "crew-thing" };
        }
        shown?.(model.getChildMeshes());
      })
      .catch(() => undefined);
  }
  const at = new Vector3(),
    scale = new Vector3(),
    turn = new Quaternion(),
    tipped = new Quaternion(),
    beside = new Vector3();
  /** How far its top is turned to the body, radians. */
  const tip = ({ thing, tall, mouth }: NonNullable<typeof now>) =>
    thing.way !== "use" || !tall ? 0 : mouth ? DRINKS : FILLS;
  return {
    /** What was passed before this body came into sight is over. */
    forget(key: string | undefined) {
      last = key;
    },
    get passing() {
      return (
        now && {
          side: now.side,
          low: now.low,
          times: timesOf(now),
          t: now.t,
          way: now.thing.way,
        }
      );
    },
    /** For a thing that is used: from where its top goes to the grip that holds its middle. */
    get hold() {
      if (!now) return Vector3.ZeroReadOnly;
      const { half = 0.1, wide = 0.05, side } = now,
        a = tip(now);
      return a
        ? new Vector3(
            (side === "R" ? 1 : -1) * (IN_PALM + wide),
            -Math.cos(a) * half,
            -Math.sin(a) * half,
          )
        : new Vector3(0, -IN_PALM - half * 0.5, -wide);
    },
    stop,
    /** Before the hands move. `place`: where it comes from or goes to, `heightM` over the floor. */
    step(
      dt: number,
      thing: PassingThing | undefined,
      side: Side,
      place: Vector3 | undefined,
      heightM: number,
      mouth = false,
    ) {
      if (now) {
        now.t += dt;
        const { over } = timesOf(now);
        if (now.t >= over || !place) stop();
      }
      if (thing && thing.key !== last) {
        last = thing.key;
        if (place)
          start(
            thing,
            side,
            place,
            thing.way !== "use" && heightM < LOW_M,
            mouth,
          );
      }
    },
    /** After the hands have moved: it lies in the palm. */
    follow() {
      if (!now) return;
      const { t, thing, half, node, side, low } = now,
        { holds, back } = timesOf(now),
        takes = thing.way === "take",
        uses = thing.way === "use",
        // Back at the pocket it goes in; out of it, it comes at the start.
        out = Math.min(
          uses || !takes ? smooth((t - 0.1) / 0.16) : 1,
          uses || takes ? smooth((back - t) / 0.16) : 1,
        ),
        held = takes
          ? t >= holds && t < back
          : t > 0.1 && t < (uses ? back : holds);
      const visible = held && half !== undefined;
      if (takes && t >= holds) now.from?.drawn();
      if (!takes && t >= holds) now.bearer?.release();
      node.setEnabled(visible);
      if (!visible) return;
      grips[side].computeWorldMatrix(true).decompose(scale, undefined, at);
      root.computeWorldMatrix(true).decompose(scale, turn);
      node.position.copyFrom(at);
      // On the palm when it is carried, under it when it lies low.
      node.position.y +=
        (low && Math.abs(t - holds) < 0.2 ? -1 : 1) * (IN_PALM + half * 0.5);
      node.rotationQuaternion!.copyFrom(turn);
      const angle = tip(now);
      if (angle) {
        // It tips on the way up, and is upright again before the pocket.
        const tips = Math.min(
          smooth((t - 0.16) / 0.24),
          smooth((holds + 0.2 - t) / 0.2),
        );
        beside
          .set((side === "R" ? -1 : 1) * (IN_PALM + now.wide!), 0, 0)
          .applyRotationQuaternionInPlace(turn)
          .addInPlace(at);
        Vector3.LerpToRef(node.position, beside, tips, node.position);
        Quaternion.RotationAxisToRef(Vector3.Right(), angle * tips, tipped);
        turn.multiplyToRef(tipped, node.rotationQuaternion!);
      }
      node.scaling.setAll(IN_POCKET + (1 - IN_POCKET) * out);
    },
  };
}
/** Where the hand is: at the place or at the pocket, in the frame of the body. */
export function passingHand(
  {
    side,
    times,
    t,
    way,
  }: NonNullable<ReturnType<typeof createPassingThing>["passing"]>,
  place: Vector3,
): { at: Vector3; there: boolean } | undefined {
  if (t >= times.back) return undefined;
  // Out of the pocket first, and there at the same moment as for a take.
  const there =
    way === "take"
      ? t < times.holds
      : t > 0.18 && t < times.holds + (way === "use" ? 0 : 0.06);
  if (way === "give" && t >= times.holds + 0.06) return undefined;
  return {
    there,
    at: there
      ? place
      : new Vector3(
          side === "R" ? POCKET[0] : -POCKET[0],
          POCKET[1],
          POCKET[2],
        ),
  };
}
