/**
 * One control for the equipment of a ship and of a station (#337): what gives
 * power and what is stored, a switch for each machine with what it is short of, and
 * the lines between them. The caller reads the database; the server checks every
 * switch again.
 */
import type {
  ControlChannel,
  ControlLine,
  ControlLineChannel,
  ControlReading,
  ControlTone,
} from "@sidereal/sim/component-control";
import { linePath, snapCorner } from "@sidereal/sim/service-laying";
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
  /** Observed production per hour, beside the state in the list. */
  rate?: string;
  on: boolean;
  /** Metres in one flat frame, +X east and +Y north. Left out: not on the map. */
  at?: MapPoint;
  deck?: string;
  /** Why it cannot be switched from here. */
  refusal?: string;
  /** What it has instead of a power switch: the order of a machine, the vent of a room. */
  control?: {
    label: string;
    on: boolean;
    refusal?: string;
    /** Asked before it is switched on. */
    confirm?: { title: string; detail: string; label: string };
  };
  /** What several of these with the same trouble are called, to say it once. */
  together?: string;
}
export interface ControlRun extends ControlLine {
  deck?: string;
  points: readonly MapPoint[];
  /** The rooms that it runs under. */
  under?: string;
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
  /** What goes dark when power is short, first to last. */
  shortage?: readonly { name: string; total: number; dark: number }[];
  breakers: readonly ControlBreaker[];
  /** Trouble first. */
  entries: readonly ControlEntry[];
  /** Outlines per deck, lowest first. */
  decks: readonly {
    id: string;
    name: string;
    areas: readonly MapArea[];
    /** Walls over the floor, to find one's way below it. */
    walls?: readonly (readonly MapPoint[])[];
  }[];
  runs: readonly ControlRun[];
  /** Ends of the pipes between decks. */
  risers?: readonly {
    id: string;
    name: string;
    at: MapPoint;
    deck: string;
    channel: ControlLineChannel;
  }[];
  /** Pipes and cables may be laid here (#188). */
  laying?: {
    /** A changed plan is on the table. The ship runs on the old one. */
    active: boolean;
    changed: boolean;
    canUndo: boolean;
    /** What the plan would do to the machines. */
    note: { text: string; bad: boolean };
    refusal?: string;
  };
}
export interface LayingActions {
  start: () => void;
  cancel: () => void;
  /** Left out: every step counts at once, as in a draft. */
  save?: () => void;
  undo: () => void;
  /** Back to the lines that the ship was built with. */
  standard: () => void;
  add: (line: {
    channel: ControlChannel;
    from: string;
    to: string;
    corners: readonly MapPoint[];
  }) => void;
  remove: (runId: string) => void;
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
  Production: "fabricator",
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

/** The first of those that say the same, with how many more there are. */
function gather(trouble: readonly ControlEntry[]) {
  const rows = new Map<string, [ControlEntry, number]>();
  for (const entry of trouble) {
    const key = entry.together
        ? `${entry.together}: ${entry.missing[0]}`
        : entry.id,
      row = rows.get(key);
    if (row) row[1]++;
    else rows.set(key, [entry, 0]);
  }
  return [...rows.values()];
}

/** The run under a press, within half a metre. */
function nearestRun(runs: readonly ControlRun[], [x, y]: MapPoint) {
  let best: ControlRun | undefined,
    least = 0.5;
  for (const run of runs)
    for (let i = 1; i < run.points.length; i++) {
      const [ax, ay] = run.points[i - 1]!,
        [bx, by] = run.points[i]!,
        dx = bx - ax,
        dy = by - ay,
        t = Math.max(
          0,
          Math.min(
            1,
            ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1),
          ),
        ),
        gap = Math.hypot(ax + dx * t - x, ay + dy * t - y);
      if (gap < least) [best, least] = [run, gap];
    }
  return best;
}

export function createComponentControlWindow(
  read: () => ComponentControlState,
  actions: {
    close: () => void;
    flip: (id: string, on: boolean) => void;
    lay?: LayingActions;
  },
  options?: {
    frame?: () => Rect;
    /** The part of the screen that the window stays in, when it is not the whole one. */
    bounds?: () => Rect;
    /** Opens at this machine. */
    focus?: string;
    page?: Page;
    /** Only this page, without the tabs. */
    only?: boolean;
  },
): CanvasServiceView {
  let page: Page = options?.page ?? (options?.focus ? "Machines" : "Overview"),
    selected = options?.focus ?? "",
    reading = !!options?.focus,
    beside = true,
    channel: ControlChannel = "power",
    deck = "",
    /** The line that is being drawn: where it starts and its corners so far. */
    start = "",
    corners: MapPoint[] = [],
    /** The laid line that was pressed. */
    chosen = "",
    /** The switch that waits for a yes. */
    asked = "",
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
  const kit = (ui: CanvasUI) => {
    if (parts?.ui !== ui) {
      parts = build(ui);
      if (selected) parts.list.reveal(selected);
    }
    return parts;
  };

  const drop = () => {
    start = chosen = "";
    corners = [];
  };
  function show(ui: CanvasUI, id: string, where: Page = page) {
    const { list, details } = kit(ui);
    selected = id;
    asked = "";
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
    change = (on: boolean) => actions.flip(row.id, on),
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
      change,
    };
    drawSwitch(ui, `control-switch-${row.id}`, r, props);
    return choiceRowHeight(ui, props, r.w) + 2;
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
    if (state.shortage?.length) {
      heading(
        ui.phone
          ? "Power cut order"
          : "When power is short, these go dark in turn",
      );
      y +=
        drawFactList(
          ui,
          { ...r, y, h: 0 },
          state.shortage.map(({ name, total, dark }, i) => ({
            label: `${i + 1}. ${name}`,
            value: dark
              ? dark === total
                ? "Dark"
                : `${dark} of ${total} short of power`
              : "Has power",
            tone: dark ? ("warning" as const) : undefined,
          })),
          { size: 14 },
        ) + 16;
    }
    const trouble = state.entries.filter((e) => e.missing.length && e.on);
    if (trouble.length) {
      heading("Needs a look", String(trouble.length));
      for (const [entry, more] of gather(trouble).slice(0, 12)) {
        const box = { x: r.x, y, w: r.w, h: 46 },
          title = more ? `${more + 1} ${entry.together}` : nameText(entry.name),
          id = "control-trouble-" + entry.id;
        ui.button(id, "", box, () => show(ui, entry.id, "Machines"), {
          description: `${title}. ${entry.missing[0]}`,
        });
        drawRowContent(ui, id, box, {
          title,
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
    const { control } = entry;
    if (control) {
      const { confirm } = control;
      if (control.on) asked = "";
      y +=
        flick(
          ui,
          state,
          { x: r.x - 8, y, w: r.w + 16, h: 0 },
          { id: entry.id, tone: entry.tone, ...control },
          control.label,
          control.refusal,
          (on) => {
            if (on && confirm) asked = asked === entry.id ? "" : entry.id;
            else actions.flip(entry.id, on);
          },
        ) + 8;
      if (confirm && asked === entry.id)
        y +=
          drawCallout(
            ui,
            "control-confirm",
            { ...r, y, h: 0 },
            {
              tone: "danger",
              title: confirm.title,
              detail: confirm.detail,
              action: {
                label: confirm.label,
                run: () => {
                  asked = "";
                  actions.flip(entry.id, true);
                },
              },
            },
          ) + 12;
    }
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
    }
    if (
      runs.length ||
      (entry.at && entry.deck && state.decks.some((d) => d.id === entry.deck))
    ) {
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
    beside = !ui.phone && r.w >= BESIDE;
    const w = beside ? Math.min(360, r.w * 0.48) : r.w;
    if (beside || !reading || !current)
      list.draw(
        { ...r, w },
        {
          items: entries,
          keyOf: (e) => e.id,
          labelOf: (e) => e.name,
          rowHeight: 50,
          gap: ui.phone ? 8 : 4,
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
                detail:
                  (entry.rate ? entry.rate + " · " : "") +
                  (entry.missing[0] ?? entry.state),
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
    } else if (!ui.phone) {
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
          drop();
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
            drop();
            map.fit();
          },
        },
      );
      y += 42;
    }
    const laying = state.laying?.active ? state.laying : undefined,
      current = laying ? undefined : entries.find((e) => e.id === selected),
      // A phone held sideways: the buttons go beside the map.
      beside = laying && r.h < 260 && r.w > 560 ? 180 : 0,
      foot = beside
        ? 24
        : laying
          ? 84
          : current || (state.laying && actions.lay)
            ? 54
            : 0;
    const shown = state.runs.filter(
      (l) => carries(l, channel) && (l.deck ?? here.id) === here.id,
    );
    const ends = new Set(shown.flatMap(({ from, to }) => [from, to]));
    const marks = state.entries.filter(
      (e) =>
        e.at &&
        (e.deck ?? here.id) === here.id &&
        (laying
          ? e.channels.includes(channel)
          : ends.has(e.id) || e.id === selected),
    );
    const risers = (state.risers ?? []).filter(
      (d) =>
        d.deck === here.id &&
        carries({ ...d, from: "", to: "", cut: false }, channel),
    );
    const nameOf = (id: string) =>
      nameText(
        entries.find((e) => e.id === id)?.name ??
          risers.find((d) => d.id === id)?.name ??
          "a junction",
      );
    const from =
      marks.find((e) => e.id === start)?.at ??
      risers.find((d) => d.id === start)?.at;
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
    const box = {
      ...{ x: r.x, y, w: r.w - (beside && beside + 8) },
      h: r.y + r.h - y - foot,
    };
    map.draw(
      box,
      {
        bounds: [west, south, east, north],
        grid: 1,
        areas: here.areas,
        spread: true,
        lines: [
          ...(here.walls ?? []).map((points, i): MapLine => ({
            id: `wall-${i}`,
            points,
            color: alpha(palette.muted, 0.5),
            width: 2,
            look: "under",
          })),
          ...(laying && from && corners.length
            ? [
                {
                  id: "laying",
                  points: linePath([
                    [from[0], from[1]],
                    ...corners.map((p): [number, number] => [p[0], p[1]]),
                  ]),
                  color: palette.text,
                  width: 3,
                  dash: [6, 4],
                  look: "way" as const,
                },
              ]
            : []),
          ...shown.map((run): MapLine => {
            const mine = laying
              ? run.id === chosen
              : run.from === selected || run.to === selected;
            return {
              id: run.id,
              points: run.points,
              color: run.cut
                ? palette.red
                : (CHANNEL_COLORS[run.channel] ?? palette.text),
              dash: run.cut ? [6, 5] : undefined,
              width: mine ? 3 : 2,
              dim: laying ? !!chosen && !mine : !!current && !mine,
            };
          }),
        ],
        marks: [
          ...risers.map((d) => ({
            id: d.id,
            at: d.at,
            label: d.name,
            icon: "ladder" as const,
            color: CHANNEL_COLORS[channel],
            press: !!laying,
          })),
          ...marks.map((entry) => ({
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
        ],
      },
      {
        selected: laying ? start : selected,
        onSelect: (id) => {
          if (!laying) return show(ui, id);
          chosen = "";
          if (!start) start = id;
          else {
            if (id !== start)
              actions.lay!.add({ channel, from: start, to: id, corners });
            drop();
          }
        },
        onPlace: laying
          ? (at) => {
              if (start) {
                corners = [...corners, snapCorner([at[0], at[1]])];
                return;
              }
              const near = nearestRun(shown, at);
              chosen = near && near.id !== chosen ? near.id : "";
            }
          : undefined,
      },
    );
    if (!shown.length)
      drawText(
        ui,
        "No lines of this kind on this deck.",
        box.x + 14,
        box.y + 12,
        { size: 14, color: palette.muted, width: box.w - 28 },
      );
    if (laying) {
      const bar = { x: r.x, y: r.y + r.h - (beside ? 18 : 78), w: r.w, h: 78 },
        run = shown.find((l) => l.id === chosen);
      const hint = run
        ? `Line from ${nameOf(run.from)} to ${nameOf(run.to)}` +
          (run.under ? `, under ${run.under}` : "") +
          (run.cut ? ". It is cut: repair it first" : "")
        : start
          ? `From ${nameOf(start)}: press the floor for corners, then the machine where the line ends`
          : "Press the machine where a line starts, or a line to take it up";
      const bad = !!laying.refusal || laying.note.bad;
      // One line of text beside the buttons: what is wrong goes before what to do.
      if (!beside || !bad)
        drawText(ui, hint, bar.x, bar.y, { size: 14, width: bar.w });
      if (!beside || bad)
        drawText(
          ui,
          laying.refusal ?? laying.note.text,
          bar.x,
          bar.y + (beside ? 0 : 19),
          {
            ...{ size: 13, width: bar.w },
            color: bad ? palette.gold : palette.muted,
          },
        );
      const busy = !!state.pending;
      const buttons = [
        run && !run.cut
          ? {
              id: "remove",
              label: "Take it up",
              run: () => {
                actions.lay!.remove(run.id);
                drop();
              },
            }
          : start
            ? { id: "drop", label: "Start again", run: drop }
            : {
                id: "undo",
                label: "Undo",
                disabled: !laying.canUndo,
                run: actions.lay!.undo,
              },
        { id: "standard", label: "Standard lines", run: actions.lay!.standard },
        {
          id: "cancel",
          label: actions.lay!.save ? "Leave" : "Done",
          run: () => {
            drop();
            actions.lay!.cancel();
          },
        },
        ...(actions.lay!.save
          ? [
              {
                id: "save",
                label: busy ? "Laying…" : "Lay them",
                disabled: !laying.changed,
                run: () => {
                  drop();
                  actions.lay!.save!();
                },
              },
            ]
          : []),
      ];
      const w = Math.min(170, (bar.w - 24) / buttons.length);
      buttons.forEach(({ id, label, run, ...rest }, i) =>
        drawButton(
          ui,
          "control-lay-" + id,
          label,
          beside
            ? { x: r.x + r.w - beside, y: y + i * 38, w: beside, h: 34 }
            : { x: bar.x + i * (w + 8), y: bar.y + 40, w, h: 36 },
          run,
          {
            variant: id === "save" ? "primary" : "secondary",
            disabled: busy || ("disabled" in rest && !!rest.disabled),
            fontSize: 14,
          },
        ),
      );
      return;
    }
    if (state.laying && actions.lay) {
      const w = 150;
      drawButton(
        ui,
        "control-lay",
        "Lay lines",
        { x: r.x + r.w - w, y: r.y + r.h - 42, w, h: 38 },
        () => {
          drop();
          actions.lay!.start();
        },
        { icon: "wrench", fontSize: 14 },
      );
    }
    if (current) {
      const at = {
        x: r.x,
        y: r.y + r.h - 46,
        w: r.w - (state.laying && actions.lay ? 162 : 0),
        h: 46,
      };
      ui.button(
        "control-open-machine",
        "",
        at,
        () => show(ui, current.id, "Machines"),
        { part: "row", description: "Open " + nameText(current.name) },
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
      // The first step back drops the line in the hand, the next one the plan.
      if (page === "Lines" && (start || chosen)) {
        drop();
        return true;
      }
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
      const bounds = options?.bounds?.(),
        rect =
          options?.frame?.() ??
          (bounds
            ? { ...bounds, w: WINDOW.w, h: Math.min(WINDOW.h, bounds.h) }
            : {
                x: 12,
                y: ui.height < 480 ? 6 : 64,
                w: WINDOW.w,
                h: Math.max(320, Math.min(WINDOW.h, ui.height - 12)),
              });
      if (!manager.isOpen(ID)) manager.open(ID, rect);
      manager.draw(
        [
          {
            id: ID,
            look: "place",
            title: state.title,
            icon: (ui, r, color) => drawIcon(ui, r, "bolt", { color }),
            rect,
            minimumWidth: 320,
            minimumHeight: 300,
            minimizable: false,
            onClose: () => {
              if (ui.phone && page === "Machines" && reading) {
                reading = false;
                ui.invalidate();
              } else actions.close();
            },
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
              if (ui.phone && !options?.only)
                ui.phone.pageLinks(
                  ui,
                  "control-tab",
                  v,
                  PAGES.filter(
                    (id) => id !== "Lines" || state.decks.length > 0,
                  ),
                  page,
                  (id) => {
                    page = id as Page;
                    reading = false;
                  },
                );
              else if (!options?.only)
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
                      count:
                        id === "Machines" ? trouble || undefined : undefined,
                    })),
                    value: page,
                    change: (id) => {
                      page = id as Page;
                      reading = false;
                    },
                  },
                );
              let y = v.y + (options?.only ? 0 : ui.phone ? 58 : 50);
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
        ],
        { bounds },
      );
    },
  };
}
