import {
  createCartesianChart,
  type CartesianChart,
  type CartesianProps,
} from "./kit/charts";
import { drawFactList, factListHeight, type Fact } from "./kit/data/facts";
import { createScrollArea } from "./kit/data/scroll-area";
import { drawCard, drawText, iconPainter, type KitIcon } from "./kit/display";
import { drawTabs, type NavItem } from "./kit/overlays/tabs";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import {
  createWindowManager,
  type ManagedWindowHeaderAction,
} from "./window-manager";

/** One card of readings: values, a chart of the last minute, or a drawing. */
export interface Instrument {
  readonly id: string;
  readonly title: string;
  readonly trailing?: string;
  readonly facts?: readonly Fact[];
  readonly chart?: CartesianProps;
  readonly draw?: (r: Rect) => void;
  /** The least height the drawing needs. */
  readonly height?: number;
}
export interface InstrumentPage {
  readonly title: string;
  readonly icon: KitIcon;
  readonly tabs: readonly NavItem[];
  readonly tab: string;
  readonly change: (tab: string) => void;
  /** Cards side by side on a wide screen. A narrow one joins the columns. */
  readonly columns?: readonly (readonly Instrument[])[];
  /** A page that fills the window with its own content. */
  readonly body?: (r: Rect) => void;
  readonly note?: string;
  readonly headerActions?: readonly ManagedWindowHeaderAction[];
  /** Taken from the top of the screen for something else. */
  readonly top?: number;
  /** Shown at the end of the row under the cards. */
  readonly reading?: { readonly text: string; readonly color: string };
}
export const missing = "—";
/** A reading with its unit. A value nobody has measured is a dash, never zero. */
export const reading = (v?: number, unit = "", digits = 1) =>
  v === undefined || !Number.isFinite(v)
    ? missing
    : v.toFixed(digits) + (unit && (unit[0] === "%" ? "" : "\u00a0") + unit);
/** Values against age, for a chart of the last minute. */
export function minute<T extends { time: number }>(
  history: readonly T[],
  label: string,
  unit: string,
  maxGap: number,
  series: readonly {
    readonly label: string;
    readonly color: string;
    readonly value: (sample: T) => number | undefined;
  }[],
): CartesianProps {
  return {
    label: `${label}, last 60 seconds`,
    x: history.map((s) => s.time),
    xAxis: { window: 60_000, now: history.at(-1)?.time },
    yAxis: { unit },
    maxGap,
    reducedMotion: true,
    series: series.map((s) => ({
      key: s.label,
      label: s.label,
      color: s.color,
      y: history.map((sample) => s.value(sample) ?? null),
    })),
  };
}

const GAP = 10;
const FACT = 14;
const CHART = 168;

/** A large window of readings with tabs. The cards share the height there is, and
 * scroll when there is too little of it. */
export function createInstrumentWindow(
  ui: CanvasUI,
  id: string,
  options: {
    /** The most it takes of the screen. */
    readonly w: number | (() => number);
    readonly h: number | (() => number);
    readonly tabId: string;
    readonly look?: "place";
    readonly onClose: () => void;
  },
) {
  const manager = createWindowManager(ui);
  const page = createScrollArea(ui, `${id}-page`, { label: "readings" });
  const charts = new Map<string, CartesianChart>();
  const chart = (key: string) => {
    let found = charts.get(key);
    if (!found)
      charts.set(key, (found = createCartesianChart(ui, `${id}-${key}`)));
    return found;
  };
  let shown = "";
  const size = () => {
    const most = (n: number | (() => number)) =>
      typeof n === "function" ? n() : n;
    return {
      w: Math.min(most(options.w), ui.width - 16),
      h: Math.min(most(options.h), ui.height - 16),
    };
  };

  const pad = (w: number) => (w < 260 ? 12 : 16);
  /** The least height of a card at this width. */
  function height(card: Instrument, w: number) {
    const inner = w - pad(w) * 2;
    const facts = card.facts?.length
      ? factListHeight(ui, inner, card.facts, { size: FACT })
      : 0;
    const more = card.chart ? CHART : card.draw ? (card.height ?? 220) : 0;
    return pad(w) * 2 + 32 + facts + (facts && more ? 10 : 0) + more;
  }
  const grows = (card: Instrument) => !!(card.chart || card.draw);

  function drawInstrument(card: Instrument, r: Rect) {
    const { body } = drawCard(ui, r, {
      title: card.title,
      trailing: card.trailing,
    });
    let y = body.y;
    if (card.facts?.length)
      y +=
        drawFactList(ui, { ...body, y, h: 0 }, card.facts, { size: FACT }) + 10;
    const rest = { ...body, y, h: body.y + body.h - y };
    if (card.chart) chart(card.id).draw(rest, card.chart);
    else card.draw?.(rest);
  }

  /** As many columns as fit. Joined columns keep the order of their cards. */
  function arrange(columns: InstrumentPage["columns"], w: number) {
    const all = (columns ?? []).filter((c) => c.length);
    const fit = Math.max(1, Math.floor((w + GAP) / (300 + GAP)));
    if (all.length <= fit) return all;
    if (fit === 1) return [all.flat()];
    const each = (w + GAP) / fit - GAP;
    const joined: Instrument[][] = Array.from({ length: fit }, () => []);
    const used = joined.map(() => 0);
    for (const card of all.flat()) {
      const i = used.indexOf(Math.min(...used));
      joined[i].push(card);
      used[i] += height(card, each) + GAP;
    }
    return joined;
  }

  /** Cards of readings that share the area, and scroll when there is too little of it. */
  function readings(area: Rect, columns: InstrumentPage["columns"]) {
    page.draw(area, (view) => {
      const shares = arrange(columns, view.w);
      const each = (view.w + GAP) / shares.length - GAP;
      const least = shares.map(
        (cards) => cards.reduce((n, c) => n + height(c, each) + GAP, 0) - GAP,
      );
      const total = Math.max(area.h, ...least);
      shares.forEach((cards, i) => {
        const flexible = cards.filter(grows).length;
        const spare = flexible ? (total - least[i]) / flexible : 0;
        let y = view.y;
        for (const card of cards) {
          const h = height(card, each) + (grows(card) ? spare : 0);
          drawInstrument(card, {
            x: view.x + i * (each + GAP),
            y,
            w: each,
            h,
          });
          y += h + GAP;
        }
      });
      return total;
    });
  }

  return {
    readings,
    get open() {
      return manager.isOpen(id);
    },
    show() {
      const { w, h } = size();
      manager.open(id, {
        x: (ui.width - w) / 2,
        y: (ui.height - h) / 2,
        w,
        h,
      });
    },
    hide() {
      manager.close(id);
    },
    draw(p: InstrumentPage) {
      const { top = 0 } = p,
        bounds = { x: 0, y: top, w: ui.width, h: ui.height - top },
        { w, h: most } = size(),
        h = Math.min(most, bounds.h - 16);
      manager.draw(
        [
          {
            id,
            look: options.look,
            title: p.title,
            headerActions: p.headerActions,
            icon: iconPainter(p.icon),
            rect: { x: (ui.width - w) / 2, y: top + (bounds.h - h) / 2, w, h },
            minimumWidth: 320,
            minimumHeight: 280,
            minimizable: false,
            onClose: options.onClose,
            draw: ({ viewport: v }) => {
              drawTabs(
                ui,
                options.tabId,
                { x: v.x, y: v.y, w: v.w, h: 38 },
                { items: p.tabs, value: p.tab, change: p.change },
              );
              if (shown !== p.tab) page.scrollTo({ y: 0 });
              shown = p.tab;
              const note = p.note && v.h > 300 ? 26 : 0;
              const area = {
                x: v.x,
                y: v.y + 48,
                w: v.w,
                h: v.h - 48 - note,
              };
              if (p.body) p.body(area);
              else readings(area, p.columns);
              if (!note) return;
              const y = v.y + v.h - 16;
              const end = p.reading
                ? drawText(ui, p.reading.text, v.x + v.w, y, {
                    size: 13,
                    align: "right",
                    color: p.reading.color,
                    width: v.w * 0.45,
                  }) + 16
                : 0;
              drawText(ui, p.note!, v.x, y, {
                size: 13,
                color: palette.muted,
                width: v.w - end,
              });
            },
          },
        ],
        top ? { bounds } : {},
      );
    },
  };
}
