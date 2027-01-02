/** The station map as a hologram: where it is seen from, and the words over it. What is known, the way and the
 * window around it belong to `station-map.ts`. */
import type {
  StationPlan,
  StationPoint,
  StationRoom,
} from "@sidereal/content/station-plan";
import {
  middle,
  type StationGuide,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import { wingToStation } from "@sidereal/sim/station-structure";
import { clamp } from "./kit/data/interaction";
import {
  createHologramView,
  type HologramFrame,
  type HologramScene,
} from "./kit/data/hologram-view";
import { overlap } from "./kit/data/map-view";
import { fitOrbit, type OrbitCamera } from "./kit/data/orbit-camera";
import { drawIcon } from "./kit/display/icon";
import { nameText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import {
  HOLOGRAM_WALL_M,
  hologramWay,
  OWN_SHIP,
  stationHologram,
  type ShipAtBerth,
  type StationHologram,
} from "./station-hologram";
import { drawRoomTile } from "./station-map-symbols";
import { palette, type CanvasUI } from "./toolkit";

/** What the window knows when it paints. */
export interface HologramMapNow {
  readonly plan: StationPlan;
  /** Changes with the station and with what is known of it. */
  readonly key: string;
  readonly seen?: ReadonlySet<string>;
  readonly here?: WayPlace;
  readonly ownShip?: ShipAtBerth & { readonly name: string };
  readonly chosen?: string;
  readonly guide?: StationGuide;
  /** One deck, or all of them in 3D. */
  readonly deck: number;
  readonly all: boolean;
  /** From straight above. */
  readonly above: boolean;
  /** Painted over the names: pins, signs and what is wrong with a room. */
  readonly over: (frame: HologramMapFrame) => void;
}
export interface HologramMapFrame extends HologramFrame {
  /** Where the name or the sign of a room stands. */
  readonly names: ReadonlyMap<string, Rect>;
  /** A place of the plan, while its deck is lit. */
  spot(
    wing: string,
    deck: number,
    at: StationPoint,
    z?: number,
  ): readonly [number, number] | undefined;
}

const TOP = Math.PI / 2 - 1e-4,
  /** As it is first seen: from the south-west, all decks lower than one alone. */
  YAW = -0.5,
  PITCH_ALL = 0.44,
  PITCH_ONE = 0.8,
  LENS = 26,
  LENS_TOP = 4,
  /** Metres from top to foot around the player. */
  NEAR_SPAN = 78,
  CLOSEST = 14,
  WALLS = HOLOGRAM_WALL_M;
/** Among the names, so that no pin stands on it. */
const YOU = "@you";
const NAME = 15,
  NAME_CHOSEN = 18,
  TILE = 24;

export function createHologramMap(
  ui: CanvasUI,
  options: {
    readonly still: () => boolean;
    readonly select: (id: string) => void;
    readonly context: (
      id: string | undefined,
      at: { readonly x: number; readonly y: number },
    ) => void;
    readonly tap?: (ids: readonly string[]) => void;
    readonly showAll: () => void;
  },
) {
  const view = createHologramView(ui, "station-map", {
    label: "Station map",
    placeId: (id) => `station-map-room-${id}`,
    placeOf: (control) =>
      control.startsWith("station-map-room-")
        ? control.slice("station-map-room-".length)
        : undefined,
    reducedMotion: options.still,
  });
  let hologram: StationHologram | undefined,
    modelKey = "",
    way: ReturnType<typeof hologramWay> | undefined,
    wayOf: StationGuide | undefined,
    wayIn: StationHologram | undefined,
    request: "whole" | "chosen" | "you" | "keep" | undefined = "whole",
    follows = false,
    shape = "",
    walked = "",
    walkedAt = 0,
    /** How much of its light a picture of this size takes. */
    fine = 1;

  const station = (plan: StationPlan, wing: string, at: StationPoint) =>
    wingToStation(
      plan.wings.find(({ id }) => id === wing)!,
      at,
    );
  /** The model of what is known now. Undefined: this station cannot be shown like this. */
  function of(now: Pick<HologramMapNow, "plan" | "key" | "seen" | "ownShip">) {
    const { ownShip } = now,
      key = `${now.key}/${ownShip?.berth}/${ownShip?.size?.join()}`;
    if (key !== modelKey) {
      modelKey = key;
      hologram = stationHologram(now.plan, now.seen, ownShip);
    }
    return hologram;
  }
  /** Each layer's height and light for what is shown now. */
  function layers(
    now: HologramMapNow,
    { decks, heights }: StationHologram,
  ): { heights: readonly number[]; light: number[]; shown: number[] } {
    const f = Math.max(0, decks.indexOf(now.deck)),
      on =
        way && now.all
          ? new Set(way.points.map(({ layer }) => layer))
          : undefined;
    if (now.all)
      return {
        heights,
        light: decks.map((_, i) => (on ? (on.has(i) ? 0.55 : 0.08) : 0.92)),
        shown: decks.flatMap((_, i) => (!on || on.has(i) ? [i] : [])),
      };
    return {
      heights: heights.map((h, i) => (h - heights[f]!) * (i < f ? 0.9 : 1.25)),
      light: decks.map((_, i) =>
        i === f ? 1.15 : now.above ? 0 : i < f ? 0.1 : 0.04,
      ),
      shown: [f],
    };
  }
  function aim(
    now: HologramMapNow,
    { rooms, ship }: StationHologram,
    { heights, shown }: ReturnType<typeof layers>,
    limits: HologramScene["limits"],
    r: Rect,
    what: "whole" | "chosen" | "you" | "keep",
  ) {
    const kept = view.touched && what !== "whole" ? view.camera : undefined,
      base: OrbitCamera = {
        ...{ x: 0, y: 0, z: 0, span: limits[1] },
        yaw: now.above ? 0 : (kept?.yaw ?? YAW),
        pitch: now.above
          ? TOP
          : clamp(kept?.pitch ?? (now.all ? PITCH_ALL : PITCH_ONE), 0.3, 1.2),
        lens: now.above ? LENS_TOP : LENS,
      },
      turned = !now.above && !!kept;
    if (what === "you" && now.here) {
      const [x, y] = station(now.plan, now.here.wing, now.here.at);
      const span = clamp(NEAR_SPAN, ...limits);
      follows = true;
      return view.aim({ ...base, x, y, span });
    }
    const room = now.chosen === undefined ? undefined : rooms.get(now.chosen),
      target = room ?? (now.chosen === OWN_SHIP && ship ? ship : undefined),
      points: [number, number, number][] = [],
      put = ([x, y]: StationPoint, layer: number, margin: number) => {
        for (const u of [-margin, margin])
          for (const v of [-margin, margin])
            for (const z of [0, WALLS])
              points.push([x + u, y + v, (heights[layer] ?? 0) + z]);
      };
    if (what !== "whole" && (target || way?.points.length)) {
      // The whole way with all decks, otherwise the place with what lies around it.
      if (now.all) for (const p of way?.points ?? []) put(p.at, p.layer, 8);
      if (target && shown.includes(target.layer))
        for (const p of room?.corners ?? [target.middle])
          put(p, target.layer, now.all ? 10 : 30);
    }
    if (!points.length) {
      for (const { layer, corners } of rooms.values())
        if (shown.includes(layer)) for (const p of corners) put(p, layer, 0);
      if (ship && shown.includes(ship.layer)) put(ship.middle, ship.layer, 12);
    }
    const edge = Math.min(64, r.w * 0.09),
      space = {
        x: r.x + edge,
        y: r.y + 44,
        w: Math.max(40, r.w - 2 * edge - (now.all ? 30 : 0)),
        h: Math.max(40, r.h - 78),
      };
    view.aim(fitOrbit(base, r, space, points, limits), turned);
  }

  /** Names, signs and marks, the most important first, none on another. */
  function words(
    now: HologramMapNow,
    h: StationHologram,
    frame: HologramFrame,
  ) {
    const c = ui.ctx,
      { rect: r, taken, pixel } = frame,
      light = frame.light.map((v) => v / fine),
      names = new Map<string, Rect>(),
      margin = { x: r.x + 4, y: r.y + 4, w: r.w - 8, h: r.h - 8 };
    // The buttons for the zoom.
    const tools = ui.phone ? 176 : 132;
    taken.push({
      x: r.x + r.w - 58,
      y: r.y + r.h - tools,
      w: 58,
      h: tools,
    });
    const free = (b: Rect) =>
      b.x > margin.x &&
      b.y > margin.y &&
      b.x + b.w < margin.x + margin.w &&
      b.y + b.h < margin.y + margin.h &&
      !taken.some((t) => overlap(t, b));
    const write = (
      text: string,
      x: number,
      y: number,
      size: number,
      color: string,
    ) => ui.text(text, x, y - size * 0.62, size, color, undefined, true);
    const open = (layer: number) => (light[layer] ?? 0) > 0.3;

    if (now.here) {
      const layer = h.decks.indexOf(now.here.deck),
        at = station(now.plan, now.here.wing, now.here.at),
        foot = layer < 0 ? undefined : pixel(layer, ...at, 0.1),
        head = layer < 0 ? undefined : pixel(layer, ...at, now.above ? 0.1 : 9);
      if (foot && head && (light[layer]! > 0.03 || now.all)) {
        const text = nameText("You"),
          w = textWidth(ui, text, 14) + 14,
          low = Math.max(0.35, Math.sin(frame.camera.pitch)),
          y = Math.min(head[1], foot[1] - 16),
          flag = { x: foot[0] - w / 2, y: y - 20, w, h: 20 };
        c.save();
        if (!now.all && !open(layer)) c.globalAlpha = 0.5;
        c.strokeStyle = c.fillStyle = palette.red;
        c.lineWidth = 2;
        c.beginPath();
        c.ellipse(foot[0], foot[1], 13, 13 * low, 0, 0, Math.PI * 2);
        c.stroke();
        c.beginPath();
        c.ellipse(foot[0], foot[1], 6, 6 * low, 0, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.moveTo(foot[0], foot[1]);
        c.lineTo(foot[0], y);
        c.stroke();
        c.fillRect(flag.x, flag.y, flag.w, flag.h);
        ui.text(text, flag.x + 7, flag.y + 2, 14, "#1c0610");
        c.restore();
        taken.push(flag, {
          x: foot[0] - 13,
          y: foot[1] - 13 * low,
          w: 26,
          h: 26 * low,
        });
        names.set(YOU, {
          x: Math.min(flag.x, foot[0] - 13),
          y: flag.y,
          w: Math.max(flag.w, 26),
          h: foot[1] + 13 * low - flag.y,
        });
      }
    }
    if (!frame.words) return;
    c.save();
    c.globalAlpha = frame.words;
    if (h.ship && (now.all || open(h.ship.layer))) {
      const at = pixel(h.ship.layer, ...h.ship.middle, 3);
      // At the edge of the picture it stays whole, and out of it there is none.
      if (
        at &&
        at[0] > r.x - 60 &&
        at[0] < r.x + r.w + 60 &&
        at[1] > r.y - 60 &&
        at[1] < r.y + r.h + 60
      ) {
        const on = now.chosen === OWN_SHIP || frame.hot === OWN_SHIP,
          text = nameText("Your ship"),
          size = on ? NAME_CHOSEN : NAME + 1,
          w = textWidth(ui, text, size),
          box = {
            x: clamp(at[0] - w / 2 - 6, r.x + 4, r.x + r.w - w - 16),
            y: clamp(at[1] - 13, r.y + 4, r.y + r.h - 30),
            ...{ w: w + 12, h: 26 },
          };
        // It makes way for the player, up or down, whichever is nearer, and never for anybody else.
        const you = names.get(YOU);
        if (you && overlap(you, box)) {
          const up = you.y - 28,
            down = you.y + you.h + 2;
          box.y = box.y - up < down - box.y && up > r.y + 4 ? up : down;
        }
        write(text, box.x + 6, box.y + 13, size, on ? "#fff3cf" : palette.gold);
        names.set(OWN_SHIP, box);
        taken.push(box);
        view.control(OWN_SHIP, `Your ship, ${now.ownShip?.name ?? ""}`, box);
      }
    }
    if (now.all && h.decks.length > 1)
      for (const [layer, deck] of h.decks.entries()) {
        if (light[layer]! < 0.05) continue;
        let corner: readonly [number, number] | undefined;
        for (const room of h.rooms.values())
          for (const p of room.layer === layer ? room.corners : []) {
            const at = pixel(layer, ...p);
            if (at && (!corner || at[0] > corner[0])) corner = at;
          }
        if (!corner) continue;
        const text = nameText(`Deck ${deck}`),
          w = textWidth(ui, text, NAME),
          box = {
            x: Math.min(r.x + r.w - w - 8, corner[0] + 10),
            y: clamp(corner[1] - 10, r.y + 6, r.y + r.h - 26),
            w,
            h: 20,
          };
        if (taken.some((t) => overlap(t, box))) continue;
        c.globalAlpha = frame.words * Math.min(1, light[layer]! + 0.25);
        write(text, box.x, box.y + 10, NAME, "#9fd0ff");
        c.globalAlpha = frame.words;
        taken.push(box);
      }
    const candidates: {
      room: StationRoom;
      at: readonly [number, number];
      w: number;
      h: number;
      area: number;
      first: number;
    }[] = [];
    for (const { id, layer, corners, middle, room } of h.rooms.values()) {
      const first = id === now.chosen ? 2 : id === frame.hot ? 1 : 0;
      if (!first && light[layer]! < 0.5) continue;
      const at = pixel(layer, ...middle, now.above ? 0 : 1.5),
        q = corners.map((p) => pixel(layer, ...p));
      if (!at || q.some((p) => !p)) continue;
      let twice = 0;
      q.forEach((p, i) => {
        const n = q[(i + 1) % q.length]!;
        twice += p![0] * n[1] - n[0] * p![1];
      });
      const xs = q.map((p) => p![0]),
        ys = q.map((p) => p![1]);
      candidates.push({
        ...{ room, at, first, area: Math.abs(twice) / 2 },
        w: Math.max(...xs) - Math.min(...xs),
        h: Math.max(...ys) - Math.min(...ys),
      });
    }
    candidates.sort((a, b) => b.first - a.first || b.area - a.area);
    /** Other places in a room: first along it, then across. */
    const aside = (id: string) => {
      const { layer, middle, corners } = h.rooms.get(id)!,
        [a, b, c] = corners as [StationPoint, StationPoint, StationPoint],
        sides = [
          [b[0] - a[0], b[1] - a[1]],
          [c[0] - b[0], c[1] - b[1]],
        ] as [StationPoint, StationPoint];
      if (Math.hypot(...sides[0]) < Math.hypot(...sides[1])) sides.reverse();
      return sides
        .flatMap(([x, y]) => [
          [x * 0.14, y * 0.14],
          [x * -0.14, y * -0.14],
          [x * 0.28, y * 0.28],
          [x * -0.28, y * -0.28],
        ])
        .flatMap(
          ([x, y]) =>
            [
              pixel(layer, middle[0] + x!, middle[1] + y!, now.above ? 0 : 1.5),
            ].filter(Boolean) as (readonly [number, number])[],
        );
    };
    const districts = new Map(now.plan.districts.map((d) => [d.id, d]));
    for (const { room, at, w, h, area, first } of candidates) {
      const text = nameText(room.name),
        size = first ? NAME_CHOSEN : NAME,
        wide = textWidth(ui, text, size),
        fits = !!first || (wide < w * 0.9 && area > wide * 26 && h > 20),
        side = clamp(Math.sqrt(area) * 0.5, 16, 22);
      const around =
        (w: number, h: number, up: number) =>
        ([x, y]: readonly [number, number]) => ({
          x: x - w / 2,
          y: y - up,
          ...{ w, h },
        });
      const both = around(Math.max(wide, TILE) + 6, TILE + size + 5, TILE + 1),
        name = around(wide + 6, 20, 10),
        sign = around(side + 2, side + 2, side / 2 + 1),
        // Where somebody stands in the middle, further along in the same room.
        find = (kind: typeof both) =>
          [at, ...(Math.max(w, h) > 70 ? aside(room.id) : [])]
            .map(kind)
            .find(free);
      let box: Rect | undefined,
        look: "both" | "name" | "sign" = "both";
      if (fits && (first || h > 44))
        box = find(both) ?? (first ? both(at) : box);
      if (!box && fits) [box, look] = [find(name), "name"];
      if (!box && area > 110) [box, look] = [find(sign), "sign"];
      if (!box) continue;
      const x = box.x + box.w / 2;
      if (look !== "name") {
        const s = look === "both" ? TILE : side;
        drawRoomTile(
          ui,
          {
            x: x - s / 2,
            y: box.y + (look === "both" ? 0 : 1),
            ...{ w: s, h: s },
          },
          room,
          room.access === "public"
            ? districts.get(room.district)!
            : { letter: "", color: palette.muted },
        );
      }
      if (look !== "sign")
        write(
          text,
          x - wide / 2,
          box.y + (look === "both" ? TILE + size / 2 + 3 : 10),
          size,
          first ? "#ffffff" : "#eaf4ff",
        );
      names.set(room.id, box);
      taken.push(box);
      view.control(room.id, room.name, box);
    }
    const spot: HologramMapFrame["spot"] = (wing, deck, at, z = 0) => {
      const layer = h.decks.indexOf(deck);
      return layer < 0 || !open(layer)
        ? undefined
        : pixel(layer, ...station(now.plan, wing, at), z);
    };
    now.over({ ...frame, names, spot });
    if (!now.all)
      for (const { id, kind, room, wing, at, normal, hangar } of now.plan
        .berths) {
        if (kind === "eva" || hangar || !h.rooms.has(room)) continue;
        if (id === now.ownShip?.berth) continue;
        const p = spot(wing, now.deck, [
          at[0] + normal[0] * 9,
          at[1] + normal[1] * 9,
        ]);
        if (!p || h.rooms.get(room)!.room.deck !== now.deck) continue;
        const w = textWidth(ui, id, NAME),
          box = { x: p[0] - w / 2 - 2, y: p[1] - 10, w: w + 4, h: 20 };
        if (!free(box)) continue;
        write(id, box.x + 2, p[1], NAME, palette.muted);
        taken.push(box);
      }
    const size = now.all ? 15 : 20;
    for (const { kind, rect, wing, stops } of now.plan.links)
      for (const { deck, room } of kind === "hoist" ? [] : stops) {
        const p = h.rooms.has(room) && spot(wing, deck, middle(rect), 0.3);
        if (!p) continue;
        const box = {
          ...{ x: p[0] - size / 2, y: p[1] - size / 2 },
          ...{ w: size, h: size },
        };
        if (!free(box)) continue;
        drawIcon(
          ui,
          box,
          kind === "stair" ? "list-ordered" : "chevrons-up-down",
          { color: "#d5ebff" },
        );
        taken.push(box);
      }

    c.restore();
  }

  return {
    of,
    /** Look at the chosen place, at all of it, or at the player. */
    look(at: NonNullable<typeof request>) {
      request = at;
      follows = false;
      ui.invalidate();
    },
    /** It opens: as it was left, or from the beginning. */
    begin(camera?: OrbitCamera) {
      view.begin();
      follows = false;
      request = camera ? undefined : "whole";
      if (camera) view.aim(camera, true);
      shape = "";
    },
    /** Where somebody turned it to. */
    get left() {
      return view.touched ? view.camera : undefined;
    },
    /** False: it cannot be shown, and the flat map takes its place. */
    draw(r: Rect, now: HologramMapNow) {
      const h = of(now);
      if (!h || !ui.hasHologram) return false;
      if (wayOf !== now.guide || wayIn !== h) {
        way = now.guide && hologramWay(now.plan, h, now.guide);
        wayOf = now.guide;
        wayIn = h;
      }
      const { heights, light, shown } = layers(now, h),
        [x0, y0, x1, y1] = h.boxes.reduce((a, b) => [
          Math.min(a[0], b[0]),
          Math.min(a[1], b[1]),
          Math.max(a[2], b[2]),
          Math.max(a[3], b[3]),
        ]),
        round = Math.hypot(x1 - x0, y1 - y0, h.heights.at(-1)!),
        limits = [CLOSEST, Math.max(NEAR_SPAN, round * 2)] as const,
        size = `${Math.round(r.w)}x${Math.round(r.h)}`;
      const resized = size !== shape && shape !== "";
      shape = size;
      if (request) aim(now, h, { heights, light, shown }, limits, r, request);
      else if (resized && !view.touched && !follows)
        aim(now, h, { heights, light, shown }, limits, r, "chosen");
      request = undefined;
      // Lines keep their width, so a small picture would burn out in the middle.
      fine =
        now.all && view.camera
          ? clamp(0.2 + (0.36 * r.h) / view.camera.span, 0.4, 1)
          : 1;
      const from = now.here && station(now.plan, now.here.wing, now.here.at);
      if (from && follows && view.camera) {
        if (view.touched) follows = false;
        else if (from[0] !== view.camera.x || from[1] !== view.camera.y)
          view.aim({ ...view.camera, x: from[0], y: from[1] });
      }
      if (from) {
        // Somebody who walks with the map open sees it, and a map at rest costs nothing.
        const at = `${now.here!.deck}/${from.map((v) => v.toFixed(1)).join()}`,
          time = performance.now();
        if (at !== walked) walkedAt = time;
        walked = at;
        ui.wake(time - walkedAt < 1000 ? 50 : 250);
      }
      view.draw(
        r,
        {
          ...{ model: h.model, way: way?.lines, heights, limits },
          light: light.map((v) => v * fine),
          // Across all decks the furniture would be noise.
          near: now.all ? 95 : 190,
          open: [...shown].sort((a, b) => b - a),
          pick: h.pick,
          numberOf: (id) => h.rooms.get(id)?.n,
          from: from && { x: from[0], y: from[1] },
        },
        {
          selected: now.chosen,
          onSelect: options.select,
          onContext: options.context,
          onTap: ui.phone ? options.tap : undefined,
          above: now.above,
          showAll: options.showAll,
          over: (frame) => words(now, h, frame),
        },
      );
      return true;
    },
  };
}
export type HologramMap = ReturnType<typeof createHologramMap>;
