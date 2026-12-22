/** Walk-through scanner gates. The arrow is green when you may pass and red when
 * the gate is closed or refuses somebody; while it is red it does not let anybody
 * through. The server decides, by rules, like for any door. */
export interface CheckpointFacts {
  weaponDrawn: boolean;
  wanted: boolean;
  /** Permits the person carries. */
  permits: readonly string[];
}
export type CheckpointRule =
  | { rule: "no-drawn-weapon" }
  | { rule: "not-wanted" }
  | { rule: "permit"; permit: string };
export type CheckpointReason = "weapon-drawn" | "wanted" | "no-permit";

/** On the developer station nothing is forbidden. */
export const OPEN_CHECKPOINT: readonly CheckpointRule[] = [];

/** Why a person may not pass. Empty: they may. */
export function checkpointReasons(
  rules: readonly CheckpointRule[],
  facts: CheckpointFacts,
): CheckpointReason[] {
  const reasons: CheckpointReason[] = [];
  for (const rule of rules)
    if (rule.rule === "no-drawn-weapon") {
      if (facts.weaponDrawn) reasons.push("weapon-drawn");
    } else if (rule.rule === "not-wanted") {
      if (facts.wanted) reasons.push("wanted");
    } else if (!facts.permits.includes(rule.permit)) reasons.push("no-permit");
  return reasons;
}

/** No state means: open, arrow green, nobody in it. */
export interface StationGateState {
  /** Shut by staff. */
  closed: boolean;
  shows: "ready" | "scan" | "refused";
  since: bigint;
}
export interface StationGateSense {
  /** Somebody who may pass is between the posts. */
  scanning: boolean;
  /** Somebody who may not pass is right in front of it. */
  refused: boolean;
}
/** The scan light stays on this long after the person has left. */
export const GATE_SCAN_MICROS = 1_500_000n;

export const stationGateRed = (gate: StationGateState | undefined) =>
  !!gate && (gate.closed || gate.shows === "refused");

/** One look at a gate. The same object comes back when nothing has to be written. */
export function stepStationGate(
  gate: StationGateState | undefined,
  sense: StationGateSense,
  now: bigint,
): StationGateState | undefined {
  const closed = !!gate?.closed;
  let shows: StationGateState["shows"] = "ready";
  // A scan that has begun is finished first: no barrier on a person.
  if (sense.scanning) shows = "scan";
  else if (sense.refused) shows = "refused";
  else if (gate?.shows === "scan" && now - gate.since < GATE_SCAN_MICROS)
    shows = "scan";
  if (gate && shows === gate.shows) return gate;
  if (shows === "ready" && !closed) return undefined;
  return { closed, shows, since: now };
}
