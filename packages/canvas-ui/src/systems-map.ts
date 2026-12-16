import { contains, type Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { systemsDesignLayout } from "./systems-design-layout";
import type { ComponentDirectory, ShipSystemsState } from "./ship-systems";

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
const channels = ["power", "data", "coolant", "fuel", "ventilation"] as const;
const colors: Record<string, string> = {
  power: "#ffc958",
  data: "#5be3ff",
  signal: "#62e4cf",
  coolant: "#67a8ff",
  fluid: "#c993ff",
  fuel: "#ed98cf",
  ventilation: "#7de29a",
};
const channelNames = ["Electrical", "Data", "Coolant", "Fuel", "Air"];
type Layer = "Installed" | "Plan" | "Heat";
export function mapLines(map: SystemsMap, mode: Layer, channel: string) {
  if (mode === "Heat") return [];
  return (mode === "Installed" ? map.installed : map.planned).filter(
    (r) =>
      r.channel === channel ||
      (channel === "data" && r.channel === "signal") ||
      (r.channel === "fluid" && (channel === "fuel" || channel === "coolant")),
  );
}

export function mapProjection(r: Rect, model: SystemsMap) {
  const pts = [
    ...model.hulls.flatMap((h) => h.loops.flat()),
    ...model.locations.values(),
  ];
  const xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1]);
  const left = Math.min(0, ...xs),
    right = Math.max(0, ...xs),
    top = Math.max(0, ...ys),
    bottom = Math.min(0, ...ys);
  const scale = Math.max(
    0.01,
    Math.min(
      (r.w - 62) / Math.max(1, right - left),
      (r.h - 80) / Math.max(1, top - bottom),
    ),
  );
  const point = ([x, y]: MapPoint): MapPoint => [
    r.x + r.w / 2 + (x - (left + right) / 2) * scale,
    r.y + r.h / 2 - (y - (top + bottom) / 2) * scale,
  ];
  return { point, scale };
}

type Pin = { id: string; label: string; position: MapPoint; color?: string };
export function drawSystemsGrid(
  ui: CanvasUI,
  r: Rect,
  model: SystemsMap,
  pins: Pin[],
  lines: MapLine[],
  highlight: string,
  select: (id: string) => void,
  plan = false,
) {
  const c = ui.ctx;
  const { point, scale } = mapProjection(r, model);
  const path = (points: MapPoint[]) => {
    points.forEach((p, i) => {
      const [x, y] = point(p);
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    });
  };
  ui.scrollRegion(r, () => {
    c.save();
    c.fillStyle = "#04101e";
    c.fillRect(r.x, r.y, r.w, r.h);
    const [ox, oy] = point([0, 0]);
    const step = scale * Math.max(1, Math.ceil(14 / scale));
    c.strokeStyle = "#112b40";
    c.lineWidth = 1;
    c.beginPath();
    for (let x = (ox % step) + r.x - (r.x % step); x < r.x + r.w; x += step) {
      c.moveTo(x, r.y);
      c.lineTo(x, r.y + r.h);
    }
    for (let y = (oy % step) + r.y - (r.y % step); y < r.y + r.h; y += step) {
      c.moveTo(r.x, y);
      c.lineTo(r.x + r.w, y);
    }
    c.stroke();
    for (const hull of model.hulls) {
      c.beginPath();
      for (const loop of hull.loops) {
        path(loop);
        c.closePath();
      }
      c.fillStyle = hull.plate ? "#1e3656ad" : "#163d57a8";
      c.fill("evenodd");
      c.strokeStyle = hull.plate ? "#486587" : "#79c9ec";
      c.lineWidth = 1.7;
      c.stroke();
    }
    c.beginPath();
    for (const wall of model.walls) path(wall);
    c.strokeStyle = "#87aecc9c";
    c.lineWidth = 2;
    c.stroke();
    for (const focused of [false, true])
      for (const link of lines) {
        if ((link.from === highlight || link.to === highlight) !== focused)
          continue;
        c.beginPath();
        path(link.points);
        c.strokeStyle = link.broken
          ? palette.red
          : (colors[link.channel] ?? palette.text);
        c.globalAlpha = focused || link.broken ? 1 : 0.55;
        c.lineWidth = focused ? 3 : 1.7;
        c.lineJoin = "round";
        c.setLineDash(
          link.broken
            ? [4, 6]
            : plan
              ? [8, 4]
              : link.channel === "signal"
                ? [2, 3]
                : [],
        );
        c.stroke();
      }
    c.restore();
    // Keep co-located deck, wall and exterior devices individually pickable.
    const taken: Rect[] = [];
    const size = Math.max(25, Math.min(34, Math.floor(scale * 0.85)));
    for (const pin of pins) {
      const [ax, ay] = point(pin.position);
      const rect = (dx: number, dy: number) => ({
        x: Math.max(r.x, Math.min(r.x + r.w - size, ax - size / 2 + dx)),
        y: Math.max(r.y, Math.min(r.y + r.h - size, ay - size / 2 + dy)),
        w: size,
        h: size,
      });
      let spot = rect(0, 0);
      search: for (let ring = 0; ring <= 5; ring++) {
        for (let dy = -ring; dy <= ring; dy++)
          for (let dx = -ring; dx <= ring; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
            const test = rect(dx * (size + 4), dy * (size + 4));
            if (
              taken.every(
                (p) =>
                  Math.abs(test.x - p.x) >= size + 2 ||
                  Math.abs(test.y - p.y) >= size + 2,
              )
            ) {
              spot = test;
              break search;
            }
          }
      }
      taken.push(spot);
      const active = highlight === pin.id;
      const cx = spot.x + size / 2,
        cy = spot.y + size / 2;
      const linked = lines.some(
        (l) =>
          (l.from === highlight && l.to === pin.id) ||
          (l.to === highlight && l.from === pin.id),
      );
      c.save();
      if (Math.hypot(ax - cx, ay - cy) > 1) {
        c.strokeStyle = active ? palette.text : "#82a9cc";
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(ax, ay);
        c.lineTo(cx, cy);
        c.stroke();
      }
      if (pin.color || active || linked) {
        c.fillStyle = pin.color ?? (active ? palette.text : palette.blue);
        c.fillRect(spot.x - 2, spot.y - 2, size + 4, size + 4);
      }
      c.restore();
      ui.button("node-" + pin.id, pin.label, spot, () => select(pin.id), {
        selected: active,
      });
    }
  });
}

export function createSystemsMapView() {
  let selected = "",
    mode: Layer = "Installed",
    channel: (typeof channels)[number] = "power",
    listScroll = 0,
    detailScroll = 0;
  let layout = systemsDesignLayout(1280, 800);
  function select(id: string) {
    selected = id;
    detailScroll = 0;
  }
  return {
    reset() {
      selected = "";
      mode = "Installed";
      channel = "power";
      listScroll = detailScroll = 0;
    },
    scroll(delta: number, x?: number, y?: number) {
      if (x !== undefined && contains(layout.inspector, x, y ?? 0))
        detailScroll = Math.max(0, detailScroll + delta);
      else listScroll = Math.max(0, listScroll + delta);
      return true;
    },
    draw(
      ui: CanvasUI,
      state: ShipSystemsState,
      model: SystemsMap,
      rows: ComponentDirectory,
      back: () => void,
      press: (id: string) => void,
      edit: () => void,
    ) {
      layout = systemsDesignLayout(ui.width, ui.height);
      const { toolbar, equipment, viewport, inspector, footer } = layout;
      ui.windowFrame(
        "ship-map",
        "Systems map · " + state.name,
        layout.frame,
        true,
        () => {},
        back,
      );
      ui.text(
        state.power ?? "Grid reading unavailable",
        toolbar.x,
        toolbar.y,
        14,
        palette.muted,
        toolbar.w,
      );
      (["Installed", "Plan", "Heat"] as const).forEach((tab, i) =>
        ui.button(
          "map-" + tab,
          tab,
          layout.deckButtons[i],
          () => {
            mode = tab;
            detailScroll = 0;
          },
          { selected: mode === tab },
        ),
      );
      if (toolbar.w > 540)
        ui.button(
          "map-edit",
          "Edit local plan",
          { ...layout.deckButtons[0], x: toolbar.x + toolbar.w - 151, w: 151 },
          edit,
        );
      channels.forEach((key, i) =>
        ui.button(
          "map-" + key,
          channelNames[i],
          layout.channelButtons[i],
          () => {
            channel = key;
            if (mode === "Heat") mode = "Installed";
            detailScroll = 0;
          },
          { selected: channel === key && mode !== "Heat" },
        ),
      );
      const lines = mapLines(model, mode, channel);
      if (!rows.some((row) => row.id === selected))
        select(
          rows.find((r) => lines.some((l) => l.from === r.id || l.to === r.id))
            ?.id ??
            rows[0]?.id ??
            "",
        );
      const hovered = rows.find(
        (r) => ui.hover === "node-" + r.id || ui.hover === "row-" + r.id,
      );
      const active = hovered?.id ?? selected;
      const entry = rows.find((row) => row.id === selected)!;
      const circuit = lines.filter(
        (l) => l.from === entry.id || l.to === entry.id,
      );
      ui.panel(equipment);
      ui.panel(inspector);
      const list = {
        x: equipment.x + 5,
        y: equipment.y + 36,
        w: equipment.w - 10,
        h: Math.max(0, equipment.h - 42),
      };
      ui.text(
        "Components · " + rows.length,
        equipment.x + 9,
        equipment.y + 9,
        16,
        palette.text,
        equipment.w - 16,
      );
      const rowH = 51;
      function reveal(id: string) {
        const pos = rows.findIndex((r) => r.id === id) * rowH;
        listScroll = Math.max(
          0,
          Math.min(pos, Math.max(listScroll, pos + rowH - list.h)),
        );
      }
      if (hovered && ui.hover.startsWith("node-")) reveal(active);
      listScroll = Math.min(
        listScroll,
        Math.max(0, rows.length * rowH - list.h),
      );
      ui.scrollRegion(list, () =>
        rows.forEach((row, i) => {
          const y = list.y + i * rowH - listScroll;
          if (y + rowH < list.y || y > list.y + list.h) return;
          ui.listButton(
            "row-" + row.id,
            i + 1 + "  " + row.name,
            row.id,
            { x: list.x, y, w: list.w, h: 47 },
            () => select(row.id),
            active === row.id,
          );
        }),
      );
      function heat(row: ComponentDirectory[number]) {
        const h = model.thermal.get(row.id);
        return h && h.component === row.definition ? h : undefined;
      }
      const pins = rows.flatMap((row, i) => {
        const position = model.locations.get(row.id),
          h = heat(row);
        const color =
          mode === "Heat" && h
            ? h.reject > 0
              ? "#68deff"
              : h.active > 0
                ? "#ff8a45"
                : undefined
            : undefined;
        return position
          ? [{ id: row.id, label: String(i + 1), position, color }]
          : [];
      });
      drawSystemsGrid(
        ui,
        viewport,
        model,
        pins,
        lines,
        active,
        (id) => {
          select(id);
          reveal(id);
        },
        mode === "Plan",
      );
      const fluid =
        mode === "Installed" && (channel === "fuel" || channel === "coolant");
      const caption =
        mode === "Heat"
          ? "Rated heat · Orange produces / blue rejects"
          : (fluid
              ? "Fluid · medium unspecified"
              : channelNames[channels.indexOf(channel)]) +
            " · " +
            lines.length +
            (mode === "Plan"
              ? " proposed runs"
              : channel === "data"
                ? " runs and signals"
                : " explicit runs");
      ui.text(
        caption,
        viewport.x + 8,
        viewport.y + 8,
        14,
        mode === "Heat" ? palette.gold : colors[fluid ? "fluid" : channel],
        viewport.w - 16,
      );
      const preview = hovered ?? entry;
      ui.text(
        preview.name + " · " + preview.id,
        viewport.x + 8,
        viewport.y + viewport.h - 23,
        13,
        palette.text,
        viewport.w - 16,
      );
      const info = {
        x: inspector.x + 9,
        y: inspector.y + 8,
        w: inspector.w - 18,
        h: Math.max(0, inspector.h - 14),
      };
      const data = heat(entry);
      const detail = [
        entry.name,
        entry.id,
        entry.status,
        ...entry.details,
        ...(data
          ? [
              "Heat · " + data.active + " kW active",
              "Rejection · " + data.reject + " kW rated",
            ]
          : []),
        ...(model.locations.has(entry.id) ? [] : ["No mapped position"]),
      ];
      const ports = entry.ports.length ? entry.ports : ["No declared ports"];
      const canPress = mode === "Installed" && entry.buttonId;
      const height =
        (detail.length + ports.length + 1) * 24 +
        (canPress ? 44 : 0) +
        (mode === "Heat"
          ? 0
          : 24 + circuit.reduce((sum, l) => sum + (l.signal ? 58 : 38), 0));
      detailScroll = Math.min(detailScroll, Math.max(0, height - info.h));
      ui.scrollRegion(info, () => {
        let y = info.y - detailScroll;
        detail.forEach((label, i) => {
          ui.text(
            label,
            info.x,
            y,
            i === 0 ? 17 : 13,
            i === 0 ? palette.text : i === 2 ? palette.gold : palette.muted,
            info.w,
          );
          y += 24;
          if (i === 2 && canPress) {
            ui.button(
              "local-panel-" + canPress,
              "Press nearby panel",
              { x: info.x, y, w: info.w, h: 34 },
              () => press(canPress),
              { pending: !!state.pending, disabled: !!state.pending },
            );
            y += 44;
          }
        });
        if (mode !== "Heat") {
          ui.text(
            mode +
              " · " +
              circuit.length +
              (circuit.length === 1 ? " link" : " links"),
            info.x,
            y,
            14,
            palette.blue,
            info.w,
          );
          y += 24;
          circuit.forEach((l, i) => {
            const id = l.from === entry.id ? l.to : l.from;
            const canFollow = rows.some((row) => row.id === id);
            if (l.signal) {
              ui.text(l.signal, info.x, y, 12, palette.muted, info.w);
              y += 20;
            }
            if (canFollow)
              ui.button(
                "trace-" + entry.id + "-" + i + "-" + id,
                (l.broken ? "Severed · " : "") + id,
                { x: info.x, y, w: info.w, h: 33 },
                () => {
                  select(id);
                  reveal(id);
                },
                { variant: l.broken ? "danger" : "secondary" },
              );
            else
              ui.text(
                (l.broken ? "Severed · " : "") + id,
                info.x,
                y,
                13,
                l.broken ? palette.red : palette.text,
                info.w,
              );
            y += 38;
          });
        }
        ui.text("Ports", info.x, y, 14, palette.blue, info.w);
        y += 24;
        for (const port of ports) {
          ui.text(port, info.x, y, 13, palette.muted, info.w);
          y += 24;
        }
      });
      ui.text(
        state.error ||
          (mode === "Plan"
            ? "Local proposal · dashed paths do not change the ship"
            : mode === "Heat"
              ? "Catalogue ratings · live temperatures unavailable"
              : "Installed · explicit service runs and logical signals only. Implicit links are omitted."),
        footer.x,
        footer.y,
        14,
        state.error ? palette.red : palette.text,
        footer.w,
      );
      ui.text(
        "Hover to trace · click to inspect · scroll each side panel · × returns to Ship systems" +
          (model.skipped ? " · " + model.skipped + " invalid runs hidden" : ""),
        footer.x,
        footer.y + 23,
        13,
        palette.muted,
        footer.w,
      );
    },
  };
}
