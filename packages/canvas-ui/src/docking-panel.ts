import { berthName, type StationBerth } from "@sidereal/content/station-plan";
import { themed } from "@sidereal/ui/theme";
import type { Rect } from "./layout";
import { controlHeight } from "./kit/display/layout";
import { choiceRowHeight, drawSwitch } from "./kit/choices/toggles";
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { clampLines, drawText, nameText, textWidth } from "./kit/display/text";
import { palette, type CanvasUI } from "./toolkit";

/** What the pilot sees about the station nearby and their own berth. Read only: the server decides. */
export type GateCommand = "fly" | "open" | "stop";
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
  /** The landing pads here are too small for ships of this size. */
  collarsOnly?: boolean;
  /** Free berths that fit the ship. On hold: the others that it could have now. */
  free: readonly {
    id: string;
    place: string;
    kind?: StationBerth["kind"];
    /** Offered only so traffic control can explain the cargo door requirement. */
    unfit?: boolean;
  }[];
  /** Only the station can say whether they fit. */
  unsure?: boolean;
  berthId: string;
  /** What `berthId` is. */
  kind?: StationBerth["kind"];
  /** Place in the queue, from 1. */
  queue: number;
  /** What to do next, with metres to fly, metres per second and metres to the side. */
  approach?: {
    text: string;
    distanceM: number;
    speedMs: number;
    offsetM: number;
  };
  /** This station has docking control, and the ship can be flown by it. */
  control?: boolean;
  /** Docking control flies the ship in or out, or it waits because something is in the way. */
  flies?: "in" | "out" | "waits";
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
  /** In front of a jump gate instead of a station. */
  gate?: {
    /** Empty: the distance is shown. */
    title: string;
    tone: "ready" | "wait" | "stop";
    text: string;
    command?: { id: GateCommand; text: string };
    /** Parting Shot: whether the next jump leaves the guns their power. Only once learned. */
    guns?: boolean;
  };
  pending: boolean;
  error?: string;
  watchCheck?: boolean;
}
export interface DockingPanelActions {
  /** An empty ID means any berth. */
  requestBerth(berthId: string): void;
  cancelBerth(): void;
  leaveBerth(): void;
  /** Docking control flies the ship into its berth, or lets go again. */
  dockByItself(on: boolean): void;
  /** Docking control lets go of the ship and flies it clear of the others. */
  undockByItself(): void;
  /** Give every crate aboard to the bay, or bring every own crate from the station aboard. */
  moveCargo(load: boolean): void;
  /** Take back the crates that still wait or fly. */
  stopCargo(): void;
  useGate(command: GateCommand): void;
  /** Parting Shot: keep the guns fed in the next jump. */
  keepGuns?(on: boolean): void;
}

const signal: Record<string, string> = themed(() => ({
  hold: palette.gold,
  assigned: palette.green,
  clamping: palette.green,
  sinking: palette.green,
  rising: palette.text,
  docked: palette.blue,
  releasing: palette.text,
  departing: palette.text,
}));
const gateTones = themed(() => ({
  ready: palette.green,
  wait: palette.gold,
  stop: palette.red,
}));
const titles: Record<string, string> = {
  hold: "On hold",
  assigned: "Berth ready",
  clamping: "Docking",
  sinking: "Landing",
  rising: "Going up",
  docked: "Docked",
  releasing: "Leaving",
  departing: "Clear to leave",
};
export const metres = (n: number) =>
  n >= 1e6
    ? Math.round(n / 1000).toLocaleString("en-US") + " km"
    : n >= 995
      ? (n / 1000).toFixed(1) + " km"
      : Math.round(n) + " m";
const readings = ({
  distanceM,
  speedMs,
  offsetM,
}: NonNullable<DockingPanelState["approach"]>) => [
  ["To go", metres(distanceM)],
  ["Speed", (speedMs < 10 ? speedMs.toFixed(1) : speedMs.toFixed(0)) + " m/s"],
  ["Sideways", metres(Math.abs(offsetM))],
];
/** Its state in a word, for the head of the window of a station. */
export const dockingChip = (s: DockingPanelState) =>
  s.phase
    ? {
        text: titles[s.phase] ?? s.phase,
        tone:
          s.phase === "hold"
            ? ("warning" as const)
            : /assigned|clamping/.test(s.phase)
              ? ("success" as const)
              : ("primary" as const),
      }
    : undefined;
/** What the key for actions does with a station: a berth, then the way in. Never the way out. */
export const dockingKey = (s: DockingPanelState): "ask" | "self" | undefined =>
  s.pending || s.gate
    ? undefined
    : s.phase === "assigned" && s.control && !s.flies
      ? "self"
      : !s.phase && !s.refusal && !s.tooFar && s.free.length
        ? "ask"
        : undefined;
/** The numbers of the way to a berth or a gate. */
export const approachReadings = (
  approach: NonNullable<DockingPanelState["approach"]>,
) =>
  readings(approach).map(([label, value]) => ({
    label: label!,
    value: value!,
  }));
/** Changes when the panel must be painted again. `numbers`: they are shown in it. */
export function dockingRevision(
  s: DockingPanelState | undefined,
  numbers = true,
) {
  if (!s) return "";
  return [
    s.station,
    s.phase,
    s.phase || !numbers ? "" : metres(s.rangeM),
    s.tooFar,
    s.refusal,
    s.collarsOnly,
    s.free.map(({ id, unfit }) => (unfit ? "!" + id : id)).join(","),
    s.unsure,
    s.berthId,
    s.queue,
    s.control,
    s.flies,
    s.approach?.text,
    numbers && s.approach && readings(s.approach).join(),
    s.cargo && Object.values(s.cargo).join(),
    s.gate &&
      [s.gate.title, s.gate.text, s.gate.command?.id, s.gate.guns].join(),
    s.pending,
    s.error,
    s.watchCheck,
  ].join("|");
}

export const DOCKING_STRIP_H = 48;
/** The narrowest button for a berth name. */
const BERTH_MIN_W = 68;
/** The pilot's docking panel: ask for a berth, follow the approach, undock. */
export function createDockingPanel() {
  let choosing = false,
    berth = "",
    gaveUp = false,
    ranOut = "";
  const press = (
    { id, gate }: NonNullable<ReturnType<typeof primary>>,
    actions: DockingPanelActions,
    choose: () => void,
  ) => {
    if (gate) actions.useGate(gate);
    else if (id === "dock-ask") choose();
    else if (id === "dock-leave") actions.leaveBerth();
    else if (id === "dock-by-hand") actions.dockByItself(false);
    else if (id === "dock-queue") actions.requestBerth("");
    else {
      gaveUp = true;
      actions.cancelBerth();
    }
  };
  return {
    /** The berths are listed to choose from. */
    choosing: () => choosing,
    /** One row, for the low space between two thumbs: where it stands, and the one thing to do
     * next. The window of the station has the rest. */
    drawStrip(
      ui: CanvasUI,
      r: Rect,
      state: DockingPanelState,
      actions: DockingPanelActions,
    ) {
      const command = primary(state),
        out = leavesBerth(state),
        self =
          !!state.control &&
          (out || (state.phase === "assigned" && !state.flies)),
        accent = state.gate
          ? gateTones[state.gate.tone]
          : (signal[state.phase] ?? palette.blue),
        go = self
          ? {
              id: out ? "dock-out" : "dock-self",
              text: out ? "Undock for me" : "Dock for me",
              run: () =>
                out ? actions.undockByItself() : actions.dockByItself(true),
            }
          : command && {
              ...command,
              // There is no room for a choice: any berth.
              run: () =>
                press(command, actions, () => actions.requestBerth("")),
            },
        goW = go ? Math.min(r.w * 0.45, textWidth(ui, go.text, 16) + 28) : 0,
        x = r.x + 40,
        width = r.x + r.w - 12 - goW - x;
      drawPlate(ui, r, { accent });
      drawIcon(ui, { x: r.x + 11, y: r.y + 13, w: 22, h: 22 }, "dock", {
        color: accent,
      });
      const used = drawText(
        ui,
        state.gate?.title ||
          (state.phase
            ? [titles[state.phase]!, badge(state)].filter(Boolean).join(" ")
            : metres(state.rangeM)),
        x + width,
        r.y + 6,
        { size: 15, align: "right", color: accent, width: width / 2 },
      );
      drawText(ui, state.station, x, r.y + 6, {
        name: true,
        size: 16,
        width: width - used - 10,
      });
      const approach = !state.flies && state.approach,
        said =
          state.error ||
          (approach
            ? `${metres(approach.distanceM)}, ${readings(approach)[1]![1]}. ${approach.text}`
            : state.cargo
              ? cargoNote(state.cargo)
              : note(state, ""));
      drawText(
        ui,
        // Rather one whole sentence than two halves.
        textWidth(ui, said, 14) > width ? said.split(". ")[0]! : said,
        x,
        r.y + 27,
        { size: 14, color: state.error ? palette.red : palette.muted, width },
      );
      if (go)
        drawButton(
          ui,
          go.id,
          nameText(go.text),
          { x: r.x + r.w - 4 - goW, y: r.y + 4, w: goW, h: r.h - 8 },
          go.run,
          {
            variant: /cancel|by-hand|stop/.test(go.id)
              ? "secondary"
              : "primary",
            pending: state.pending,
            a11y: { label: go.text },
          },
        );
      return r;
    },
    /** Draws from the top left corner of `area` and returns the bounds used. One row where
     * nothing else fits. */
    draw(
      ui: CanvasUI,
      area: Rect,
      state: DockingPanelState,
      actions: DockingPanelActions,
      changed: () => void,
      /** Inside the window of the station, which has the frame, the name and the numbers. */
      embedded = false,
    ): Rect {
      // Whoever waits for one berth may still take another one.
      const others = state.phase === "hold" && state.free.length > 0;
      if (
        (state.phase && !others) ||
        state.refusal ||
        state.tooFar ||
        !state.free.length
      )
        choosing = false;
      if (state.phase) ranOut = "";
      else {
        if (berth && !gaveUp) ranOut = berth;
        gaveUp = false;
      }
      berth =
        state.phase === "assigned"
          ? berthName({ id: state.berthId, kind: state.kind })
          : "";
      const button = controlHeight(ui),
        pad = embedded ? 0 : 12;
      const accent = state.gate
        ? gateTones[state.gate.tone]
        : (signal[state.phase] ?? palette.blue);
      const guns = state.gate?.guns,
        gunsRow = {
          label: "Keep the guns fed",
          description: "No shields. Takes 50% longer",
        },
        gunsH =
          guns === undefined
            ? 0
            : choiceRowHeight(ui, gunsRow, area.w - 24) + 8;
      const command = primary(state),
        out = leavesBerth(state),
        self =
          !!state.control &&
          (out || (state.phase === "assigned" && !state.flies)),
        cargo = state.cargo ? cargoButtons(state.cargo) : [],
        approach =
          !embedded && state.approach && !/docked|releasing/.test(state.phase);
      /** Every part at this width. Tight: berths without headings, cargo buttons side by side. */
      const measure = (w: number, tight: boolean) => {
        const inner = w - pad * 2;
        const text =
            (state.flies ? undefined : state.approach?.text) ??
            note(state, ranOut),
          lines =
            text && !(tight && choosing)
              ? clampLines(
                  ui,
                  text,
                  inner - (badge(state) ? 78 : 0),
                  2,
                  17,
                  "label",
                ).lines
              : [];
        const columns = tight
          ? Math.max(1, Math.floor((inner + 6) / (BERTH_MIN_W + 6)))
          : Math.max(2, Math.floor((inner + 6) / 92));
        const groups = new Map<string, DockingPanelState["free"]>();
        if (choosing)
          for (const berth of state.free) {
            const place = tight ? "" : berth.place;
            groups.set(place, [...(groups.get(place) ?? []), berth]);
          }
        const heading = tight ? 0 : 22;
        const body = Math.max(lines.length * 21, badge(state) ? 50 : 0);
        const errors = state.error
          ? clampLines(ui, state.error, inner, 2, 14, "label").lines
          : [];
        // An error matters more than the counts, which the buttons repeat.
        const cargoText =
          state.cargo && !(tight && errors.length)
            ? clampLines(ui, cargoNote(state.cargo), inner, 2, 15, "label")
                .lines
            : [];
        const offer = self
          ? clampLines(
              ui,
              `${nameText(state.station)} docking control can ${out ? "fly you out" : "dock for you"}.`,
              inner,
              2,
              15,
              "label",
            ).lines
          : [];
        const cargoColumns = tight ? Math.max(1, cargo.length) : 1;
        let h =
          (embedded ? 0 : 40) + (body ? body + 8 : 0) + (approach ? 44 : 0);
        if (errors.length) h += errors.length * 18 + 6;
        for (const berths of groups.values())
          h += heading + Math.ceil(berths.length / columns) * (button + 6);
        h +=
          cargoText.length * 19 +
          Math.ceil(cargo.length / cargoColumns) * (button + 6);
        if (cargoText.length) h += 6;
        if (command || choosing) h += button + 8;
        if (others) h += button + 6;
        if (self) h += offer.length * 19 + button + 10;
        h += gunsH;
        h += 6;
        return {
          w,
          h,
          inner,
          lines,
          columns,
          groups,
          heading,
          body,
          errors,
          cargoText,
          offer,
          cargoColumns,
        };
      };
      // The normal form if it fits, else the first tight one that does: wider only when it must be.
      const normal = embedded ? area.w : Math.min(292, area.w);
      let fit = measure(normal, false);
      for (let w = normal; fit.h > area.h; w += BERTH_MIN_W + 6) {
        fit = measure(Math.min(w, area.w), true);
        if (w >= area.w) break;
      }
      if (!embedded && fit.h > area.h)
        return this.drawStrip(
          ui,
          { ...area, w: Math.min(560, area.w), h: DOCKING_STRIP_H },
          state,
          actions,
        );
      const {
        w,
        inner,
        lines,
        columns,
        groups,
        heading,
        body,
        errors,
        cargoText,
        offer,
        cargoColumns,
      } = fit;
      const r = { x: area.x, y: area.y, w, h: Math.min(fit.h, area.h) };
      const x = r.x + pad;
      let y = r.y;
      if (!embedded) {
        drawPlate(ui, r, { accent });
        y += 10;
        drawIcon(ui, { x, y: y - 1, w: 20, h: 20 }, "dock", { color: accent });
        const right =
          state.gate?.title ||
          (state.phase ? titles[state.phase]! : metres(state.rangeM));
        const used = drawText(ui, right, r.x + w - pad, y, {
          size: 15,
          align: "right",
          color: accent,
        });
        drawText(ui, state.station, x + 28, y, {
          name: true,
          size: 17,
          width: inner - 36 - used,
        });
        y += 30;
      }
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
      const wide = (inner - 6 * (cargoColumns - 1)) / cargoColumns;
      cargo.forEach(({ id, text }, i) =>
        drawButton(
          ui,
          id,
          nameText(text),
          {
            x: x + (i % cargoColumns) * (wide + 6),
            y: y + Math.floor(i / cargoColumns) * (button + 6),
            w: wide,
            h: button,
          },
          id === "dock-stop"
            ? () => actions.stopCargo()
            : () => actions.moveCargo(id === "dock-load"),
          {
            variant: id === "dock-unload" ? "primary" : "secondary",
            pending: state.pending,
            a11y: { label: text },
          },
        ),
      );
      y += Math.ceil(cargo.length / cargoColumns) * (button + 6);
      if (self) {
        for (const line of offer) {
          drawText(ui, line, x, y, { size: 15, color: palette.muted });
          y += 19;
        }
        y += 4;
        drawButton(
          ui,
          out ? "dock-out" : "dock-self",
          out ? "UNDOCK FOR ME" : "DOCK FOR ME",
          { x, y, w: inner, h: button },
          () => (out ? actions.undockByItself() : actions.dockByItself(true)),
          {
            variant: "primary",
            icon: out ? "undock" : "dock",
            pending: state.pending,
            hint: embedded && !out ? { action: "interact" } : undefined,
            a11y: { label: out ? "Undock for me" : "Dock for me" },
            description: out
              ? "The station flies your ship out, clear of the others"
              : "The station flies your ship into its berth",
          },
        );
        y += button + 6;
      }
      if (guns !== undefined) {
        drawSwitch(
          ui,
          "gate-guns",
          { x, y, w: inner, h: gunsH - 8 },
          {
            ...gunsRow,
            on: guns,
            change: (on) => actions.keepGuns?.(on),
            disabled: state.pending,
          },
        );
        y += gunsH;
      }
      if (choosing) {
        drawButton(
          ui,
          "dock-any",
          "ANY FREE BERTH",
          { x, y, w: inner, h: button },
          () => actions.requestBerth(""),
          {
            variant: "primary",
            icon: "dock",
            pending: state.pending,
            a11y: { label: "Any free berth" },
          },
        );
        y += button + 8;
        for (const [title, berths] of groups) {
          if (heading)
            drawText(ui, title, x, y, {
              size: 14,
              color: palette.muted,
              width: inner,
            });
          y += heading;
          const cell = (inner - 6 * (columns - 1)) / columns;
          berths.forEach(({ id, place, kind }, i) =>
            drawButton(
              ui,
              `dock-${id}`,
              kind === "pad" ? berthName({ id, kind }) : id,
              {
                x: x + (i % columns) * (cell + 6),
                y: y + Math.floor(i / columns) * (button + 6),
                w: cell,
                h: button,
              },
              () => actions.requestBerth(id),
              {
                disabled: state.pending,
                description: `Ask for ${kind === "pad" ? "landing pad" : "berth"} ${id}, ${place}`,
              },
            ),
          );
          y += Math.ceil(berths.length / columns) * (button + 6);
        }
      } else if (others) {
        drawButton(
          ui,
          "dock-other",
          "CHOOSE ANOTHER BERTH",
          { x, y, w: inner, h: button },
          () => {
            choosing = true;
            changed();
          },
          {
            variant: "primary",
            icon: "dock",
            pending: state.pending,
            a11y: { label: "Choose another berth" },
          },
        );
        y += button + 6;
      }
      if (command && (!choosing || others))
        drawButton(
          ui,
          command.id,
          nameText(command.text),
          { x, y, w: inner, h: button },
          () =>
            press(command, actions, () => {
              choosing = true;
              changed();
            }),
          {
            variant:
              /cancel|by-hand/.test(command.id) ||
              command.gate === "stop" ||
              (self && out)
                ? "secondary"
                : "primary",
            icon: command.id === "dock-leave" ? "undock" : undefined,
            hint:
              embedded && command.id === "dock-ask"
                ? { action: "interact" }
                : undefined,
            pending: state.pending,
            a11y: { label: command.text },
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
      flying && `${crates(flying)} moving.`,
      waiting && `${crates(waiting)} waiting${wait ? `: ${wait}` : "."}`,
    ]
      .filter(Boolean)
      .join(" ");
  return aboard || stored
    ? `${crates(aboard)} aboard, ${stored} at the station.`
    : "No crates aboard or at the station.";
}
export function cargoButtons({ aboard, waiting, flying, stored }: Cargo) {
  if (waiting || flying) return [{ id: "dock-stop", text: "Cargo queue" }];
  return [
    ...(aboard
      ? [{ id: "dock-unload", text: `Unload ${crates(aboard)}` }]
      : []),
    ...(stored ? [{ id: "dock-load", text: `Load ${crates(stored)}` }] : []),
  ];
}
const badge = (s: DockingPanelState) => (s.phase === "hold" ? "" : s.berthId);
function note(s: DockingPanelState, ranOut: string) {
  if (s.gate) return s.gate.text;
  if (s.phase === "hold")
    return `Number ${s.queue} in line. Wait at the hold ring.`;
  if (s.flies)
    return s.flies === "waits"
      ? "Something is in the way. Your ship waits."
      : "Docking control flies. Any flight key takes over.";
  if (s.phase) return "";
  if (s.refusal) return s.refusal;
  if (s.watchCheck)
    return "First visit from a pirate port. Stop and request a free Watch check, or turn back.";
  if (s.tooFar) return "Fly closer to request docking.";
  if (ranOut && s.free.length)
    return `${ranOut} is no longer kept for you. Ask again.`;
  if (s.collarsOnly && s.free.length)
    return "Too large for a landing pad: your ship docks at a collar.";
  if (!s.free.length) return "All berths are taken. You can wait in line.";
  if (s.unsure) return "Ask the station which berth fits your ship.";
  const count = s.free.filter((berth) => !berth.unfit).length;
  return count === 1
    ? "1 free berth fits your ship."
    : `${count} free berths fit your ship.`;
}
/** What to do next in one sentence, with the berth it is about. */
export const dockingWords = (s: DockingPanelState) => {
  const text = (s.flies ? undefined : s.approach?.text) || note(s, "");
  if (s.phase !== "assigned" || !s.berthId)
    return text || (s.cargo ? cargoNote(s.cargo) : "");
  const name = berthName({ id: s.berthId, kind: s.kind });
  return text ? `${name}: ${text}` : name;
};
/** The station can fly it out: it is docked, or stopped just after it was let go. */
export const leavesBerth = ({ phase, flies }: DockingPanelState) =>
  phase === "docked" || (phase === "departing" && !flies);
export function primary(
  s: DockingPanelState,
): { id: string; text: string; gate?: GateCommand } | undefined {
  if (s.gate) {
    const { command } = s.gate;
    return (
      command && {
        id: `gate-${command.id}`,
        text: command.text,
        gate: command.id,
      }
    );
  }
  if (s.phase === "hold")
    return {
      id: "dock-cancel",
      text: "Leave the line",
    };
  if (s.flies) return { id: "dock-by-hand", text: "Fly by hand" };
  if (s.phase === "assigned")
    return { id: "dock-cancel", text: "Cancel docking" };
  if (s.phase === "docked") return { id: "dock-leave", text: "Undock" };
  if (s.phase || s.refusal || s.tooFar) return;
  return s.free.length
    ? { id: "dock-ask", text: "Request docking" }
    : { id: "dock-queue", text: "Wait in line" };
}
