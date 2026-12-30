/**
 * What a character can do with one object, on a ship, on a station and in
 * space (#864): one list with a key, whether it can be done from here and now,
 * and if not, why not. The list only describes. It grants nothing: the server
 * checks every request again with its own rules, and what it would refuse must
 * not be offered here.
 */

export type ActionVerb =
  /** Take a seat or a bed. */
  | "sit"
  | "lie"
  /** Get up from the own seat or bed. */
  | "stand"
  /** Take the control seat, and give it back. */
  | "helm"
  | "leave-helm"
  /** Lights, and ship equipment on or off. */
  | "switch"
  /** A button on a ship's wall or hull. */
  | "button"
  /** The button or the crank of a station's door. */
  | "door"
  | "lift"
  | "talk"
  /** Consoles, maps, boards and shop counters: they open a window. */
  | "screen"
  /** Racks, lockers and stands of a station. */
  | "rack"
  /** A cargo crate of a ship. */
  | "crate"
  | "pick-up"
  /** What a lost ship leaves in space. */
  | "salvage"
  /** Through an airlock or a berth: into space, or in from there. */
  | "board";

export type BodyPose =
  "standing" | "crouched" | "seated" | "lying" | "helm" | "space";
export interface ActorCondition {
  pose: BodyPose;
  dead?: boolean;
  /** In a station's lift or on its stairs. */
  way?: "link";
}

export type ActionReason =
  "far" | "blocked" | "stand-up" | "way" | "space" | "aboard" | "object";
/** In the order in which they are checked. `object` brings its own words. */
export const ACTION_REASON_TEXT: Record<
  Exclude<ActionReason, "object">,
  string
> = {
  way: "Not between two decks",
  aboard: "Only from inside",
  space: "Only from outside",
  far: "Too far away",
  "stand-up": "Stand up first",
  blocked: "Something is in the way",
};

/** One thing an object offers, with what is known about it from here. */
export interface OfferedAction {
  /** Unique in this object; the caller finds its command by it. */
  id: string;
  verb: ActionVerb;
  label: string;
  /** Optional named target of this action. Hidden when a heading already names the same thing,
   * shown quietly beside the verb when there is no heading, and always kept when it differs. */
  object?: string;
  /** Optional trailing detail (such as a kit count or price) kept beside the verb. */
  detail?: string;
  /** Optional full spoken words for screen readers (e.g. "Sit on bar stool"). */
  spoken?: string;
  /** Metres, measured as the server measures them for this object. */
  distanceM: number;
  reachM: number;
  /** A wall, a shut door or furniture between. */
  blocked?: boolean;
  /** Why the object itself does not allow it: "Taken", "Staff only". */
  refusal?: string;
  /** For a button: pressed from space, on the outside of the hull. */
  outside?: boolean;
  /** Never on a key: moving or deleting furniture. Otherwise it would move to
   * the key as soon as one is too far away for what the key did before. */
  clickOnly?: boolean;
}
export type ActionKey = "E" | "X";
export interface ObjectAction {
  id: string;
  verb: ActionVerb;
  label: string;
  object?: string;
  detail?: string;
  spoken?: string;
  allowed: boolean;
  /** Only on the first two that are possible and may have one, and in space and
   * at the helm on the first. The others are clicked. */
  key?: ActionKey;
  reason?: ActionReason;
  /** Words for `reason`. */
  why?: string;
}

export interface ActionRules {
  /** What each pose can do. Whoever stands or crouches can do everything that
   * does not need a seat or space. */
  seated: ReadonlySet<ActionVerb>;
  lying: ReadonlySet<ActionVerb>;
  helm: ReadonlySet<ActionVerb>;
  link: ReadonlySet<ActionVerb>;
  /** How far an arm reaches from a seat. */
  armM: number;
}
/** What somebody can do, for the list here and for the checks of the server. The
 * owner decided on 2026-12-24 what an arm reaches from a seat, a bed and the helm. */
export const ACTION_RULES: ActionRules = {
  seated: new Set([
    "stand",
    "switch",
    "button",
    "door",
    "lift",
    "screen",
    "talk",
    "rack",
  ]),
  lying: new Set(["stand", "switch", "button", "door"]),
  helm: new Set(["leave-helm", "switch", "button", "screen"]),
  link: new Set(["door", "lift", "screen", "rack"]),
  armM: 1.3,
};
const sits = (pose: BodyPose): pose is "seated" | "lying" | "helm" =>
  pose === "seated" || pose === "lying" || pose === "helm";
/** How far this can be done from, for a body in this pose: as far as on foot, only
 * an arm's length, or not at all. The server asks this as well. */
export function poseReachM(
  pose: BodyPose,
  verb: ActionVerb,
  reachM: number,
  rules: ActionRules = ACTION_RULES,
): number | undefined {
  if (!sits(pose)) return reachM;
  if (pose === "seated" && verb === "talk" && rules.seated.has(verb))
    return reachM;
  // Not with an arm: the ship's own beam does it.
  if (pose === "helm" && verb === "salvage") return reachM;
  return rules[pose].has(verb) ? Math.min(reachM, rules.armM) : undefined;
}
const SPACE = new Set<ActionVerb>(["button", "board", "crate", "salvage"]);
/** Only for whoever is in that place already. */
const LEAVES: Partial<Record<ActionVerb, readonly BodyPose[]>> = {
  stand: ["seated", "lying"],
  "leave-helm": ["helm"],
};
/** The picture is a little ahead of the server while one walks, so an action is
 * offered this much later than the server would take it. */
export const REACH_MARGIN_M = 0.1;

function refusal(
  offer: OfferedAction,
  actor: ActorCondition,
  rules: ActionRules,
): ActionReason | undefined {
  const { pose, way } = actor,
    { verb } = offer;
  // The own seat is under the body: neither far nor in the way.
  if (LEAVES[verb]) return undefined;
  if (pose === "space") {
    if (!SPACE.has(verb) || (verb === "button" && !offer.outside))
      return "aboard";
  } else if (offer.outside) return "space";
  const reach = poseReachM(pose, verb, offer.reachM, rules);
  // Out of reach on foot as well: then getting up alone would not help.
  if (!(offer.distanceM <= (reach ?? offer.reachM) - REACH_MARGIN_M))
    return "far";
  if (reach === undefined) return "stand-up";
  if (way === "link" && !rules.link.has(verb)) return "way";
  if (offer.blocked) return "blocked";
  return offer.refusal ? "object" : undefined;
}

/** Nobody walks about at the helm. What only hands can do elsewhere is left out there: a grey
 * row on everything aboard would say nothing. What the ship itself does keeps its reason. */
const HANDS = new Set<ActionReason>(["far", "blocked", "stand-up"]);
/** The list for one object, in the order in which the object offers it. */
export function objectActions(
  offers: readonly OfferedAction[],
  actor: ActorCondition,
  rules: ActionRules = ACTION_RULES,
): ObjectAction[] {
  if (actor.dead) return [];
  // At the helm X is the cruise drive, and in space it holds the suit still.
  const keys: ActionKey[] =
    actor.pose === "helm" || actor.pose === "space" ? ["E"] : ["X", "E"];
  return offers.flatMap((offer): ObjectAction[] => {
    const { id, verb, label, object, detail, spoken } = offer,
      own = LEAVES[verb];
    // Nobody is told that they cannot get up from a chair they do not sit on.
    if (own && !own.includes(actor.pose)) return [];
    const reason = refusal(offer, actor, rules);
    if (actor.pose === "helm" && verb !== "salvage" && HANDS.has(reason!))
      return [];
    const extra = {
      ...(object !== undefined && { object }),
      ...(detail !== undefined && { detail }),
      ...(spoken !== undefined && { spoken }),
    };
    if (reason)
      return [
        {
          id,
          verb,
          label,
          ...extra,
          allowed: false,
          reason,
          why:
            reason === "object" ? offer.refusal! : ACTION_REASON_TEXT[reason],
        },
      ];
    const key = offer.clickOnly ? undefined : keys.pop();
    return [{ id, verb, label, ...extra, allowed: true, ...(key && { key }) }];
  });
}
/** What the key does. */
export const defaultAction = (actions: readonly ObjectAction[]) =>
  actions.find(({ key }) => key === "E");

// --------------------------------------------------------- which object is meant

export interface ActionTarget {
  id: string;
  /** Metres from the character to the object, and the direction in radians. */
  distanceM: number;
  bearing: number;
  /** One of its actions can be done from here now, or it has something to say. */
  usable: boolean;
  /** The seat or the helm the character is in. */
  own?: boolean;
  /** It hangs in the own beam: until something else is asked for, it is what is meant. */
  held?: boolean;
  /** Higher wins among unpointed near targets (e.g. airlock cycle over locker). */
  priority?: number;
  /** Beside this one the way the character looks decides, and distance hardly counts. */
  byFacing?: boolean;
}
export interface TargetChoice {
  id: string;
  /** `near`: nobody asked for it, so only its first action is shown. */
  by: "selected" | "pointer" | "held" | "near";
}
/** The pointer passes over many things: only what is about this near answers. */
export const POINTER_M = 4;
/** Metres that a thing straight behind the back counts as farther away. */
const BEHIND_M = 1.2;
/** The same where the way they look decides. */
const TURNED_AWAY_M = 6;
/** Another object must be this much better before the tooltip goes there. */
const STAY_M = 0.35;

/**
 * The object the tooltip belongs to. First what was clicked, from any distance;
 * then what is under the pointer; then the own seat; then what the own beam
 * holds; then the nearest usable thing in front. That last choice stays until another one is clearly better,
 * so it does not jump between two lockers.
 */
export function chooseActionTarget(input: {
  targets: readonly ActionTarget[];
  facing: number;
  selected?: string;
  pointer?: string;
  previous?: string;
  /** Only controls without a pointer may choose a nearby world object. */
  nearest?: boolean;
}): TargetChoice | undefined {
  const { targets, facing } = input,
    find = (id: string | undefined) =>
      id === undefined ? undefined : targets.find((t) => t.id === id);
  const clicked = find(input.selected);
  if (clicked) return { id: clicked.id, by: "selected" };
  const under = find(input.pointer);
  if (under && under.distanceM <= POINTER_M)
    return { id: under.id, by: "pointer" };
  const own = targets.find((t) => t.own);
  if (own) return { id: own.id, by: "near" };
  const held = targets.find((t) => t.held && t.usable);
  if (held) return { id: held.id, by: "held" };
  if (input.nearest === false) return;
  const behindM = targets.some((t) => t.byFacing && t.usable)
    ? TURNED_AWAY_M
    : BEHIND_M;
  const cost = (t: ActionTarget) =>
    t.distanceM + (behindM * (1 - Math.cos(t.bearing - facing))) / 2;
  const prio = (t: ActionTarget) => t.priority ?? 0;
  let best: ActionTarget | undefined;
  for (const t of targets) {
    if (!t.usable) continue;
    if (
      !best ||
      prio(t) > prio(best) ||
      (prio(t) === prio(best) && cost(t) < cost(best))
    )
      best = t;
  }
  const before = find(input.previous);
  if (
    best &&
    before?.usable &&
    prio(before) >= prio(best) &&
    cost(before) <= cost(best) + STAY_M
  )
    best = before;
  return best && { id: best.id, by: "near" };
}
