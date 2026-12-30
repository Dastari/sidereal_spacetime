/** The helm places a packed core. Only an existing station can go to the yard for scrap. */
import { createWindowManager } from "./window-manager";
import type { CanvasServiceView } from "./ship-systems";
import { OWN_STATION } from "@sidereal/content/own-station";
import {
  freeStationPlace,
  roundStationPlace,
  stationPlaceProblem,
  type StationBlock,
  type StationPlace,
} from "@sidereal/sim/own-station";

import { createMapView, type MapFrame } from "./kit/data/map-view";
import { createScrollArea } from "./kit/data/scroll-area";
import { drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { alpha, clampLines, drawText, nameText } from "./kit/display/text";
import { drawTextField } from "./kit/forms/text-fields";
import type { Rect } from "./layout";

import { type CanvasUI, palette } from "./toolkit";

export interface OwnStationView {
  readonly id: string;
  readonly name: string;
  readonly pays: number;
  readonly refusal?: string;
  readonly system?: string;
}
export interface CoreSite {
  readonly ship: StationPlace & { name: string };
  readonly blocks: readonly StationBlock[];
  readonly error?: string;
}
export interface OwnStationOrder extends StationPlace {
  readonly name: string;
}
export interface OwnStationActions {
  place?(order: OwnStationOrder): void;
  sell?(shipId: string, credits: number): void;
  close?(): void;
}
interface Shared {
  readonly block?: string;

  readonly pending: boolean;
}

/** What the ship is called whose crew places the core: no name, so not in capitals. */
const YOUR_SHIP = "your ship";
const PAD = 14;
/** What the map shows first, at most: so far to each side of the ship (m). Farther away one zooms out. */
const NEAR_M = 4_000;
/** So far apart the ship and the suggested place begin, in pixels: neither mark covers the other. */
const APART = 80;
const number = (n: number) => n.toLocaleString("en-US");
const NAME = /^[A-Za-z0-9 ._/-]{2,16}$/;
const WINDS = [
  ..."north,north-east,east,south-east,south,south-west,west,north-west".split(
    ",",
  ),
];
/** "2.1 km north-east of Keystone". */
function placeText(at: StationPlace, ship: CoreSite["ship"]) {
  const x = at.x - ship.x,
    y = at.y - ship.y,
    wind = WINDS[Math.round((Math.atan2(x, y) * 4) / Math.PI + 8) % 8];
  return `${(Math.hypot(x, y) / 1000).toFixed(1)} km ${wind} of ${ship.name === YOUR_SHIP ? ship.name : nameText(ship.name)}`;
}

/** One paragraph. Returns its height. */
function words(
  ui: CanvasUI,
  text: string,
  r: Pick<Rect, "x" | "y" | "w">,
  color: string = palette.text,
  size = 15,
) {
  const { lines } = clampLines(ui, text, r.w, 12, size, "label");
  lines.forEach((line, i) =>
    drawText(ui, line, r.x, r.y + i * (size + 4), { size, color }),
  );
  return lines.length * (size + 4);
}

/** Lives as long as the window of the shop. */
export function createOwnStationPage(ui: CanvasUI) {
  const map = createMapView(ui, "own-station-map", {
      label: "Map of the places where the station can stand",
      limits: [2, 400],
      margin: 14,
    }),
    form = createScrollArea(ui, "own-station-form", { label: "your station" });
  let place: StationPlace | undefined,
    /** How far from the ship the suggested place lies. The map keeps its scale when they choose another. */
    suggestedM = 0,
    name = "",
    sure = false,
    asking = "";
  let todo: OwnStationActions = {};
  let steps: ReturnType<typeof import("./phone/core").coreSteps> | undefined;
  function drawMap(r: Rect, view: CoreSite) {
    const { ship } = view,
      at = place!,
      wrong = stationPlaceProblem(at, ship, view.blocks),
      nearM = suggestedM
        ? Math.min(NEAR_M, (suggestedM * Math.min(r.w, r.h)) / 2 / APART)
        : NEAR_M;
    const choose = ([x, y]: readonly [number, number]) => {
      place = roundStationPlace({ x, y });
      sure = false;
      ui.invalidate();
    };
    // The ship that carries the core keeps its own distance too.
    const isShip = (b: StationPlace) => b.x === ship.x && b.y === ship.y;
    const under = (frame: MapFrame) => {
      const c = ui.ctx,
        disc = (p: StationPlace, radiusM: number) => {
          const [x, y] = frame.pixel([p.x, p.y]);
          c.beginPath();
          c.arc(x, y, radiusM / frame.camera.scale, 0, Math.PI * 2);
        };
      // As far as the core reaches: every place in there that no red circle covers.
      disc(ship, OWN_STATION.farM);
      c.fillStyle = alpha(palette.green, 0.13);
      c.fill();
      c.strokeStyle = palette.green;
      c.lineWidth = 1.5;
      c.stroke();
      for (const block of view.blocks) {
        disc(block, block.radiusM);
        c.fillStyle = "rgba(74, 20, 30, 0.92)";
        c.fill();
        c.setLineDash([5, 4]);
        c.strokeStyle = palette.red;
        c.stroke();
        c.setLineDash([]);
      }
    };
    const over = (frame: MapFrame) => {
      for (const block of view.blocks) {
        const [x, y] = frame.pixel([block.x, block.y]);
        drawText(ui, block.name, x, y + 14, {
          ...{ size: 13, name: true, align: "center", width: 150 },
        });
      }
    };
    map.draw(
      r,
      {
        bounds: [
          ship.x - nearM,
          ship.y - nearM,
          ship.x + nearM,
          ship.y + nearM,
        ],
        grid: 1000,
        marks: [
          ...view.blocks.map((b, i) => ({
            ...{ id: `block-${i}`, at: [b.x, b.y] as const, label: b.name },
            icon: isShip(b) ? ("ship" as const) : ("station" as const),
            ...{ color: isShip(b) ? palette.blue : palette.red, size: 22 },
          })),
          {
            ...{ id: "place", at: [at.x, at.y] as const, size: 30 },
            label: "New station",
            icon: "home" as const,
            color: wrong ? palette.red : palette.green,
          },
        ],
      },
      { selected: "place", onPlace: choose, onMenu: choose, under, over },
    );
  }

  /** The map with the form beside it, or under it on a narrow screen. */
  function drawPlace(r: Rect, view: CoreSite, shared: Shared) {
    const { ship, blocks } = view,
      h = controlHeight(ui, "lg"),
      wide = r.w >= 640,
      formW = wide ? Math.min(330, r.w * 0.42) : r.w,
      top = { ...r, h };
    if (!place) {
      place = freeStationPlace(ship, blocks) ?? { x: ship.x, y: ship.y };
      suggestedM = Math.hypot(place.x - ship.x, place.y - ship.y);
    }

    if (ui.phone) {
      const at = place;
      steps ??= ui.phone.coreSteps(ui);
      return steps({
        map: (box) => drawMap(box, view),
        place: placeText(at, ship),
        wrong: stationPlaceProblem(at, ship, blocks) ?? undefined,
        name,
        badName: NAME.test(name.trim())
          ? undefined
          : "Use 2 to 16 letters, digits, dots or dashes",
        change: (value) => {
          name = value;
          ui.invalidate();
        },
        error: view.error,
        block: shared.block,
        pending: shared.pending,
        back: () => todo.close?.(),
        submit: () => todo.place?.({ ...at, name: name.trim() }),
      });
    }
    drawButton(
      ui,
      "own-station-back",
      "Back",
      { ...top, w: 96 },
      () => todo.close?.(),
      { icon: "chevron-left", variant: "ghost" },
    );
    if (r.w > 420)
      drawText(
        ui,
        "Press a green place on the map",
        r.x + 108,
        r.y + h / 2 - 9,
        {
          size: 16,
          width: r.w - 112,
        },
      );
    const y = r.y + h + 8,
      room = r.h - h - 8,
      mapH = wide ? room : Math.max(150, room * 0.42);
    drawMap({ x: r.x, y, w: wide ? r.w - formW - 14 : r.w, h: mapH }, view);
    const side = wide
        ? { x: r.x + r.w - formW, y, w: formW, h: room }
        : { x: r.x, y: y + mapH + 8, w: r.w, h: room - mapH - 8 },
      at = place,
      wrong = stationPlaceProblem(at, ship, blocks),
      badName = NAME.test(name.trim())
        ? undefined
        : "2 to 16 letters, digits, dots or dashes";
    form.draw({ ...side, h: side.h - h - 10 }, (page) => {
      const { x, w } = page;
      let at_ = page.y;
      drawText(ui, "Place", x, at_, { size: 14, color: palette.muted });
      at_ += 20;
      at_ += words(
        ui,
        wrong ? `${wrong}.` : `${placeText(at, ship)}. Clear on your chart.`,
        { x, y: at_, w },
        wrong ? palette.red : palette.green,
        16,
      );
      at_ += 12;
      at_ += drawTextField(
        ui,
        "own-station-name",
        { x, y: at_, w: w - 2 },
        {
          ...{ label: "Name", value: name, max: 16, reserve: true },
          // Nothing is wrong before they type.
          error: name.trim() ? badName : undefined,
          change: (value) => {
            // Empty stays empty while they type another one.
            name = value || " ";
            sure = false;
            ui.invalidate();
          },
        },
      );
      at_ +=
        words(
          ui,
          view.error ||
            "Uses one packed core. The collar opens after unfolding. You can change the name later. The anchor stays here.",
          { x, y: at_ + 8, w },
          view.error ? palette.red : palette.muted,
          14,
        ) + 8;
      return { h: at_ - page.y + 6 };
    });
    const block =
      shared.block ??
      wrong ??
      (name.trim() ? badName : "Give the station a name first");
    drawButton(
      ui,
      "own-station-deploy",
      sure ? "Confirm anchor" : "Place station core",
      { x: side.x, y: side.y + side.h - h, w: side.w, h },
      () => {
        if (!sure) {
          sure = true;
          ui.invalidate();
          return;
        }
        sure = false;
        todo.place?.({ ...at, name: name.trim() });
      },
      {
        ...{ variant: "primary", icon: "station", pending: shared.pending },
        ...{ disabled: !!block, reason: block },
      },
    );
  }
  function drawCard(r: Rect, own: OwnStationView, shared: Shared) {
    const h = ui.phone ? 48 : controlHeight(ui, "lg"),
      x = r.x + PAD,
      w = r.w - PAD * 2,
      open = asking === own.id && !own.refusal;
    const lead = own.refusal
      ? own.pays > 0
        ? `Worth ${number(own.pays)} credits to the yard, but cannot be sold now:`
        : ""
      : open
        ? `The yard takes ${nameText(own.name)} apart and pays ${number(own.pays)} credits. Collect its contents at the Freight exchange. You cannot get the station back.`
        : `The yard pays ${number(own.pays)} credits for it.`;
    const leadLines = lead
      ? clampLines(ui, lead, w, 12, 15, "label").lines
      : [];
    const refusalLines = own.refusal
      ? clampLines(
          ui,
          own.refusal.endsWith(".") ? own.refusal : `${own.refusal}.`,
          w,
          12,
          15,
          "label",
        ).lines
      : [];
    const textH = (leadLines.length + refusalLines.length) * 19;
    const buttonsH = own.refusal ? 0 : h + (open ? h + 10 : 0);
    const cardH = 62 + textH + (buttonsH ? buttonsH + 10 : 4);
    drawSurface(ui, { ...r, h: cardH }, { kind: "raised", active: open });
    drawText(ui, own.name, x, r.y + 12, { name: true, size: 19, width: w });
    drawText(
      ui,
      own.system ? `Your station · ${own.system}` : "Your station",
      x,
      r.y + 36,
      {
        size: 14,
        color: palette.muted,
        width: w,
      },
    );
    let y = r.y + 56;
    for (const line of leadLines) {
      drawText(ui, line, x, y, { size: 15, color: palette.text });
      y += 19;
    }
    for (const line of refusalLines) {
      drawText(ui, line, x, y, { size: 15, color: palette.gold });
      y += 19;
    }
    if (!own.refusal) {
      y += 6;
      drawButton(
        ui,
        `own-station-ask-${own.id}`,
        open ? "Keep it" : "Sell",
        { x, y, w: Math.min(140, w), h },
        () => {
          asking = open ? "" : own.id;
          ui.invalidate();
        },
        { variant: "secondary" },
      );
      if (open)
        drawButton(
          ui,
          `own-station-sell-${own.id}`,
          shared.block ?? `Yes, sell ${nameText(own.name)}`,
          { x, y: y + h + 8, w: Math.min(320, w), h },
          () => {
            asking = "";
            todo.sell?.(own.id, own.pays);
          },
          {
            ...{ variant: "danger", icon: "station", pending: shared.pending },
            ...{ disabled: !!shared.block, reason: shared.block },
          },
        );
    }
    return cardH;
  }

  function drawCards(
    r: Rect,
    stations: readonly OwnStationView[],
    shared: Shared,
  ) {
    if (!stations.length) return 0;
    let y = r.y;
    const title = stations.length > 1 ? "Your stations" : "Your station";
    drawText(ui, title, r.x + 2, y, { size: 17, face: "title" });
    if (stations.length > 1)
      drawText(
        ui,
        `You own ${stations.length} stations`,
        r.x + r.w - 2,
        y + 2,
        {
          size: 14,
          align: "right",
          color: palette.muted,
          width: r.w - 4,
        },
      );
    y += 28;
    for (const own of stations) {
      y += drawCard({ ...r, y }, own, shared) + 10;
    }
    return y - r.y - 10;
  }

  return {
    use(actions: OwnStationActions) {
      todo = actions;
    },
    drawPlace,
    drawCard,
    drawCards,
  };
}

export function stationCoreWindow(
  read: () => CoreSite & Shared,
  actions: OwnStationActions,
): CanvasServiceView {
  let owner: CanvasUI | undefined,
    manager: ReturnType<typeof createWindowManager> | undefined,
    page: ReturnType<typeof createOwnStationPage>;
  return {
    scroll: (delta, x, y) => manager?.scroll(delta, x, y) ?? false,
    draw(ui) {
      if (!manager || owner !== ui) {
        owner = ui;
        manager = createWindowManager(ui);
        page = createOwnStationPage(ui);
        page.use(actions);
      }
      const w = Math.min(940, ui.width - 24),
        h = Math.min(600, ui.height - 32),
        rect = { x: (ui.width - w) / 2, y: (ui.height - h) / 2, w, h };
      const state = read();
      if (ui.phone) return page.drawPlace(rect, state, state);
      if (!manager.isOpen("core")) manager.open("core", rect);
      manager.draw(
        [
          {
            id: "core",
            title: "Place station core",
            rect,
            minimumWidth: 300,
            minimizable: false,
            closeDisabled: state.pending,
            onClose: () => actions.close?.(),
            draw: ({ content }) => page.drawPlace(content, state, state),
          },
        ],
        { touch: !!ui.phone },
      );
    },
  };
}
