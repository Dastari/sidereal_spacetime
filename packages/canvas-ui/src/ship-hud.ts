import { actionHint } from "./input/actions";
import type { FireActions, FireControl } from "./fire-control";
import type { ShipRearm } from "./ship-rearm";
import { uiTheme } from "@sidereal/ui/theme";
import {
  darkHeat,
  darkRefusal,
  weaponsCold,
  type DarkState,
} from "@sidereal/sim/running-dark";
import { drawEvaLockerHint, evaMeters, type EvaReserves } from "./eva-reserves";
import type { LiveHealth } from "./character-sheet";
import { helmBarRect } from "./action-bar";
import { drawVital } from "./kit/display/composed";
import {
  drawKeyPrompt,
  drawKeyTile,
  drawPlate,
  drawReadings,
  type Reading,
} from "./kit/display/hud";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawTooltip } from "./kit/overlays/popover";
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
  ping?: { reason: string; readyMicros: bigint };
  /** Present at the helm. The row comes with the first time that this ship runs dark. */
  dark?: { row?: DarkState & { ended: string } };
  /** Present at the helm, with the kinds of lamps that this ship has. */
  lamps?: { front?: boolean; spot?: boolean };
  /** Server-confirmed guided missiles currently targeting this ship. */
  incomingMissiles?: number;
  integrity?: { hp: number; maxHp: number; damaged: number; count: number };
  flight: string;
  cruiseAvailable: boolean;
  cruiseActive: boolean;
  /** The running autopilot in one line: goal and time left. */
  autopilot?: string;
  cruiseSpeed?: number;
  transitSpeed?: number;
  /** The supercruise field is running down. */
  transitEnding?: boolean;
  afterburner?: { active: boolean; locked: boolean; heat: number };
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
  /** The rescue beacon the B key would call or cancel. */
  beacon?: string;
};

/** `summary` is the short value; the exact one shows under the pointer. */
type StatusMeter = Reading & { readonly summary?: string };

function transitReading(speed: number) {
  return speed < 1000
    ? Math.round(speed) + " m/s"
    : (speed / 1000).toFixed(1) + " km/s";
}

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

function shipMeters(ship: ShipHudState, mass?: number): StatusMeter[] {
  const { integrity, shields, grid, propellant } = ship;
  const hull = ratio(integrity?.hp, integrity?.maxHp);
  const tons =
    mass !== undefined && Number.isFinite(mass)
      ? (mass / 1000).toFixed(1) + " t"
      : undefined;
  const hullTone =
    hull !== undefined && hull < 0.3
      ? colors.signalRed
      : integrity?.damaged
        ? palette.gold
        : colors.signalGreen;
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
      color:
        fraction !== undefined && fraction < 0.3
          ? palette.red
          : fraction !== undefined && fraction < 0.6
            ? palette.gold
            : colors.shield,
    });
  }
  if (grid?.battery?.source === "battery") {
    const { level, left } = grid.battery,
      empty = level <= 0,
      charge = Math.round(level * 100) + "%";
    rows.push({
      label: empty ? "No power" : "On battery",
      icon: "bolt",
      fraction: level,
      value: empty ? "Empty" : charge + (left ? " · " + left : ""),
      color:
        level <= 0.1
          ? colors.signalRed
          : level <= 0.25
            ? palette.gold
            : colors.energy,
    });
  } else if (grid) {
    // A power bar is load relative to available generation. Preserve the
    // actual demand in the text when the meter saturates during a brownout.
    const known =
      Number.isFinite(grid.demandW) && Number.isFinite(grid.generationW);
    rows.push({
      label: grid.battery ? "Station power" : "Grid",
      icon: "bolt",
      fraction:
        known && grid.generationW === 0
          ? 0
          : (ratio(grid.demandW, grid.generationW) ?? NaN),
      summary: !known
        ? undefined
        : grid.generationW > 0
          ? Math.round((grid.demandW * 100) / grid.generationW) + "%"
          : "Offline",
      color: grid.brownout ? colors.signalRed : colors.energy,
      value: known
        ? Math.round(grid.demandW / 1000) +
          " / " +
          Math.round(grid.generationW / 1000) +
          " kW"
        : "—",
    });
  }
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
  return rows;
}

const facing = (heading?: number) =>
  heading !== undefined && Number.isFinite(heading)
    ? (Math.round(compassDegrees(heading)) % 360) + "°"
    : "—";
const velocity = (speed?: number) =>
  speed !== undefined && Number.isFinite(speed)
    ? speed.toFixed(1) + " m/s"
    : "—";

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
        ? transitReading(state.ship.transitSpeed)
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
  readings.forEach(({ icon, color, fraction = NaN }, i) => {
    const at = x + i * each,
      known = Number.isFinite(fraction);
    drawIcon(ui, { x: at, y: y - 1, w: size + 1, h: size + 1 }, icon, {
      color,
    });
    const from = at + size + (stacked ? 2 : 5),
      label = known ? `${Math.round(fraction * 100)}` : "—",
      bar = each - size - 13 - 26;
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
  const small = r.h < 110;
  const pad = small ? 6 : 10;
  const title =
    exact || ship.flight !== "Core powered" || state.mode !== "Helm";
  const titleH = !title ? 0 : small ? 15 : 20;
  const motionH = small ? 17 : 25;
  const readings = shipMeters(ship, state.mass).map((row) => ({
    ...row,
    value: exact ? row.value : (row.summary ?? row.value),
  }));
  const lines = small ? Math.ceil(readings.length / 2) : readings.length;
  const rowsH = Math.min(
    lines * (small ? 24 : 21),
    r.h - 2 * pad - titleH - motionH,
  );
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
        ? transitReading(ship.transitSpeed)
        : velocity(state.speed),
    ],
    facing(state.heading),
  );
  y += motionH;
  drawReadings(
    ui,
    { x, y, w, h: rowsH },
    readings,
    small ? { layout: "under", columns: 2 } : {},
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

type ShipActions = FireActions & {
  aim?: HelmAim;
  /** Why the shot is less than full while the guns bear, see `aimReading`. */
  reading?: string;
  selectShipWeapon?: (group: ShipWeaponGroup) => void;
  defense?: () => void;
  dark?: () => void;
  ping?: () => void;
  lamps?: (kind: "front" | "spot") => void;
  cruise?: () => void;
  supercruise?: () => void;
  systems?: () => void;
  factions?: () => void;
  navigation?: () => void;
  map?: () => void;
  autopilot?: () => void;
  comms?: () => void;
  commsOpen?: boolean;
  pilotActive?: boolean;
  navigationOpen?: boolean;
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

function helmAction(ui: CanvasUI, action: () => void) {
  if (ui.modal || ui.hits.some((hit) => hit.id === ui.focus && hit.edit))
    return;
  // Deliberate keyboard activation hands input back to the helm.
  ui.keyboard = false;
  ui.focus = "";
  action();
}

type Slot = {
  id: string;
  key?: string;
  label: string;
  icon: KitIcon;
  active?: boolean;
  note?: string;
  action?: () => void;
};

/** Keep flight commands by the ship identity, clear of the Menu button.
 * The weapons stay on the screen centreline independent of the status HUD. */
export function shipActionRects(width: number, height: number) {
  return {
    navigation: { x: 12, y: 12, w: Math.min(486, width - 91), h: 104 },
    weapons: helmBarRect(width, height),
  };
}

export function drawShipNavigation(
  ui: CanvasUI,
  r: Rect,
  name: string,
  state: ShipHudState,
  actions: ShipActions,
) {
  const { cruiseActive, cruiseAvailable, cruiseSpeed } = state;
  const compact = r.w < 340;
  drawPlate(ui, r);
  drawIcon(ui, { x: r.x + 10, y: r.y + 8, w: 24, h: 24 }, "ship", {
    color: palette.blue,
  });
  const burner = state.afterburner;
  const engineHeat =
    burner && Number.isFinite(burner.heat)
      ? Math.round(Math.max(0, Math.min(1, burner.heat)) * 100) + "%"
      : undefined;
  const cruise =
    state.transitSpeed === undefined &&
    engineHeat &&
    (burner!.active || burner!.locked)
      ? (burner!.locked ? "Engines hot · " : "Burner · ") + engineHeat
      : state.transitSpeed !== undefined
        ? (compact
            ? ""
            : state.transitEnding
              ? "Slowing · "
              : state.transitSpeed < 200000
                ? "Spooling · "
                : "Transit · ") + transitReading(state.transitSpeed)
        : state.autopilot && !compact
          ? state.autopilot
          : cruiseActive
            ? cruiseSpeed !== undefined && Number.isFinite(cruiseSpeed)
              ? (compact ? "" : "Cruise · ") +
                cruiseSpeed.toFixed(compact ? 0 : 1) +
                " m/s"
              : "Cruising"
            : cruiseAvailable
              ? "Cruise off"
              : compact
                ? "Offline"
                : "Cruise offline";
  const status = drawText(ui, cruise, r.x + r.w - 12, r.y + 13, {
    size: compact ? 13 : 15,
    align: "right",
    color:
      burner?.locked && state.transitSpeed === undefined
        ? palette.red
        : burner?.active
          ? palette.gold
          : cruiseActive
            ? palette.green
            : palette.muted,
    width: r.w * 0.5,
  });
  drawText(ui, name, r.x + 42, r.y + (compact ? 11 : 10), {
    name: true,
    size: compact ? 17 : 20,
    width: r.w - status - 64,
  });
  const slots: Slot[] = [
    {
      id: "ship-cruise",
      key: "X",
      label: "Cruise",
      icon: "thruster",
      active: cruiseActive,
      action: state.cruiseAvailable ? actions.cruise : undefined,
    },
    {
      id: "ship-supercruise",
      key: "Q",
      label: state.transitSpeed === undefined ? "Transit" : "Drop",
      icon: "warp",
      note: "Supercruise · A/D trim · Q to drop",
      active: state.transitSpeed !== undefined,
      action:
        !state.transitEnding &&
        (state.cruiseAvailable || state.transitSpeed !== undefined)
          ? actions.supercruise
          : undefined,
    },
    {
      id: "ship-autopilot",
      key: "P",
      label: actions.pilotActive ? "Stop" : "Pilot",
      icon: "autopilot",
      active: actions.pilotActive,
      note: actions.pilotActive
        ? "Stop the autopilot"
        : "Autopilot to waypoint",
      action: actions.autopilot,
    },
    {
      id: "ship-comms",
      key: "/",
      label: "Comms",
      icon: "antenna",
      active: actions.commsOpen,
      note: "Call a station or a gate",
      action: actions.comms,
    },
    {
      id: "ship-map",
      key: "M",
      label: "Map",
      icon: "star-map",
      action: actions.map,
    },
    {
      id: "ship-navigation",
      key: "N",
      label: "Nav",
      icon: "compass",
      active: actions.navigationOpen,
      action: actions.navigation,
    },
    {
      id: "ship-systems",
      key: "Y",
      label: "Systems",
      icon: "gauge",
      action: actions.systems,
    },
    {
      id: "ship-factions",
      key: "F",
      label: "Factions",
      icon: "flag",
      action: actions.factions,
    },
  ];
  // Keep the full 24 px ship icon and name above the navigation keys.
  drawSlots(ui, r, slots, 36);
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
  nowMs = Date.now(),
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

export function pingReading(ping: NonNullable<ShipHudState["ping"]>) {
  if (ping.reason) return { label: "Ping", note: ping.reason, disabled: true };
  if (ping.readyMicros)
    return { label: "Wait", note: "Sensor ping recharging", disabled: true };
  return {
    label: "Ping",
    note: "Sweep for contacts. Uses battery charge and gives away your position",
    disabled: false,
  };
}

export function drawShipActions(
  ui: CanvasUI,
  r: Rect,
  state: ShipHudState,
  actions: ShipActions,
) {
  const { weapons, defense, fire, dark, rearm } = state;
  const reading = darkReading(dark);
  const bank = fire?.active ?? weapons?.[weapons.selected];
  const bankName = fire
    ? fire.number
      ? "Group " + fire.number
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
  let bankLabel = "Weapons";
  if (fire?.number === 0) bankLabel = bankName;
  else if (bank?.count && reading?.cold)
    bankLabel = r.w < 350 ? "Cold" : bankName + " · Cold";
  else if (bank) {
    if (!bank.count) bankLabel = "No " + bankName.toLowerCase();
    else if (aim) {
      const count = r.w >= 450 ? " ×" + bank.count : "";
      const rounds = out ? "" : roundsLeft(rearm, r.w);
      const says = (aim === "In arc" && actions.reading) || aim;
      bankLabel =
        r.w < 350
          ? (out ?? says)
          : bankName + count + " · " + (out ?? says) + rounds;
    } else {
      const supply = bank.count + (bank.count === 1 ? " mount" : " mounts");
      bankLabel = bankName + " · " + (bank.blocked || supply);
    }
  }
  const aimColor =
    aim && out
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
  drawPlate(ui, r);
  // Incoming missiles take priority over routine defense/dark readings in the warning slot.
  const incomingCount = state.incomingMissiles ?? 0;
  const incoming =
    incomingCount > 0
      ? {
          text:
            incomingCount === 1
              ? "Missile incoming"
              : `${incomingCount} missiles incoming`,
          color: palette.red,
        }
      : undefined;
  // Running dark cuts the return fire too, so its reading comes first.
  const right =
    incoming ??
    (defense?.enabled && !reading?.urgent
      ? { text: defense.status, color: palette.blue }
      : reading);
  const titleSize = r.h < 70 ? 12 : 14,
    titleY = r.y + (r.h < 70 ? 3 : 7);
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
  const weapon = (group: ShipWeaponGroup): Slot => {
    const info = weapons?.[group];
    const guns = group === "guns";
    return {
      id: "ship-" + group,
      key: guns ? "1" : "2",
      label: guns ? "Guns" : "Missiles",
      icon: guns ? "guns" : "missile",
      active: !!info?.count && weapons?.selected === group,
      note: info?.count
        ? info.blocked || info.count + " mounted"
        : "Not installed",
      action:
        info?.count && actions.selectShipWeapon
          ? () => actions.selectShipWeapon?.(group)
          : undefined,
    };
  };
  const refusal = darkRefusal(dark?.row, BigInt(Math.round(Date.now() * 1000)));
  const slots: Slot[] = [
    ...(fire
      ? fire.groups.map(({ number, guns, missiles }): Slot => ({
          id: "fire-group-" + number,
          key: String(number),
          label:
            guns && missiles
              ? "Mixed"
              : missiles
                ? "Missiles"
                : guns
                  ? "Guns"
                  : "Empty",
          icon: missiles && !guns ? "missile" : "guns",
          active: number === fire.number,
          note: guns + " guns · " + missiles + " launchers",
          action:
            guns + missiles && actions.selectGroup
              ? () => actions.selectGroup?.(number)
              : undefined,
        }))
      : [weapon("guns"), weapon("missiles")]),
    {
      id: "ship-defense",
      key: "T",
      label: "Auto",
      icon: "crosshair",
      active: defense?.enabled,
      note: defense?.enabled ? defense.status : "Return fire",
      action: defense ? actions.defense : undefined,
    },
    {
      id: "ship-dark",
      key: "G",
      label: "Dark",
      icon: "moon",
      active: dark?.row?.dark,
      note: refusal || "Run dark. Harder to find, weapons and shields off",
      action: dark && !refusal ? actions.dark : undefined,
    },
    ...(state.ping ? [pingSlot(state.ping, actions.ping)] : []),
    ...lampSlots(state.lamps, actions.lamps),
  ];
  drawSlots(ui, r, slots);
  if (state.ping)
    drawTooltip(
      ui,
      "ship-ping",
      { title: "Sensor ping", text: pingReading(state.ping).note },
      { side: "top", gap: 33 },
    );
}

function pingSlot(
  ping: NonNullable<ShipHudState["ping"]>,
  action: ShipActions["ping"],
): Slot {
  const { label, note, disabled } = pingReading(ping);
  return {
    id: "ship-ping",
    key: "9",
    label,
    icon: "scan",
    note,
    action: disabled ? undefined : action,
  };
}

/** Only the lamps that this ship has. */
function lampSlots(
  lamps: ShipHudState["lamps"],
  turn: ShipActions["lamps"],
): Slot[] {
  const slot = (kind: "front" | "spot", more: Omit<Slot, "id">): Slot[] =>
    lamps?.[kind] === undefined
      ? []
      : [
          {
            ...more,
            id: "ship-lamp-" + kind,
            active: lamps[kind],
            action: turn && (() => turn(kind)),
          },
        ];
  return [
    ...slot("front", {
      key: "O",
      label: "Lights",
      icon: "headlights",
      note: "Front lights",
    }),
    ...slot("spot", {
      key: "8",
      label: "Spot",
      icon: "spotlight",
      note: "Spot light. It follows your aim",
    }),
  ];
}

function drawSlots(
  ui: CanvasUI,
  r: Rect,
  slots: Slot[],
  top = r.h < 70 ? 17 : 24,
) {
  const tight = r.w < 380;
  const pad = r.w < 245 ? 2 : tight ? 5 : 8,
    gap = r.w < 245 ? 1 : tight ? 2 : 5;
  const size = (r.w - 2 * pad - (slots.length - 1) * gap) / slots.length;
  slots.forEach((slot, i) =>
    drawKeyTile(
      ui,
      slot.id,
      {
        x: r.x + pad + i * (size + gap),
        y: r.y + top,
        w: size,
        h: r.h - top - (r.h < 70 ? 3 : 6),
      },
      {
        label: slot.label,
        icon: slot.icon,
        hint: slot.key && actionHint(slot.key, "helm"),
        selected: slot.active,
        disabled: !slot.action,
        description: [
          slot.key,
          slot.label,
          slot.active ? "active" : "",
          slot.note,
        ]
          .filter(Boolean)
          .join(" · "),
        action: () => {
          if (slot.action) helmAction(ui, slot.action);
        },
      },
    ),
  );
}
