import { drawGauge, drawReadout, drawResourceMeter } from "./glass-controls";
import {
  drawEvaLockerHint,
  drawEvaReserves,
  evaMeters,
  type EvaReserves,
} from "./eva-reserves";
import type { LiveHealth } from "./character-sheet";
import { drawHudIcon } from "./hud-icons";
import type { CanvasUI } from "./toolkit";
import { palette } from "./toolkit";
import type { Rect } from "./layout";

export type ShipHudState = {
  defense?: {
    enabled: boolean;
    status: string;
    lastDamage: number;
    shotsLeft: number;
  };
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

type HudStatus = {
  name: string;
  mode: string;
  speed?: number;
  heading?: number;
  mass?: number;
  health?: LiveHealth;
  ship?: ShipHudState;
  eva?: { label: string; reserves?: EvaReserves };
  openLocker?: () => void;
};

/** Speed and heading belong to the vessel, even while walking on deck.
 * A suit's relative motion is supplied separately in its own status label. */
export function drawHudStatus(ui: CanvasUI, r: Rect, state: HudStatus) {
  const { ship, eva, speed, heading, openLocker } = state;
  ui.panel(r);
  const x = r.x + 12,
    w = r.w - 24;
  const c = ui.ctx;
  const flight =
    ship?.flight === "Flight telemetry unavailable"
      ? "No flight data"
      : ship?.flight;
  c.save();
  ui.text(
    flight ?? state.name,
    x,
    r.y + 8,
    ship && w < 204 ? 15 : 22,
    palette.text,
    w - 76,
  );
  c.textAlign = "right";
  ui.text(state.mode, x + w, r.y + 11, 16, palette.blue, 70);
  c.restore();
  if (eva) {
    ui.text(eva.label.replace(/^EVA · /, ""), x, r.y + 34, 15, palette.blue, w);
    drawEvaReserves(
      ui,
      { x, y: r.y + 53, w, h: r.h - 60 },
      eva.reserves,
      state.health,
    );
    return;
  }
  const roomy = !ship && !openLocker;
  const top = r.y + (roomy ? 42 : 34);
  const column = w * 0.59;
  const reading = (
    left: number,
    width: number,
    icon: "dash" | "heading",
    label: string,
    value: string,
  ) => {
    const size = roomy ? 26 : 20;
    const inset = w >= 232 ? size + 7 : 0;
    if (inset)
      drawHudIcon(ui, { x: left, y: top + 3, w: size, h: size }, icon, {
        color: palette.blue,
        glow: true,
      });
    ui.text(
      value,
      left + inset,
      top,
      roomy && w >= 235 ? 32 : 24,
      palette.text,
      width - inset,
    );
    ui.text(
      label,
      left + inset,
      top + (roomy ? 34 : 25),
      14,
      palette.muted,
      width - inset,
    );
  };
  reading(
    x,
    column - 8,
    "dash",
    w >= 250 ? "Ship speed (m/s)" : "Speed (m/s)",
    speed !== undefined && Number.isFinite(speed) ? speed.toFixed(1) : "—",
  );
  reading(
    x + column,
    w - column,
    "heading",
    "Heading",
    heading !== undefined && Number.isFinite(heading)
      ? (((Math.round(heading) % 360) + 360) % 360) + "°"
      : "—",
  );
  if (ship) {
    drawShipStatus(ui, { x, y: r.y + 80, w, h: 63 }, ship, state.mass);
  } else {
    drawResourceMeter(
      ui,
      { x, y: r.y + (roomy ? 104 : 78), w, h: roomy ? 34 : 25 },
      evaMeters(undefined, state.health)[0],
      { inlineLabelWidth: 55 },
    );
    if (openLocker) drawEvaLockerHint(ui, r, openLocker);
  }
}

function drawShipStatus(
  ui: CanvasUI,
  r: Rect,
  state: ShipHudState,
  mass?: number,
) {
  const { integrity } = state;
  const known =
    integrity &&
    integrity.maxHp > 0 &&
    Number.isFinite(integrity.maxHp) &&
    Number.isFinite(integrity.hp);
  const tone = integrity?.damaged ? palette.gold : palette.blue;
  const dial = r.w >= 220 ? 64 : 0;
  if (dial)
    drawGauge(ui, { ...r, w: dial }, integrity?.hp, integrity?.maxHp, tone);
  const offset = dial ? dial + 8 : 0;
  const rail = { x: r.x + offset, y: r.y, w: r.w - offset, h: 21 };
  drawReadout(
    ui,
    rail,
    "Integrity",
    known
      ? Math.round(integrity.hp) + " / " + Math.round(integrity.maxHp)
      : "—",
  );
  drawReadout(
    ui,
    { ...rail, y: r.y + 21 },
    "Damaged",
    integrity ? integrity.damaged + " / " + integrity.count : "—",
    tone,
  );
  drawReadout(
    ui,
    { ...rail, y: r.y + 42 },
    "Mass",
    mass !== undefined && Number.isFinite(mass)
      ? (mass / 1000).toFixed(2) + " t"
      : "—",
  );
}

/** Only present installed/implemented operations. Disabled slots disclose absence;
 * no character inventory binding is invoked from this ship action bar. */
export function drawShipActions(
  ui: CanvasUI,
  r: Rect,
  state: ShipHudState,
  actions: {
    defense?: () => void;
    cruise?: () => void;
    systems?: () => void;
    navigation: () => void;
  },
) {
  ui.panel(r, true);
  const d = state.defense;
  const detail = d
    ? [
        d.enabled ? d.status : "Manual",
        d.shotsLeft >= 0 && d.shotsLeft + " shots",
        d.lastDamage > 0 && d.lastDamage + " damage",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  ui.text(
    state.cruiseActive
      ? `Cruise ${state.cruiseSpeed?.toFixed(1) ?? "—"} m/s · X cancels`
      : d
        ? (r.w < 460 ? "" : "Space fire · T auto · ") + detail
        : "Ship controls · X cruise · W/S overrides",
    r.x + 10,
    r.y + 6,
    14,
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
      label: r.w < (d ? 480 : 376) ? "Nav" : "Navigation",
      action: actions.navigation,
      disabled: false,
    },
    d
      ? {
          id: "ship-defense",
          label: r.w < 410 ? "Auto" : d.enabled ? "Auto on" : "Auto off",
          selected: d.enabled,
          disabled: !actions.defense,
          action: () => {
            if (
              ui.modal ||
              ui.hits.some((hit) => hit.id === ui.focus && hit.edit)
            )
              return;
            ui.keyboard = false;
            ui.focus = "";
            actions.defense?.();
          },
        }
      : { id: "ship-shields", label: "No shields", disabled: true },
    { id: "ship-boost", label: "No travel drive", disabled: true },
  ];
  // Drop placeholders first on small screens.
  const visible = r.w >= 570 ? entries : entries.slice(0, d ? 4 : 3);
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
