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
  | "mouth"; // a bay open to space: only the cornice crosses it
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
}
export type FacadeKind =
  "atrium" | "buttress" | "gate" | "service" | "plate" | "cabins" | "mouth";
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
const GRATE = ["keel.grate.4", 4] as const;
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
    s ? `${s.behind}|${!!s.glass}|${!!s.tall}|${s.code ?? ""}` : "";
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
  const fixed = ({ decks }: Zone) =>
    decks.some((s) => s?.behind === "gate" || s?.behind === "mouth");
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
/** Kinds that suit a stretch: the middle first, then what stands beside it. */
function kinds(stretch: FacadeStretch | undefined): [FacadeKind, FacadeKind] {
  if (!stretch) return ["plate", "service"];
  if (stretch.behind === "gate" || stretch.behind === "mouth")
    return [stretch.behind, stretch.behind];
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
    ["plate.b.4", 4],
  ],
  plate: [
    ["plate.a.6", 6],
    ["plate.b.6", 6],
    ["plate.a.4", 4],
    ["louvre.4", 4],
    ["plate.a.6", 6],
    ["plate.b.4", 4],
  ],
  cabins: [
    ["cabin.4", 4],
    ["cabin.4", 4],
    ["plate.b.4", 4],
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
    parts: FacadePart[] = [],
    blocks: (FacadeBlock & { zone: Zone })[] = [];
  const put = (
    id: string,
    at: number,
    width: number,
    made: number,
    more: { z?: number; decks?: 1 | 2; room?: string; text?: string } = {},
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
  const all = zones(spec);
  for (const zone of all) {
    const lead =
        zone.decks.find((s) => s?.behind === "gate" || s?.behind === "mouth") ??
        zone.decks.find(isGlass) ??
        zone.decks.find(Boolean),
      [middle, side] = kinds(lead),
      from = Math.max(first, zone.from),
      to = Math.min(last, zone.to);
    if (to - from < 0.01) continue;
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
  const pylons: number[] = [];
  const free = (block: FacadeBlock | undefined) =>
    !!block && block.kind !== "gate" && block.kind !== "mouth";
  const room = (block: FacadeBlock) => block.to - block.from;
  blocks.forEach((block, i) => {
    const before = blocks[i - 1];
    if (!free(block)) return;
    if (before && free(before)) {
      if (Math.min(room(block), room(before)) >= 5)
        pylons.push(block.from - PYLON / 2);
    } else if (before) {
      if (room(block) >= 6) pylons.push(block.from + 0.4);
    } else if ((ends[0] === "free" || ends[0] === "cap") && room(block) >= 6)
      pylons.push(block.from);
    const after = blocks[i + 1];
    if (
      after
        ? !free(after) && room(block) >= 9
        : (ends[1] === "free" || ends[1] === "cap") && room(block) >= 9
    )
      pylons.push(block.to - PYLON - (after ? 0.4 : 0));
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
      from = Math.max(
        block.from,
        ...pylons
          .filter((at) => at <= block.from + 0.5)
          .map((at) => at + PYLON),
      ),
      to = Math.min(
        block.to,
        ...pylons.filter((at) => at + PYLON >= block.to - 0.5).map((at) => at),
      ),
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
    if (kind !== "atrium" && kind !== "buttress")
      for (const [a, b] of [
        [block.from, from],
        [to, block.to],
      ] as const)
        if (b - a > 0.05) put("back.1", a, b - a, 1);
    if (width < 0.2) continue;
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
      if (kind === "buttress" && width >= 14 && same) {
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
      more?: { decks: 1; room?: string },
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
    if (kind !== "mouth" && kind !== "gate")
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
      run("sill", [], [from, to], { decks: 1 });
      run("bay", [], [from, to], { decks: 1, room });
    }
    // Over the mouth of a bay the frame is slim: ships pass below it.
    if (kind === "mouth" && tall === 1) run("mouth", [], roof);
    else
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
        width >= 16 ? [GRATE] : [],
        [Math.max(a, from), Math.min(b, stop)],
        { decks: 1 },
      );
    if (centre && width >= 14) put("crest.8", (from + to) / 2 - 4, 8, 8);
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
        put(
          width < 3 ? "room.d" : `room.${name}`,
          from + i * each,
          each,
          width < 3 ? 2 : 4,
          {
            decks: hall ? 2 : 1,
            z: d * DECK,
            room: roomAt(d, from + (i + 0.5) * each) ?? own?.room,
          },
        );
      }
    if (decks === 2 && !hall) lay("floor", from, width);
    // The sets reach behind the pylons, and a wall closes them where the next
    // block has no glass.
    const side = blocks.findIndex(({ from }) => from === block.from),
      open = (b: FacadeBlock | undefined) =>
        b?.kind === "atrium" || b?.kind === "buttress";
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
