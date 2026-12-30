/** The way between star systems over the lanes that somebody knows (#3145). Pure: the caller decides
 * which lanes there are, and which of them this ship can use. */
export interface RouteLane {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** From the gate that takes the ship to the helm on the other side. */
  readonly seconds: number;
  /** Only from `from` to `to`: the gate at the other end is not known. */
  readonly oneWay?: boolean;
}
export interface StarRoute<Lane> {
  readonly lanes: readonly Lane[];
  /** The systems on the way, with both ends. */
  readonly systems: readonly string[];
  readonly seconds: number;
}
/** The quickest way, or nothing when no lane leads there. A lane is flown in both directions,
 * unless it says otherwise. */
export function starRoute<Lane extends RouteLane>(
  lanes: readonly Lane[],
  from: string,
  to: string,
): StarRoute<Lane> | undefined {
  const best = new Map<
      string,
      { seconds: number; lane?: Lane; before?: string }
    >([[from, { seconds: 0 }]]),
    open = new Set([from]);
  while (open.size) {
    let at = "";
    for (const id of open)
      if (!at || best.get(id)!.seconds < best.get(at)!.seconds) at = id;
    if (at === to) break;
    open.delete(at);
    for (const lane of lanes) {
      const next =
        lane.from === at
          ? lane.to
          : lane.to === at && !lane.oneWay
            ? lane.from
            : undefined;
      if (next === undefined || next === at) continue;
      const seconds = best.get(at)!.seconds + Math.max(0, lane.seconds);
      if (seconds >= (best.get(next)?.seconds ?? Infinity)) continue;
      best.set(next, { seconds, lane, before: at });
      open.add(next);
    }
  }
  const end = best.get(to);
  if (!end) return;
  const way: Lane[] = [],
    systems = [to];
  for (let step = end; step.lane; step = best.get(step.before!)!) {
    way.unshift(step.lane);
    systems.unshift(step.before!);
  }
  return { lanes: way, systems, seconds: end.seconds };
}
