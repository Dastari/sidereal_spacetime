import {
  drawSegmented,
  drawToggleGroup,
  type ChoiceItem,
} from "./kit/choices/toggles";
import { drawFactList } from "./kit/data/facts";
import { drawRowContent } from "./kit/data/list-row";
import {
  createMapView,
  MAP_PAPER,
  type MapLine as SceneLine,
  type MapScene,
} from "./kit/data/map-view";
import { drawStatusMessage } from "./kit/data/paint";
import { createScrollArea } from "./kit/data/scroll-area";
import { createVirtualList } from "./kit/data/virtual-list";
import {
  drawButton,
  drawIcon,
  drawIconButton,
  drawSectionHeading,
  drawSurface,
  drawText,
  type KitIcon,
} from "./kit/display";
import { alpha, chamfer, textWidth, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import type { ComponentDirectory, ShipSystemsState } from "./ship-systems";
import { planningDeckLayout } from "./systems-design-layout";
import { palette, type CanvasUI } from "./toolkit";

export type MapPoint = readonly [number, number];
export type MapLine = {
  channel: string;
  from: string;
  to: string;
  points: MapPoint[];
  broken?: boolean;
  signal?: string;
};
export type SystemsMap = {
  hulls: { loops: MapPoint[][]; plate: boolean }[];
  walls: MapPoint[][];
  locations: Map<string, MapPoint>;
  thermal: Map<string, { component: string; active: number; reject: number }>;
  installed: MapLine[];
  planned: MapLine[];
  skipped: number;
};
/** Each service keeps one colour on every map, in the list and in the legend. */
export const CHANNEL_COLORS: Record<string, string> = {
  power: "#ffc958",
  data: "#5be3ff",
  signal: "#62e4cf",
  coolant: "#67a8ff",
  fluid: "#c993ff",
  fuel: "#ed98cf",
  ventilation: "#7de29a",
  quantum: "#f4f7ff",
};
const PRODUCES = "#ff8a45",
  REJECTS = "#68deff";
export const CHANNELS = {
  power: ["Electrical", "bolt"],
  data: ["Data", "network"],
  coolant: ["Coolant", "snowflake"],
  fuel: ["Fuel", "fuel"],
  ventilation: ["Air", "life-support"],
  quantum: ["Quantum fuel", "fuel"],
} as const satisfies Record<string, readonly [string, KitIcon]>;
type Channel = keyof typeof CHANNELS;
const ORDER = Object.keys(CHANNELS) as Channel[];
type Layer = "Installed" | "Plan" | "Heat";
const NOTES: Record<Layer, string> = {
  Installed: "Installed runs and signals. Implicit links are not shown.",
  Plan: "Local plan. Dashed runs do not change the ship.",
  Heat: "Catalogue ratings. Live temperatures are not available.",
};

export function mapLines(map: SystemsMap, mode: Layer, channel: string) {
  if (mode === "Heat") return [];
  return (mode === "Installed" ? map.installed : map.planned).filter(
    (r) =>
      r.channel === channel ||
      (channel === "data" && r.channel === "signal") ||
      (r.channel === "fluid" && (channel === "fuel" || channel === "coolant")),
  );
}

/** The hull, its walls and the box around them, which change only with the ship. */
function shell(model: SystemsMap): Pick<MapScene, "bounds" | "areas"> & {
  walls: readonly SceneLine[];
} {
  const points = [
    ...model.hulls.flatMap((h) => h.loops.flat()),
    ...model.locations.values(),
    // One part without a known place must not hide the whole ship.
  ].filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const range = (i: 0 | 1) => {
    const values = points.map((p) => p[i]);
    return values.length ? [Math.min(...values), Math.max(...values)] : [-1, 1];
  };
  const [west, east] = range(0),
    [south, north] = range(1);
  return {
    bounds: [west, south, east, north],
    areas: model.hulls.map((hull, i) => ({
      id: `hull-${i}`,
      loops: hull.loops,
      tone: hull.plate ? "plate" : "hull",
    })),
    walls: model.walls.map((points, i) => ({
      id: `wall-${i}`,
      points,
      color: alpha(palette.muted, 0.7),
      width: 2,
      look: "under",
    })),
  };
}

/** A map of the ship with its installed runs, the local plan and rated heat. */
export function createSystemsMapView(ui: CanvasUI) {
  let selected = "",
    mode: Layer = "Installed",
    channel: Channel = "power",
    lit = "";
  /** On an upright phone one pane shows the components or the details. */
  let pane: "components" | "details" = "components";
  const map = createMapView(ui, "ship-map", {
    label: "Map of the ship",
    limits: [0.005, 1],
    margin: 34,
    side: 40,
    markId: (id) => "node-" + id,
  });
  const list = createVirtualList<ComponentDirectory[number]>(ui, "map-rows", {
    label: "Components",
  });
  const details = createScrollArea(ui, "map-details", { label: "details" });
  let built: { model: SystemsMap; shell: ReturnType<typeof shell> } | undefined;
  const select = (id: string) => {
    selected = id;
    pane = "details";
    list.reveal(id);
    details.scrollTo({ y: 0 });
  };

  function drawToolbar(
    layout: ReturnType<typeof planningDeckLayout>,
    model: SystemsMap,
    canPlan: boolean,
    edit: () => void,
  ) {
    drawSegmented(ui, "map", layout.mode, {
      label: "Map",
      options: (["Installed", "Plan", "Heat"] as const).map((value) => ({
        value,
        label: value,
      })),
      value: mode,
      change: (next) => {
        mode = next;
        details.scrollTo({ y: 0 });
      },
    });
    const { fit } = layout;
    const reason = canPlan ? undefined : "No plan is available for this ship.";
    if (fit.w < 90)
      drawIconButton(ui, "map-edit", "layers", "Edit local plan", fit, edit, {
        variant: "secondary",
        disabled: !canPlan,
        reason,
      });
    else
      drawButton(ui, "map-edit", "Edit plan", fit, edit, {
        icon: fit.w >= 108 ? "layers" : undefined,
        fontSize: 15,
        disabled: !canPlan,
        reason,
      });
    const counted = mode === "Heat" ? "Installed" : mode;
    // Few ships have a jump drive: the others have no pipe for it to show.
    const shown = ORDER.filter(
      (value) =>
        value !== "quantum" ||
        [...model.installed, ...model.planned].some((l) => l.channel === value),
    );
    const rows =
      layout.channels.length > 1
        ? [shown.slice(0, 3), shown.slice(3)]
        : [shown];
    rows.forEach((row, i) => {
      const each = layout.channels[i].w / row.length - 6;
      const icons = layout.stacked || each >= 120 || each < 96;
      drawToggleGroup(ui, "map", layout.channels[i], {
        label: "Service",
        options: row.map((value): ChoiceItem<Channel> => {
          const [label, icon] = CHANNELS[value];
          return {
            value,
            label,
            count:
              layout.stacked || each < 150
                ? undefined
                : mapLines(model, counted, value).length,
            icon: icons
              ? (ui, r, color) => drawIcon(ui, r, icon, { color })
              : undefined,
          };
        }),
        value: mode === "Heat" ? [] : row.filter((c) => c === channel),
        change: (next) => {
          // One service at a time. Pressing the shown one keeps it.
          channel = next.find((c) => c !== channel) ?? next[0] ?? channel;
          if (mode === "Heat") mode = "Installed";
          details.scrollTo({ y: 0 });
        },
      });
    });
  }

  /** A line of text on the map, on a strip that keeps it readable. */
  const stripWidth = (text: string, w: number) =>
    Math.min(w, textWidth(ui, text, 14) + 16);
  function strip(text: string, x: number, y: number, w: number, color: string) {
    const width = stripWidth(text, w);
    ui.ctx.fillStyle = alpha(MAP_PAPER, 0.84);
    chamfer(ui, { x, y, w: width, h: 24 }, 5);
    ui.ctx.fill();
    drawText(ui, text, x + 8, y + 4, { size: 14, color, width: width - 14 });
  }

  return {
    reset() {
      selected = lit = "";
      mode = "Installed";
      channel = "power";
      pane = "components";
      map.fit();
      details.scrollTo({ y: 0 });
    },
    scroll(delta: number, x?: number) {
      // Under a pointer the map and the panes take the wheel themselves.
      if (x === undefined) details.scrollBy(0, delta);
      return true;
    },
    draw(
      state: ShipSystemsState,
      model: SystemsMap,
      rows: ComponentDirectory,
      back: () => void,
      press: (id: string) => void,
      edit: () => void,
    ) {
      const layout = planningDeckLayout(ui.width, ui.height);
      const { frame, viewport, switcher, footer } = layout;
      ui.windowFrame("ship-map", "Systems map", frame, true, () => {}, back);
      if (frame.w >= 640)
        drawText(
          ui,
          `${nameText(state.name)} · ${state.power ?? "Grid reading unavailable"}`,
          frame.x + frame.w - 58,
          frame.y + 15,
          {
            size: 14,
            align: "right",
            color: palette.muted,
            width: frame.w / 2,
          },
        );
      drawToolbar(layout, model, state.canInspect, edit);

      const lines = mapLines(model, mode, channel);
      if (!rows.some((row) => row.id === selected))
        selected =
          rows.find((r) => lines.some((l) => l.from === r.id || l.to === r.id))
            ?.id ??
          rows[0]?.id ??
          "";
      const over = rows.find(
        (r) => ui.hover === "node-" + r.id || ui.hover === "map-rows:" + r.id,
      );
      if (over && over.id !== lit && ui.hover.startsWith("node-"))
        list.reveal(over.id);
      lit = over?.id ?? "";
      const active = over?.id ?? selected;
      const heat = (row: ComponentDirectory[number]) => {
        const h = model.thermal.get(row.id);
        return h && h.component === row.definition ? h : undefined;
      };
      const warmth = (row: ComponentDirectory[number]) => {
        const h = mode === "Heat" ? heat(row) : undefined;
        return !h
          ? undefined
          : h.reject > 0
            ? REJECTS
            : h.active > 0
              ? PRODUCES
              : undefined;
      };
      const touches = (l: MapLine, id: string) => l.from === id || l.to === id;

      if (built?.model !== model) built = { model, shell: shell(model) };
      const { bounds, areas, walls } = built.shell;
      const runs = lines.map((l, i): SceneLine => {
        const on = touches(l, active);
        return {
          id: `run-${i}`,
          points: l.points,
          color: l.broken
            ? palette.red
            : (CHANNEL_COLORS[l.channel] ?? palette.text),
          width: on ? 3 : 1.7,
          dim: !on && !l.broken,
          dash: l.broken
            ? [4, 6]
            : mode === "Plan"
              ? [8, 4]
              : l.channel === "signal"
                ? [2, 3]
                : undefined,
        };
      });
      const shown = over ?? rows.find((row) => row.id === selected);
      const fluid =
        mode === "Installed" && (channel === "fuel" || channel === "coolant");
      const count = lines.length === 1 ? "run" : "runs";
      const caption =
        mode === "Heat"
          ? "Rated heat"
          : `${fluid ? "Fluid, kind not recorded" : CHANNELS[channel][0]} · ${lines.length} ${
              mode === "Plan"
                ? "proposed " + count
                : channel === "data"
                  ? count + " and signals"
                  : count
            }`;
      map.draw(
        viewport,
        {
          bounds,
          grid: 1,
          areas,
          // The runs of the chosen component lie over the others.
          lines: [
            ...walls,
            ...runs.filter((r) => r.dim),
            ...runs.filter((r) => !r.dim),
          ],
          spread: true,
          keepClear: [
            {
              x: viewport.x + 8,
              y: viewport.y + 8,
              w: stripWidth(caption, viewport.w - 16),
              h: 24,
            },
            ...(mode === "Heat"
              ? [
                  {
                    x: viewport.x + 8,
                    y: viewport.y + 36,
                    w: 78 + stripWidth("Rejects", viewport.w - 94),
                    h: 24,
                  },
                ]
              : []),
          ],
          marks: rows.flatMap((row, i) => {
            const at = model.locations.get(row.id);
            return at && Number.isFinite(at[0] + at[1])
              ? [
                  {
                    id: row.id,
                    at,
                    text: String(i + 1),
                    label: `${i + 1} ${nameText(row.name)}`,
                    color: warmth(row),
                    press: true,
                    linked:
                      row.id !== active &&
                      lines.some(
                        (l) => touches(l, active) && touches(l, row.id),
                      ),
                  },
                ]
              : [];
          }),
        },
        {
          selected: active,
          onSelect: select,
          over: ({ rect: r }) => {
            const x = r.x + 8;
            strip(
              caption,
              x,
              r.y + 8,
              r.w - 16,
              mode === "Heat"
                ? palette.text
                : CHANNEL_COLORS[fluid ? "fluid" : channel],
            );
            if (mode === "Heat") {
              strip("Produces", x, r.y + 36, r.w - 16, PRODUCES);
              strip("Rejects", x + 78, r.y + 36, r.w - 94, REJECTS);
            }
            if (shown)
              strip(
                nameText(shown.name),
                x,
                r.y + r.h - 32,
                r.w - 60,
                palette.text,
              );
          },
        },
      );

      if (switcher)
        drawSegmented(ui, "map-pane", switcher, {
          label: "Pane",
          options: [
            { value: "components", label: "Components", count: rows.length },
            { value: "details", label: "Details" },
          ],
          value: pane,
          change: (next) => {
            pane = next;
          },
        });
      if (!switcher || pane === "components") {
        const r = layout.equipment;
        drawSurface(ui, r, { kind: "inset" });
        list.draw(
          { x: r.x + 8, y: r.y + 8, w: r.w - 16, h: r.h - 16 },
          {
            items: rows,
            keyOf: (row) => row.id,
            labelOf: (row) => row.name,
            rowHeight: 48,
            gap: 3,
            mode: "single",
            selected: new Set([active]),
            onSelect: (_, id) => select(id),
            status: rows.length
              ? undefined
              : {
                  kind: "empty",
                  title: "No components",
                  detail: "This ship reports none.",
                },
            render: (row, at, look, i) =>
              drawRowContent(
                ui,
                "map-row-" + row.id,
                at,
                {
                  title: `${i + 1}  ${nameText(row.name)}`,
                  detail: row.place ?? row.status,
                  tone: lines.some((l) => l.broken && touches(l, row.id))
                    ? "danger"
                    : undefined,
                  card: true,
                },
                look,
              ),
          },
        );
      }
      if (!switcher || pane === "details") inspect(layout.inspector);

      const note =
        NOTES[mode] +
        (model.skipped ? ` ${model.skipped} invalid runs hidden.` : "");
      drawText(ui, state.error || note, footer.x, footer.y, {
        size: 13,
        color: state.error ? palette.red : palette.muted,
        width: footer.w,
      });

      function inspect(r: Rect) {
        drawSurface(ui, r, { kind: "inset" });
        const entry = rows.find((row) => row.id === selected);
        if (!entry) {
          drawStatusMessage(ui, "map-details", r, {
            kind: "empty",
            title: "Nothing selected",
            detail: "Select a component to see its runs and ports.",
          });
          return;
        }
        details.draw(
          { x: r.x + 12, y: r.y + 10, w: r.w - 18, h: r.h - 16 },
          (view) => {
            const x = view.x,
              w = view.w - 6;
            let y = view.y;
            const heading = (title: string, trailing?: string) => {
              y +=
                drawSectionHeading(ui, { x, y, w, h: 18 }, title, {
                  trailing,
                  size: 15,
                }) + 9;
            };
            const write = (text: string, color: string, size = 14) => {
              for (const line of ui.wrap(text, w, size, "body")) {
                drawText(ui, line.trimEnd(), x, y, {
                  size,
                  color,
                  face: "body",
                });
                y += size + 6;
              }
            };
            for (const line of ui.wrap(nameText(entry.name), w, 18)) {
              drawText(ui, line.trimEnd(), x, y, { size: 18 });
              y += 23;
            }
            if (entry.place) {
              drawText(ui, entry.place, x, y, {
                size: 13,
                color: palette.muted,
                width: w,
              });
              y += 22;
            }
            write(entry.status, palette.gold);
            const panel = mode === "Installed" ? entry.buttonId : undefined;
            if (panel) {
              y += 4;
              drawButton(
                ui,
                "local-panel-" + panel,
                "Press nearby panel",
                { x, y, w, h: 36 },
                () => press(panel),
                {
                  pending: !!state.pending,
                  disabled: !!state.pending,
                  fontSize: 15,
                },
              );
              y += 42;
            }
            for (const line of entry.details) write(line, palette.muted);
            if (!model.locations.has(entry.id))
              write("No position on the map", palette.muted);
            y += 8;
            const data = heat(entry);
            if (data)
              y +=
                drawFactList(
                  ui,
                  { x, y, w, h: 0 },
                  [
                    { label: "Heat, active", value: `${data.active} kW` },
                    { label: "Heat rejected", value: `${data.reject} kW` },
                  ],
                  { size: 14 },
                ) + 14;
            if (mode !== "Heat") {
              const circuit = lines.filter((l) => touches(l, entry.id));
              heading(
                mode === "Plan" ? "Proposed runs" : "Installed runs",
                String(circuit.length),
              );
              if (!circuit.length) write("None on this service", palette.muted);
              circuit.forEach((l, i) => {
                const id = l.from === entry.id ? l.to : l.from;
                const other = rows.find((row) => row.id === id);
                if (l.signal) write(l.signal, palette.muted, 13);
                const label =
                  (l.broken ? "Severed · " : "") +
                  (other
                    ? [nameText(other.name), other.place]
                        .filter(Boolean)
                        .join(", ")
                    : id.startsWith("feedthrough:")
                      ? "The other deck"
                      : "Another part");
                if (!other) {
                  write(label, l.broken ? palette.red : palette.text);
                  return;
                }
                drawButton(
                  ui,
                  `trace-${entry.id}-${i}-${id}`,
                  label,
                  { x, y, w, h: 34 },
                  () => select(id),
                  {
                    variant: l.broken ? "danger" : "secondary",
                    align: "start",
                    icon: "route",
                    fontSize: 14,
                  },
                );
                y += 40;
              });
              y += 10;
            }
            heading("Ports", String(entry.ports.length));
            for (const port of entry.ports.length
              ? entry.ports
              : ["No declared ports"])
              write(port, palette.muted);
            return y - view.y;
          },
        );
      }
    },
  };
}
