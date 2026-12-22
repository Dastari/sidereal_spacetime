import {
  isMedicalLetter,
  MEDICAL_MARK,
  MEDICAL_MARK_SHARE,
  MEDICAL_MINT,
} from "@sidereal/content/station-medical-mark";
import type {
  StationPlan,
  StationPoint,
  StationRect,
} from "@sidereal/content/station-plan";
import {
  berthCode,
  codeFrom,
  middle,
  shortCode,
  stationGuide,
  stationWays,
  walkingDistance,
  type StationGuide,
  type StationWays,
  type WayPlace,
} from "@sidereal/content/station-wayfinding";
import { drawSegmented } from "./kit/choices/toggles";
import { prefersReducedMotion, pushControl } from "./kit/data/interaction";
import { drawRowContent } from "./kit/data/list-row";
import { createVirtualList } from "./kit/data/virtual-list";
import { drawButton } from "./kit/display/button";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { alpha, chamfer, drawText, textWidth } from "./kit/display/text";
import { drawSearchBox } from "./kit/forms/text-fields";
import type { Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

/** One place a visitor can ask for. */
export interface MapPlace {
  room: string;
  name: string;
  code: string;
  district: string;
  deck: number;
  /** Berths, shop names and other words people type. */
  words: string;
  /** Metres to walk from here, or undefined when there is no way. */
  distance?: number;
}
export interface StationMapState {
  plan: StationPlan;
  /** Where this board stands, or the player when the map is their own. */
  here: WayPlace;
  /** The room the lit floor line leads to now. */
  guiding?: string;
}

/** Every public room once, the areas in the plan's order. */
export function mapPlaces(ways: StationWays, here: WayPlace): MapPlace[] {
  const { plan } = ways;
  const order = new Map(plan.districts.map((d, i) => [d.id, i]));
  return [...ways.rooms.values()]
    .map((room) => {
      const berths = plan.berths.filter((b) => b.room === room.id);
      const said = plan.fixtures
        .filter((f) => f.room === room.id && f.text)
        .map((f) => f.text);
      const codes = berthCode(berths);
      return {
        room: room.id,
        name: room.name,
        code: codes ? `${shortCode(room)} · ${codes}` : shortCode(room),
        district: room.district,
        deck: room.deck,
        words: [
          room.name,
          room.code,
          ...berths.map((b) => `berth ${b.id}`),
          ...said,
          plan.districts.find((d) => d.id === room.district)!.name,
          `deck ${room.deck}`,
        ]
          .join(" ")
          .toLowerCase(),
        distance:
          room.id === here.room ? 0 : ways.next(here, room.id)?.distance,
      };
    })
    .sort(
      (a, b) =>
        order.get(a.district)! - order.get(b.district)! ||
        a.deck - b.deck ||
        a.code.localeCompare(b.code),
    );
}
/** Every word must be found; names that start with the text come first. */
export function searchPlaces(places: readonly MapPlace[], text: string) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...places];
  const rank = (p: MapPlace) => {
    const name = p.name.toLowerCase();
    return name.startsWith(words[0]) ? 0 : name.includes(words[0]) ? 1 : 2;
  };
  return places
    .filter((p) => words.every((w) => p.words.includes(w)))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.distance ?? Infinity) - (b.distance ?? Infinity),
    );
}
/** The way in a few short lines, as you would tell a visitor. */
export function guideSteps(plan: StationPlan, guide: StationGuide): string[] {
  const name = (id: string) => plan.rooms.find((r) => r.id === id)!.name;
  const steps: string[] = [];
  let through: string[] = [];
  const flush = (end?: string) => {
    if (through.length) steps.push(`Through ${through.join(", then ")}`);
    if (end) steps.push(end);
    through = [];
  };
  guide.legs.forEach((leg, i) => {
    if (leg.room !== guide.to && i > 0 && guide.legs[i - 1].room !== leg.room)
      through.push(name(leg.room));
    if (leg.link)
      flush(
        `${leg.link.kind === "stair" ? "Stairs" : "Lift"} to deck ${leg.link.toDeck}`,
      );
  });
  flush(`Arrive at ${name(guide.to)}`);
  return steps;
}

/** Same scale on every deck, so rooms stay put when the deck changes. */
export function mapFit(r: Rect, plan: StationPlan, wing: string) {
  const { bounds } = plan.wings.find((w) => w.id === wing)!;
  // Berth numbers stand outside the hull.
  const edge = 7;
  const [x0, y0, x1, y1] = [
    bounds[0] - edge,
    bounds[1] - edge,
    bounds[2] + edge,
    bounds[3] + edge,
  ];
  const scale = Math.min((r.w - 20) / (x1 - x0), (r.h - 20) / (y1 - y0));
  return {
    scale,
    point: ([x, y]: StationPoint): StationPoint => [
      r.x + r.w / 2 + (x - (x0 + x1) / 2) * scale,
      r.y + r.h / 2 - (y - (y0 + y1) / 2) * scale,
    ],
  };
}

type Item = MapPlace | { heading: string; district: string };
const isHeading = (item: Item): item is Extract<Item, { heading: string }> =>
  "heading" in item;

/** The map board: find a place, see the way, and have the floor lead you. */
export function createStationMap(
  read: () => StationMapState,
  actions: {
    /** Light the floor line to a room, or put it out. */
    guide: (room: string | undefined) => void;
    close: () => void;
    reducedMotion?: () => boolean;
  },
): CanvasServiceView & {
  select: (room: string | undefined) => void;
  /** Without a window, for a wall board or the component gallery. */
  drawIn: (ui: CanvasUI, r: Rect) => void;
} {
  const still = actions.reducedMotion ?? prefersReducedMotion;
  let manager: ReturnType<typeof createWindowManager> | undefined;
  let list: ReturnType<typeof createVirtualList<Item>> | undefined;
  let owner: CanvasUI | undefined;
  let deck: number | undefined,
    chosen: string | undefined,
    query = "",
    zoom = 1;
  let ways: StationWays | undefined,
    places: MapPlace[] = [],
    items: Item[] = [],
    itemsKey = "",
    placesKey = "";
  let guide: StationGuide | undefined,
    guideKey = "";

  function refresh({ plan, here }: StationMapState) {
    if (ways?.plan !== plan) {
      ways = stationWays(plan);
      placesKey = "";
    }
    // To the metre: a walking player must not rebuild the list every frame.
    const at = `${here.room}/${here.at.map((v) => Math.round(v / 3)).join()}`;
    if (at !== placesKey) {
      placesKey = at;
      places = mapPlaces(ways, here);
      itemsKey = guideKey = "";
    }
    const key = query.trim();
    if (itemsKey !== `q${key}`) {
      itemsKey = `q${key}`;
      const found = searchPlaces(places, key);
      items = [];
      if (key) items.push(...found);
      else
        for (const d of plan.districts) {
          const own = found.filter((p) => p.district === d.id);
          if (own.length)
            items.push(
              {
                heading: isMedicalLetter(d.letter)
                  ? d.name
                  : `${d.letter}  ${d.name}`,
                district: d.id,
              },
              ...own,
            );
        }
    }
    if (chosen && guideKey !== chosen) {
      guideKey = chosen;
      guide =
        chosen === here.room ? undefined : stationGuide(ways, here, chosen);
    }
    if (!chosen) guide = undefined;
    return ways;
  }
  const select = (room: string | undefined) => {
    chosen = room;
    guideKey = "";
    const target = room && ways?.rooms.get(room);
    if (target) deck = target.deck;
    owner?.invalidate();
  };

  function drawMap(
    ui: CanvasUI,
    r: Rect,
    state: StationMapState,
    shown: number,
  ) {
    const { plan, here } = state;
    const c = ui.ctx;
    const district = new Map(plan.districts.map((d) => [d.id, d]));
    const target = chosen ? ways!.rooms.get(chosen) : undefined;
    const base = mapFit(r, plan, here.wing);
    // Zoomed in, the place you ask about stays in the middle.
    const focus: StationPoint =
      target?.deck === shown ? middle(target.rect) : here.at;
    const middleOf: StationPoint = [r.x + r.w / 2, r.y + r.h / 2];
    const centre = zoom > 1 ? base.point(focus) : middleOf;
    const scale = base.scale * zoom;
    const point = (p: StationPoint): StationPoint => {
      const [x, y] = base.point(p);
      return [
        middleOf[0] + (x - centre[0]) * zoom,
        middleOf[1] + (y - centre[1]) * zoom,
      ];
    };
    const boxOf = ([x0, y0, x1, y1]: StationRect): Rect => {
      const [x, y] = point([x0, y1]);
      return { x, y, w: (x1 - x0) * scale, h: (y1 - y0) * scale };
    };
    ui.scrollRegion(r, () => {
      c.save();
      c.fillStyle = palette.well;
      c.fillRect(r.x, r.y, r.w, r.h);
      const rooms = plan.rooms.filter(
        (room) =>
          room.deck === shown &&
          room.wing === here.wing &&
          room.kind !== "void",
      );
      for (const room of rooms) {
        const b = boxOf(room.rect);
        const color = district.get(room.district)!.color;
        const open = room.access === "public";
        const on = room.id === chosen,
          over = ui.hover === `station-map-room-${room.id}`;
        c.fillStyle = open
          ? alpha(color, on ? 0.55 : over ? 0.42 : 0.24)
          : alpha(palette.muted, 0.09);
        c.fillRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2);
        c.strokeStyle = open
          ? alpha(color, on ? 1 : 0.7)
          : alpha(palette.muted, 0.3);
        c.lineWidth = on ? 2.5 : 1.2;
        c.strokeRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2);
        if (open)
          pushControl(ui, {
            id: `station-map-room-${room.id}`,
            label: room.name,
            rect: b,
            a11y: {
              role: "button",
              label: `${room.name}, ${shortCode(room)}`,
              selected: on,
            },
            action: () => select(room.id),
          });
      }
      // Doorways are gaps in the outlines.
      for (const door of plan.doors) {
        if (
          door.deck !== shown ||
          door.wing !== here.wing ||
          door.kind === "window"
        )
          continue;
        const [x, y] = point(door.at),
          w = Math.max(4, door.width * scale - 2);
        c.fillStyle = door.kind === "staff" ? palette.gold : palette.text;
        c.globalAlpha = 0.75;
        if (door.axis === "x") c.fillRect(x - w / 2, y - 1.5, w, 3);
        else c.fillRect(x - 1.5, y - w / 2, 3, w);
        c.globalAlpha = 1;
      }
      for (const link of plan.links)
        if (
          link.wing === here.wing &&
          link.kind !== "hoist" &&
          link.stops.some((s) => s.deck === shown)
        ) {
          const b = boxOf(link.rect),
            size = Math.max(13, Math.min(22, 4 * scale));
          const mark = {
            x: b.x + b.w / 2 - size / 2,
            y: b.y + b.h / 2 - size / 2,
            w: size,
            h: size,
          };
          c.fillStyle = palette.text;
          c.fillRect(mark.x, mark.y, size, size);
          drawIcon(
            ui,
            mark,
            link.kind === "stair" ? "list-ordered" : "chevrons-up-down",
            {
              color: "#0b1018",
              tint: 0,
            },
          );
        }
      if (guide) drawWay(ui, guide, shown, point, scale);
      // Names where they fit, else codes; they stay readable over the way.
      for (const room of rooms) {
        const b = boxOf(room.rect);
        const short = shortCode(room);
        const size = room.id === chosen ? 14 : 13;
        const quiet = room.access !== "public";
        const color = quiet ? palette.muted : palette.text;
        const label =
          textWidth(ui, room.name, size) + 8 < b.w && b.h > 18
            ? room.name
            : textWidth(ui, short, 12) + 4 < b.w && b.h > 14 && !quiet
              ? short
              : "";
        if (label)
          drawText(ui, label, b.x + b.w / 2, b.y + b.h / 2 - size * 0.6, {
            size: label === short ? 12 : size,
            color,
            align: "center",
          });
      }
      for (const berth of plan.berths) {
        const room = plan.rooms.find((q) => q.id === berth.room)!;
        if (
          room.deck !== shown ||
          berth.wing !== here.wing ||
          berth.kind === "eva"
        )
          continue;
        const [x, y] = point(berth.at);
        const w = textWidth(ui, berth.id, 12) + 8;
        const b = {
          x: x + berth.normal[0] * (w / 2 + 3) - w / 2,
          y: y - berth.normal[1] * 12 - 8,
          w,
          h: 16,
        };
        c.fillStyle = "#0b1018";
        chamfer(ui, b, 4);
        c.fill();
        c.strokeStyle = palette.muted;
        c.lineWidth = 1;
        c.stroke();
        drawText(ui, berth.id, b.x + w / 2, b.y + 1, {
          size: 12,
          align: "center",
        });
      }
      if (here.deck === shown) drawHere(ui, point(here.at), r);
      if (target?.deck === shown && target.id !== here.room) {
        const [x, y] = point(middle(target.rect));
        const size = 26;
        drawIcon(
          ui,
          { x: x - size / 2, y: y - size - 6, w: size, h: size },
          "map-pin",
          {
            color: palette.gold,
            glow: true,
          },
        );
      }
      c.restore();
    });
  }
  function drawWay(
    ui: CanvasUI,
    way: StationGuide,
    shown: number,
    point: (p: StationPoint) => StationPoint,
    scale: number,
  ) {
    const c = ui.ctx;
    for (const pass of ["edge", "line"] as const) {
      c.beginPath();
      for (const leg of way.legs) {
        if (leg.deck !== shown) continue;
        leg.points.forEach((p, i) => {
          const [x, y] = point(p);
          if (i) c.lineTo(x, y);
          else c.moveTo(x, y);
        });
      }
      c.lineJoin = c.lineCap = "round";
      c.strokeStyle = pass === "edge" ? "#0b1018" : palette.gold;
      c.lineWidth = pass === "edge" ? 8 : Math.max(3.5, Math.min(6, scale));
      c.stroke();
    }
  }
  function drawHere(ui: CanvasUI, [x, y]: StationPoint, r: Rect) {
    const c = ui.ctx;
    c.beginPath();
    c.arc(x, y, 7, 0, Math.PI * 2);
    c.fillStyle = palette.red;
    c.fill();
    c.strokeStyle = palette.text;
    c.lineWidth = 2.5;
    c.stroke();
    if (!still()) {
      // One slow ring; the frame is asked for only while the map is open.
      const t = (performance.now() % 2400) / 2400;
      c.beginPath();
      c.arc(x, y, 8 + t * 14, 0, Math.PI * 2);
      c.strokeStyle = alpha(palette.red, 0.8 * (1 - t));
      c.lineWidth = 2;
      c.stroke();
      ui.wake(60);
    }
    const label = "You are here",
      w = textWidth(ui, label, 14) + 16;
    const left = x + 14 + w > r.x + r.w;
    const b = { x: left ? x - 14 - w : x + 14, y: y - 12, w, h: 24 };
    c.fillStyle = palette.red;
    chamfer(ui, b, 6);
    c.fill();
    drawText(ui, label, b.x + 8, b.y + 4, { size: 14, color: "#ffffff" });
  }

  function drawDetail(ui: CanvasUI, r: Rect, state: StationMapState) {
    const { plan, here } = state;
    const room = chosen ? ways!.rooms.get(chosen) : undefined;
    ui.panel(r);
    const x = r.x + 12,
      w = r.w - 24;
    if (!room) {
      drawText(ui, "Where do you want to go?", x, r.y + 10, {
        size: 16,
        width: w,
      });
      ui.paragraph(
        "Tap a room on the map or in the list.",
        { x, y: r.y + 34, w, h: r.h - 40 },
        14,
      );
      return;
    }
    const area = plan.districts.find((d) => d.id === room.district)!;
    drawText(ui, room.name, x, r.y + 9, { size: 18, width: w });
    const distance =
      room.id === here.room
        ? "You are here"
        : guide
          ? `${walkingDistance(guide.distance)} on foot`
          : "No way there on foot";
    drawText(
      ui,
      `${codeFrom(room, here.deck)} · ${area.name} · ${distance}`,
      x,
      r.y + 33,
      {
        size: 14,
        color: palette.muted,
        width: w,
      },
    );
    const button = { x, y: r.y + r.h - 48, w, h: 36 };
    if (guide) {
      const steps = guideSteps(plan, guide);
      ui.paragraph(
        steps.join(". ") + ".",
        { x, y: r.y + 55, w, h: button.y - r.y - 61 },
        14,
        palette.text,
      );
    }
    const lit = state.guiding === room.id;
    drawButton(
      ui,
      "station-map-guide",
      lit ? "Put the floor line out" : "Light the way on the floor",
      button,
      () => actions.guide(lit ? undefined : room.id),
      {
        icon: lit ? "close" : "route",
        variant: lit ? "secondary" : "primary",
        disabled: !guide,
        reason:
          room.id === here.room
            ? "You are already here"
            : guide
              ? undefined
              : "There is no way there on foot",
      },
    );
  }

  function drawBody(ui: CanvasUI, r: Rect, state: StationMapState) {
    const { plan, here } = state;
    const decks = [
      ...new Set(
        plan.rooms.filter((q) => q.wing === here.wing).map((q) => q.deck),
      ),
    ].sort((a, b) => b - a);
    const shown = deck ?? here.deck;
    const wide = r.w >= 700;
    const side = wide ? Math.min(340, r.w * 0.36) : r.w;
    const map: Rect = wide
      ? { x: r.x, y: r.y + 44, w: r.w - side - 12, h: r.h - 44 }
      : { x: r.x, y: r.y + 44, w: r.w, h: Math.max(150, r.h * 0.38) };
    const bar = { x: map.x, y: r.y, w: map.w, h: 36 };
    drawSegmented(
      ui,
      "station-map-deck",
      { ...bar, w: bar.w - 88 },
      {
        label: "Deck",
        value: String(shown),
        options: decks.map((d) => ({
          value: String(d),
          label:
            bar.w > 420 && d === here.deck ? `Deck ${d} · you` : `Deck ${d}`,
        })),
        change: (value) => {
          deck = Number(value);
          ui.invalidate();
        },
      },
    );
    const icons: [string, KitIcon, string, number][] = [
      ["out", "zoom-out", "Show less detail", zoom / 2],
      ["in", "zoom-in", "Show more detail", zoom * 2],
    ];
    icons.forEach(([id, icon, label, next], i) =>
      ui.button(
        `station-map-zoom-${id}`,
        label,
        { x: bar.x + bar.w - 80 + i * 42, y: bar.y, w: 38, h: 36 },
        () => {
          zoom = next;
          ui.invalidate();
        },
        {
          disabled: next < 1 || next > 4,
          content: ({ style }) =>
            drawIcon(
              ui,
              { x: bar.x + bar.w - 71 + i * 42, y: bar.y + 8, w: 20, h: 20 },
              icon,
              { color: style.interactive ? palette.text : palette.muted },
            ),
        },
      ),
    );
    drawMap(ui, map, state, shown);
    const x = wide ? r.x + r.w - side : r.x,
      top = wide ? r.y : map.y + map.h + 10,
      detail = Math.min(196, Math.max(150, r.h * 0.3));
    drawSearchBox(
      ui,
      "station-map-search",
      { x, y: top, w: side },
      {
        value: query,
        change: (text) => {
          query = text;
          ui.invalidate();
        },
        label: "Find a place",
        placeholder: "Find a shop, room or berth",
        results: `${items.filter((i) => !isHeading(i)).length}`,
        submit: () => {
          const first = items.find((i): i is MapPlace => !isHeading(i));
          if (query.trim() && first) select(first.room);
        },
      },
    );
    const bottom = r.y + r.h - detail;
    const color = new Map(plan.districts.map((d) => [d.id, d.color]));
    list!.draw(
      { x, y: top + 46, w: side, h: Math.max(40, bottom - top - 56) },
      {
        items,
        rowHeight: (item) => (isHeading(item) ? 30 : 46),
        layoutKey: itemsKey,
        keyOf: (item) => (isHeading(item) ? `h-${item.district}` : item.room),
        labelOf: (item) => (isHeading(item) ? item.heading : item.name),
        isHeading,
        stickyHeadings: true,
        activateOnClick: true,
        mode: "single",
        selected: new Set(chosen ? [chosen] : []),
        onActivate: (item) => !isHeading(item) && select(item.room),
        status: items.length
          ? undefined
          : {
              kind: "empty",
              title: "Nothing by that name",
              detail: "Try a shorter word, or a room code from a door.",
            },
        render: (item, row, look) => {
          const c = ui.ctx;
          if (isHeading(item)) {
            c.fillStyle = palette.well;
            c.fillRect(row.x, row.y, row.w, row.h);
            c.fillStyle = color.get(item.district)!;
            c.fillRect(row.x + 4, row.y + 7, 5, 16);
            drawText(ui, item.heading, row.x + 16, row.y + 6, {
              size: 14,
              color: color.get(item.district)!,
            });
            return;
          }
          drawRowContent(
            ui,
            `station-map-row-${item.room}`,
            row,
            {
              title: item.name,
              detail: `${item.code} · deck ${item.deck}`,
              meta:
                item.room === here.room
                  ? "Here"
                  : item.distance === undefined
                    ? "No way"
                    : walkingDistance(item.distance),
              icon: (_, at) => {
                const { letter } = plan.districts.find(
                  (d) => d.id === item.district,
                )!;
                const medical = isMedicalLetter(letter);
                c.fillStyle = medical ? "#0b1018" : color.get(item.district)!;
                chamfer(ui, at, 4);
                c.fill();
                if (medical) {
                  const half = (at.w * MEDICAL_MARK_SHARE) / 2;
                  c.fillStyle = MEDICAL_MINT;
                  c.beginPath();
                  for (const shape of MEDICAL_MARK) {
                    for (const [i, [x, y]] of shape.entries()) {
                      const p = [
                        at.x + at.w / 2 + x * half,
                        at.y + at.h / 2 - y * half,
                      ] as const;
                      if (i) c.lineTo(...p);
                      else c.moveTo(...p);
                    }
                    c.closePath();
                  }
                  c.fill();
                  return;
                }
                drawText(ui, letter, at.x + at.w / 2, at.y + at.h / 2 - 9, {
                  size: 15,
                  color: "#0b1018",
                  align: "center",
                });
              },
            },
            look,
          );
        },
      },
    );
    drawDetail(ui, { x, y: bottom, w: side, h: detail }, state);
  }

  function adopt(ui: CanvasUI) {
    if (manager && owner === ui) return;
    manager?.closeContextMenu();
    owner = ui;
    manager = createWindowManager(ui, { layout: "free" });
    list = createVirtualList<Item>(ui, "station-map-places", {
      label: "Places",
      reducedMotion: still,
    });
  }
  return {
    allowWalking: true,
    select,
    close: () => {
      actions.close();
      return true;
    },
    scroll: (delta, x, y) => manager?.scroll(delta, x, y) ?? false,
    drawIn(ui, r) {
      adopt(ui);
      const state = read();
      refresh(state);
      drawBody(ui, r, state);
    },
    draw(ui) {
      adopt(ui);
      const state = read();
      refresh(state);
      const w = Math.min(1080, ui.width - 24),
        h = Math.min(690, ui.height - 40);
      const rect = {
        x: Math.max(0, (ui.width - w) / 2),
        y: Math.max(0, (ui.height - h) / 2),
        w,
        h,
      };
      if (!manager!.isOpen("station-map")) manager!.open("station-map", rect);
      manager!.draw([
        {
          id: "station-map",
          title: `${state.plan.name} · Station map`,
          compactTitle: "Station map",
          icon: (ui, at, color) => drawIcon(ui, at, "map-pin", { color }),
          rect,
          minimumWidth: 320,
          minimumHeight: 380,
          minimizable: false,
          onClose: actions.close,
          draw: ({ viewport }) => drawBody(ui, viewport, state),
        },
      ]);
    },
  };
}
