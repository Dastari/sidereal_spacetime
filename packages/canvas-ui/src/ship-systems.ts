import { createSystemsMapView, type SystemsMap } from "./systems-map";
export type { MapPoint, MapLine, SystemsMap } from "./systems-map";
import { CanvasUI, palette } from "./toolkit";
import { WindowStack } from "./windows";
import { contains, type Rect } from "./layout";
export type CanvasServiceView = {
  allowWalking?: boolean;
  close?: () => boolean;
  draw: (ui: CanvasUI) => void;
  scroll: (delta: number, x?: number, y?: number) => boolean;
};
export type ComponentDirectory = readonly {
  id: string;
  definition?: string;
  buttonId?: string;
  group: "Mounts" | "Logic" | "Cargo";
  name: string;
  status: string;
  details: readonly string[];
  links: readonly string[];
  ports: readonly string[];
}[];
export type ShipSystemsState = {
  directory?: ComponentDirectory;
  directoryKey?: string;
  power?: string;
  ready: boolean;
  name: string;
  status: string;
  error: string;
  pending: string;
  budget: readonly { label: string; value: string }[];
  issues: readonly string[];
  engines: readonly {
    id: string;
    label: string;
    connected: boolean;
    enabled: boolean;
  }[];
  canInspect: boolean;
};
/** Service content is a typed read model; paint/controls remain part of the shared kit. */
export function createShipSystemsWindow(
  read: () => ShipSystemsState,
  actions: {
    close: () => void;
    inspect: () => void;
    map?: () => SystemsMap | undefined;
    press?: (deviceId: string) => void;
    power: (id: string, connected: boolean) => void;
  },
): CanvasServiceView {
  const stack = new WindowStack();
  let content: Rect | undefined;
  let group: ComponentDirectory[number]["group"] | undefined;
  let selected = "";
  let key: string | undefined;
  const pageSize = 5;
  const mapView = createSystemsMapView();
  let showingMap = false;
  function back() {
    showingMap = false;
  }

  return {
    close() {
      if (!showingMap) return false;
      back();
      return true;
    },
    scroll(delta, x, y) {
      if (showingMap) return mapView.scroll(delta, x, y);
      const window = stack.windows[0];
      if (!window || (x !== undefined && !contains(window.rect, x, y ?? 0)))
        return false;
      window.scroll = Math.max(
        0,
        Math.min(window.limit, window.scroll + delta),
      );
      return true;
    },
    draw(ui) {
      const state = read();
      if (showingMap) {
        const map =
          key === state.directoryKey && state.ready && state.directory?.length
            ? actions.map?.()
            : undefined;
        if (map && state.directory) {
          mapView.draw(
            ui,
            state,
            map,
            state.directory,
            back,
            (id) => actions.press?.(id),
            actions.inspect,
          );
          return;
        }
        back();
      }
      if (!stack.windows.length)
        stack.open("ship-systems", {
          x: 8,
          y: 64,
          w: 414,
          h: Math.min(670, ui.height - 90),
        });
      stack.clamp(ui.width, ui.height);
      const window = stack.windows[0],
        r = window.rect;
      ui.windowFrame(
        "ship-systems",
        "Ship systems",
        r,
        true,
        (dx, dy) => stack.move(window.id, dx, dy, ui.width, ui.height),
        actions.close,
      );
      content = { x: r.x + 12, y: r.y + 55, w: r.w - 24, h: r.h - 66 };
      if (key !== state.directoryKey || !state.ready) {
        group = undefined;
        key = state.directoryKey;
        selected = "";
        window.scroll = 0;
      }
      let y = content.y - window.scroll;
      ui.scrollRegion(content, () => {
        ui.text(state.name, content!.x, y, 17, palette.text, content!.w);
        y += 28;
        const { x, w } = content!;
        const directory = state.directory;
        if (directory?.length && state.ready && actions.map) {
          ui.button(
            "systems-map-open",
            "Systems map",
            { x, y, w, h: 36 },
            () => {
              if (actions.map?.()) {
                mapView.reset();
                showingMap = true;
              }
            },
            { variant: "primary" },
          );
          y += 44;
        }
        if (directory?.length && state.ready) {
          const tabs = ["Overview", "Mounts", "Logic", "Cargo"] as const;
          const width = (w - 15) / 4;
          tabs.forEach((tab, i) => {
            const target = tab === "Overview" ? undefined : tab;
            ui.button(
              "systems-tab-" + tab,
              tab,
              { x: x + i * (width + 5), y, w: width, h: 34 },
              () => {
                group = target;
                selected = "";
                window.scroll = 0;
              },
              { selected: group === target },
            );
          });
          y += 48;
          if (group) {
            const rows = directory.filter((d) => d.group === group);
            const index = Math.max(
              0,
              rows.findIndex((d) => d.id === selected),
            );
            const start = Math.floor(index / pageSize) * pageSize;
            const end = Math.min(rows.length, start + pageSize);
            function line(label: string, color = palette.text, size = 14) {
              ui.text(label, x, y, size, color, w);
              y += size + 8;
            }
            line(state.power ?? "Grid reading unavailable", palette.muted);
            if (!rows.length) {
              line(
                "No " + group.toLowerCase() + " entries reported.",
                palette.muted,
              );
              return;
            }
            const current = rows[index];
            selected = current.id;
            const choose = (i: number) => {
              selected = rows[i].id;
              window.scroll = 0;
            };
            ui.button(
              "systems-prev",
              "Prev",
              { x, y, w: 72, h: 30 },
              () => choose(start - pageSize),
              { disabled: start === 0 },
            );
            ui.text(
              start + 1 + "–" + end + " of " + rows.length,
              x + 86,
              y + 7,
              14,
              palette.muted,
              w - 172,
            );
            ui.button(
              "systems-next",
              "Next",
              { x: x + w - 72, y, w: 72, h: 30 },
              () => choose(end),
              { disabled: end === rows.length },
            );
            y += 38;
            rows.slice(start, end).forEach((row, i) => {
              ui.button(
                "systems-entry-" + row.id,
                start +
                  i +
                  1 +
                  "   " +
                  row.name +
                  (row.group === "Cargo"
                    ? ""
                    : "  ·  " + row.id.slice(row.id.indexOf(":") + 1)),
                { x, y, w, h: 32 },
                () => choose(start + i),
                { selected: row.id === selected },
              );
              y += 37;
            });
            y += 7;
            line(current.name, palette.text, 17);
            line(current.id, palette.muted, 13);
            line(current.status, palette.gold);
            for (const detail of current.details) line(detail);
            if (group !== "Cargo") {
              y += 6;
              line("Connections · " + current.links.length, palette.blue);
              if (!current.links.length)
                line("No explicit links reported", palette.muted);
              for (const link of current.links)
                line(
                  link,
                  link.startsWith("Severed") ? palette.red : palette.text,
                  13,
                );
              if (current.ports.length) {
                y += 6;
                line("Declared ports", palette.blue);
                for (const port of current.ports) line(port, palette.muted, 13);
              }
            }
            line("Inspection only", palette.muted, 13);
            return;
          }
        }
        ui.button(
          "systems-design-open",
          "Open planning deck",
          { x: content!.x, y, w: content!.w, h: 36 },
          actions.inspect,
          { disabled: !state.ready || !state.canInspect },
        );
        y += 50;
        ui.text(
          state.ready ? state.status : "Loading ship connections…",
          content!.x,
          y,
          14,
          palette.muted,
          content!.w,
        );
        y += 27;
        for (const line of state.budget) {
          ui.text(
            line.label,
            content!.x,
            y,
            14,
            palette.muted,
            content!.w * 0.4,
          );
          ui.text(
            line.value,
            content!.x + content!.w * 0.42,
            y,
            14,
            palette.text,
            content!.w * 0.58,
          );
          y += 24;
        }
        for (const issue of state.issues) {
          ui.text(issue, content!.x, y, 13, palette.gold, content!.w);
          y += 25;
        }
        if (state.error) {
          ui.text(state.error, content!.x, y, 13, palette.red, content!.w);
          y += 25;
        }
        if (state.engines.length) {
          y += 10;
          ui.text("Power connections", content!.x, y, 20);
          y += 30;
        }
        for (const engine of state.engines) {
          ui.button(
            `power-${engine.id}`,
            `${engine.connected ? "✓" : "○"} ${engine.label}`,
            { x: content!.x, y, w: content!.w, h: 36 },
            () => actions.power(engine.id, !engine.connected),
            {
              selected: engine.connected,
              pending: state.pending === engine.id,
              disabled: !state.ready || !!state.pending || !engine.enabled,
            },
          );
          y += 46;
        }
      });
      window.limit = Math.max(0, y + window.scroll - content.y - content.h);
      window.scroll = Math.min(window.scroll, window.limit);
    },
  };
}
