/**
 * The tooltip beside an object (#864): which object is meant and what its rows
 * say. What an object offers comes from `station-objects.ts` and `ship-tip.ts`,
 * the rules from `@sidereal/sim/object-actions`. The server checks every
 * command again.
 */
import type { ActionTipRow } from "@sidereal/canvas-ui/kit";
import {
  type ActionTarget,
  type ActorCondition,
  chooseActionTarget,
  type ObjectAction,
  objectActions,
  type OfferedAction,
  POINTER_M,
  type TargetChoice,
} from "@sidereal/sim/object-actions";
import type { StorageShortcut } from "@sidereal/sim/storage-shortcuts";
import type { TractorTargetKind } from "@sidereal/sim/tractor-beam";
import type { CarryAction } from "./crew-carry";
import type { FixtureAction } from "./station-arena";

/** What the client sends or opens for a row. */
export type TipCommand =
  | { kind: "stand" }
  | { kind: "helm" }
  /** One of the commands for a selected object, by its own name. */
  | { kind: "object"; action: string }
  /** A seat of a station. */
  | { kind: "seat"; objectId: string }
  | { kind: "treatment"; objectId: string; expectedPrice: number }
  /** A seat or a light of a ship. */
  | { kind: "place"; objectId: string; action: string; revision: bigint }
  | { kind: "button"; shipId: string; deviceId: string }
  | { kind: "panel"; panel: string; focus?: string; screenId?: string }
  | { kind: "container"; id: string }
  /** Everything in it that fits into the own bags. */
  | { kind: "take-all"; id: string }
  /** What a locker, a rack or a stand does without its window. */
  | {
      kind: "storage";
      containerId: string;
      /** A rack of a station: the server fills it first. */
      rackId?: string;
      shortcut: Pick<StorageShortcut, "id" | "slotId">;
    }
  | { kind: "fixture"; action: FixtureAction }
  | { kind: "lock"; id: string }
  | { kind: "door"; id: string }
  | { kind: "lift"; id: string; deck: number }
  | { kind: "airlock"; stationId: string }
  | { kind: "shuttle" }
  | { kind: "drill"; on: boolean }
  /** Another camera on a screen. */
  | { kind: "screen"; screenId: string; slot: number; cameraId: string }
  /** The same on the own ship, only for this player: `<screen>:<slot>`. */
  | { kind: "ship-screen"; slot: string; cameraId: string }
  /** Pull a pile in space, or let go of it. */
  | { kind: "beam"; pile: string }
  /** Repair a damaged production machine on the current deck. */
  | { kind: "repair-machine"; lineId: string; machineId: string }
  /** The projector of the flown ship brings it into the hold. */
  | { kind: "collect"; pile: string }
  /** A load in the own arms. */
  | ({ kind: "carry" } & CarryAction)
  /** Personal tractor beam actions (no window: tooltip actions and refusal lines only). */
  | {
      kind: "tractor";
      action: "engage" | "pull" | "rotate" | "snap" | "release";
      targetKind: TractorTargetKind;
      targetId: string;
    }
  /** A drone bay of the flown ship dispatches a drone to bring it in. */
  | { kind: "drone-collect"; pile: string }
  /** Cut a vein on a nearby asteroid rock with an installed mining laser. */
  | { kind: "mine-start"; rockId: string }
  /** Carve a massive rock on the way to where the pointer is. */
  | { kind: "carve"; rockId: string }
  /** Stop active mining laser(s) on the flown ship. */
  | { kind: "mine-stop"; mountId?: string }
  /** Reveal a hidden loot crate, wreck, or scrap find on a nearby rock. */
  | { kind: "mine-find"; rockId: string };
export interface TipOffer extends OfferedAction {
  run: TipCommand;
  /** The ship wiring connects this button to a door or airlock. */
  passage?: boolean;
}
/** x, y as on the deck, heights from its floor: from, to. */
export type TipBox = readonly [
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
];
export interface TipObject {
  /** As the picture knows it, so that a click and the pointer find it. */
  id: string;
  name: string;
  /** Under the name: who that is, "Cook, Food terrace". */
  note?: string;
  /** Used where the picture has no such object, or to mean a part of it. */
  box: TipBox;
  /** The box is a part of the object, for example one of four lockers. */
  part?: boolean;
  /** The colour of whoever owns it. */
  accent?: string;
  /** The character sits on it. */
  own?: boolean;
  /** A private offer for this character with no object in the scene. */
  personal?: boolean;
  /** The own beam holds it. */
  held?: boolean;
  /** It is in the arms: its first action stays there beside whatever else is meant. */
  carried?: boolean;
  /** Its refusal is news to somebody who walks up to it: a door that stays shut,
   * a lift without power. A chair that is taken shows that by itself. */
  speaks?: boolean;
  /** Only when it is asked for: nobody passes a reactor to switch it off. */
  quiet?: boolean;
  /** A way in that somebody floats in front of. In space the pointer steers the suit and the
   * door is under a roof: the door is meant without pointing at it, also with a gun in hand. */
  facingBody?: boolean;
  /** The pointer means it from any distance. */
  farOff?: boolean;
  /** Higher wins among unpointed near targets (e.g. airlock cycle over locker). */
  priority?: number;
  /** Beside this one the way the character looks decides which thing is meant. */
  byFacing?: boolean;
  offers: readonly TipOffer[];
}
export interface TipInput {
  /** What is about the character, nearest or not. */
  near: readonly TipObject[];
  /** Any object by its id, from any distance. */
  object: (id: string) => TipObject | undefined;
  actor: ActorCondition;
  at: { x: number; y: number };
  /** Radians, `atan2(dx, dy)` as the character looks. */
  facing: number;
  selected?: string;
  pointer?: string;
  previous?: string;
  mode?: "pointer" | "nearest" | "aim";
}
export interface ObjectTip {
  object: TipObject;
  by: TargetChoice["by"];
  rows: ActionTipRow[];
  /** The way out of the seat or the helm, while something else is shown. It stands at its own
   * place. A distant target must not turn an attempted interaction into leaving the helm. */
  leave?: ActionTipRow;
  /** The command of a row, by its id. */
  commands: ReadonlyMap<string, TipCommand>;
}

/** A box about a point, metres. */
export const boxAt = (
  x: number,
  y: number,
  halfM = 0.35,
  z0 = 0,
  z1 = 1,
): TipBox => [x - halfM, y - halfM, z0, x + halfM, y + halfM, z1];
/** Metres from a point to a box on the floor. */
export const boxGapM = (b: TipBox, x: number, y: number) =>
  Math.hypot(Math.max(b[0] - x, 0, x - b[3]), Math.max(b[1] - y, 0, y - b[4]));

export const personalTip = (thing: TipObject) =>
  !!(thing.own || thing.carried || thing.held || thing.personal);

/** A point without extent records a distance but supplies no hit area. */
export function hasTipArea({ box }: TipObject) {
  return box.every(Number.isFinite) && (box[3] > box[0] || box[4] > box[1]);
}

/** A precise scene hit comes first. Every other offer can use its bounds,
 * whatever id the server supplied. The helm picks rocks and piles in space
 * separately, so a large rock cannot cover the deck in the interior view. */
export function projectedTips(
  { near, at, actor }: Pick<TipInput, "near" | "at" | "actor">,
  mode: TipInput["mode"],
) {
  if (mode === "nearest") return [];
  return near.filter(
    (thing) =>
      !personalTip(thing) &&
      thing.offers.length > 0 &&
      (mode !== "aim" || thing.offers.some(passageOffer)) &&
      !(
        actor.pose === "helm" && thing.offers.every((o) => o.verb === "salvage")
      ) &&
      hasTipArea(thing) &&
      (thing.farOff || boxGapM(thing.box, at.x, at.y) <= POINTER_M),
  );
}

/** Something it offers could be done here, or it says why not. */
const answers = (object: TipObject, actions: readonly ObjectAction[]) =>
  actions.some(
    ({ key, reason }) => !!key || (!!object.speaks && reason === "object"),
  );
const rowOf = ({
  id,
  label,
  object,
  detail,
  spoken,
  allowed,
  key,
  why,
}: ObjectAction): ActionTipRow => ({
  id,
  label,
  ...(object !== undefined && { object }),
  ...(detail !== undefined && { detail }),
  ...(spoken !== undefined && { spoken }),
  allowed,
  ...(key && { key }),
  ...(why && { why }),
});

/** A shot must never open a shop, operate a lock or call a shuttle. */
const passageOffer = ({ run, passage }: TipOffer) =>
  run.kind === "door" ||
  run.kind === "lift" ||
  run.kind === "airlock" ||
  !!passage;

export function readObjectTip(input: TipInput): ObjectTip | undefined {
  const { near, actor, at, pointer, mode = "nearest" } = input,
    aiming = mode === "aim",
    selected = aiming ? undefined : input.selected;
  if (actor.dead) return undefined;
  const known = new Map<string, TipObject>();
  for (const thing of near)
    if (
      mode === "nearest" ||
      thing.id === pointer ||
      thing.id === selected ||
      thing.facingBody ||
      (!aiming && (personalTip(thing) || !hasTipArea(thing)))
    )
      known.set(thing.id, thing);
  for (const id of [selected, pointer]) {
    const object = id && !known.has(id) ? input.object(id) : undefined;
    if (object) known.set(object.id, object);
  }
  const lists = new Map<string, ObjectAction[]>();
  const targets = [...known.values()].flatMap((object): ActionTarget[] => {
    const actions = objectActions(
      aiming ? object.offers.filter(passageOffer) : object.offers,
      actor,
    );
    // A chair behind glass offers nothing, and neither does a flower pot.
    if (!actions.length) return [];
    lists.set(object.id, actions);
    const { box } = object,
      x = (box[0] + box[3]) / 2,
      y = (box[1] + box[4]) / 2;
    return [
      {
        id: object.id,
        distanceM:
          object.farOff && object.id === pointer ? 0 : boxGapM(box, at.x, at.y),
        bearing: Math.atan2(x - at.x, y - at.y),
        // A missing area must not strand a usable offer. A real area outside
        // the picture or in a hidden room never qualifies for this fallback.
        usable:
          !object.quiet &&
          answers(object, actions) &&
          (mode === "nearest" ||
            object.facingBody ||
            personalTip(object) ||
            !hasTipArea(object)),
        own: object.own,
        held:
          object.held ||
          (mode !== "nearest" && object.facingBody) ||
          (mode === "pointer" && (object.carried || object.personal)),
        priority: object.priority,
        byFacing: object.byFacing,
      },
    ];
  });
  const choice = chooseActionTarget({
      targets,
      facing: input.facing,
      selected,
      pointer,
      previous: input.previous,
      nearest: !aiming,
    }),
    object = choice && known.get(choice.id);
  if (!choice || !object) return undefined;
  const actions = lists.get(object.id)!,
    rows = actions.map(rowOf),
    seat =
      aiming || object.own || object.carried
        ? undefined
        : (near.find(({ own }) => own) ?? near.find(({ carried }) => carried)),
    [way] = seat ? objectActions(seat.offers, actor) : [],
    taken =
      way &&
      (actions.some(({ key }) => key === way.key) ||
        (actor.pose === "helm" &&
          actions.some(({ reason }) => reason === "far"))),
    leave = way && rowOf(taken ? { ...way, key: undefined } : way);
  const runs = new Map<string, TipCommand>(
    [...object.offers, ...(seat?.offers ?? [])].map(({ id, run }) => [id, run]),
  );
  return {
    object,
    by: choice.by,
    rows,
    ...(leave && { leave }),
    commands: new Map(
      [...actions, ...(way ? [way] : [])].flatMap(({ id, allowed }) =>
        allowed ? [[id, runs.get(id)!] as const] : [],
      ),
    ),
  };
}

/** Whether the tooltip would show something this object offers, with the pointer
 * on it. What offers nothing, or is too far away for a tooltip, is not outlined. */
export function pointerOffers(
  here: Pick<TipInput, "near" | "object" | "actor" | "at">,
  id: string,
  selected?: string,
  mode: TipInput["mode"] = "pointer",
): boolean {
  const tip = readObjectTip({
    ...here,
    facing: 0,
    pointer: id,
    selected,
    mode,
  });
  return (
    tip?.by === "pointer" &&
    tip.object.id === id &&
    tip.rows.some((row) => tip.object.offers.some((o) => o.id === row.id))
  );
}

/** The own seat or the helm, for whoever sits there. */
export const ownSeatObject = (
  pose: "seated" | "helm",
  at: { x: number; y: number },
  id = "own-seat",
  name = pose === "helm" ? "Helm" : "Seat",
): TipObject => ({
  id,
  name,
  box: boxAt(at.x, at.y, 0.3, 0, 1),
  own: true,
  offers: [
    pose === "helm"
      ? {
          id: "leave-helm",
          verb: "leave-helm",
          label: "Leave the helm",
          distanceM: 0,
          reachM: 1,
          run: { kind: "helm" },
        }
      : {
          id: "stand",
          verb: "stand",
          label: "Stand up",
          distanceM: 0,
          reachM: 1,
          run: { kind: "stand" },
        },
  ],
});

/** Recheck the current offer against the last frame. An invisible row or a
 * different object that moved under a still pointer cannot take the press. */
export function shownAction(
  tip: ObjectTip,
  painted:
    | { id?: string; rows: readonly ActionTipRow[]; leave?: ActionTipRow }
    | undefined,
  id: string,
) {
  return (
    painted?.id === tip.object.id &&
    [...painted.rows, painted.leave].some(
      (row) => row?.key === "E" && row.allowed && row.id === id,
    )
  );
}
