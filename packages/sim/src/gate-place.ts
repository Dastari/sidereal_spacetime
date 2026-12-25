/**
 * Where a jump gate may stand, and which gates lead to each other (#876, #1490). Pure: the map in
 * developer mode says it while one works, and the server decides it when the map goes live.
 */
import { gateLook } from "@sidereal/content/jump-gates";
import { STATION_DOCKING } from "./station-docking";
import type { GatePose } from "./jump-gate";

/** Round a gate nobody shoots, and nothing else stands there. */
export const GATE_CLEAR_M = STATION_DOCKING.noWeaponsM;
/** Two gates never share that space. */
export const GATES_APART_M = 2 * GATE_CLEAR_M;

export interface GatePlace extends GatePose {
  id: string;
  look?: string;
}
export interface GateSurroundings {
  worlds: readonly {
    name: string;
    x: number;
    y: number;
    height: number;
    radius: number;
  }[];
  gates: readonly { id: string; name: string; x: number; y: number }[];
  /** From a point to the outline of each station that is not a part of a gate. */
  stations?: readonly {
    name: string;
    distanceM: (at: { x: number; y: number }) => number;
  }[];
}
const far = (m: number) =>
  m < 1000 ? `${Math.ceil(m)} m` : `${(m / 1000).toFixed(1)} km`;

/** Why a gate cannot stand here, in plain words. Empty: it can. */
export function gatePlaceProblems(
  gate: GatePlace,
  { worlds, gates, stations = [] }: GateSurroundings,
): string[] {
  if (![gate.x, gate.y, gate.heading].every(Number.isFinite))
    return ["It has no place or no direction"];
  const out: string[] = [];
  if (!gateLook(gate.look)) out.push("It needs a look");
  const near = (name: string, m: number, clearM: number) => {
    if (m < clearM)
      out.push(`${name} is too near. ${far(clearM - m)} more room is needed`);
  };
  for (const w of worlds)
    near(
      w.name,
      Math.hypot(w.x - gate.x, w.y - gate.y, w.height) - w.radius,
      GATE_CLEAR_M,
    );
  for (const s of stations) near(s.name, s.distanceM(gate), GATE_CLEAR_M);
  for (const other of gates)
    if (other.id !== gate.id)
      near(
        other.name,
        Math.hypot(other.x - gate.x, other.y - gate.y),
        GATES_APART_M,
      );
  return out;
}

/** Where every gate leads: "" is nowhere. */
export type GateLinks = ReadonlyMap<string, string>;
/**
 * Gates lead to each other in pairs: whoever connects one connects the other, and gates that led to one
 * of the two before lead nowhere afterwards. `wishes` say where some gates lead from now on. Throws what
 * does not go together; `nameOf` gives the words for it.
 */
export function connectGates(
  now: GateLinks,
  wishes: GateLinks,
  nameOf: (id: string) => string,
): Map<string, string> {
  const links = new Map(now);
  const letGo = (id: string, except?: string) => {
    for (const [other, to] of links)
      if (to === id && other !== except) links.set(other, "");
  };
  // First what is taken apart, so that both ends are free for something new.
  for (const [id, to] of wishes)
    if (!to) {
      links.set(id, "");
      letGo(id);
    }
  const wanted = [...wishes].filter(([, to]) => to);
  for (const [id, to] of wanted) {
    if (id === to) throw new Error(`${nameOf(id)} cannot lead to itself`);
    if (!links.has(to))
      throw new Error(`${nameOf(id)} leads to a gate that is not there`);
    const back = wishes.get(to);
    if (back && back !== id)
      throw new Error(
        `${nameOf(id)} leads to ${nameOf(to)}, but ${nameOf(to)} leads to ${nameOf(back)}`,
      );
    const rival = wanted.find(([other, t]) => t === to && other !== id);
    if (rival)
      throw new Error(
        `${nameOf(id)} and ${nameOf(rival[0])} cannot both lead to ${nameOf(to)}`,
      );
  }
  for (const [id, to] of wanted) {
    links.set(id, to);
    links.set(to, id);
    letGo(id, to);
    letGo(to, id);
  }
  return links;
}
