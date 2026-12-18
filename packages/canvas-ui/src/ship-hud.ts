import type { FireActions, FireControl } from "./fire-control";
import type { ShipRearm } from "./ship-rearm";
import { drawGauge, drawReadout, drawResourceMeter } from "./glass-controls";
import {
  drawEvaLockerHint,
  drawEvaReserves,
  evaMeters,
  type EvaReserves,
} from "./eva-reserves";
import type { LiveHealth } from "./character-sheet";
import { drawActionKey, drawActionWell } from "./action-bar";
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
  const { integrity, shields, propellant, grid } = state;
  if (shields?.length || propellant || grid) {
    const rows = [shields?.length, propellant, grid].filter(Boolean).length;
    const rail = { x: r.x, y: r.y, w: r.w, h: Math.floor(r.h / (rows + 1)) };
    const read = (
      label: string,
      value: string,
      tone: string = palette.text,
    ) => {
      drawReadout(ui, rail, label, value, tone);
      rail.y += rail.h;
    };
    read(
      "Hull",
      integrity?.maxHp
        ? Math.round((100 * integrity.hp) / integrity.maxHp) +
            "% · " +
            (mass !== undefined
              ? (mass / 1000).toFixed(1) + " t"
              : integrity.hp + " HP")
        : "—",
      integrity?.damaged ? palette.gold : palette.text,
    );
    if (shields?.length) {
      const weakest = shields.reduce((a, b) =>
        a.chargeHp / a.capacityHp <= b.chargeHp / b.capacityHp ? a : b,
      );
      const fraction = weakest.chargeHp / weakest.capacityHp;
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
      read(
        "Shields",
        weakest.powered
          ? (fraction < 1 ? face + " · " : "") +
              Math.round(100 * fraction) +
              "%"
          : "Offline",
        !weakest.powered || fraction < 0.3
          ? palette.red
          : fraction < 0.6
            ? palette.gold
            : palette.blue,
      );
    }
    if (grid)
      read(
        "Grid",
        Math.round(grid.demandW / 1000) +
          " / " +
          Math.round(grid.generationW / 1000) +
          " kW",
        grid.brownout ? palette.gold : palette.text,
      );
    if (propellant)
      read(
        "Fuel",
        propellant.remainingL.toFixed(1) + " / " + propellant.capacityL + " L",
        propellant.remainingL < propellant.capacityL * 0.15
          ? palette.gold
          : palette.text,
      );
    return;
  }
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

type ShipActions = FireActions & {
  aim?: HelmAim;
  selectShipWeapon?: (group: ShipWeaponGroup) => void;
  defense?: () => void;
  cruise?: () => void;
  systems?: () => void;
  factions?: () => void;
  navigation: () => void;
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

export function drawShipActions(
  ui: CanvasUI,
  r: Rect,
  state: ShipHudState,
  actions: ShipActions,
) {
  const { weapons, defense, cruiseActive } = state;
  const fire = state.fire;
  const bank = fire
    ? { ...fire.active, shotsLeft: undefined }
    : weapons?.[weapons.selected];
  const tight = r.w < 515;
  const packed = fire && actions.factions;
  const pad = tight ? 5 : packed ? 6 : 9,
    gap = tight ? 2 : packed ? 3 : 5,
    split = tight ? 6 : 10;
  const weaponCount = fire ? 7 : 3;
  const slotsCount = weaponCount + (actions.factions ? 6 : 5);
  const size = (r.w - 4 * pad - (slotsCount - 2) * gap - split) / slotsCount;
  const width = weaponCount * size + (weaponCount - 1) * gap + 2 * pad;
  const weaponsRect = { ...r, w: width };
  const flightRect = { ...r, x: r.x + width + split, w: r.w - width - split };
  const bankName = fire
    ? "Group " + fire.number
    : weapons?.selected === "guns"
      ? "Guns"
      : "Missiles";
  const aim = bank?.count && !bank.blocked ? actions.aim : undefined;
  let bankLabel = "Weapons";
  if (bank) {
    if (!bank.count) bankLabel = "No " + bankName.toLowerCase();
    else if (aim) {
      const count = r.w >= 450 ? " ×" + bank.count : "";
      bankLabel = r.w < 350 ? aim : bankName + count + " · " + aim;
    } else {
      const supply =
        bank.shotsLeft !== undefined && bank.shotsLeft >= 0
          ? bank.shotsLeft + " shots"
          : bank.count + " " + (bank.count === 1 ? "mount" : "mounts");
      bankLabel = bankName + " · " + (bank.blocked || supply);
    }
  }
  const feedback = defense
    ? [
        defense.enabled ? defense.status : undefined,
        // A defense report describes its last shot, possibly from another bank.
        !weapons && defense.shotsLeft >= 0 && defense.shotsLeft + " shots",
        defense.lastDamage > 0 &&
          defense.lastDamage + (r.w < 350 ? " dmg" : " damage"),
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const flightLabel = cruiseActive
    ? "Cruise " + (state.cruiseSpeed?.toFixed(1) ?? "—") + " m/s · X cancels"
    : actions.pilotActive
      ? "Autopilot · P cancels"
      : feedback ||
        (bank?.count && !bank.blocked
          ? tight
            ? "Aim · LMB / Space fire"
            : "Cursor aim · LMB / Space fire"
          : "Flight controls");
  ui.panel(weaponsRect, true);
  ui.panel(flightRect, true);
  const header = (box: Rect, label: string, color: string) =>
    ui.text(
      label,
      box.x + pad + 1,
      box.y + 6,
      tight ? 12 : 14,
      color,
      box.w - 2 * pad - 2,
    );
  const aimColor =
    aim === "Out of arc"
      ? palette.red
      : aim === "In arc"
        ? palette.green
        : aim === "Tracking" || bank?.blocked
          ? palette.gold
          : palette.blue;
  header(weaponsRect, bankLabel, aimColor);
  header(flightRect, flightLabel, palette.blue);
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
    {
      id: "ship-cruise",
      key: "X",
      label: "Cruise",
      icon: "dash",
      active: cruiseActive,
      action: state.cruiseAvailable ? actions.cruise : undefined,
    },
    {
      id: "ship-autopilot",
      key: "P",
      label: size >= 60 ? "Autopilot" : "Pilot",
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
      label: size >= 76 ? "Navigation" : "Nav",
      icon: "heading",
      active: actions.navigationOpen,
      action: actions.navigation,
    },
    {
      id: "ship-systems",
      label: "Systems",
      icon: "gear",
      action: actions.systems,
    },
  ];
  if (actions.factions)
    slots.push({
      id: "ship-factions",
      key: "F",
      label: "Factions",
      icon: "flag",
      action: actions.factions,
    });
  for (const [i, slot] of slots.entries()) {
    const panel = i < weaponCount ? weaponsRect : flightRect;
    const box = {
      x: panel.x + pad + (i < weaponCount ? i : i - weaponCount) * (size + gap),
      y: r.y + 24,
      w: size,
      h: r.h - 30,
    };
    const disabled = !slot.action;
    drawActionWell(ui, box, slot.id, {
      disabled,
      occupied: !!slot.active,
      selected: !!slot.active,
    });
    const centered = size < 49;
    if (slot.key) drawActionKey(ui, box, slot.key, disabled, centered);
    const caption = !centered;
    const glyph = Math.min(size - 5, centered ? 24 : 28);
    const cx = box.x + size / 2;
    const cy = box.y + (centered ? 35 : 21);
    const tone = disabled ? "#6280a0" : slot.active ? palette.blue : "#9bceef";
    drawHudIcon(
      ui,
      { x: cx - glyph / 2, y: cy - glyph / 2, w: glyph, h: glyph },
      slot.icon,
      { color: tone, glow: slot.active },
    );
    if (caption) {
      ui.ctx.save();
      ui.ctx.textAlign = "center";
      ui.text(
        slot.label,
        cx,
        box.y + 37,
        size < 65 ? 11 : 12,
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
