/** A station of one's own at the counter of the yard: a card on the Ships page, and behind it the map
 * on which the player chooses where it shall stand, with its name and colours. */
import { CREDITS } from "@sidereal/content/currencies";
import { OWN_STATION } from "@sidereal/content/own-station";
import {
  freeStationPlace,
  roundStationPlace,
  stationPlaceProblem,
  type StationBlock,
  type StationPlace,
} from "@sidereal/sim/own-station";
import { drawSwatchPicker } from "./kit/choices/color";
import { createMapView, type MapFrame } from "./kit/data/map-view";
import { createScrollArea } from "./kit/data/scroll-area";
import { drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { alpha, clampLines, drawText, nameText } from "./kit/display/text";
import { drawTextField } from "./kit/forms/text-fields";
import type { Rect } from "./layout";
import { drawMoney } from "./money";
import { type CanvasUI, palette } from "./toolkit";

export interface OwnStationView {
  /** The name of the design, which a new one has until its owner writes another. */
  readonly design: string;
  readonly price: number;
  /** What it is and what its owner can do with it, one line each. */
  readonly about: string;
  readonly offers: readonly string[];
  /** Where the yard stands, and its name. */
  readonly yard: StationPlace & { readonly name: string };
  /** What it must keep away from. */
  readonly blocks: readonly StationBlock[];
  readonly colours: readonly {
    readonly id: string;
    readonly label: string;
    readonly color: string;
  }[];
  /** Why they cannot buy one now. */
  readonly refusal?: string;
  /** The one that they have. */
  readonly own?: {
    readonly name: string;
    /** What the yard pays for it now. */
    readonly pays: number;
    readonly refusal?: string;
  };
}
export interface OwnStationOrder extends StationPlace {
  readonly name: string;
  readonly theme: string;
}
export interface OwnStationActions {
  buy?(order: OwnStationOrder, price: number): void;
  sell?(credits: number): void;
}
interface Shared {
  readonly block?: string;
  readonly balance?: number;
  readonly pending: boolean;
}

const PAD = 14;
/** What the map shows first: the kilometre round the yard is still a circle one can see (m). Farther away one zooms out. */
const NEAR_M = 4_000;
const number = (n: number) => n.toLocaleString("en-US");
const NAME = /^[A-Za-z0-9 ._/-]{2,16}$/;
const WINDS = [
  ..."north,north-east,east,south-east,south,south-west,west,north-west".split(
    ",",
  ),
];
/** "2.1 km north-east of Keystone". */
function placeText(at: StationPlace, yard: OwnStationView["yard"]) {
  const x = at.x - yard.x,
    y = at.y - yard.y,
    wind = WINDS[Math.round((Math.atan2(x, y) * 4) / Math.PI + 8) % 8];
  return `${(Math.hypot(x, y) / 1000).toFixed(1)} km ${wind} of ${nameText(yard.name)}`;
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
  let open = false,
    place: StationPlace | undefined,
    name = "",
    theme = "",
    /** The second press buys or sells. */
    sure = false;
  let todo: OwnStationActions = {};
  const turn = (to: boolean) => {
    open = to;
    sure = false;
    if (to) map.fit();
    ui.invalidate();
  };

  function drawMap(r: Rect, view: OwnStationView) {
    const { yard } = view,
      at = place!,
      wrong = stationPlaceProblem(at, yard, view.blocks);
    const choose = ([x, y]: readonly [number, number]) => {
      place = roundStationPlace({ x, y });
      sure = false;
      ui.invalidate();
    };
    const under = (frame: MapFrame) => {
      const c = ui.ctx,
        disc = (p: StationPlace, radiusM: number) => {
          const [x, y] = frame.pixel([p.x, p.y]);
          c.beginPath();
          c.arc(x, y, radiusM / frame.camera.scale, 0, Math.PI * 2);
        };
      // As far as the tugs go: every place in there that no red circle covers.
      disc(yard, OWN_STATION.farM);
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
          yard.x - NEAR_M,
          yard.y - NEAR_M,
          yard.x + NEAR_M,
          yard.y + NEAR_M,
        ],
        grid: 1000,
        marks: [
          ...view.blocks.map((b, i) => ({
            ...{ id: `block-${i}`, at: [b.x, b.y] as const, label: b.name },
            ...{ icon: "station" as const, color: palette.red, size: 22 },
          })),
          {
            ...{ id: "place", at: [at.x, at.y] as const, size: 30 },
            label: "Your station",
            icon: "home" as const,
            color: wrong ? palette.red : palette.green,
          },
        ],
      },
      { selected: "place", onPlace: choose, onMenu: choose, under, over },
    );
  }

  /** The map with the form beside it, or under it on a narrow screen. */
  function drawPlace(r: Rect, view: OwnStationView, shared: Shared) {
    const { yard, blocks, colours } = view,
      h = controlHeight(ui, "lg"),
      wide = r.w >= 640,
      formW = wide ? Math.min(330, r.w * 0.42) : r.w,
      top = { ...r, h };
    place ??= freeStationPlace(yard, blocks) ?? { x: yard.x, y: yard.y };
    name ||= view.design;
    theme ||= colours[0]?.id ?? "";
    drawButton(
      ui,
      "own-station-back",
      "Back",
      { ...top, w: 96 },
      () => turn(false),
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
      wrong = stationPlaceProblem(at, yard, blocks),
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
        wrong ? `${wrong}.` : `${placeText(at, yard)}. It is free.`,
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
          error: badName,
          change: (value) => {
            // Empty stays empty while they type another one.
            name = value || " ";
            sure = false;
            ui.invalidate();
          },
        },
      );
      const chosen = colours.find(({ id }) => id === theme);
      drawText(ui, `Colours: ${chosen?.label ?? ""}`, x, at_ + 6, {
        ...{ size: 14, color: palette.muted, width: w },
      });
      at_ += 28;
      at_ += drawSwatchPicker(
        ui,
        "own-station-colour",
        { x, y: at_, w: w - 2, h: 0 },
        {
          ...{ label: "Colours", swatches: colours, size: 34 },
          value: chosen?.color ?? null,
          change: (color) => {
            theme = colours.find((c) => c.color === color)?.id ?? theme;
            sure = false;
            ui.invalidate();
          },
        },
      );
      at_ += 14;
      at_ += words(
        ui,
        "Where it stands and its colours stay as they are. You can write another name for it later, and the yard takes it back.",
        { x, y: at_, w },
        palette.muted,
        14,
      );
      return { h: at_ - page.y + 6 };
    });
    const { price } = view,
      block =
        shared.block ??
        view.refusal ??
        ((shared.balance ?? 0) < price
          ? "Not enough credits"
          : (wrong ?? badName));
    drawButton(
      ui,
      "own-station-buy",
      sure ? "Yes, build it there" : `Buy for ${number(price)} credits`,
      { x: side.x, y: side.y + side.h - h, w: side.w, h },
      () => {
        if (!sure) {
          sure = true;
          ui.invalidate();
          return;
        }
        turn(false);
        todo.buy?.({ ...at, name: name.trim(), theme }, price);
      },
      {
        ...{ variant: "primary", icon: "station", pending: shared.pending },
        ...{ disabled: !!block, reason: block },
      },
    );
  }
  /** On the Ships page. Returns the height used. */
  function drawCard(r: Rect, view: OwnStationView, shared: Shared) {
    const h = controlHeight(ui, "lg"),
      x = r.x + PAD,
      w = r.w - PAD * 2,
      { own } = view;
    const said = own
      ? !sure
        ? []
        : own.refusal
          ? [`${own.refusal}.`]
          : [
              `The yard takes ${nameText(own.name)} apart and pays ${number(own.pays)} credits: three quarters of what the metal in it is worth. Everything in its storages, guns and drone bays waits for you at the Freight exchange. You cannot get the station back.`,
            ]
      : [view.about, ...view.offers.map((text) => `• ${text}`)];
    const measured = said.map(
        (text) => clampLines(ui, text, w, 12, 15, "label").lines,
      ),
      textH = measured.reduce((sum, lines) => sum + lines.length * 19 + 4, 0),
      refused = !own && view.refusal;
    const refusedH = refused
      ? clampLines(ui, `${refused}.`, w, 4, 15, "label").lines.length * 19 + 6
      : 0;
    const cardH = own
      ? 62 + h + textH + (sure && !own.refusal ? h + 10 : 0)
      : 82 + textH + refusedH + h + 8;
    drawSurface(ui, { ...r, h: cardH }, { kind: "raised", active: true });
    drawText(
      ui,
      own ? own.name : "A station of your own",
      x,
      r.y + 12,
      own ? { name: true, size: 19, width: w } : { size: 19, width: w },
    );
    let y = r.y + 38;
    if (own) {
      drawText(ui, "Your own station", x, y, {
        ...{ size: 14, color: palette.muted, width: w },
      });
      y += 20;
    } else {
      drawMoney(ui, CREDITS, view.price, x, y, { size: 17 });
      y += 28;
    }
    for (const lines of measured) {
      for (const line of lines) {
        drawText(ui, line, x, y, {
          size: 15,
          color: own?.refusal ? palette.gold : palette.text,
        });
        y += 19;
      }
      y += 4;
    }
    if (refused)
      y +=
        words(ui, `${refused}.`, { x, y: y + 2, w }, palette.gold) +
        (refusedH ? 6 : 0);
    y += 4;
    if (!own)
      // The map can be looked at before there is money for it.
      drawButton(
        ui,
        "own-station-place",
        "Choose a place on the map",
        { x, y, w: Math.min(300, w), h },
        () => turn(true),
        { variant: "primary", icon: "map-pin" },
      );
    else {
      drawButton(
        ui,
        "own-station-ask",
        !sure ? "Sell" : own.refusal ? "Close" : "Keep it",
        { x, y, w: Math.min(140, w), h },
        () => {
          sure = !sure;
          ui.invalidate();
        },
        { variant: "secondary" },
      );
      if (sure && !own.refusal)
        drawButton(
          ui,
          "own-station-sell",
          shared.block ?? `Yes, sell ${nameText(own.name)}`,
          { x, y: y + h + 8, w: Math.min(320, w), h },
          () => {
            sure = false;
            todo.sell?.(own.pays);
          },
          {
            ...{ variant: "danger", icon: "station", pending: shared.pending },
            ...{ disabled: !!shared.block, reason: shared.block },
          },
        );
    }
    return cardH;
  }

  return {
    /** The map takes the whole page. */
    get open() {
      return open;
    },
    /** For the gallery and the tests. */
    show: () => turn(true),
    use(actions: OwnStationActions) {
      todo = actions;
    },
    drawPlace,
    drawCard,
  };
}
