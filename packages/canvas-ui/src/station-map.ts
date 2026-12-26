import {
  isMedicalLetter,
  MEDICAL_MARK,
  MEDICAL_MARK_SHARE,
  MEDICAL_MINT,
} from "@sidereal/content/station-medical-mark";
import { berthName, type StationPlan } from "@sidereal/content/station-plan";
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
import { drawWorkBadge } from "./talk/work-mark";
import { drawSegmented } from "./kit/choices/toggles";
import { clamp, prefersReducedMotion } from "./kit/data/interaction";
import { drawRowContent } from "./kit/data/list-row";
import {
  createMapView,
  type MapArea,
  type MapLine,
  type MapMark,
  type MapScene,
  type MapView,
} from "./kit/data/map-view";
import { createVirtualList } from "./kit/data/virtual-list";
import { drawButton } from "./kit/display/button";
import { drawIcon } from "./kit/display/icon";
import { alpha, chamfer, drawText, nameText } from "./kit/display/text";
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
/** A tracked quest step marker placed on a room of this station. */
export interface StationMapQuestPin {
  readonly room: string;
  readonly name: string;
  readonly ready?: boolean;
  /** Not a quest they have: somebody here offers work, and `name` says who. */
  readonly work?: boolean;
}
const pinText = ({ name, work }: StationMapQuestPin) =>
  work ? `Work from ${nameText(name)}` : nameText(name);
export interface StationMapState {
  plan: StationPlan;
  /** Where this board stands, or the player when the map is their own. */
  here: WayPlace;
  /** The room the lit floor line leads to now. */
  guiding?: string;
  /** Rooms targeted by tracked quests on this station. */
  questPins?: readonly StationMapQuestPin[];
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

/** One deck of a wing for the map part. Every deck has the same bounds, so
 * rooms stay put when the deck changes. */
export function deckScene(plan: StationPlan, wing: string, deck: number) {
  const color = new Map(plan.districts.map((d) => [d.id, d.color]));
  const shown = plan.rooms.filter(
    (room) => room.deck === deck && room.wing === wing && room.kind !== "void",
  );
  const known = new Set(shown.map((room) => room.id));
  const areas = shown.map((room): MapArea => {
    const [x0, y0, x1, y1] = room.rect,
      open = room.access === "public",
      code = shortCode(room);
    return {
      id: room.id,
      name: nameText(room.name),
      short: open ? code : undefined,
      label: `${room.name}, ${code}`,
      tone: open ? "open" : "quiet",
      color: open ? color.get(room.district) : undefined,
      press: open,
      loops: [
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
      ],
    };
  });
  const doors = plan.doors
    .filter((d) => d.deck === deck && d.wing === wing && d.kind !== "window")
    .map(({ at: [x, y], axis, width, kind }, i): MapLine => {
      const half = width / 2;
      return {
        id: `door-${i}`,
        look: "door",
        color: alpha(kind === "staff" ? palette.gold : palette.text, 0.75),
        points:
          axis === "x"
            ? [
                [x - half, y],
                [x + half, y],
              ]
            : [
                [x, y - half],
                [x, y + half],
              ],
      };
    });
  const marks: MapMark[] = [
    ...plan.links
      .filter(
        (link) =>
          link.wing === wing &&
          link.kind !== "hoist" &&
          link.stops.some((stop) => stop.deck === deck),
      )
      .map((link): MapMark => ({
        id: `link-${link.id}`,
        at: middle(link.rect),
        label: link.kind === "stair" ? "Stairs" : "Lift",
        icon: link.kind === "stair" ? "list-ordered" : "chevrons-up-down",
        color: palette.text,
      })),
    ...plan.berths
      .filter(
        (berth) =>
          known.has(berth.room) && berth.wing === wing && berth.kind !== "eva",
      )
      .map((berth): MapMark => ({
        id: `berth-${berth.id}`,
        at: berth.at,
        label: berthName(berth),
        text: berth.id,
        push: berth.normal,
        size: 18,
      })),
  ];
  const { bounds } = plan.wings.find((w) => w.id === wing)!;
  return { bounds, areas, lines: doors, marks } satisfies MapScene;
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
    query = "";
  let view: MapView | undefined,
    scene: ReturnType<typeof deckScene> | undefined,
    sceneKey = "",
    wing = "";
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
    if (target) {
      deck = target.deck;
      // Zoomed in, the place you ask about comes to the middle.
      if (view && !view.fitted) view.focus(middle(target.rect));
    }
    owner?.invalidate();
  };

  function drawMap(r: Rect, state: StationMapState, shown: number) {
    const { plan, here } = state;
    const key = `${plan.id}/${here.wing}/${shown}`;
    if (sceneKey !== key) {
      // Another wing has its own frame, so an old view would show nothing.
      if (wing !== here.wing) view!.fit();
      wing = here.wing;
      sceneKey = key;
      scene = deckScene(plan, here.wing, shown);
    }
    const target = chosen ? ways!.rooms.get(chosen) : undefined;
    const metre = 1 / view!.camera.scale,
      width = clamp(metre, 3.5, 6),
      size = clamp(4 * metre, 14, 22);
    const way = (guide?.legs ?? [])
      .filter((leg) => leg.deck === shown)
      .map((leg, i): MapLine => ({
        id: `way-${i}`,
        look: "way",
        color: palette.gold,
        width,
        points: leg.points,
      }));
    view!.draw(
      r,
      {
        ...scene!,
        lines: [...scene!.lines, ...way],
        // Stairs and lifts shrink with the deck, so they never hide the rooms.
        marks: scene!.marks.map((m) => (m.icon ? { ...m, size } : m)),
        here: here.deck === shown ? { at: here.at } : undefined,
      },
      {
        selected: chosen,
        onSelect: select,
        over: ({ pixel }) => {
          const pinSize = 26;
          for (const pin of state.questPins ?? []) {
            if (pin.room === target?.id) continue;
            const room = ways!.rooms.get(pin.room);
            if (!room || room.deck !== shown) continue;
            if (pin.work) {
              // In the corner, so the name of the room stays free.
              const [x0, y0, x1, y1] = room.rect,
                a = pixel([x0, y0]),
                b = pixel([x1, y1]),
                size = 18;
              drawWorkBadge(
                owner!,
                {
                  x: Math.max(a[0], b[0]) - size - 1,
                  y: Math.min(a[1], b[1]) + 1,
                  w: size,
                  h: size,
                },
                false,
              );
              continue;
            }
            const [x, y] = pixel(middle(room.rect));
            drawIcon(
              owner!,
              {
                x: x - pinSize / 2,
                y: y - pinSize - 6,
                w: pinSize,
                h: pinSize,
              },
              "map-pin",
              { color: pin.ready ? palette.green : palette.gold, glow: true },
            );
          }
          if (target?.deck !== shown || target.id === here.room) return;
          const [x, y] = pixel(middle(target.rect));
          const targetPin = state.questPins?.find((p) => p.room === target.id);
          drawIcon(
            owner!,
            { x: x - pinSize / 2, y: y - pinSize - 6, w: pinSize, h: pinSize },
            "map-pin",
            {
              color: targetPin?.ready ? palette.green : palette.gold,
              glow: true,
            },
          );
        },
      },
    );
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
    drawText(ui, room.name, x, r.y + 9, { name: true, size: 18, width: w });
    const distance =
      room.id === here.room
        ? "You are here"
        : guide
          ? `${walkingDistance(guide.distance)} on foot`
          : "No way there on foot";
    const questPin = state.questPins?.find((p) => p.room === room.id);
    drawText(
      ui,
      [
        `${codeFrom(room, here.deck)} · ${nameText(area.name)} · ${distance}`,
        questPin ? pinText(questPin) : "",
      ]
        .filter(Boolean)
        .join(" · "),
      x,
      r.y + 33,
      {
        size: 14,
        color: questPin
          ? questPin.ready
            ? palette.green
            : palette.gold
          : palette.muted,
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
    drawSegmented(ui, "station-map-deck", bar, {
      label: "Deck",
      value: String(shown),
      options: decks.map((d) => ({
        value: String(d),
        label: bar.w > 420 && d === here.deck ? `Deck ${d} · you` : `Deck ${d}`,
      })),
      change: (value) => {
        deck = Number(value);
        ui.invalidate();
      },
    });
    drawMap(map, state, shown);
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
    const pinByRoom = new Map(
      (state.questPins ?? []).map((p) => [p.room, p] as const),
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
              name: true,
              size: 14,
              color: color.get(item.district)!,
            });
            return;
          }
          const pin = pinByRoom.get(item.room);
          drawRowContent(
            ui,
            `station-map-row-${item.room}`,
            row,
            {
              title: nameText(item.name),
              detail: pin
                ? `${item.code} · deck ${item.deck} · ${pinText(pin)}`
                : `${item.code} · deck ${item.deck}`,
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
    manager = createWindowManager(ui);
    view = createMapView(ui, "station-map", {
      label: "Station map",
      limits: [0.04, 4],
      // Berth numbers stand outside the hull; the longest is "REFIT".
      margin: [50, 30],
      side: 34,
      areaId: (room) => `station-map-room-${room}`,
      reducedMotion: still,
    });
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
