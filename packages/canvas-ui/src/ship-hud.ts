import { actionHint } from "./input/actions";
import type { FireActions, FireControl } from "./fire-control";
import type { ShipRearm } from "./ship-rearm";
import { uiTheme } from "@sidereal/ui/theme";
import {
  darkHeat,
  darkRefusal,
  RUNNING_DARK,
  weaponsCold,
  type DarkState,
} from "@sidereal/sim/running-dark";
import {
  drawEvaLockerHint,
  evaMeters,
  healthColor,
  type EvaReserves,
} from "./eva-reserves";
import type { LiveHealth } from "./character-sheet";
import { helmBarRect, helmRingRect } from "./action-bar";
import {
  helmAction,
  helmStripRect,
  shipSpeed,
  type HelmActions,
} from "./helm-strip";
import {
  drawStripCells,
  drawStripRule,
  stripCellLabel,
  type StripCell,
} from "./kit/display/strip";
import { drawBar, drawBarTitle, REST, type BarPlace } from "./bar";
import { formatReadyIn, type RingTimer } from "./kit/display/ring-timer";
import { drawVital } from "./kit/display/composed";
import {
  drawKeyPrompt,
  drawPlate,
  drawReadings,
  type Reading,
} from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import {
  alpha,
  drawSeparator,
  drawText,
  nameText,
  textWidth,
} from "./kit/display/text";
import type { CanvasUI } from "./toolkit";
import { palette } from "./toolkit";
import { compassDegrees, type Rect } from "./layout";

const { colors } = uiTheme;

export type HelmAim =
  "Tracking" | "In arc" | "Out of arc" | "Locking" | "Locked";
export type ShipWeaponGroup = "guns" | "missiles";
type WeaponBank = { count: number; shotsLeft?: number; blocked?: string };
export type ShipHudState = {
  shields?: readonly {
    sector: number;
    chargeHp: number;
    capacityHp: number;
    powered: boolean;
  }[];
  propellant?: { remainingL: number; capacityL: number };
  grid?: {
    generationW: number;
    demandW: number;
    brownout: boolean;
    capacitors?: { percent: number; direction: number };
    /** Set while none of its own reactors runs. */
    battery?:
      | { source: "station" }
      | { source: "battery"; level: number; left?: string };
  };
  rearm?: ShipRearm;
  fire?: FireControl;
  weapons?: {
    selected: ShipWeaponGroup;
    guns: WeaponBank;
    missiles: WeaponBank;
  };
  defense?: {
    enabled: boolean;
    status: string;
    lastDamage: number;
    shotsLeft: number;
  };
  ping?: {
    reason: string;
    readyMicros: bigint;
    startMicros?: bigint;
    /** Server-clock-corrected monotonic wait span for the ring timer. */
    timer?: RingTimer;
  };
  /** Present at the helm. The row comes with the first time that this ship runs dark. */
  dark?: {
    row?: DarkState & { ended: string };
    /** Server-clock-corrected monotonic wait span while resting/cooling after dark. */
    timer?: RingTimer;
    /** Server-corrected wall time (ms) for reading dark heat / weapons cold. */
    nowMs?: number;
  };
  /** Present at the helm, with the kinds of lamps that this ship has. */
  lamps?: { front?: boolean; spot?: boolean };
  /** Server-confirmed guided missiles currently targeting this ship. */
  incomingMissiles?: number;
  integrity?: { hp: number; maxHp: number; damaged: number; count: number };
  flight: string;
  /** Shared motion and shield readings, without private helm instruments. */
  crewReadings?: boolean;
  /** A passenger with flight rights has the grid without private hull or fuel data. */
  crewPower?: boolean;
  cruiseAvailable: boolean;
  cruiseActive: boolean;
  /** The running autopilot in one line: goal and time left. */
  autopilot?: string;
  /** Where it flies, the time left in words, and how much of the way is done, 0 to 1. */
  route?: { goal: string; left?: string; progress?: number };
  cruiseSpeed?: number;
  transitSpeed?: number;
  /** The supercruise field is running down. */
  transitEnding?: boolean;
  afterburner?: {
    active: boolean;
    locked: boolean;
    heat: number;
    brakeMode?: string;
  };
  /** Active helm space brake or Shift+Space emergency stop with remaining stopping distance. */
  brake?: {
    mode: "brake" | "emergency";
    stopM?: number;
    flipping?: boolean;
  };
};
export const shipHudContext = (
  interior: boolean,
  eva: unknown,
  hasShip: boolean,
) => !interior && !eva && hasShip;
/** At the helm with the deck in view: whether a key asks for the guns of the ship. What lies in a
 * quick slot, and a weapon already in the hands, come first. */
export const asksForGuns = (
  key: { slot?: number; group?: number; raise?: boolean },
  hotbar: readonly { slot: number; itemId: string }[],
  weaponUp: boolean,
) =>
  key.slot
    ? !hotbar.some((h) => h.slot === key.slot! - 1 && h.itemId)
    : !!key.group || (!!key.raise && !weaponUp);

export type HudStatus = {
  name: string;
  mode: string;
  speed?: number;
  heading?: number;
  mass?: number;
  health?: LiveHealth;
  ship?: ShipHudState;
  eva?: { label: string; reserves?: EvaReserves };
  openLocker?: () => void;
  /** The rescue beacon the B key would call or cancel. */
  beacon?: string;
};

/** `summary` is the short value; the exact one shows under the pointer. */
type StatusMeter = Reading & {
  readonly summary?: string;
  readonly warning?: string;
};

function ratio(value?: number, maximum?: number) {
  if (
    value === undefined ||
    maximum === undefined ||
    !Number.isFinite(value) ||
    !Number.isFinite(maximum) ||
    maximum <= 0
  )
    return;
  return Math.max(0, Math.min(1, value / maximum));
}

/** Share of the current load covered by generation. A shortfall never rounds up to full. */
export function powerMeter(grid: NonNullable<ShipHudState["grid"]>) {
  if (grid.battery?.source === "battery") {
    const { level, left } = grid.battery,
      empty = level <= 0,
      charge = Math.round(level * 100) + "%";
    return {
      label: empty ? "No power" : "On battery",
      icon: "bolt" as const,
      fraction: level,
      summary: empty ? "0%" : charge,
      value: empty ? "Empty" : charge + (left ? " · " + left : ""),
      color:
        level <= 0.1
          ? colors.signalRed
          : level <= 0.25
            ? palette.gold
            : colors.energy,
    };
  }
  const { demandW, generationW, brownout } = grid;
  const known =
    Number.isFinite(demandW) &&
    demandW >= 0 &&
    Number.isFinite(generationW) &&
    generationW >= 0;
  const fraction = !known
    ? NaN
    : generationW === 0
      ? 0
      : demandW === 0
        ? 1
        : Math.min(1, generationW / demandW);
  const percent =
    fraction === 1 ? 100 : Math.min(99, Math.round(fraction * 100));
  return {
    label: grid.battery ? "Station power" : "Grid",
    icon: "bolt" as const,
    fraction,
    summary: known ? percent + "%" : "—",
    color:
      brownout || fraction === 0
        ? colors.signalRed
        : fraction < 1
          ? palette.gold
          : colors.energy,
    value: known
      ? Math.round(demandW / 1000) +
        " / " +
        Math.round(generationW / 1000) +
        " kW"
      : "—",
  };
}

export function capacitorMeter(
  bank: NonNullable<ShipHudState["grid"]>["capacitors"],
) {
  if (!bank) return;
  const { percent } = bank;
  const direction = percent > 0 && percent < 100 ? bank.direction : 0;
  const arrow = direction > 0 ? "↑" : direction < 0 ? "↓" : "";
  return {
    label: "Capacitors",
    icon: "power-cell" as const,
    fraction: percent / 100,
    color:
      percent <= 10
        ? colors.signalRed
        : percent <= 25
          ? palette.gold
          : colors.energy,
    summary: percent + "%" + arrow,
    warning: percent <= 25 ? "Low" : undefined,
    value:
      percent +
      "%" +
      (percent <= 25
        ? " · Low" + arrow
        : direction > 0
          ? " · Filling"
          : direction < 0
            ? " · Draining"
            : ""),
  };
}

export function shipMeters(ship: ShipHudState, mass?: number): StatusMeter[] {
  const { integrity, shields, grid, propellant } = ship;
  const hull = ratio(integrity?.hp, integrity?.maxHp);
  const tons =
    mass !== undefined && Number.isFinite(mass)
      ? (mass / 1000).toFixed(1) + " t"
      : undefined;
  const hullTone = healthColor(hull);
  if (ship.crewReadings && !shields?.length && !(ship.crewPower && grid))
    return [];
  if (!shields?.length && !grid && !propellant)
    return [
      {
        label: "Integrity",
        icon: "hull",
        color: hullTone,
        fraction: hull ?? NaN,
        value:
          integrity && hull !== undefined
            ? Math.round(integrity.hp) + " / " + Math.round(integrity.maxHp)
            : "—",
      },
      {
        label: "Damaged",
        icon: "gear",
        color: hullTone,
        value: integrity ? integrity.damaged + " / " + integrity.count : "—",
      },
      { label: "Mass", icon: "cargo", color: palette.blue, value: tons ?? "—" },
    ];
  const rows: StatusMeter[] = [
    {
      label: "Hull",
      icon: "hull",
      color: hullTone,
      fraction: hull ?? NaN,
      summary: hull === undefined ? undefined : Math.round(hull * 100) + "%",
      value:
        hull === undefined
          ? "—"
          : Math.round(hull * 100) + "% · " + (tons ?? integrity!.hp + " HP"),
    },
  ];
  if (shields?.length) {
    const charge = (s: (typeof shields)[number]) =>
      s.powered ? ratio(s.chargeHp, s.capacityHp) : 0;
    const weakest = shields.reduce((a, b) =>
      (charge(a) ?? Infinity) <= (charge(b) ?? Infinity) ? a : b,
    );
    const fraction = charge(weakest);
    const face = [
      "Bow",
      "Port bow",
      "Port",
      "Port aft",
      "Stern",
      "Stbd aft",
      "Stbd",
      "Stbd bow",
    ][weakest.sector];
    rows.push({
      label: "Shields",
      icon: "shield",
      fraction: fraction ?? NaN,
      summary:
        !weakest.powered || fraction === undefined
          ? undefined
          : Math.round(fraction * 100) + "%",
      value: !weakest.powered
        ? "Offline"
        : fraction === undefined
          ? "—"
          : (fraction < 1 && face ? face + " · " : "") +
            Math.round(100 * fraction) +
            "%",
      color: healthColor(fraction, colors.shield),
    });
  }
  if (grid) rows.push(powerMeter(grid));
  const bank = capacitorMeter(grid?.capacitors);
  if (bank) rows.push(bank);
  if (propellant) {
    const fraction = ratio(propellant.remainingL, propellant.capacityL);
    rows.push({
      label: "Fuel",
      icon: "fuel",
      fraction: fraction ?? NaN,
      summary:
        fraction === undefined ? undefined : Math.round(fraction * 100) + "%",
      value:
        fraction === undefined
          ? "—"
          : propellant.remainingL.toFixed(1) +
            " / " +
            propellant.capacityL +
            " L",
      color:
        fraction !== undefined && fraction < 0.15
          ? colors.signalRed
          : colors.stamina,
    });
  }
  return ship.crewReadings
    ? rows.filter(
        (row) =>
          (row.icon === "shield" && row.value !== "—") ||
          (ship.crewPower &&
            (row.icon === "bolt" || row.icon === "power-cell")),
      )
    : rows;
}

export const facing = (heading?: number) =>
  heading !== undefined && Number.isFinite(heading)
    ? (Math.round(compassDegrees(heading)) % 360) + "°"
    : "—";
export const velocity = (speed?: number) =>
  speed !== undefined && Number.isFinite(speed) ? shipSpeed(speed, 1) : "—";

/** Vessel movement in one line: caption and value at either end. */
function drawMotion(
  ui: CanvasUI,
  r: Rect,
  size: number,
  left: readonly [string, string],
  heading: string,
) {
  const caption = Math.min(14, size - 1);
  const drop = size - caption;
  const end =
    r.x + r.w - drawText(ui, heading, r.x + r.w, r.y, { size, align: "right" });
  const from = end - 6 - textWidth(ui, "Heading", caption);
  drawText(ui, "Heading", from, r.y + drop, {
    size: caption,
    color: palette.muted,
  });
  const x = left[0]
    ? r.x +
      6 +
      drawText(ui, left[0], r.x, r.y + drop, {
        size: caption,
        color: palette.muted,
      })
    : r.x;
  drawText(ui, left[1], x, r.y, { size, width: from - x - 8 });
}

/** Instruments sit on their own plate, so they read over a lit hull. The plate
 * is only as tall as its content, and lets clicks through to the world.
 * Returns the plate. */
export function drawHudStatus(ui: CanvasUI, r: Rect, state: HudStatus): Rect {
  return state.ship
    ? drawHelmStatus(ui, r, state, state.ship)
    : drawCrewStatus(ui, r, state);
}

/** The same readings in one row: on a touch screen the thumbs have the place
 * where the plate stands. */
export function drawTouchStatus(ui: CanvasUI, r: Rect, state: HudStatus): Rect {
  const readings: {
    icon: StatusMeter["icon"];
    summary?: string;
    warning?: string;
    color: string;
    fraction?: number;
  }[] = state.ship
    ? shipMeters(state.ship, state.mass).filter((row) => "fraction" in row)
    : evaMeters(state.eva?.reserves, state.health)
        .slice(0, state.eva ? 4 : 1)
        .map(({ icon, color, current, max }) => ({
          ...{ icon, color },
          fraction: ratio(current, max) ?? NaN,
        }));
  drawPlate(ui, r, { passive: true });
  const stacked = !!state.ship && r.h > 30,
    size = stacked ? 12 : 15,
    y = stacked ? r.y + 21 : r.y + (r.h - size) / 2;
  let x = r.x + (stacked ? 5 : 10);
  if (state.ship || state.eva) {
    const speed =
      state.ship?.transitSpeed !== undefined
        ? shipSpeed(state.ship.transitSpeed)
        : velocity(state.speed);
    const course = `${speed}  ${facing(state.heading)}`;
    if (stacked)
      drawText(ui, course, r.x + r.w / 2, r.y + 3, {
        size: 13,
        align: "center",
        width: r.w - 10,
      });
    else x += drawText(ui, course, x, y, { size }) + 12;
  }
  const each = (r.x + r.w - 8 - x) / Math.max(1, readings.length);
  readings.forEach(({ icon, color, fraction = NaN, summary, warning }, i) => {
    const at = x + i * each,
      known = Number.isFinite(fraction);
    drawIcon(ui, { x: at, y: y - 1, w: size + 1, h: size + 1 }, icon, {
      color,
    });
    if (stacked && warning)
      drawText(ui, warning, r.x + r.w - 8, r.y + 3, {
        size: 11,
        color,
        width: 30,
        align: "right",
      });
    const from = at + size + (stacked ? 2 : 5),
      label =
        (icon === "power-cell" || icon === "bolt") && summary
          ? !stacked
            ? summary + (warning ? " " + warning : "")
            : icon === "bolt"
              ? summary.replace("%", "")
              : summary
          : known
            ? `${Math.round(fraction * 100)}`
            : "—",
      bar = each - size - 13 - (warning ? 55 : 26);
    // Numbers alone where a bar would be too short to read.
    if (bar > 24) {
      const { ctx } = ui;
      ctx.fillStyle = alpha(color, 0.2);
      ctx.fillRect(from, y + 5, bar, 5);
      ctx.fillStyle = color;
      ctx.fillRect(from, y + 5, bar * (known ? fraction : 0), 5);
    }
    drawText(ui, label, bar > 24 ? from + bar + 5 : from, y, {
      size: stacked ? 12 : 14,
      width: at + each - from - 1,
      least: 10,
    });
  });
  return r;
}

function drawTitle(
  ui: CanvasUI,
  r: Rect,
  size: number,
  title: string,
  mode: string,
  color: string = palette.text,
) {
  const small = Math.max(12, size - 5);
  const used = drawText(
    ui,
    mode.toUpperCase(),
    r.x + r.w,
    r.y + (size - small) / 2,
    { size: small, align: "right", color: palette.blue, tracking: 1 },
  );
  drawText(ui, title, r.x, r.y, { size, color, width: r.w - used - 10 });
}

function drawHelmStatus(
  ui: CanvasUI,
  r: Rect,
  state: HudStatus,
  ship: ShipHudState,
) {
  const exact = ui.passiveHover(r);
  // Under the pointer the plate grows upwards, with the exact values below each other.
  const small = r.h < 100;
  const tall = exact && !small;
  const pad = small ? 6 : 8;
  const title =
    !ship.crewReadings &&
    (exact || ship.flight !== "Core powered" || state.mode !== "Helm");
  const titleH = !title ? 0 : small ? 15 : 20;
  const motionH = small ? 17 : 25;
  const readings = shipMeters(ship, state.mass).map((row) => ({
    ...row,
    label: !exact && row.warning ? row.warning : row.label,
    value: exact ? row.value : (row.summary ?? row.value),
  }));
  const columns = tall ? 1 : 2,
    lines = Math.ceil(readings.length / columns);
  const rowsH = tall
    ? lines * 21
    : Math.min(lines * (small ? 24 : 25), r.h - 2 * pad - titleH - motionH);
  const h = 2 * pad + titleH + motionH + rowsH;
  const box = { ...r, y: r.y + r.h - h, h };
  drawPlate(ui, box, { passive: true });
  const x = r.x + pad + 2,
    w = r.w - 2 * pad - 4;
  let y = box.y + pad;
  if (title)
    drawTitle(
      ui,
      { x, y, w, h: titleH },
      small ? 13 : 16,
      ship.flight === "Flight telemetry unavailable"
        ? "No flight data"
        : ship.flight,
      state.mode,
      ship.flight === "Core powered" ? palette.text : palette.gold,
    );
  y += titleH;
  drawMotion(
    ui,
    { x, y, w, h: motionH },
    small ? 14 : 19,
    [
      "",
      ship.transitSpeed !== undefined
        ? shipSpeed(ship.transitSpeed)
        : velocity(state.speed),
    ],
    facing(state.heading),
  );
  y += motionH;
  drawReadings(
    ui,
    { x, y, w, h: rowsH },
    readings,
    tall ? {} : { layout: "under", columns },
  );
  return box;
}

/** Largest first; the first one that fits the space is used. */
const crewLayouts = [
  { pad: 14, title: 28, label: 22, vital: 36, facts: 28, hint: 28, locker: 42 },
  { pad: 11, title: 25, label: 20, vital: 21, facts: 24, hint: 25, locker: 40 },
  { pad: 7, title: 20, label: 0, vital: 17, facts: 19, hint: 22, locker: 38 },
] as const;

function drawCrewStatus(ui: CanvasUI, r: Rect, state: HudStatus) {
  const { eva, openLocker, beacon } = state;
  const showMotion =
    !eva && (state.speed !== undefined || state.heading !== undefined);
  const vitals = evaMeters(eva?.reserves, state.health).slice(0, eva ? 4 : 1);
  const heightOf = (d: (typeof crewLayouts)[number]) =>
    2 * d.pad +
    d.title +
    (eva ? d.label : 0) +
    vitals.length * d.vital +
    (showMotion ? d.facts : 0) +
    (beacon ? d.hint : 0) +
    (openLocker ? d.locker : 0);
  const size = crewLayouts.find((d) => heightOf(d) <= r.h) ?? crewLayouts[2];
  const h = Math.min(r.h, heightOf(size));
  const box = { ...r, y: r.y + r.h - h, h };
  drawPlate(ui, box, { passive: true });
  const x = r.x + size.pad + 2,
    w = r.w - 2 * size.pad - 4;
  let y = box.y + size.pad;
  const label = eva?.label.replace(/^EVA · /, "");
  drawTitle(
    ui,
    { x, y, w, h: size.title },
    Math.min(20, size.title - 5),
    nameText(state.name),
    label && !size.label ? label : state.mode,
  );
  y += size.title;
  if (label && size.label) {
    drawText(ui, label, x, y - 1, { size: 14, color: palette.blue, width: w });
    y += size.label;
  }
  if (size.vital >= 28)
    for (const vital of vitals) {
      drawVital(
        ui,
        { x, y, w, h: 28 },
        {
          ...vital,
          value: vital.current ?? NaN,
          maximum: vital.max ?? NaN,
          decimals: vital.unit ? 1 : 0,
        },
      );
      y += size.vital;
    }
  else {
    drawReadings(
      ui,
      { x, y, w, h: vitals.length * size.vital },
      vitals.map(({ label, icon, color, current, max, unit }) => {
        const fraction = ratio(current, max);
        return {
          label,
          icon,
          color,
          fraction: fraction ?? NaN,
          value:
            fraction === undefined
              ? "—"
              : unit
                ? (current! > 0 && current! < 0.1
                    ? "<0.1"
                    : current!.toFixed(1)) +
                  " " +
                  unit
                : current + " / " + max,
        };
      }),
    );
    y += vitals.length * size.vital;
  }
  if (showMotion) {
    drawSeparator(ui, { x, y: y - 1, w, h: 1 });
    drawMotion(
      ui,
      { x, y: y + (size.facts - 14) / 2 + 1, w, h: size.facts },
      15,
      ["Ship speed", velocity(state.speed)],
      facing(state.heading),
    );
    y += size.facts;
  }
  if (beacon) {
    drawKeyPrompt(ui, x, y + size.hint - 23, "B", beacon, { width: w });
    y += size.hint;
  }
  if (openLocker)
    drawEvaLockerHint(ui, { x, y: y + size.locker - 34, w, h: 34 }, openLocker);
  return box;
}

type ShipActions = FireActions &
  HelmActions & {
    aim?: HelmAim;
    /** Why the shot is less than full while the guns bear, see `aimReading`. */
    reading?: string;
    selectShipWeapon?: (group: ShipWeaponGroup) => void;
    defense?: () => void;
    dark?: () => void;
    ping?: () => void;
    lamps?: (kind: "front" | "spot") => void;
  };

/** Selecting a bank never fires a weapon or grants control. Installed but
 * inhibited banks can still be inspected, including while in cruise. */
export function selectShipWeapon(
  ui: CanvasUI,
  state: ShipHudState,
  group: ShipWeaponGroup,
  select: ShipActions["selectShipWeapon"],
) {
  if (state.weapons && state.weapons[group].count > 0 && select)
    helmAction(ui, () => select(group));
}

/** The name, the ways to fly and the pages stand clear of the Menu button.
 * The weapons stay on the screen centreline independent of the status HUD. */
export function shipActionRects(
  width: number,
  height: number,
  touch = false,
  rings = false,
) {
  return {
    navigation: helmStripRect(width, touch),
    weapons: rings
      ? helmRingRect(width, height, touch)
      : helmBarRect(width, height, touch),
  };
}

const DARK_ENDED: Readonly<Record<string, string>> = {
  fire: "Weapons powering up",
  heat: "Heat store full",
  ping: "Dark ended · sensor ping",
  burner: "Dark ended · burner",
  jump: "Dark ended · cruise",
  docked: "Dark ended · docked",
  power: "Dark ended · no power",
};
/** Seconds that the helm says why running dark ended. */
const ENDED_S = 4;

/** What the helm says about running dark now. `next` is when the words change again, in ms. */
export function darkReading(
  dark: ShipHudState["dark"],
  nowMs = dark?.nowMs ?? Date.now(),
):
  | {
      text: string;
      urgent: boolean;
      color: string;
      cold: boolean;
      next: number;
    }
  | undefined {
  const row = dark?.row;
  if (!row) return undefined;
  const now = BigInt(Math.round(nowMs * 1000));
  const cold = weaponsCold(row, now);
  const heat = darkHeat(row, now);
  const percent = Math.round(heat * 100) + "%";
  if (row.dark)
    return {
      text: "Dark · heat " + percent,
      urgent: true,
      color: heat >= 0.75 ? palette.gold : palette.blue,
      cold,
      next: 500,
    };
  const ended =
    Number(now - row.sinceMicros) < ENDED_S * 1e6 &&
    (row.ended === "fire" && !cold ? "Weapons ready" : DARK_ENDED[row.ended]);
  if (!ended && !heat) return undefined;
  return {
    text: ended || "Stored heat " + percent,
    urgent: !!ended,
    color: ended ? palette.gold : palette.muted,
    cold,
    next: 500,
  };
}

/** " · 16 loaded, 24 aboard" behind the name of the selected weapons. */
function roundsLeft(rearm: ShipRearm | undefined, width: number) {
  if (!rearm || width < 350) return "";
  if (rearm.unlimited) return " · ∞";
  const loaded = " · " + rearm.left.toLocaleString() + " loaded";
  return width < 450
    ? loaded
    : loaded + ", " + rearm.spares.toLocaleString() + " aboard";
}

/** Monotonic wait span while Run Dark is locked by rest or stored heat. */
export function darkTimer(
  dark: ShipHudState["dark"],
  now = performance.now(),
  wallMs = dark?.nowMs ?? Date.now(),
): RingTimer | undefined {
  if (dark?.timer) return dark.timer;
  const row = dark?.row;
  if (!row || row.dark) return undefined;
  const coolS = Math.max(
    0,
    (row.heat - RUNNING_DARK.startHeat) * RUNNING_DARK.emptyS,
  );
  const totalS = Math.max(RUNNING_DARK.restS, coolS);
  const elapsedS = Math.max(0, (wallMs * 1000 - Number(row.sinceMicros)) / 1e6);
  if (elapsedS >= totalS) return undefined;
  const startedAt = now - elapsedS * 1000;
  return { startedAt, readyAt: startedAt + Math.round(totalS * 1000) };
}

export function pingReading(
  ping: NonNullable<ShipHudState["ping"]>,
  now = performance.now(),
  wallMs = Date.now(),
): {
  label: string;
  note: string;
  disabled: boolean;
  timer?: RingTimer;
} {
  if (ping.reason) return { label: "Ping", note: ping.reason, disabled: true };
  if (ping.timer) {
    const remainingS = (ping.timer.readyAt - now) / 1000;
    if (remainingS > 0)
      return {
        label: "Wait",
        note: formatReadyIn(remainingS),
        disabled: true,
        timer: ping.timer,
      };
  } else if (ping.readyMicros) {
    const readyMs = Number(ping.readyMicros) / 1000;
    const remainingMs = readyMs - wallMs;
    if (remainingMs > 0) {
      const durationMs =
        ping.startMicros && ping.readyMicros > ping.startMicros
          ? Number(ping.readyMicros - ping.startMicros) / 1000
          : remainingMs;
      const readyAt = now + remainingMs;
      return {
        label: "Wait",
        note: formatReadyIn(remainingMs / 1000),
        disabled: true,
        timer: { startedAt: readyAt - Math.max(1, durationMs), readyAt },
      };
    }
    return { label: "Wait", note: "READY IN 1 S", disabled: true };
  }
  return {
    label: "Ping",
    note: "Sweep for contacts. Uses battery charge and gives away your position",
    disabled: false,
    timer: ping.timer,
  };
}

export const incomingAlarm = ({ incomingMissiles: n = 0 }: ShipHudState) =>
  n > 0
    ? {
        icon: "missile" as const,
        text: n === 1 ? "Missile incoming" : `${n} missiles incoming`,
      }
    : undefined;

export function drawShipActions(
  ui: CanvasUI,
  r: Rect,
  state: ShipHudState,
  actions: ShipActions,
  /** On a wide screen and a tablet: only what can be used, as rings. */
  rings?: {
    readonly strength: number;
    readonly skills: readonly BarPlace[];
  },
) {
  const { weapons, defense, fire, dark, rearm } = state;
  const reading = darkReading(dark);
  const bank = fire?.active ?? weapons?.[weapons.selected];
  const active = fire?.groups.find((g) => g.number === fire.number);
  const energy = active?.warning;
  const energyText =
    energy?.tone === "empty"
      ? "Low energy"
      : energy
        ? "Power for " + energy.text.replace("/", " of ")
        : undefined;
  const bankName = fire
    ? fire.number
      ? "Group " +
        fire.number +
        (active?.mode && active.mode !== "Together" ? " · " + active.mode : "")
      : "No group selected"
    : weapons?.selected === "guns"
      ? "Guns"
      : "Missiles";
  const aim =
    bank?.count && !bank.blocked && !reading?.cold ? actions.aim : undefined;
  // Nothing to fire says more than where the guns point.
  const out =
    rearm && !rearm.unlimited && rearm.left <= 0
      ? rearm.spares > 0
        ? "Reloading"
        : "Empty"
      : undefined;
  const says = aim && (out ?? ((aim === "In arc" && actions.reading) || aim));
  let bankLabel = "Weapons";
  if (fire?.number === 0) bankLabel = bankName;
  else if (bank?.count && reading?.cold)
    bankLabel = r.w < 350 ? "Cold" : bankName + " · Cold";
  else if (bank) {
    if (!bank.count) bankLabel = "No " + bankName.toLowerCase();
    else if (aim) {
      const count = r.w >= 450 ? " ×" + bank.count : "";
      const rounds = out ? "" : roundsLeft(rearm, r.w);
      bankLabel = r.w < 350 ? says! : bankName + count + " · " + says + rounds;
    } else {
      const supply = bank.count + (bank.count === 1 ? " mount" : " mounts");
      bankLabel = bankName + " · " + (bank.blocked || supply);
    }
  }
  const supplyStatus = active?.chargeStatus ?? energyText;
  if (supplyStatus && !bank?.blocked && !reading?.cold)
    bankLabel = (r.w >= 350 ? bankName + " · " : "") + supplyStatus;
  const aimColor = energy
    ? energy.tone === "empty"
      ? palette.red
      : palette.gold
    : aim && out
      ? out === "Empty"
        ? palette.red
        : palette.gold
      : aim === "Out of arc"
        ? palette.red
        : aim === "In arc" && actions.reading
          ? palette.gold
          : aim === "In arc" || aim === "Locked"
            ? palette.green
            : aim === "Tracking" ||
                aim === "Locking" ||
                (bank?.count && (bank.blocked || reading?.cold))
              ? palette.gold
              : palette.blue;
  // Incoming missiles take priority over routine defense/dark readings in the warning slot. With
  // the rings they have a line of their own, `incomingAlarm`.
  const alarm = rings ? undefined : incomingAlarm(state),
    incoming = alarm && { text: alarm.text, color: palette.red };
  // Running dark cuts the return fire too, so its reading comes first.
  const right =
    incoming ??
    (defense?.enabled && !reading?.urgent
      ? { text: defense.status, color: palette.blue }
      : reading);
  const weapon = (group: ShipWeaponGroup): StripCell => {
    const info = weapons?.[group],
      guns = group === "guns",
      select = actions.selectShipWeapon;
    return {
      ...{ id: "ship-" + group, label: guns ? "Guns" : "Missiles" },
      ...{ icon: guns ? "guns" : "missile", hint: key(guns ? "1" : "2") },
      state: !info?.count
        ? "blocked"
        : weapons?.selected === group
          ? "on"
          : "off",
      note: info?.count
        ? info.blocked || info.count + " mounted"
        : "Not installed",
      action: info?.count && select ? () => select(group) : undefined,
    };
  };
  const darkNowMs = dark?.nowMs ?? Date.now();
  const refusal = darkRefusal(dark?.row, BigInt(Math.round(darkNowMs * 1000)));
  const darkWait = darkTimer(dark, ui.now, darkNowMs);
  const groups: StripCell[] = fire
      ? fire.groups.map(
          ({ number, guns, missiles, badge, warning, timer, detail }) => {
            const { selectGroup } = actions;
            const fallbackNote =
              [
                guns && `${guns} ${guns === 1 ? "gun" : "guns"}`,
                missiles &&
                  `${missiles} ${missiles === 1 ? "launcher" : "launchers"}`,
              ]
                .filter(Boolean)
                .join(", ") || "Empty. Set it up in the ship systems.";
            return {
              id: "fire-group-" + number,
              hint: key(String(number)),
              label: `Group ${number}`,
              // A group without weapons is only its number.
              icon: missiles && !guns ? "missile" : guns ? "guns" : undefined,
              state:
                number === fire.number
                  ? "on"
                  : guns + missiles
                    ? "off"
                    : "blocked",
              badge,
              warning,
              timer,
              waitPrefix: true,
              note: detail || fallbackNote,
              action:
                guns + missiles && selectGroup
                  ? () => selectGroup(number)
                  : undefined,
            };
          },
        )
      : [weapon("guns"), weapon("missiles")],
    switches: StripCell[] = [
      {
        ...{ id: "ship-defense", label: "Return fire", icon: "crosshair" },
        ...{ hint: key("T"), quiet: true },
        state: defense?.enabled ? "on" : defense ? "off" : "blocked",
        note: defense?.enabled
          ? defense.status
          : defense
            ? "Guns shoot back by themselves."
            : "No weapon can do it.",
        action: defense ? actions.defense : undefined,
      },
      {
        ...{ id: "ship-dark", label: "Run dark", icon: "moon", quiet: true },
        hint: key("G"),
        state: dark?.row?.dark
          ? "on"
          : dark && (!refusal || !!darkWait)
            ? "off"
            : "blocked",
        timer: darkWait,
        lockWhileWaiting: !!darkWait,
        waitPrefix: !!refusal,
        note: refusal || "Harder to find, weapons and shields off.",
        action: dark && (!refusal || !!darkWait) ? actions.dark : undefined,
      },
      ...(state.ping ? [pingCell(state.ping, actions.ping, ui.now)] : []),
      ...lampCells(state.lamps, actions.lamps),
    ];
  if (rings) {
    const place = (cell: StripCell, small: boolean): BarPlace => ({
      ...{ id: cell.id, hint: cell.hint ?? "", icon: cell.icon },
      ...{ label: stripCellLabel(ui, cell), on: cell.state === "on", small },
      badge: cell.badge,
      warning: cell.warning,
      timer: cell.timer,
      lockWhileWaiting: cell.lockWhileWaiting,
      disabled: !cell.action,
      apart: false,
      tip: {
        title: cell.label,
        text: cell.note,
        waitPrefix: cell.waitPrefix,
      },
      action: cell.action && (() => helmAction(ui, cell.action!)),
    });
    const own = groups.filter((g) => g.state !== "blocked" && g.icon);
    const parts = [
      own.map((cell) => place(cell, false)),
      [...rings.skills],
      switches
        .filter(({ id }) =>
          // What this ship cannot do at all is not there. What must wait is, and says why.
          id === "ship-defense" ? defense : id !== "ship-dark" || dark,
        )
        .map((cell) => place(cell, true)),
    ];
    const places = parts.flatMap((part, i) =>
      part.map((p, n) => ({
        ...p,
        apart: !n && parts.slice(0, i).some((before) => before.length),
      })),
    );
    // While nothing happens only the rings stand there.
    if (own.length || right)
      drawBarTitle(
        ui,
        { ...r, y: r.y - 6, h: 28 },
        {
          count:
            aim && !out && rearm
              ? rearm.unlimited
                ? "∞"
                : rearm.left.toLocaleString()
              : undefined,
          name: own.length ? bankName : "",
          rest: !own.length
            ? undefined
            : reading?.cold
              ? "Cold"
              : bank?.blocked || supplyStatus || says,
          tone: aimColor,
          news: right,
        },
        (rings.strength - REST.strength) / (1 - REST.strength),
      );
    drawBar(ui, r, places, rings.strength);
    return;
  }
  drawPlate(ui, r);
  const titleSize = r.w < 350 ? 13 : 14,
    titleY = r.y + 5;
  const status = right
    ? drawText(ui, right.text, r.x + r.w - 11, titleY, {
        size: titleSize,
        align: "right",
        color: right.color,
        width: r.w * 0.45,
      })
    : 0;
  drawText(ui, bankLabel, r.x + 11, titleY, {
    size: titleSize,
    color: aimColor,
    width: r.w - status - 32,
  });
  const pad = r.w < 380 ? 4 : 8,
    each =
      (r.w - 2 * pad - 7 - (groups.length + switches.length - 2) * 2) /
      (groups.length + switches.length),
    y = r.y + 24,
    h = r.h - 27,
    row = (x: number, cells: StripCell[]) =>
      drawStripCells(
        ui,
        { x, y, w: each, h },
        cells.map((cell) => ({
          ...cell,
          action: cell.action && (() => helmAction(ui, cell.action!)),
        })),
        2,
        cells.map(() => each),
      ),
    at = row(r.x + pad, groups);
  drawStripRule(ui, at + 3, y + h / 2 - 9, 18);
  row(at + 7, switches);
}
const key = (code: string) => actionHint(code, "helm");

/** Listens for everything around with one loud call. */
function pingCell(
  ping: NonNullable<ShipHudState["ping"]>,
  action: ShipActions["ping"],
  now = performance.now(),
): StripCell {
  const { note, disabled, timer } = pingReading(ping, now);
  const canAutoUnlock = !ping.reason && !!timer;
  return {
    ...{ id: "ship-ping", label: "Sensor ping", icon: "scan", quiet: true },
    hint: key("9"),
    note: canAutoUnlock
      ? "Sweep for contacts. Uses battery charge and gives away your position"
      : note,
    timer,
    lockWhileWaiting: canAutoUnlock,
    state: disabled && !canAutoUnlock ? "blocked" : "off",
    action: canAutoUnlock ? action : disabled ? undefined : action,
  };
}

/** Only the lamps that this ship has. */
function lampCells(
  lamps: ShipHudState["lamps"],
  turn: ShipActions["lamps"],
): StripCell[] {
  const cell = (
    kind: "front" | "spot",
    more: Omit<StripCell, "id">,
  ): StripCell[] =>
    lamps?.[kind] === undefined
      ? []
      : [
          {
            ...more,
            ...{ id: "ship-lamp-" + kind, quiet: true },
            state: lamps[kind] ? "on" : "off",
            action: turn && (() => turn(kind)),
          },
        ];
  return [
    ...cell("front", {
      ...{ hint: key("O"), label: "Front lights", icon: "headlights" },
      note: "Light the way ahead.",
    }),
    ...cell("spot", {
      ...{ hint: key("8"), label: "Spot light", icon: "spotlight" },
      note: "It follows your aim.",
    }),
  ];
}
