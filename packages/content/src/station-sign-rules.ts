import type { StationPlan, StationPoint } from "./station-plan";
import type {
  StationFloorLine,
  StationSign,
  StationWays,
  WayNode,
  WayPlace,
} from "./station-wayfinding";

/**
 * How much a station may say at once. Each kind of sign has one job: hanging
 * signs give all directions where ways part, lines show the main routes, and
 * words on the floor name an area at its entrance. The layout follows these
 * numbers for every plan, so a new station is as calm as Keystone.
 */
export const STATION_SIGN_RULES = {
  /** Most words on the floor in one normal view, and the floor it shows. */
  words: 4,
  view: [46, 46],
  /** Most lines side by side. The nearest areas keep theirs all the way. */
  linesBeside: 3,
  /** Lines closer than this run together. */
  besideM: 5.2,
  /** A shorter piece of line leads nobody. */
  leastLineM: 8,
  /** From a junction a hanging sign or a line can be made out this far off. */
  signSeenM: 26,
  lineSeenM: 9,
  /** From a sign across an east-west street to the second board beside it, and
   * the least there may be: nearer than that, one covers part of the other. */
  secondBoardM: 4.8,
  secondBoardLeastM: 3,
} as const;

/**
 * Rooms where a sign that hangs across an east-west street has a second board
 * at a right angle, so that one of the two can be read from every camera
 * direction. On trial in Market Row (#773).
 */
export const SECOND_BOARD_ROOMS: ReadonlySet<string> = new Set(["promw"]);

interface Draft {
  id: string;
  wing: string;
  deck: number;
  district: string;
  points: StationPoint[];
}
const STEP_M = 0.5;
/**
 * Keeps the main lines. Where more than three would lie side by side, an area
 * further off joins in only where its own way begins; a line back to the middle
 * of the station is left out beside any other line, which leads there too.
 */
export function mainLines<T extends Draft>(
  drafts: readonly T[],
  hub: string | undefined,
  /** Is this point inside the area the line leads to? */
  arrived: (draft: T, p: StationPoint) => boolean,
): T[] {
  const { linesBeside, besideM, leastLineM } = STATION_SIGN_RULES;
  const walked = drafts.map((draft) => {
    const samples: { p: StationPoint; axis: 0 | 1; corner: boolean }[] = [];
    for (let i = 0; i + 1 < draft.points.length; i++) {
      const [a, b] = [draft.points[i], draft.points[i + 1]],
        n = Math.max(
          1,
          Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP_M),
        ),
        axis = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 0 : 1;
      for (let k = 0; k <= n; k++)
        samples.push({
          p: [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n],
          axis,
          corner: k === 0 || k === n,
        });
    }
    const near = samples.findIndex(({ p }) => arrived(draft, p));
    // One that goes on by lift or stairs comes after those on this deck.
    return { draft, samples, near: near < 0 ? 1e6 + samples.length : near };
  });
  const order = walked
    .map((_, i) => i)
    .sort(
      (a, b) =>
        Number(drafts[a].district === hub) -
          Number(drafts[b].district === hub) ||
        walked[a].near - walked[b].near ||
        a - b,
    );
  const kept: {
    wing: string;
    deck: number;
    line: number;
    axis: 0 | 1;
    p: StationPoint;
  }[] = [];
  const pieces = new Map<number, StationPoint[][]>();
  for (const index of order) {
    const { draft, samples } = walked[index];
    const most = draft.district === hub ? 1 : linesBeside;
    const others = kept.filter(
      ({ wing, deck }) => wing === draft.wing && deck === draft.deck,
    );
    const crowded = samples.map(({ p, axis }) => {
      const beside = new Set<number>();
      for (const other of others)
        if (
          other.axis === axis &&
          Math.abs(other.p[axis] - p[axis]) <= STEP_M &&
          Math.abs(other.p[1 - axis] - p[1 - axis]) <= besideM
        )
          beside.add(other.line);
      return beside.size >= most;
    });
    // No gap that is shorter than a line may be.
    for (let i = 0; i < crowded.length; i++) {
      if (!crowded[i]) continue;
      let end = i;
      while (crowded[end + 1]) end++;
      if (i && end + 1 < crowded.length && (end - i) * STEP_M < leastLineM)
        crowded.fill(false, i, end + 1);
      i = end;
    }
    const parts: StationPoint[][] = [];
    let part: typeof samples = [];
    const close = () => {
      const long = part.length * STEP_M;
      if (long >= leastLineM || (long && part.length === samples.length)) {
        parts.push(
          part
            .filter((s, i) => s.corner || i === 0 || i === part.length - 1)
            .map(({ p }) => p)
            .filter((p, i, all) => !i || String(p) !== String(all[i - 1])),
        );
        for (const { p, axis } of part)
          kept.push({
            wing: draft.wing,
            deck: draft.deck,
            line: index,
            axis,
            p,
          });
      }
      part = [];
    };
    samples.forEach((sample, i) => {
      if (crowded[i]) close();
      else part.push(sample);
    });
    close();
    pieces.set(index, parts);
  }
  return drafts.flatMap((draft, i) =>
    pieces.get(i)!.map((points, k) => ({
      ...draft,
      id: k ? `${draft.id}/${k + 1}` : draft.id,
      points,
    })),
  );
}

/** A junction where nothing hanging or painted shows the way to an area. */
export interface SignGap {
  /** Where people come in, and where they have to go on. */
  at: StationPoint;
  room: string;
  wing: string;
  deck: number;
  district: string;
  onward: WayNode;
}
/**
 * Walks from every place where people come ashore to every area, and looks at
 * each room where ways part: is there a hanging sign, a line or the entrance
 * itself? What is left gets a word on the floor.
 */
export function stationSignGaps(
  plan: StationPlan,
  ways: StationWays,
  signs: readonly StationSign[],
  lines: readonly StationFloorLine[],
): { gaps: SignGap[]; junctions: number } {
  const { signSeenM, lineSeenM } = STATION_SIGN_RULES;
  const gaps = new Map<string, SignGap>();
  const seen = new Set<string>();
  const far = (a: StationPoint, b: StationPoint) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]);
  for (const berth of plan.berths) {
    if (berth.kind === "cargo" || !ways.rooms.has(berth.room)) continue;
    for (const { id: district } of plan.districts) {
      const start: WayPlace = {
        wing: berth.wing,
        deck: ways.rooms.get(berth.room)!.deck,
        room: berth.room,
        at: berth.at,
      };
      const target = [...ways.rooms.values()]
        .filter((r) => r.district === district)
        .map((r) => ({ id: r.id, step: ways.next(start, r.id) }))
        .filter(({ step }) => step)
        .sort((a, b) => a.step!.distance - b.step!.distance)[0];
      if (!target || ways.rooms.get(berth.room)!.district === district)
        continue;
      let place = start;
      const path = ways.walk(start, target.id)!;
      path.forEach((node, i) => {
        const next = path[i + 1];
        if (path[i - 1]?.across.some(({ node: id }) => id === node.id)) {
          // Off a stair, lift or joint: here the next choice begins.
          const { wing, deck, at } = node;
          place = { wing, deck, room: node.rooms[0], at };
          if (node.kind !== "door") return;
        }
        const { room } = place;
        const go = () => {
          const to = next
            ? (node.rooms.find((r) => r !== room && next.rooms.includes(r)) ??
              room)
            : target.id;
          place = { wing: node.wing, deck: node.deck, room: to, at: node.at };
        };
        const choices = ways.nodesOf
          .get(room)!
          .filter((other) => far(other.at, place.at) > 1);
        const key = `${room}/${place.at.join()}/${district}`;
        if (choices.length > 1 && !seen.has(key)) {
          seen.add(key);
          const here = (p: { wing: string; deck: number }) =>
            p.wing === place.wing && p.deck === place.deck;
          const onWay = (p: StationPoint, m: number) => {
            // Close to the walk from here to the way on.
            const [dx, dy] = [
                node.at[0] - place.at[0],
                node.at[1] - place.at[1],
              ],
              l2 = dx * dx + dy * dy || 1,
              t = Math.max(
                0,
                Math.min(
                  1,
                  ((p[0] - place.at[0]) * dx + (p[1] - place.at[1]) * dy) / l2,
                ),
              );
            return far(p, [place.at[0] + dx * t, place.at[1] + dy * t]) <= m;
          };
          const told =
            // The entrance itself, with its board and its area's name.
            (!next && far(node.at, place.at) <= signSeenM) ||
            signs.some(
              (sign) =>
                here(sign) &&
                sign.room === room &&
                onWay(sign.at, signSeenM / 2) &&
                sign.faces[sign.across[0]].rows.some(
                  (row) =>
                    row.to.district === district ||
                    row.more?.some((more) => more.district === district),
                ),
            ) ||
            lines.some(
              (line) =>
                here(line) &&
                line.tile.district === district &&
                line.points.some((p) => far(p, node.at) <= lineSeenM * 2) &&
                line.points.some((p) => onWay(p, lineSeenM)),
            );
          if (!told)
            gaps.set(`${room}/${node.id}/${district}`, {
              at: place.at,
              room,
              wing: place.wing,
              deck: place.deck,
              district,
              onward: node,
            });
        }
        go();
      });
    }
  }
  return { gaps: [...gaps.values()], junctions: seen.size };
}
