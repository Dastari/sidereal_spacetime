import type { FireActions, FireControl } from "./fire-control";
import type { ShipRearm } from "./ship-rearm";
import { drawSegments, outlinedText } from "./flight-readouts";
import { drawEvaLockerHint, evaMeters, type EvaReserves } from "./eva-reserves";
import type { LiveHealth } from "./character-sheet";
import { drawActionKey, drawActionWell, helmBarRect } from "./action-bar";
import { drawHudIcon, type HudIcon } from "./hud-icons";
import type { CanvasUI } from "./toolkit";
import { palette } from "./toolkit";
import type { Rect } from "./layout";

export type HelmAim = "Tracking" | "In arc" | "Out of arc";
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
  grid?: { generationW: number; demandW: number; brownout: boolean };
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
  integrity?: { hp: number; maxHp: number; damaged: number; count: number };
  flight: string;
  cruiseAvailable: boolean;
  cruiseActive: boolean;
  cruiseSpeed?: number;
  transitSpeed?: number;
  afterburner?: { active: boolean; locked: boolean; heat: number };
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

type StatusMeter = {
  label: string;
  icon: HudIcon;
  value: string;
  color: string;
  fraction?: number;
  summary?: string;
};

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

function suitMeters(state: HudStatus): StatusMeter[] {
  const readings = evaMeters(state.eva?.reserves, state.health);
  return (state.eva ? readings : readings.slice(0, 1)).map(
    ({ label, icon, color, current, max, unit }) => {
      const fraction = ratio(current, max);
      const value =
        current === undefined || fraction === undefined
          ? "—"
          : unit
            ? (current > 0 && current < 0.1 ? "<0.1" : current.toFixed(1)) +
              " " +
              unit
            : current + " / " + max;
      return { label, icon, color, value, fraction };
    },
  );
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
      ? "#ff526c"
      : integrity?.damaged
        ? palette.gold
        : "#56ff99";
  if (!shields?.length && !grid && !propellant)
    return [
      {
        label: "Integrity",
        icon: "ship",
        color: hullTone,
        fraction: hull,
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
      icon: "ship",
      color: hullTone,
      fraction: hull,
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
      fraction,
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
            : "#23d4ff",
    });
  }
  if (grid) {
    // A power bar is load relative to available generation. Preserve the
    // actual demand in the text when the meter saturates during a brownout.
    const known =
      Number.isFinite(grid.demandW) && Number.isFinite(grid.generationW);
    rows.push({
      label: "Grid",
      icon: "bolt",
      fraction:
        known && grid.generationW === 0
          ? 0
          : ratio(grid.demandW, grid.generationW),
      summary: !known
        ? undefined
        : grid.generationW > 0
          ? Math.round((grid.demandW * 100) / grid.generationW) + "%"
          : "Offline",
      color: grid.brownout ? "#ff526c" : "#ffdd48",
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
      icon: "flame",
      fraction,
      summary:
        fraction === undefined ? undefined : Math.round(fraction * 100) + "%",
      value:
        fraction === undefined
          ? "—"
          : propellant.remainingL.toFixed(1) +
            " / " +
            propellant.capacityL +
            " L",
      color: fraction !== undefined && fraction < 0.15 ? "#ff526c" : "#c780ff",
    });
  }
  return rows;
}

function drawMeter(
  ui: CanvasUI,
  r: Rect,
  meter: StatusMeter,
  labelChars: number,
  compact = false,
) {
  const { label, icon, color, fraction } = meter;
  const value = compact ? (meter.summary ?? meter.value) : meter.value;
  const inline = compact || r.h < 32;
  const font = inline
    ? Math.min(15, Math.floor(r.h) - 1)
    : r.w < 270 || r.h < 37
      ? 16
      : 18;
  const glyph = font + 1;
  const gap = inline ? 4 : 6;
  const labelWidth = Math.ceil(font * labelChars * 0.47) + 5;
  const start = r.x + glyph + gap;
  const end = r.x + r.w;
  const side =
    inline && fraction !== undefined
      ? Math.max(34, r.w - glyph - labelWidth - 3 * gap - (compact ? 42 : 107))
      : 0;
  drawHudIcon(ui, { x: r.x, y: r.y, w: glyph, h: glyph }, icon, {
    color,
    glow: true,
  });
  outlinedText(ui, label, start, r.y, font, palette.text, labelWidth);
  outlinedText(
    ui,
    value,
    end,
    r.y,
    font,
    palette.text,
    end - start - labelWidth - side - 2 * gap,
    "right",
  );
  if (fraction !== undefined)
    drawSegments(
      ui,
      inline
        ? { x: start + labelWidth + gap, y: r.y + 2, w: side, h: font - 4 }
        : {
            x: r.x,
            y: r.y + font + 3,
            w: r.w,
            h: Math.min(14, r.h - font - 7),
          },
      fraction,
      color,
    );
}

/** Keep the vessel and the suit's relative velocity distinct. The status
 * floats above the world and must remain readable over illuminated hulls. */
export function drawHudStatus(ui: CanvasUI, r: Rect, state: HudStatus) {
  const { ship, eva, speed, heading, openLocker } = state;
  const rows = ship ? shipMeters(ship, state.mass) : suitMeters(state);
  const tight = r.h < 190;
  const tiny = r.h < 132;
  const compact = !!ship && !ui.passiveHover(r);
  const showTitle = !(
    compact &&
    ship?.flight === "Core powered" &&
    state.mode === "Helm"
  );
  const topH = !showTitle ? 0 : tiny ? 18 : ship ? 21 : tight ? 23 : 29;
  const motionH = ship
    ? tiny
      ? 18
      : 26
    : eva
      ? tight
        ? 20
        : 28
      : tiny
        ? 18
        : tight
          ? 40
          : 55;
  const lockerH = openLocker ? 43 : 0;
  const rowH = Math.min(
    compact ? 21 : 46,
    (r.h - topH - motionH - lockerH) / rows.length,
  );
  const y = r.y + r.h - lockerH - topH - motionH - rowH * rows.length;
  const flight =
    ship?.flight === "Flight telemetry unavailable"
      ? "No flight data"
      : ship?.flight;
  if (showTitle) {
    const modeW = state.mode.length * 9 + 8;
    outlinedText(
      ui,
      flight ?? state.name,
      r.x,
      y,
      tiny ? 15 : tight ? 18 : 22,
      ship && ship.flight !== "Core powered" ? palette.gold : palette.text,
      r.w - modeW,
    );
    outlinedText(
      ui,
      state.mode,
      r.x + r.w,
      y + (tiny ? 1 : 3),
      tiny ? 13 : tight ? 15 : 17,
      palette.blue,
      modeW,
      "right",
    );
  }
  const top = y + topH;
  if (eva)
    outlinedText(
      ui,
      eva.label.replace(/^EVA · /, ""),
      r.x,
      top,
      tight ? 15 : 18,
      palette.blue,
      r.w,
    );
  else {
    const reading =
      speed !== undefined && Number.isFinite(speed) ? speed.toFixed(1) : "—";
    const facing =
      heading !== undefined && Number.isFinite(heading)
        ? (((Math.round(heading) % 360) + 360) % 360) + "°"
        : "—";
    const split = r.w * 0.58;
    const velocity =
      ship?.transitSpeed !== undefined
        ? transitReading(ship.transitSpeed)
        : (tiny || ship) && reading !== "—"
          ? reading + " m/s"
          : reading;
    const size = tiny ? 14 : tight ? 21 : 29;
    outlinedText(ui, velocity, r.x, top, size, palette.text, split - 6);
    if (ship) {
      outlinedText(
        ui,
        "Heading",
        r.x + split,
        top + (tiny ? 0 : 4),
        14,
        palette.blue,
        r.w - split - 46,
      );
      outlinedText(ui, facing, r.x + r.w, top, size, palette.text, 46, "right");
    } else
      outlinedText(
        ui,
        facing,
        r.x + split,
        top,
        size,
        palette.text,
        r.w - split,
      );
    if (!ship && !tiny) {
      const labelSize = tight || r.w < 255 ? 14 : 16;
      outlinedText(
        ui,
        "Ship speed (m/s)",
        r.x,
        top + size + 1,
        labelSize,
        palette.blue,
        split - 5,
      );
      outlinedText(
        ui,
        "Heading",
        r.x + split,
        top + size + 1,
        labelSize,
        palette.blue,
        r.w - split,
      );
    }
  }
  const labelChars = Math.max(...rows.map((row) => row.label.length));
  rows.forEach((row, i) =>
    drawMeter(
      ui,
      { x: r.x, y: Math.round(top + motionH + i * rowH), w: r.w, h: rowH },
      row,
      labelChars,
      compact,
    ),
  );
  if (openLocker) drawEvaLockerHint(ui, r, openLocker);
}

type ShipActions = FireActions & {
  aim?: HelmAim;
  selectShipWeapon?: (group: ShipWeaponGroup) => void;
  defense?: () => void;
  cruise?: () => void;
  supercruise?: () => void;
  systems?: () => void;
  factions?: () => void;
  navigation?: () => void;
  map?: () => void;
  autopilot?: () => void;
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
  icon: HudIcon;
  active?: boolean;
  note?: string;
  action?: () => void;
};

/** Keep flight commands by the ship identity, clear of the Menu button.
 * The weapons stay on the screen centreline independent of the status HUD. */
export function shipActionRects(width: number, height: number) {
  return {
    navigation: { x: 12, y: 12, w: Math.min(430, width - 91), h: 104 },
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
  ui.panel(r, true);
  drawHudIcon(ui, { x: r.x + 10, y: r.y + 8, w: 24, h: 24 }, "ship", {
    color: palette.blue,
    glow: true,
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
            : state.transitSpeed < 200000
              ? "Spooling · "
              : "Transit · ") + transitReading(state.transitSpeed)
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
  const statusWidth = compact ? 82 : 158;
  ui.text(
    name,
    r.x + 41,
    r.y + 9,
    compact ? 17 : 18,
    palette.text,
    r.w - statusWidth - 54,
    false,
    !compact && name.length <= 12 ? "title" : "label",
  );
  ui.ctx.save();
  ui.ctx.textAlign = "right";
  ui.text(
    cruise,
    r.x + r.w - 11,
    r.y + 12,
    compact ? 12 : 15,
    burner?.locked && state.transitSpeed === undefined
      ? palette.red
      : burner?.active
        ? palette.gold
        : cruiseActive
          ? palette.green
          : palette.muted,
    statusWidth,
  );
  ui.ctx.restore();
  const slots: Slot[] = [
    {
      id: "ship-cruise",
      key: "X",
      label: "Cruise",
      icon: "dash",
      active: cruiseActive,
      action: state.cruiseAvailable ? actions.cruise : undefined,
    },
    {
      id: "ship-supercruise",
      key: "J",
      label: state.transitSpeed === undefined ? "Transit" : "Drop",
      icon: "dash",
      note: "Supercruise · A/D trim · J to drop",
      active: state.transitSpeed !== undefined,
      action:
        state.cruiseAvailable || state.transitSpeed !== undefined
          ? actions.supercruise
          : undefined,
    },
    {
      id: "ship-autopilot",
      key: "P",
      label: "Pilot",
      icon: "ship",
      active: actions.pilotActive,
      note: "Autopilot to waypoint",
      action: actions.autopilot,
    },
    {
      id: "ship-map",
      key: "M",
      label: "Map",
      icon: "grid",
      action: actions.map,
    },
    {
      id: "ship-navigation",
      key: "N",
      label: "Nav",
      icon: "heading",
      active: actions.navigationOpen,
      action: actions.navigation,
    },
    {
      id: "ship-systems",
      key: "Y",
      label: "Systems",
      icon: "gear",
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
  drawSlots(ui, r, slots);
}

export function drawShipActions(
  ui: CanvasUI,
  r: Rect,
  state: ShipHudState,
  actions: ShipActions,
) {
  const { weapons, defense, fire } = state;
  const bank = fire?.active ?? weapons?.[weapons.selected];
  const bankName = fire
    ? fire.number
      ? "Group " + fire.number
      : "No group selected"
    : weapons?.selected === "guns"
      ? "Guns"
      : "Missiles";
  const aim = bank?.count && !bank.blocked ? actions.aim : undefined;
  let bankLabel = "Weapons";
  if (fire?.number === 0) bankLabel = bankName;
  else if (bank) {
    if (!bank.count) bankLabel = "No " + bankName.toLowerCase();
    else if (aim) {
      const count = r.w >= 450 ? " ×" + bank.count : "";
      bankLabel = r.w < 350 ? aim : bankName + count + " · " + aim;
    } else {
      const supply = bank.count + (bank.count === 1 ? " mount" : " mounts");
      bankLabel = bankName + " · " + (bank.blocked || supply);
    }
  }
  const aimColor =
    aim === "Out of arc"
      ? palette.red
      : aim === "In arc"
        ? palette.green
        : aim === "Tracking" || (bank?.count && bank.blocked)
          ? palette.gold
          : palette.blue;
  ui.panel(r, true);
  const status = defense?.enabled ? defense.status : "";
  const statusWidth = status ? Math.min(145, r.w * 0.35) : 0;
  ui.text(bankLabel, r.x + 10, r.y + 6, 14, aimColor, r.w - statusWidth - 24);
  if (status) {
    ui.ctx.save();
    ui.ctx.textAlign = "right";
    ui.text(status, r.x + r.w - 10, r.y + 6, 14, palette.blue, statusWidth);
    ui.ctx.restore();
  }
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
  ];
  drawSlots(ui, r, slots);
}

function drawSlots(ui: CanvasUI, r: Rect, slots: Slot[]) {
  const tight = r.w < 380;
  const pad = r.w < 245 ? 2 : tight ? 5 : 8,
    gap = r.w < 245 ? 1 : tight ? 2 : 5;
  const size = (r.w - 2 * pad - (slots.length - 1) * gap) / slots.length;
  for (const [i, slot] of slots.entries()) {
    const box = {
      x: r.x + pad + i * (size + gap),
      y: r.y + r.h - 63,
      w: size,
      h: 57,
    };
    const disabled = !slot.action;
    drawActionWell(ui, box, slot.id, {
      disabled,
      occupied: !!slot.active,
      selected: !!slot.active,
    });
    const centered = size < 48;
    if (slot.key) drawActionKey(ui, box, slot.key, disabled, centered);
    const caption = !centered;
    const glyph = Math.min(size - 5, centered ? 24 : 26);
    const cx = box.x + size / 2;
    const cy = box.y + (centered ? 35 : 21);
    const tone = disabled ? "#6788a9" : slot.active ? "#c4f9ff" : "#53d9ff";
    drawHudIcon(
      ui,
      {
        x: cx - glyph / 2 + (centered ? 0 : 4),
        y: cy - glyph / 2,
        w: glyph,
        h: glyph,
      },
      slot.icon,
      { color: tone, glow: !disabled && (slot.active || ui.hover === slot.id) },
    );
    if (caption) {
      ui.ctx.save();
      ui.ctx.textAlign = "center";
      ui.text(
        slot.label,
        cx,
        box.y + 37,
        size < 56 ? 11 : 13,
        disabled ? palette.muted : slot.active ? palette.blue : palette.text,
        size - 4,
      );
      ui.ctx.restore();
    }
    ui.hits.push({
      id: slot.id,
      rect: box,
      label: [slot.key, slot.label, slot.active ? "active" : "", slot.note]
        .filter(Boolean)
        .join(" · "),
      disabled,
      action: () => {
        if (slot.action) helmAction(ui, slot.action);
      },
    });
  }
}
