import { drawGauge, drawReadout } from "./glass-controls";
import type { CanvasUI } from "./toolkit";
import { palette } from "./toolkit";
import type { Rect } from "./layout";

export type ShipHudState = {
  integrity?: { hp: number; maxHp: number; damaged: number; count: number };
  flight: string;
  cruiseAvailable: boolean;
  cruiseActive: boolean;
  cruiseSpeed?: number;
};
export const shipHudContext = (
  interior: boolean,
  eva: unknown,
  hasShip: boolean,
) => !interior && !eva && hasShip;

export function drawShipStatus(
  ui: CanvasUI,
  r: Rect,
  state: ShipHudState,
  mass?: number,
) {
  const integrity = state.integrity;
  const measured = integrity && integrity.maxHp > 0 ? integrity : undefined;
  const tone = measured?.damaged ? palette.gold : palette.blue;
  const radius = Math.min(65, r.w * 0.34);
  drawGauge(
    ui,
    { x: r.x, y: r.y - 3, w: radius, h: radius },
    measured?.hp,
    measured?.maxHp,
    tone,
  );
  const rail = { x: r.x + radius + 6, w: r.w - radius - 6 };
  ui.text("Components", rail.x, r.y, 12, palette.muted, rail.w);
  ui.text(
    measured
      ? Math.round(measured.hp) + " / " + Math.round(measured.maxHp)
      : "Unavailable",
    rail.x,
    r.y + 16,
    16,
    palette.text,
    rail.w,
  );
  ui.text(
    integrity
      ? integrity.damaged + " damaged / " + integrity.count
      : "Status not disclosed",
    rail.x,
    r.y + 37,
    12,
    tone,
    rail.w,
  );
  drawReadout(
    ui,
    { ...r, y: r.y + 55, h: 18 },
    "Mass",
    mass === undefined ? "Unavailable" : (mass / 1000).toFixed(2) + " t",
  );
  ui.text(state.flight, r.x, r.y + 76, 12, palette.blue, r.w);
}

/** Only present installed/implemented operations. Disabled slots disclose absence;
 * no character inventory binding is invoked from this ship action bar. */
export function drawShipActions(
  ui: CanvasUI,
  r: Rect,
  state: ShipHudState,
  actions: {
    cruise?: () => void;
    systems?: () => void;
    navigation: () => void;
  },
) {
  ui.panel(r, true);
  ui.text(
    state.cruiseActive
      ? `Cruise ${state.cruiseSpeed?.toFixed(1) ?? "—"} m/s · X cancels`
      : "Ship controls · X cruise · W/S overrides",
    r.x + 10,
    r.y + 7,
    11,
    palette.blue,
    r.w - 20,
  );
  const gap = 6;
  const entries = [
    {
      id: "ship-cruise",
      label: state.cruiseActive
        ? r.w < 465
          ? "Cancel"
          : "Cancel cruise"
        : "Cruise",
      action: actions.cruise
        ? () => {
            if (
              ui.modal ||
              ui.hits.some((hit) => hit.id === ui.focus && hit.edit)
            )
              return;
            // Deliberate engagement returns keyboard control to gameplay;
            // otherwise the paused interface mode would reject its own button.
            ui.keyboard = false;
            ui.focus = "";
            actions.cruise?.();
          }
        : undefined,
      disabled: !state.cruiseAvailable || !actions.cruise,
      selected: state.cruiseActive,
    },
    {
      id: "ship-systems",
      label: "Systems",
      action: actions.systems,
      disabled: !actions.systems,
    },
    {
      id: "ship-navigation",
      label: r.w < 376 ? "Nav" : "Navigation",
      action: actions.navigation,
      disabled: false,
    },
    { id: "ship-shields", label: "No shields", disabled: true },
    { id: "ship-boost", label: "No travel drive", disabled: true },
  ];
  // Compact screens keep the three real ship commands legible. The two
  // disabled equipment placeholders only fit on the full action bar.
  const visible = r.w >= 570 ? entries : entries.slice(0, 3);
  const width = (r.w - 20 - gap * (visible.length - 1)) / visible.length;
  visible.forEach((entry, i) =>
    ui.button(
      entry.id,
      entry.label,
      { x: r.x + 10 + i * (width + gap), y: r.y + 26, w: width, h: 47 },
      entry.action ?? (() => {}),
      { disabled: entry.disabled, selected: entry.selected },
    ),
  );
}
