/**
 * One control for the equipment of a ship and of a station (#337): what gives
 * power and what is stored, a switch for each machine with what it is short of, and
 * the lines between them. The caller reads the database; the server checks every
 * switch again.
 */
import type {
  ControlChannel,
  ControlLine,
  ControlReading,
  ControlTone,
} from "@sidereal/sim/component-control";
import { drawMeter } from "./kit/charts/meters";
import {
  choiceRowHeight,
  drawSegmented,
  drawSwitch,
} from "./kit/choices/toggles";
import { drawFactList } from "./kit/data/facts";
import { drawRowContent } from "./kit/data/list-row";
import {
  createMapView,
  type MapArea,
  type MapLine,
  type MapPoint,
} from "./kit/data/map-view";
import { drawStatusMessage } from "./kit/data/paint";
import { createScrollArea } from "./kit/data/scroll-area";
import { createVirtualList } from "./kit/data/virtual-list";
import {
  drawButton,
  drawCallout,
  drawIcon,
  drawSectionHeading,
  drawSeparator,
  drawText,
  type KitIcon,
} from "./kit/display";
import { alpha, nameText } from "./kit/display/text";
import { drawTabs } from "./kit/overlays/tabs";
import type { Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { CHANNEL_COLORS, CHANNELS } from "./systems-map";
import { palette, type CanvasUI } from "./toolkit";
import { createWindowManager } from "./window-manager";

export interface ControlEntry extends ControlReading {
  on: boolean;
  /** Metres in one flat frame, +X east and +Y north. Left out: not on the map. */
  at?: MapPoint;
  deck?: string;
  /** Why it cannot be switched from here. */
  refusal?: string;
}
export interface ControlRun extends ControlLine {
  deck?: string;
  points: readonly MapPoint[];
}
/** The breaker of a section of a station. */
export interface ControlBreaker {
  id: string;
  name: string;
  on: boolean;
  tone: ControlTone;
  state: string;
  refusal?: string;
}
export interface ControlMeter {
  label: string;
  value: number;
  max: number;
  text: string;
  /** What is too much of it, or too little. */
  bad: "high" | "low";
}
export interface ComponentControlState {
  title: string;
  ready: boolean;
  /** Instead of everything else, for whoever may not see it. */
  empty?: { title: string; detail: string };
  error: string;
  /** The switch that the server has not answered yet. */
  pending: string;
  alerts: readonly {
    id: string;
    tone: "success" | "warning" | "danger" | "primary";
    title: string;
    detail?: string;
  }[];
  meters: readonly ControlMeter[];
  breakers: readonly ControlBreaker[];
  /** Trouble first. */
  entries: readonly ControlEntry[];
  /** Outlines per deck, lowest first. */
  decks: readonly { id: string; name: string; areas: readonly MapArea[] }[];
  runs: readonly ControlRun[];
}
type Page = "Overview" | "Machines" | "Lines";
const PAGES: readonly Page[] = ["Overview", "Machines", "Lines"];
const ICONS: Record<ControlReading["group"], KitIcon> = {
  Power: "bolt",
  Cooling: "snowflake",
  Engines: "gauge",
  "Shields and weapons": "shield",
  "Air and water": "life-support",
  "Computers and sensors": "network",
  Tools: "wrench",
  "Doors and docking": "plug",
};
const TONES = {
  good: undefined,
  off: undefined,
  warning: "warning",
  danger: "danger",
} as const;
const ID = "component-control",
  WINDOW = { w: 820, h: 660 },
  /** Below this width the list and the machine take turns. */
  BESIDE = 560;
const SERVICES = Object.keys(CHANNELS) as ControlChannel[];
const carries = (line: ControlLine, channel: ControlChannel) =>
  line.channel === channel ||
  (line.channel === "fluid" && (channel === "fuel" || channel === "coolant"));

export function createComponentControlWindow(
  read: () => ComponentControlState,
  actions: { close: () => void; flip: (id: string, on: boolean) => void },
  options?: {
    frame?: () => Rect;
    /** Opens at this machine. */
    focus?: string;
    page?: Page;
  },
): CanvasServiceView {
  let page: Page = options?.page ?? (options?.focus ? "Machines" : "Overview"),
    selected = options?.focus ?? "",
    reading = !!options?.focus,
    beside = true,
    channel: ControlChannel = "power",
    deck = "",
    entries: readonly ControlEntry[] = [];
  let parts: ReturnType<typeof build> | undefined;
  const build = (ui: CanvasUI) => ({
    ui,
    manager: createWindowManager(ui),
    overview: createScrollArea(ui, "control-overview", { label: "overview" }),
    details: createScrollArea(ui, "control-details", { label: "machine" }),
    list: createVirtualList<ControlEntry>(ui, "control-list", {
      label: "Machines",
    }),
    map: createMapView(ui, "control-map", {
      label: "Map of the lines",
      limits: [0.005, 1.2],
      margin: 34,
      side: 40,
      markId: (id) => "control-node-" + id,
    }),
  });
  const kit = (ui: CanvasUI) =>
    parts?.ui === ui ? parts : (parts = build(ui));

  function show(ui: CanvasUI, id: string, where: Page = page) {
    const { list, details } = kit(ui);
    selected = id;
    reading = true;
    page = where;
    list.reveal(id);
    details.scrollTo({ y: 0 });
  }
  const flick = (
    ui: CanvasUI,
    state: ComponentControlState,
    r: Rect,
    row: { id: string; on: boolean; refusal?: string; tone: ControlTone },
    label: string,
    description?: string,
  ) => {
    const props = {
      label,
      description,
      on: row.on,
      offText: "Off",
      tone: TONES[row.tone],
      pending: state.pending === row.id,
      disabled: !!row.refusal || (!!state.pending && state.pending !== row.id),
      reason: row.refusal,
      change: (on: boolean) => actions.flip(row.id, on),
    };
    drawSwitch(ui, `control-switch-${row.id}`, r, props);
    return choiceRowHeight(ui, props) + 2;
  };

  function overview(
    ui: CanvasUI,
    r: { x: number; y: number; w: number },
    state: ComponentControlState,
  ) {
    let y = r.y;
    for (const { id, ...alert } of state.alerts)
      y += drawCallout(ui, "control-" + id, { ...r, y, h: 0 }, alert) + 10;
    if (state.meters.length) {
      const across = r.w >= 480 ? state.meters.length : 1,
        w = (r.w - (across - 1) * 24) / across;
      let tallest = 0;
      state.meters.forEach((meter, i) => {
        if (i && i % across === 0) {
          y += tallest + 8;
          tallest = 0;
        }
        tallest = Math.max(
          tallest,
          drawMeter(
            ui,
            { x: r.x + (i % across) * (w + 24), y, w, h: 36 },
            {
              label: meter.label,
              value: meter.value,
              max: meter.max || 1,
              valueText: meter.text,
              warnAt: meter.bad === "high" ? 0.9 : 0.5,
              dangerAt: meter.bad === "high" ? undefined : 0.15,
              direction: meter.bad === "high" ? "high-bad" : "low-bad",
            },
          ),
        );
      });
      y += tallest + 18;
    }
    const heading = (title: string, trailing?: string) => {
      y += drawSectionHeading(ui, { ...r, y, h: 20 }, title, { trailing }) + 8;
    };
    const trouble = state.entries.filter((e) => e.missing.length && e.on);
    if (trouble.length) {
      heading("Needs a look", String(trouble.length));
      for (const entry of trouble.slice(0, 12)) {
        const box = { x: r.x, y, w: r.w, h: 46 },
          id = "control-trouble-" + entry.id;
        ui.button(id, "", box, () => show(ui, entry.id, "Machines"), {
          description: `${nameText(entry.name)}. ${entry.missing[0]}`,
        });
        drawRowContent(ui, id, box, {
          title: nameText(entry.name),
          detail: entry.missing[0],
          icon: icon(entry),
          tone: TONES[entry.tone],
        });
        y += 50;
      }
      y += 12;
    }
    if (state.breakers.length) {
      heading("Sections");
      const across = r.w >= 640 ? 2 : 1,
        w = (r.w - (across - 1) * 20) / across;
      let tallest = 0;
      state.breakers.forEach((row, i) => {
        if (i && i % across === 0) {
          y += tallest;
          tallest = 0;
        }
        const box = { x: r.x + (i % across) * (w + 20), y, w, h: 0 };
        tallest = Math.max(
          tallest,
          flick(ui, state, box, row, nameText(row.name), row.state),
        );
      });
      y += tallest + 12;
    }
    return y - r.y;
  }

  const icon =
    ({ group }: ControlEntry) =>
    (ui: CanvasUI, at: Rect, color: string) =>
      drawIcon(
        ui,
        { x: at.x + 6, y: at.y + 6, w: at.w - 12, h: at.h - 12 },
        ICONS[group],
        { color },
      );

  function machine(
    ui: CanvasUI,
    r: { x: number; y: number; w: number },
    state: ComponentControlState,
    entry: ControlEntry,
  ) {
    let y = r.y;
    for (const line of ui.wrap(nameText(entry.name), r.w, 20)) {
      drawText(ui, line.trimEnd(), r.x, y, { size: 20 });
      y += 25;
    }
    drawText(ui, entry.state, r.x, y, {
      size: 15,
      width: r.w,
      color:
        entry.tone === "danger"
          ? palette.red
          : entry.tone === "warning"
            ? palette.gold
            : palette.muted,
    });
    y += 28;
    if (entry.switchable)
      y +=
        flick(
          ui,
          state,
          { x: r.x - 8, y, w: r.w + 16, h: 0 },
          entry,
          "Power switch",
          entry.refusal,
        ) + 8;
    if (entry.missing.length && entry.on)
      y +=
        drawCallout(
          ui,
          "control-missing",
          { ...r, y, h: 0 },
          {
            tone: entry.tone === "danger" ? "danger" : "warning",
            title: entry.missing[0]!,
            detail: entry.missing.slice(1).join("\n") || undefined,
          },
        ) + 12;
    if (entry.charge !== undefined)
      y +=
        drawMeter(
          ui,
          { x: r.x, y, w: r.w, h: 36 },
          {
            label: "Stored power",
            value: entry.charge,
            max: 1,
            valueText: `${Math.round(entry.charge * 100)}%`,
            warnAt: 0.5,
            dangerAt: 0.15,
            direction: "low-bad",
          },
        ) + 12;
    y += drawFactList(ui, { ...r, y, h: 0 }, entry.figures, { size: 14 }) + 16;
    const runs = state.runs.filter(
      ({ from, to }) => from === entry.id || to === entry.id,
    );
    if (runs.length) {
      y +=
        drawSectionHeading(ui, { ...r, y, h: 20 }, "Lines", {
          trailing: String(runs.length),
        }) + 8;
      for (const run of runs) {
        const other = run.from === entry.id ? run.to : run.from,
          name = state.entries.find((e) => e.id === other)?.name;
        const line = SERVICES.find((c) => carries(run, c))!;
        ui.ctx.fillStyle = run.cut
          ? palette.red
          : (CHANNEL_COLORS[run.channel] ?? palette.text);
        ui.ctx.fillRect(r.x, y + 8, 14, 3);
        drawText(
          ui,
          (run.channel === "fluid" ? "Coolant and fuel" : CHANNELS[line][0]) +
            (name ? ` to ${nameText(name)}` : "") +
            (run.cut ? ", cut" : ""),
          r.x + 22,
          y,
          {
            size: 14,
            width: r.w - 22,
            color: run.cut ? palette.red : palette.text,
          },
        );
        y += 21;
      }
      y += 8;
      drawButton(
        ui,
        "control-show-lines",
        "Show on the map",
        { x: r.x, y, w: Math.min(200, r.w), h: 36 },
        () => {
          const line = SERVICES.find((c) => runs.some((l) => carries(l, c)));
          if (line) channel = line;
          if (entry.deck) deck = entry.deck;
          show(ui, entry.id, "Lines");
        },
        { icon: "route", fontSize: 14 },
      );
      y += 44;
    }
    return y - r.y;
  }

  function machines(ui: CanvasUI, r: Rect, state: ComponentControlState) {
    const { list, details } = kit(ui);
    const current = entries.find((e) => e.id === selected) ?? entries[0];
    beside = r.w >= BESIDE;
    const w = beside ? Math.min(360, r.w * 0.48) : r.w;
    if (beside || !reading || !current)
      list.draw(
        { ...r, w },
        {
          items: entries,
          keyOf: (e) => e.id,
          labelOf: (e) => e.name,
          rowHeight: 50,
          gap: 4,
          mode: "single",
          selected: new Set(beside && current ? [current.id] : []),
          status: entries.length
            ? undefined
            : {
                kind: "empty",
                title: "No machines",
                detail: "Nothing with a switch is installed here.",
              },
          onSelect: (_, id) => show(ui, id),
          render: (entry, box, itemState) =>
            drawRowContent(
              ui,
              "control-row-" + entry.id,
              box,
              {
                title: nameText(entry.name),
                detail: entry.missing[0] ?? entry.state,
                icon: icon(entry),
                level: entry.charge,
                tone: TONES[entry.tone],
                card: true,
              },
              itemState,
            ),
        },
      );
    if (!current || !(beside || reading)) return;
    const side = { ...r };
    if (beside) {
      side.x += w + 24;
      side.w -= w + 24;
      drawSeparator(
        ui,
        { x: side.x - 13, y: r.y, w: 1, h: r.h },
        { vertical: true },
      );
    } else {
      drawButton(
        ui,
        "control-back",
        "All machines",
        { x: r.x, y: r.y, w: Math.min(180, r.w), h: 40 },
        () => {
          reading = false;
        },
        { icon: "chevron-left", align: "start", variant: "ghost" },
      );
      side.y += 48;
      side.h -= 48;
    }
    details.draw(side, ({ x, y, w }) =>
      machine(ui, { x: x + 2, y, w: w - 8 }, state, current),
    );
  }

  function lines(ui: CanvasUI, r: Rect, state: ComponentControlState) {
    const { map } = kit(ui);
    const here =
      state.decks.find(({ id }) => id === deck) ??
      state.decks.find(({ id }) => state.runs.some((l) => l.deck === id)) ??
      state.decks[0];
    if (!here) return;
    const many = state.decks.length > 1;
    drawSegmented(
      ui,
      "control-channel",
      { x: r.x, y: r.y, w: r.w, h: 36 },
      {
        label: "Service",
        options: SERVICES.map((value) => ({
          value,
          label: CHANNELS[value][0],
          icon: (ui: CanvasUI, at: Rect, color: string) =>
            drawIcon(ui, at, CHANNELS[value][1], { color }),
        })),
        value: channel,
        change: (next) => {
          channel = next;
        },
      },
    );
    let y = r.y + 44;
    if (many) {
      drawSegmented(
        ui,
        "control-deck",
        { x: r.x, y, w: Math.min(r.w, 460), h: 34 },
        {
          label: "Deck",
          options: state.decks.map(({ id, name }) => ({
            value: id,
            label: name,
          })),
          value: here.id,
          change: (next) => {
            deck = next;
            map.fit();
          },
        },
      );
      y += 42;
    }
    const current = entries.find((e) => e.id === selected),
      foot = current ? 54 : 0;
    const shown = state.runs.filter(
      (l) => carries(l, channel) && (l.deck ?? here.id) === here.id,
    );
    const ends = new Set(shown.flatMap(({ from, to }) => [from, to]));
    const marks = state.entries.filter(
      (e) =>
        e.at &&
        (e.deck ?? here.id) === here.id &&
        (ends.has(e.id) || e.id === selected),
    );
    const loops = here.areas.flatMap(({ loops }) => loops.flat()),
      all = [...loops, ...marks.map((m) => m.at!)];
    const range = (i: 0 | 1): [number, number] => {
      const values = all.map((p) => p[i]);
      return values.length
        ? [Math.min(...values), Math.max(...values)]
        : [0, 1];
    };
    const [west, east] = range(0),
      [south, north] = range(1);
    const box = { x: r.x, y, w: r.w, h: r.y + r.h - y - foot };
    map.draw(
      box,
      {
        bounds: [west, south, east, north],
        grid: 1,
        areas: here.areas,
        spread: true,
        lines: shown.map((run): MapLine => {
          const mine = run.from === selected || run.to === selected;
          return {
            id: run.id,
            points: run.points,
            color: run.cut
              ? palette.red
              : (CHANNEL_COLORS[run.channel] ?? palette.text),
            dash: run.cut ? [6, 5] : undefined,
            width: mine ? 3 : 2,
            dim: !!current && !mine,
          };
        }),
        marks: marks.map((entry) => ({
          id: entry.id,
          at: entry.at!,
          label: `${nameText(entry.name)}. ${entry.missing[0] ?? entry.state}`,
          icon: ICONS[entry.group],
          color:
            entry.tone === "danger"
              ? palette.red
              : entry.tone === "warning"
                ? palette.gold
                : entry.tone === "off"
                  ? alpha(palette.muted, 0.9)
                  : CHANNEL_COLORS[channel],
          press: true,
        })),
      },
      { selected, onSelect: (id) => show(ui, id) },
    );
    if (!shown.length)
      drawText(
        ui,
        "No lines of this kind on this deck.",
        box.x + 14,
        box.y + 12,
        { size: 14, color: palette.muted, width: box.w - 28 },
      );
    if (current) {
      const at = { x: r.x, y: r.y + r.h - 46, w: r.w, h: 46 };
      ui.button(
        "control-open-machine",
        "",
        at,
        () => show(ui, current.id, "Machines"),
        { description: "Open " + nameText(current.name) },
      );
      drawRowContent(ui, "control-open-machine", at, {
        title: nameText(current.name),
        detail: current.missing[0] ?? current.state,
        icon: icon(current),
        tone: TONES[current.tone],
      });
    }
  }

  return {
    close() {
      if (page !== "Machines" || beside || !reading) return false;
      reading = false;
      return true;
    },
    scroll(delta, x, y) {
      if (!parts) return false;
      if (x !== undefined) return parts.manager.scroll(0, x, y);
      if (page === "Overview") parts.overview.scrollBy(0, delta);
      else if (page === "Machines") parts.details.scrollBy(0, delta);
      return true;
    },
    draw(ui) {
      const state = read(),
        { manager, overview: area } = kit(ui);
      entries = state.entries;
      const rect = options?.frame?.() ?? {
        x: 12,
        y: ui.height < 480 ? 6 : 64,
        w: WINDOW.w,
        h: Math.max(320, Math.min(WINDOW.h, ui.height - 12)),
      };
      if (!manager.isOpen(ID)) manager.open(ID, rect);
      manager.draw([
        {
          id: ID,
          title: state.title,
          icon: (ui, r, color) => drawIcon(ui, r, "bolt", { color }),
          rect,
          minimumWidth: 320,
          minimumHeight: 300,
          minimizable: false,
          onClose: actions.close,
          draw: ({ viewport: v }) => {
            if (!state.ready || state.empty) {
              drawStatusMessage(
                ui,
                ID,
                v,
                state.empty
                  ? {
                      kind: "empty",
                      title: state.empty.title,
                      detail: state.empty.detail,
                    }
                  : { kind: "loading", label: "Reading the machines…" },
              );
              return;
            }
            const trouble = state.entries.filter(
              (e) => e.missing.length && e.on,
            ).length;
            drawTabs(
              ui,
              "control-tab",
              { x: v.x, y: v.y, w: v.w, h: 38 },
              {
                items: PAGES.filter(
                  (id) => id !== "Lines" || state.decks.length > 0,
                ).map((id) => ({
                  id,
                  label: id,
                  count: id === "Machines" ? trouble || undefined : undefined,
                })),
                value: page,
                change: (id) => {
                  page = id as Page;
                  reading = false;
                },
              },
            );
            let y = v.y + 50;
            if (state.error)
              y +=
                drawCallout(
                  ui,
                  "control-error",
                  { x: v.x, y, w: v.w, h: 0 },
                  { tone: "danger", title: state.error },
                ) + 10;
            const body = { x: v.x, y, w: v.w, h: v.y + v.h - y };
            if (page === "Machines") machines(ui, body, state);
            else if (page === "Lines") lines(ui, body, state);
            else
              area.draw(body, ({ x, y, w }) =>
                overview(ui, { x: x + 2, y, w: w - 8 }, state),
              );
          },
        },
      ]);
    },
  };
}
