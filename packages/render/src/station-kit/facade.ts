/**
 * Composes the outside of a station from large blocks: first the masses (base,
 * cornice, pylons, corners), then one block kind for each stretch by what lies
 * behind it, then its panels, then a few details. Pure: the same wall is always
 * the same picture. A stretch depends on itself and on its neighbours only, so
 * a new room changes the wall it stands in and nothing else.
 */
import { stationSeed } from "../station/layout";

/** What people know a wall by from outside. */
export type FacadeBehind =
  | "hall" // where people walk
  | "cabins" // small rooms with a window each
  | "plant" // machines
  | "freight"
  | "gate" // an airlock in the wall: nothing may stand here
  | "mouth" // a bay open to space: only the cornice crosses it
  | "channel"; // the storey under a mouth whose floor has a channel: it stays below the hulls
/** Part of one deck of a wall. */
export interface FacadeStretch {
  from: number;
  to: number;
  behind: FacadeBehind;
  room: string;
  glass?: boolean;
  /** The room reaches through the deck above as well. */
  tall?: boolean;
  /** Printed large on the plates of this stretch. */
  code?: string;
  /** Of a mouth: a channel runs out here, so no sill stands in its way. */
  channel?: true;
  /** Of a mouth two storeys high: which half this is. Nothing crosses between them. */
  half?: "low" | "high";
  /** The mouth of a bay lies right above: nothing may stand on this wall. */
  underMouth?: boolean;
  /** Of a gate: metres to each side of its middle where nothing may stand out
   * from the wall: a collar slides here, or people step out. */
  clearM?: number;
}
/** How a wall ends: a square corner that a corner piece closes, a free end, a
 * neighbour in line that already has a pylon there, a free end whose roof edge
 * runs on round a corner (cap), or an inner corner where
 * the frame of the next wall takes over. */
export type FacadeEnd = "corner" | "cap" | "free" | "joined" | "inner";
export interface FacadeSpec {
  length: number;
  /** Stretches of each deck, the lowest deck first. One or two decks. */
  decks: readonly (readonly FacadeStretch[])[];
  ends: readonly [FacadeEnd, FacadeEnd];
  /** Where nothing lies below the wall: the hull reaches further down. */
  keel?: readonly (readonly [from: number, to: number])[];
  /** The glass runs on round the corner at this end. */
  glassCorners?: readonly [boolean, boolean];
  /** Small figures behind the glass. */
  people?: boolean;
}
export type FacadeKind =
  | "atrium"
  | "buttress"
  | "gate"
  | "beside" // the flat wall next to a gate
  | "service"
  | "plate"
  | "cabins"
  | "mouth"
  | "channel";
export interface FacadeBlock {
  kind: FacadeKind;
  from: number;
  to: number;
  /** The middle of a long stretch. */
  centre?: true;
}
export interface FacadePart {
  id: string;
  /** Metres along the wall and above the lowest floor. */
  at: number;
  z: number;
  length: number;
  stretch: number;
  /** Glass and what stands behind it: the room it belongs to. */
  room?: string;
  text?: string;
  /** The beam over the mouth of this bay: it opens with its roof. */
  over?: string;
}
export interface Facade {
  blocks: FacadeBlock[];
  parts: FacadePart[];
}

const DECK = 5;
/** How far the frame stands in front of the wall. */
const FRAME = 1.9;
/** Corner pieces fill this much of both walls. */
export const FACADE_CORNER_M = 1;
const PYLON = 2;
/** A long collar keeps this much free where the wall is too short for more. */
const COLLAR_LEAST_M = 7;
const GRATE = ["keel.grate.4", 4] as const,
  POD = ["keel.pod.8", 8] as const,
  BAND = ["keel.band.4", 4] as const;
const VENT = ["base.vent.4", 4] as const,
  BASE_LAMP = ["base.lamp.2", 2] as const,
  LAMP = ["cornice.lamp.2", 2] as const,
  BOX = ["cornice.box.2", 2] as const,
  MARK = ["cornice.mark.4", 4] as const;
/** A block looks best about two and a half times as wide as it is tall. */
const LONGEST = { 1: 15, 2: 24 } as const;
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

interface Zone {
  from: number;
  to: number;
  /** The stretch of each deck. */
  decks: (FacadeStretch | undefined)[];
}
/** Pieces of the wall behind which nothing changes on either deck. */
function zones({ length, decks }: FacadeSpec): Zone[] {
  const cuts = [
      0,
      length,
      ...decks.flat().flatMap(({ from, to }) => [from, to]),
    ]
      .filter((x) => x >= 0 && x <= length)
      .sort((a, b) => a - b)
      .filter((x, i, all) => i === 0 || !near(x, all[i - 1]!)),
    out: Zone[] = [];
  const look = (s: FacadeStretch | undefined) =>
    s
      ? `${s.behind}|${!!s.channel}|${!!s.glass}|${!!s.tall}|${s.code ?? ""}`
      : "";
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [from, to] = [cuts[i]!, cuts[i + 1]!],
      here = decks.map((deck) =>
        deck.find((s) => s.from <= from + 0.01 && s.to >= to - 0.01),
      ),
      last = out.at(-1);
    if (last && here.every((s, d) => look(s) === look(last.decks[d])))
      last.to = to;
    else out.push({ from, to, decks: here });
  }
  // A sliver joins the wider neighbour, unless something moves through it.
  const fixed = ({ decks }: Zone) => decks.some(isWay);
  for (let i = 0; i < out.length;) {
    const zone = out[i]!,
      sides = [out[i - 1], out[i + 1]].filter(
        (z): z is Zone => !!z && !fixed(z),
      );
    if (zone.to - zone.from >= 5 || fixed(zone) || !sides.length) {
      i++;
      continue;
    }
    const wide = sides.reduce((a, b) =>
      b.to - b.from > a.to - a.from ? b : a,
    );
    wide.from = Math.min(wide.from, zone.from);
    wide.to = Math.max(wide.to, zone.to);
    out.splice(i, 1);
    i = 0;
  }
  return out;
}

const isGlass = (s: FacadeStretch | undefined) => !!s?.glass;
type Span = readonly [from: number, to: number];
/** Where no relief may stand, round every gate. */
export function facadeKeepOut({ length, decks }: FacadeSpec): Span[] {
  const gates = decks
    .flat()
    .filter(({ behind }) => behind === "gate")
    .map(({ from, to, clearM = 0 }) => ({ at: (from + to) / 2, clearM }))
    .sort((a, b) => a.at - b.at);
  return gates.map(({ at, clearM }, i) => {
    const side = (next: number | undefined, end: number) => {
      // Two gates share the pylon between them.
      const space = next === undefined ? end : Math.abs(next - at) / 2 + 1;
      return Math.min(
        clearM,
        Math.max(Math.min(clearM, COLLAR_LEAST_M), space - PYLON),
      );
    };
    return [
      at - side(gates[i - 1]?.at, at),
      at + side(gates[i + 1]?.at, length - at),
    ] as const;
  });
}
/** Something passes through this stretch. */
const isWay = (
  s: FacadeStretch | undefined,
): s is FacadeStretch & { behind: "gate" | "mouth" | "channel" } =>
  s?.behind === "gate" || s?.behind === "mouth" || s?.behind === "channel";
/** Cuts the walls beside gates off as stretches of their own. */
function cutBeside(all: readonly Zone[], keep: readonly Span[]) {
  return all.flatMap((zone): (Zone & { beside?: true })[] => {
    if (zone.decks.some(isWay)) return [zone];
    const cuts = [zone.from, zone.to];
    for (const x of keep.flat())
      if (x > zone.from + PYLON - 0.01 && x < zone.to - PYLON + 0.01)
        cuts.push(x);
    cuts.sort((a, b) => a - b);
    return cuts.slice(1).map((to, i) => {
      const from = cuts[i]!,
        // A strip next to a gate is wider than the step out of an airlock.
        beside =
          to - from >= 1.5 &&
          keep.some(([a, b]) => a < to - 0.51 && b > from + 0.51 && b - a > 6);
      return { ...zone, from, to, ...(beside && { beside: true as const }) };
    });
  });
}

/** Kinds that suit a stretch: the middle first, then what stands beside it. */
function kinds(stretch: FacadeStretch | undefined): [FacadeKind, FacadeKind] {
  if (!stretch) return ["plate", "service"];
  if (isWay(stretch)) return [stretch.behind, stretch.behind];
  if (stretch.glass) return ["atrium", "buttress"];
  return stretch.behind === "plant"
    ? ["service", "plate"]
    : stretch.behind === "freight"
      ? ["plate", "service"]
      : ["cabins", "plate"];
}
/** Long stretches get larger blocks and a centre piece, not more blocks. */
function split(length: number, tall: 1 | 2): number[] {
  const most = LONGEST[tall];
  if (length <= most * 1.25) return [1];
  if (length <= most * 5) return [1, 1.5, 1];
  return [1, 1.25, 1.8, 1.25, 1];
}

/** Panels of the closed kinds: id without its height, and its width. */
type Panel = readonly [id: string, width: number];
const PANELS: Record<"service" | "plate" | "cabins", readonly Panel[]> = {
  service: [
    ["louvre.4", 4],
    ["tanks.6", 6],
    ["boxes.4", 4],
    ["grid.4", 4],
    ["pipes.8", 8],
    ["plate.b.4", 4],
  ],
  plate: [
    ["plate.a.6", 6],
    ["badge.8", 8],
    ["plate.b.6", 6],
    ["louvre.4", 4],
    ["plate.a.4", 4],
    ["fans.8", 8],
    ["plate.b.4", 4],
  ],
  cabins: [
    ["lounge.8", 8],
    ["plate.b.4", 4],
    ["cabin.4", 4],
    ["cabin.4", 4],
    ["plate.a.4", 4],
  ],
};
/** Panels that fill a width with little stretch, in an order that never puts
 * the same one more than twice running. */
function panels(kind: keyof typeof PANELS, width: number, seed: number) {
  const order = PANELS[kind],
    out: Panel[] = [],
    start = seed % order.length;
  let sum = 0;
  for (let i = 0; i < 200; i++) {
    const next = order[(start + i) % order.length]!;
    // Stop where stretching costs less than one more panel.
    if (sum + next[1] / 2 > width && out.length) break;
    out.push(next);
    sum += next[1];
  }
  if (width < 3)
    return [["cabin.2", 2] as const].filter(() => kind === "cabins");
  return out;
}

export function composeFacade(spec: FacadeSpec): Facade {
  const { length, ends } = spec,
    tall = Math.min(2, spec.decks.length) as 1 | 2,
    first = ends[0] === "corner" ? FACADE_CORNER_M : 0,
    last = length - (ends[1] === "corner" ? FACADE_CORNER_M : 0),
    keep = facadeKeepOut(spec),
    parts: FacadePart[] = [],
    blocks: (FacadeBlock & { zone: Zone })[] = [];
  const put = (
    id: string,
    at: number,
    width: number,
    made: number,
    more: {
      z?: number;
      decks?: 1 | 2;
      room?: string;
      over?: string;
      text?: string;
    } = {},
  ) => {
    const { z = 0, decks = tall, ...rest } = more;
    parts.push({
      id: `facade.${id}.${decks}`,
      at,
      z,
      length: width,
      stretch: width ? width / made : 1,
      ...rest,
    });
  };

  // Blocks: what they are and how wide.
  for (const zone of cutBeside(zones(spec), keep)) {
    const lead =
        zone.decks.find(isWay) ??
        zone.decks.find(isGlass) ??
        zone.decks.find(Boolean),
      [middle, side] = kinds(lead),
      from = Math.max(first, zone.from),
      to = Math.min(last, zone.to);
    if (to - from < 0.01) continue;
    if (zone.beside) {
      blocks.push({ kind: "beside", from, to, zone });
      continue;
    }
    if (middle === side) {
      blocks.push({ kind: middle, from, to, zone });
      continue;
    }
    const shares = split(to - from, tall),
      total = shares.reduce((a, b) => a + b, 0),
      half = (shares.length - 1) / 2;
    let at = from;
    shares.forEach((share, i) => {
      const next =
          i === shares.length - 1 ? to : at + ((to - from) * share) / total,
        previous = blocks.at(-1)?.kind,
        // A block that stands alone may take either kind.
        other = shares.length === 1 && stationSeed(lead?.room ?? "") % 2 > 0,
        wanted = (i - half) % 2 || other ? side : middle;
      blocks.push({
        // Two stretches of one kind side by side: the second one gives way.
        kind:
          i === 0 && previous === wanted
            ? wanted === middle
              ? side
              : middle
            : wanted,
        from: at,
        to: next,
        zone,
        ...(shares.length > 1 && i === half && { centre: true as const }),
      });
      at = next;
    });
  }

  // Pylons where two blocks meet and at free ends; never in the way of a ship.
  const pylons: number[] = [],
    stand = (at: number) => {
      if (
        !keep.some(([a, b]) => at < b - 0.01 && at + PYLON > a + 0.01) &&
        !pylons.some((other) => Math.abs(other - at) < PYLON + 1.5)
      )
        pylons.push(at);
    },
    open = (block: FacadeBlock) =>
      block.kind === "gate" ||
      block.kind === "mouth" ||
      block.kind === "channel",
    room = (block: FacadeBlock) => block.to - block.from;
  blocks.forEach((block, i) => {
    if (open(block) || block.kind === "beside") return;
    const before = blocks[i - 1],
      after = blocks[i + 1],
      ending = (end: FacadeEnd) => end === "free" || end === "cap",
      gap = (next: FacadeBlock) => (next.kind === "gate" ? 1 : 0.4);
    if (before?.kind === "beside") {
      // The pylon that ends the free strip.
      if (after?.kind === "beside" && room(block) < 8)
        stand((block.from + block.to - PYLON) / 2);
      else if (room(block) >= PYLON) stand(block.from);
    } else if (before && !open(before)) {
      if (Math.min(room(block), room(before)) >= 5)
        stand(block.from - PYLON / 2);
    } else if (before) {
      if (room(block) >= 6) stand(block.from + gap(before));
    } else if (ending(ends[0]) && room(block) >= 6) stand(block.from);
    if (after?.kind === "beside") {
      if (room(block) >= (before ? 8 : PYLON)) stand(block.to - PYLON);
    } else if (after ? open(after) && room(block) >= 9 : ending(ends[1])) {
      if (room(block) >= (after ? 9 : PYLON))
        stand(block.to - PYLON - (after ? gap(after) : 0));
    }
  });
  const seedOf = (block: { zone: Zone }) =>
    stationSeed(...block.zone.decks.map((s) => s?.room ?? "-"));
  pylons.forEach((at, i) => {
    const long = pylons.length > 4 && i % 2 === 1;
    put(long ? "pylon.plain" : "pylon", at, PYLON, PYLON);
  });

  for (const block of blocks) {
    const { kind, zone } = block,
      seed = seedOf(block),
      [from, to] = between(block),
      width = to - from;
    frame(block);
    if (kind === "mouth") {
      const above = zone.decks[1];
      if (tall === 1) continue;
      if (isGlass(above)) glazing(from, to - from, seed, 1, DECK, zone, block);
      else field(kinds(above)[0], from, to - from, seed, 1, DECK, above);
      lay("belt", from, to - from);
      continue;
    }
    if (kind === "channel") {
      lay("channel.wall", from, to - from, 1);
      continue;
    }
    const lit = shows(block);
    // Behind a stage set only the slot beside a pylon needs its own wall.
    const posts = pylons.filter(
        (at) => at < block.to && at + PYLON > block.from,
      ),
      left = lit ? Math.min(from, ...posts) : from,
      right = lit ? Math.max(to, ...posts.map((at) => at + PYLON)) : to;
    for (const [a, b] of [
      [block.from, left],
      [lit ? right : to, block.to],
    ] as const)
      if (b - a > 0.05) put("back.1", a, b - a, 1);
    if (width < 0.2) {
      if (width > 0.005) put("back.1", from, width, 1);
      continue;
    }
    if (kind === "gate") {
      put("gate.3", from, width, 3, { decks: 1 });
      // Above the airlock the wall goes on.
      const above = zone.decks[1];
      if (tall === 2 && isGlass(above))
        glazing(from, width, seed, 1, DECK, zone, block);
      else if (tall === 2)
        field(kinds(above)[0], from, width, seed, 1, DECK, above);
      if (tall === 2) lay("belt", from, width);
      continue;
    }
    if (kind === "beside") {
      beside(block, seed);
      continue;
    }
    const [low, high] = zone.decks,
      same =
        tall === 1 ||
        !high ||
        !low ||
        (isGlass(low) === isGlass(high) &&
          (isGlass(low) ||
            (low.behind === "cabins" || low.behind === "hall") ===
              (high.behind === "cabins" || high.behind === "hall")));
    if (kind === "atrium" || kind === "buttress") {
      if (same) glazing(from, width, seed, tall, 0, zone, block, block.centre);
      else {
        for (const [d, s] of [low, high].entries())
          if (isGlass(s))
            glazing(from, width, seed + d, 1, d * DECK, zone, block);
          else
            field(
              kinds(s)[d]! as FacadeKind,
              from,
              width,
              seed + d,
              1,
              d * DECK,
              s,
            );
        lay("belt", from, width);
      }
      if (kind === "buttress" && width >= 10 && same) {
        // Arms lean to the middle, one pair for every 24 m.
        const pairs = Math.max(1, Math.round(width / 24)),
          part = width / pairs;
        for (let i = 0; i < pairs; i++) {
          const middle = from + (i + 0.5) * part,
            off = Math.max(0, Math.min(part / 2 - 5, part * 0.18));
          put("buttress.l", middle - off - 4, 4, 4);
          put("buttress.r", middle + off, 4, 4);
        }
      }
    } else if (same) field(kind, from, width, seed, tall, 0, low ?? high);
    else {
      field(kinds(low)[0], from, width, seed, 1, 0, low);
      field(kinds(high)[0], from, width, seed + 1, 1, DECK, high);
      lay("belt", from, width);
    }
  }
  return {
    blocks: blocks.map(({ zone: _, ...block }) => block),
    parts,
  };

  /** What the pylons leave of a block. */
  function between(block: FacadeBlock): Span {
    return [
      Math.max(
        block.from,
        ...pylons
          .filter((at) => at <= block.from + 1.1 && at + PYLON > block.from)
          .map((at) => at + PYLON),
      ),
      Math.min(
        block.to,
        ...pylons.filter((at) => at + PYLON >= block.to - 1.1 && at < block.to),
      ),
    ];
  }
  /** Whether a stage set stands behind this block. */
  function shows(block: FacadeBlock & { zone: Zone }) {
    const { kind, zone } = block,
      [from, to] = between(block);
    if (to - from < 0.2) return false;
    return kind === "beside"
      ? zone.decks.some(isGlass)
      : kind === "atrium" || kind === "buttress";
  }
  /** Flat all over: a painted plate next to the gate, then the wall behind a
   * frieze, so that a collar can slide in front of it. */
  function beside(block: FacadeBlock & { zone: Zone }, seed: number) {
    const { from, to, zone } = block,
      i = blocks.findIndex((b) => b.from === from),
      left = blocks[i + 1]?.kind === "gate",
      wing =
        left || blocks[i - 1]?.kind === "gate"
          ? to - from < 4.5
            ? to - from
            : 2
          : 0,
      a = left ? from : from + wing,
      b = left ? to - wing : to,
      [low, high] = zone.decks,
      paint = (d: 0 | 1, at: number, width: number, decks: 1 | 2) => {
        const s = d ? high : low;
        if (isGlass(s))
          glazing(at, width, seed + d, decks, d * DECK, zone, block);
        else
          field(
            kinds(s ?? low)[0],
            at,
            width,
            seed + d,
            decks,
            d * DECK,
            s ?? low,
          );
      };
    if (b - a > 0.2) {
      if (tall === 1 || isGlass(low) === isGlass(high))
        paint(0, a, b - a, tall);
      else {
        paint(0, a, b - a, 1);
        paint(1, a, b - a, 1);
        lay("belt", a, b - a);
      }
      const count = Math.max(1, Math.round((b - a) / 4));
      for (let k = 0; k < count; k++)
        put("frieze.4", a + (k * (b - a)) / count, (b - a) / count, 4);
    }
    if (!wing) return;
    const at = left ? to - wing : from;
    put(`gate.wing.${left ? "l" : "r"}`, at, wing, 2, { decks: 1 });
    if (tall === 2) {
      paint(1, at, wing, 1);
      lay("belt", at, wing);
    }
  }
  function glassCorner(end: -1 | 1) {
    return spec.glassCorners?.[end < 0 ? 0 : 1] ?? false;
  }
  /** Base and cornice of one block, with one lamp in its middle. */
  function frame({
    kind,
    from,
    to,
    centre,
    zone,
  }: FacadeBlock & { zone: Zone }) {
    const room = zone.decks[0]?.room;
    // At an inner corner the frame of the next wall is already there.
    const stop =
      ends[1] === "inner" ? Math.max(from, Math.min(to, length - FRAME)) : to;
    const roof = [
      Math.max(from, ends[0] === "cap" ? FACADE_CORNER_M : 0),
      Math.min(stop, ends[1] === "cap" ? length - FACADE_CORNER_M : length),
    ] as const;
    const run = (
      name: string,
      special: readonly Panel[],
      [from, stop]: readonly [number, number],
      more?: { decks?: 1; room?: string; over?: string },
    ) => {
      const width = stop - from,
        whole = Math.max(1, Math.round(width)),
        made: Panel[] = [];
      if (width < 0.05) return;
      let left = whole;
      const plain = (n: number) => {
        if (name === "keel") for (; n >= 8; n -= 8) made.push([`${name}.8`, 8]);
        for (; n >= 4; n -= 4) made.push([`${name}.4`, 4]);
        if (n >= 2) made.push([`${name}.2`, 2]);
        if (n % 2) made.push([`${name}.1`, 1]);
      };
      const fits = special.filter(([, n]) => n <= whole);
      // Specials stand evenly between plain plates.
      const rest = whole - fits.reduce((sum, [, n]) => sum + n, 0),
        gap = Math.floor(rest / (fits.length + 1));
      for (const panel of fits) {
        plain(gap);
        made.push(panel);
        left -= gap + panel[1];
      }
      plain(left);
      let at = from;
      for (const [id, n] of made) {
        const w = (n * width) / whole;
        put(id, at, w, n, more);
        at += w;
      }
    };
    const width = to - from;
    if (kind !== "mouth" && kind !== "gate" && kind !== "channel")
      run(
        "base",
        width >= 24
          ? [VENT, BASE_LAMP, VENT]
          : width >= 14
            ? [VENT, BASE_LAMP]
            : [VENT],
        [from, stop],
      );
    else if (kind === "mouth") {
      const { channel, half } = zone.decks[0] ?? {},
        // Over another storey its wall ends in the same threshold.
        over = !spec.keel?.some(([a, b]) => a < to - 0.01 && b > from + 0.01);
      if (half === "high") {
        // The mouth goes on below.
      } else if (!channel) run("sill", [], [from, to], { decks: 1 });
      else if (!over) run("channel.sill", [], [from, to], { decks: 1 });
      run("bay", [], [from, to], { decks: 1, room });
    }
    // Over the mouth of a bay the frame is slim: hulls pass below it, and for what
    // stands on them it opens with the roof of the bay (#931).
    if (kind === "mouth" && zone.decks[0]?.half === "low") {
      // The mouth goes on above.
    } else if (kind === "mouth" && tall === 1)
      run("mouth", [], roof, { over: zone.decks[0]?.room });
    else if (kind !== "channel")
      run(
        "cornice",
        width >= 24
          ? [LAMP, BOX, LAMP, MARK, LAMP]
          : width >= 14
            ? [LAMP, MARK, BOX, LAMP]
            : width >= 5
              ? [LAMP]
              : [],
        roof,
      );
    for (const [a, b] of spec.keel ?? [])
      run(
        "keel",
        // A belly under the middle of a long wall, stripes in the paint of
        // the faction beside it and an intake under other wide blocks.
        width >= 18 && centre
          ? width >= 26
            ? [BAND, BAND, POD, BAND, BAND]
            : [BAND, POD, BAND]
          : width >= 14
            ? [GRATE, BAND]
            : [],
        [Math.max(a, from), Math.min(b, stop)],
        { decks: 1 },
      );
    if (centre && width >= 14 && !zone.decks.some((s) => s?.underMouth))
      put("crest.8", (from + to) / 2 - 4, 8, 8);
  }
  function lay(name: string, from: number, width: number, decks = tall) {
    const whole = Math.max(1, Math.round(width));
    let at = 0;
    for (const n of [4, 2, 1])
      for (; whole - at >= n; at += n)
        put(
          `${name}.${n}`,
          from + (at * width) / whole,
          (n * width) / whole,
          n,
          { decks },
        );
  }
  function glazing(
    from: number,
    width: number,
    seed: number,
    decks: 1 | 2,
    z: number,
    zone: Zone,
    block: FacadeBlock,
    centre?: boolean,
  ) {
    const count = Math.max(1, Math.round(width / 2)),
      pane = width / count,
      own = zone.decks[z / DECK] ?? zone.decks[0],
      roomAt = (deck: number, at: number) =>
        spec.decks[deck]?.find((s) => s.from <= at && s.to >= at)?.room;
    for (let i = 0; i < count; i++)
      put("glass.2", from + i * pane, pane, 2, {
        decks,
        z,
        room: roomAt(z / DECK, from + (i + 0.5) * pane) ?? own?.room,
      });
    const hall = decks === 2 && (own?.tall || !zone.decks[1]),
      sets = Math.max(1, Math.round(width / 4)),
      each = width / sets;
    for (let i = 0; i < sets; i++)
      for (const d of decks === 2 && !hall ? [0, 1] : [z / DECK]) {
        // Never three alike side by side; the middle of a long wall has a stair.
        const name =
          centre && hall && i === sets >> 1 ? "c" : "abab"[(seed + i + d) % 4]!;
        const lie = {
          decks: hall ? (2 as const) : (1 as const),
          z: d * DECK,
          room: roomAt(d, from + (i + 0.5) * each) ?? own?.room,
        };
        if (width < 3) put("room.d", from + i * each, each, 2, lie);
        else {
          put(`room.${name}`, from + i * each, each, 4, lie);
          if (spec.people) put(`people.${name}`, from + i * each, each, 4, lie);
        }
      }
    if (decks === 2 && !hall) lay("floor", from, width);
    // The sets reach behind the pylons, and a wall closes them where the next
    // block has no glass.
    const side = blocks.findIndex(({ from }) => from === block.from),
      open = (b: (typeof blocks)[number] | undefined) => !!b && shows(b);
    for (const [end, edge, at] of [
      [-1, block.from, from],
      [1, block.to, from + width],
    ] as const) {
      const gap = Math.abs(edge - at),
        lie = (d: number) => ({
          decks: hall ? (2 as const) : (1 as const),
          z: d * DECK,
          room:
            roomAt(d, Math.min(length - 0.5, Math.max(0.5, at))) ?? own?.room,
        });
      for (const d of decks === 2 && !hall ? [0, 1] : [z / DECK]) {
        if (gap > 0.1) put("room.d", Math.min(edge, at), gap, 2, lie(d));
        const corner =
          edge === first
            ? ends[0] === "corner"
            : edge === last && ends[1] === "corner";
        if (!open(blocks[side + end]) && !(corner && glassCorner(end)))
          put(`room.side.${end < 0 ? "l" : "r"}`, edge, 0, 1, lie(d));
      }
    }
  }
  function field(
    kind: FacadeKind,
    from: number,
    width: number,
    seed: number,
    decks: 1 | 2,
    z: number,
    stretch: FacadeStretch | undefined,
  ) {
    const code = stretch?.code,
      wide = width >= 7 ? 8 : 5,
      text =
        code !== undefined &&
        width >= 4.5 &&
        !parts.some((part) => part.text === code),
      body = width - (text ? wide : 0),
      made =
        text && body < 2.5
          ? []
          : panels(
              kind in PANELS ? (kind as keyof typeof PANELS) : "plate",
              body,
              seed,
            ),
      total = made.reduce((sum, [, n]) => sum + n, 0) + (text ? wide : 0),
      stretchBy = total ? width / total : 1,
      half = Math.floor(made.length / 2);
    if (!total) {
      put("plate.a.4", from, width, 4, { decks, z });
      return;
    }
    let at = from;
    const add = (id: string, n: number, words?: string) => {
      put(id, at, n * stretchBy, n, {
        decks,
        z,
        ...(words !== undefined && { text: words }),
      });
      at += n * stretchBy;
    };
    made.forEach(([id, n], i) => {
      if (text && i === half) add(`code.${wide}`, wide, code);
      add(id, n);
    });
    if (text && !made.length) add(`code.${wide}`, wide, code);
  }
}
