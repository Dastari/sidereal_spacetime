import type { Rect } from "./layout";
import { controlHeight } from "./kit/display/layout";
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { clampLines, drawText } from "./kit/display/text";
import { palette, type CanvasUI } from "./toolkit";

/** What the pilot sees about the station nearby and their own berth. Read only: the server decides. */
export interface DockingPanelState {
  station: string;
  /** hold, assigned, clamping, docked, releasing, departing, or empty without a berth. */
  phase: string;
  /** Metres to the station. */
  rangeM: number;
  /** Too far away to ask. */
  tooFar?: boolean;
  /** Why this ship cannot dock at all. */
  refusal?: string;
  /** Free berths that fit the ship. */
  free: readonly { id: string; place: string }[];
  berthId: string;
  /** Place in the queue, from 1. */
  queue: number;
  /** What to do next, with metres to fly, metres per second and metres to the side. */
  approach?: {
    text: string;
    distanceM: number;
    speedMs: number;
    offsetM: number;
  };
  /** At a cargo bay: how many of the pilot's crates are where. */
  cargo?: {
    /** Aboard and not released. */
    aboard: number;
    /** Released and waiting, and in a beam. */
    waiting: number;
    flying: number;
    /** At the station and not released. */
    stored: number;
    /** Why the next one waits. */
    wait?: string;
  };
  pending: boolean;
  error?: string;
}
export interface DockingPanelActions {
  /** An empty ID means any berth. */
  requestBerth(berthId: string): void;
  cancelBerth(): void;
  leaveBerth(): void;
  /** Give every crate aboard to the bay, or bring every own crate from the station aboard. */
  moveCargo(load: boolean): void;
  /** Take back the crates that still wait or fly. */
  stopCargo(): void;
}

const signal: Record<string, string> = {
  hold: palette.gold,
  assigned: palette.green,
  clamping: palette.green,
  docked: palette.blue,
  releasing: palette.text,
  departing: palette.text,
};
const titles: Record<string, string> = {
  hold: "On hold",
  assigned: "Berth ready",
  clamping: "Docking",
  docked: "Docked",
  releasing: "Leaving",
  departing: "Clear to leave",
};
const metres = (n: number) =>
  n >= 995 ? (n / 1000).toFixed(1) + " km" : Math.round(n) + " m";
const readings = ({
  distanceM,
  speedMs,
  offsetM,
}: NonNullable<DockingPanelState["approach"]>) => [
  ["To go", metres(distanceM)],
  ["Speed", (speedMs < 10 ? speedMs.toFixed(1) : speedMs.toFixed(0)) + " m/s"],
  ["Sideways", metres(Math.abs(offsetM))],
];
/** Changes when the panel must be painted again. */
export function dockingRevision(s: DockingPanelState | undefined) {
  if (!s) return "";
  return [
    s.station,
    s.phase,
    s.phase ? "" : metres(s.rangeM),
    s.tooFar,
    s.refusal,
    s.free.map(({ id }) => id).join(","),
    s.berthId,
    s.queue,
    s.approach?.text,
    s.approach && readings(s.approach).join(),
    s.cargo && Object.values(s.cargo).join(),
    s.pending,
    s.error,
  ].join("|");
}

/** The pilot's docking panel: ask for a berth, follow the approach, undock. */
export function createDockingPanel() {
  let choosing = false;
  return {
    /** Draws from the top left corner of `area` and returns the bounds used. */
    draw(
      ui: CanvasUI,
      area: Rect,
      state: DockingPanelState,
      actions: DockingPanelActions,
      changed: () => void,
    ): Rect {
      if (state.phase || state.refusal || state.tooFar || !state.free.length)
        choosing = false;
      const button = controlHeight(ui),
        pad = 12,
        w = Math.min(292, area.w),
        inner = w - pad * 2;
      const accent = signal[state.phase] ?? palette.blue;
      const text = state.approach?.text ?? note(state),
        lines = text
          ? clampLines(
              ui,
              text,
              inner - (badge(state) ? 78 : 0),
              2,
              17,
              "label",
            ).lines
          : [];
      const columns = Math.max(2, Math.floor((inner + 6) / 92));
      const groups = new Map<string, string[]>();
      if (choosing)
        for (const { id, place } of state.free)
          groups.set(place, [...(groups.get(place) ?? []), id]);
      const body = Math.max(lines.length * 21, badge(state) ? 50 : 0);
      const approach = state.approach && !/docked|releasing/.test(state.phase);
      const errors = state.error
        ? clampLines(ui, state.error, inner, 2, 14, "label").lines
        : [];
      let h = 40 + (body ? body + 8 : 0) + (approach ? 44 : 0);
      if (errors.length) h += errors.length * 18 + 6;
      for (const ids of groups.values())
        h += 22 + Math.ceil(ids.length / columns) * (button + 6);
      const cargo = state.cargo ? cargoButtons(state.cargo) : [],
        cargoText = state.cargo
          ? clampLines(ui, cargoNote(state.cargo), inner, 2, 15, "label").lines
          : [];
      h += cargoText.length * 19 + cargo.length * (button + 6);
      if (cargoText.length) h += 6;
      const command = primary(state);
      if (command || choosing) h += button + 8;
      h += 6;
      const r = { x: area.x, y: area.y, w, h: Math.min(h, area.h) };
      drawPlate(ui, r, { accent });
      const x = r.x + pad;
      let y = r.y + 10;
      drawIcon(ui, { x, y: y - 1, w: 20, h: 20 }, "dock", { color: accent });
      const right = state.phase ? titles[state.phase]! : metres(state.rangeM);
      const used = drawText(ui, right, r.x + w - pad, y, {
        size: 15,
        align: "right",
        color: accent,
      });
      drawText(ui, state.station, x + 28, y, {
        size: 17,
        width: inner - 36 - used,
      });
      y += 30;
      if (body) {
        const mark = badge(state);
        if (mark) {
          ui.ctx.save();
          ui.ctx.fillStyle = accent;
          ui.ctx.fillRect(x, y, 68, 46);
          ui.ctx.restore();
          drawText(ui, mark, x + 34, y + 9, {
            size: mark.length > 3 ? 20 : 28,
            align: "center",
            color: palette.well,
            width: 62,
          });
        }
        lines.forEach((line, i) =>
          drawText(
            ui,
            line,
            x + (mark ? 78 : 0),
            y + (mark && lines.length === 1 ? 13 : 1) + i * 21,
            { size: 17 },
          ),
        );
        y += body + 8;
      }
      if (approach) {
        const third = inner / 3;
        readings(state.approach!).forEach(([label, value], i) => {
          drawText(ui, label!, x + i * third, y, {
            size: 13,
            color: palette.muted,
            width: third - 6,
          });
          drawText(ui, value!, x + i * third, y + 16, {
            size: 18,
            face: "number",
            width: third - 6,
          });
        });
        y += 44;
      }
      for (const line of errors) {
        drawText(ui, line, x, y, { size: 14, color: palette.red });
        y += 18;
      }
      if (errors.length) y += 6;
      for (const line of cargoText) {
        drawText(ui, line, x, y, { size: 15, color: palette.muted });
        y += 19;
      }
      if (cargoText.length) y += 6;
      for (const { id, text } of cargo) {
        drawButton(
          ui,
          id,
          text,
          { x, y, w: inner, h: button },
          id === "dock-stop"
            ? () => actions.stopCargo()
            : () => actions.moveCargo(id === "dock-load"),
          {
            variant: id === "dock-unload" ? "primary" : "secondary",
            pending: state.pending,
          },
        );
        y += button + 6;
      }
      if (choosing) {
        drawButton(
          ui,
          "dock-any",
          "Any free berth",
          { x, y, w: inner, h: button },
          () => actions.requestBerth(""),
          { variant: "primary", icon: "dock", pending: state.pending },
        );
        y += button + 8;
        for (const [place, ids] of groups) {
          drawText(ui, place, x, y, {
            size: 14,
            color: palette.muted,
            width: inner,
          });
          y += 22;
          const cell = (inner - 6 * (columns - 1)) / columns;
          ids.forEach((id, i) =>
            drawButton(
              ui,
              `dock-${id}`,
              id,
              {
                x: x + (i % columns) * (cell + 6),
                y: y + Math.floor(i / columns) * (button + 6),
                w: cell,
                h: button,
              },
              () => actions.requestBerth(id),
              {
                disabled: state.pending,
                description: `Ask for berth ${id}, ${place}`,
              },
            ),
          );
          y += Math.ceil(ids.length / columns) * (button + 6);
        }
      } else if (command)
        drawButton(
          ui,
          command.id,
          command.text,
          { x, y, w: inner, h: button },
          command.id === "dock-ask"
            ? () => {
                choosing = true;
                changed();
              }
            : command.id === "dock-leave"
              ? () => actions.leaveBerth()
              : command.id === "dock-queue"
                ? () => actions.requestBerth("")
                : () => actions.cancelBerth(),
          {
            variant: command.id === "dock-cancel" ? "secondary" : "primary",
            icon: command.id === "dock-leave" ? "undock" : undefined,
            pending: state.pending,
          },
        );
      return r;
    },
  };
}

type Cargo = NonNullable<DockingPanelState["cargo"]>;
const crates = (n: number) => (n === 1 ? "1 crate" : `${n} crates`);
function cargoNote({ aboard, waiting, flying, stored, wait }: Cargo) {
  if (flying || waiting)
    return [
      flying && `${crates(flying)} in the beams.`,
      waiting && `${crates(waiting)} waiting${wait ? `: ${wait}` : "."}`,
    ]
      .filter(Boolean)
      .join(" ");
  return aboard || stored
    ? `${crates(aboard)} aboard, ${stored} at the station.`
    : "No crates aboard or at the station.";
}
function cargoButtons({ aboard, waiting, flying, stored }: Cargo) {
  if (waiting || flying) return [{ id: "dock-stop", text: "Take crates back" }];
  return [
    ...(aboard
      ? [{ id: "dock-unload", text: `Unload ${crates(aboard)}` }]
      : []),
    ...(stored ? [{ id: "dock-load", text: `Load ${crates(stored)}` }] : []),
  ];
}
const badge = (s: DockingPanelState) => (s.phase === "hold" ? "" : s.berthId);
function note(s: DockingPanelState) {
  if (s.phase === "hold") return "All berths are taken. Wait at the hold ring.";
  if (s.phase) return "";
  if (s.refusal) return s.refusal;
  if (s.tooFar) return "Fly closer to ask for a berth.";
  if (!s.free.length) return "All berths are taken. You can wait in line.";
  return s.free.length === 1
    ? "1 free berth fits your ship."
    : `${s.free.length} free berths fit your ship.`;
}
function primary(
  s: DockingPanelState,
): { id: string; text: string } | undefined {
  if (s.phase === "hold")
    return {
      id: "dock-cancel",
      text: `Leave the queue (place ${s.queue})`,
    };
  if (s.phase === "assigned")
    return { id: "dock-cancel", text: "Give up the berth" };
  if (s.phase === "docked") return { id: "dock-leave", text: "Undock" };
  if (s.phase || s.refusal || s.tooFar) return;
  return s.free.length
    ? { id: "dock-ask", text: "Ask for a berth" }
    : { id: "dock-queue", text: "Wait in line" };
}
