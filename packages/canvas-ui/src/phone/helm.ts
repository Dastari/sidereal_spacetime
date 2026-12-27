import { pingReading } from "../ship-hud";
import { cardActions, drawPhoneTarget, targetCard } from "../target-card";
import { warnings } from "./access";
import { shipSpeed } from "../helm-strip";
import type { GameUIState } from "../index";
import { drawButton } from "../kit/display/button";
import { drawText, nameText } from "../kit/display/text";
import { drawPlate } from "../kit/display/hud";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import { thumbButton } from "../kit/phone/thumb";
import { palette, type CanvasUI } from "../toolkit";
import {
  dockingChip,
  dockingWords,
  primary,
  type DockingPanelActions,
  type DockingPanelState,
} from "../docking-panel";
import {
  instruments,
  pads,
  press,
  rect,
  speedRect,
  trigger,
  type Play,
} from "./play";
type Command = [string, string, () => void, boolean?];
export function berthOrders(
  s: DockingPanelState,
  a: DockingPanelActions,
): Command[] {
  const orders: Command[] = [],
    main = primary(s);
  if (main) {
    const run = () => {
      if (main.gate) a.useGate(main.gate);
      else if (main.id === "dock-leave") a.leaveBerth();
      else if (main.id === "dock-cancel") a.cancelBerth();
      else if (main.id === "dock-by-hand") a.dockByItself(false);
      else a.requestBerth("");
    };
    orders.push([main.id, main.text, run, s.pending]);
    if (main.id === "dock-ask" || s.phase === "hold")
      for (const b of s.free)
        orders.push([
          "berth-" + b.id,
          b.id + " · " + b.place,
          () => a.requestBerth(b.id),
          s.pending,
        ]);
  }
  if (s.control && s.phase === "assigned" && !s.flies)
    orders.unshift([
      "self",
      "Auto dock",
      () => a.dockByItself(true),
      s.pending,
    ]);
  if (s.control && s.phase === "docked")
    orders.push(["out", "Auto undock", () => a.undockByItself(), s.pending]);
  if (s.cargo) {
    if (s.cargo.aboard)
      orders.push(["unload", "Unload", () => a.moveCargo(false), s.pending]);
    if (s.cargo.stored)
      orders.push(["load", "Load", () => a.moveCargo(true), s.pending]);
    if (s.cargo.waiting + s.cargo.flying)
      orders.push(["stop", "Cargo queue", () => a.stopCargo(), s.pending]);
  }
  if (s.gate?.guns !== undefined && a.keepGuns)
    orders.push([
      "guns",
      "Keep guns " + (s.gate.guns ? "off" : "on"),
      () => a.keepGuns?.(!s.gate?.guns),
      s.pending,
    ]);
  return orders;
}
const data = (ui: CanvasUI) =>
  local(ui, "phone-helm", () => ({
    open: "",
    scroll: scrollState(),
  }));
export function canShoot(s: GameUIState) {
  const ship = s.shipHud;
  return s.seated
    ? !s.interior &&
        !!(ship?.fire
          ? ship.fire.active.count
          : ship?.weapons?.[ship.weapons.selected].count)
    : !!s.combat?.enabled;
}
export function helm(p: Play) {
  const { ui, controls, actions: m, state: s, tip } = p,
    ship = s.shipHud!,
    sh = ship.shields ?? [],
    fuel = ship.propellant,
    hull = ship.integrity;
  const shMax = sh.reduce((n, t) => n + t.capacityHp, 0),
    remaining = sh.reduce((n, t) => n + (t.powered ? t.chargeHp : 0), 0);
  const percent = (v: number) =>
    Number.isFinite(v) ? Math.round(v * 100) + "%" : "–";
  const shields = remaining / shMax,
    hp = hull ? hull.hp / hull.maxHp : NaN,
    gas = fuel ? fuel.remainingL / fuel.capacityL : NaN;
  const a = instruments(p, [
    ["shield", percent(shields), shields || 0, palette.blue],
    ["hull", percent(hp), hp || 0, palette.green],
    ["fuel", percent(gas), gas || 0, palette.gold],
  ]);
  const { leftHanded, touchSize } = controls.bindings.settings,
    { fire, reflect, corner } = pads(a, leftHanded, touchSize),
    b = a.y + a.h,
    right = a.x + a.w,
    tall = a.h > a.w;
  const nav = data(ui),
    open = (key = "") => {
      nav.open = key;
      nav.scroll.offset = 0;
      ui.invalidate();
    };
  const selected = m.target?.read(),
    hint = m.target?.hint?.(),
    berth = selected?.docking ?? m.docking?.read(),
    dock = selected?.docking ? m.target?.docking : m.docking;
  const held = berth?.phase === "docked";
  const speed = speedRect(a);
  if (speed.w >= 118) {
    drawPlate(ui, speed, { passive: true });
    drawText(
      ui,
      (s.heading === undefined ? "" : Math.round(s.heading) + "°    ") +
        shipSpeed(s.speed ?? 0),
      speed.x + speed.w / 2,
      speed.y + 12,
      {
        size: 16,
        align: "center",
        width: speed.w - 8,
        color: ship.cruiseActive ? palette.green : palette.text,
      },
    );
  }
  const leave =
    tip?.leave ??
    tip?.rows.find((r) => /leave|exit|stand/i.test(r.id + " " + r.label));
  if (nav.open === "leave" && !leave?.allowed) open();
  if (leave?.allowed)
    thumbButton(
      ui,
      "phone-leave",
      "Leave",
      "seat",
      rect(right - (tall ? 72 : 186), a.y + (tall ? 88 : 0), 72, 52),
      () => open(nav.open === "leave" ? "" : "leave"),
      { selected: nav.open === "leave" },
    );
  const bank = ship.fire,
    missile = bank?.missile;
  const label = bank
    ? "Group " + bank.number
    : ship.weapons?.selected === "guns"
      ? "Guns"
      : "Missiles";
  const status = ship.incomingMissiles
    ? "Incoming ×" + ship.incomingMissiles
    : ship.grid?.brownout
      ? "Brownout"
      : (s.autopilot ?? bank?.active.blocked);
  warnings(
    ui,
    s,
    m,
    tall
      ? rect(a.x, a.y + 154, a.w, 112)
      : rect(a.x + 102, a.y + 58, a.w - 112, 90),
    status,
  );
  if (!held && !s.interior && m.cruise && ship.cruiseAvailable)
    thumbButton(
      ui,
      "phone-cruise",
      "Cruise",
      "gauge",
      reflect(rect(a.x, b - 194, 76, 54)),
      m.cruise,
      { selected: ship.cruiseActive },
    );
  thumbButton(
    ui,
    "phone-more",
    "More",
    "more",
    reflect(rect(a.x + 84, b - 194, 62, 54)),
    () => open(nav.open === "more" ? "" : "more"),
    { selected: nav.open === "more" },
  );
  if (!held && !s.interior && ship.afterburner)
    thumbButton(
      ui,
      "phone-boost",
      "Boost",
      "thruster",
      corner(150, 70, 60, 56),
      () => press(controls, "afterburner"),
      { pressed: ship.afterburner.active },
    );
  if (!held && canShoot(s)) trigger(p, fire);
  if (!held && !s.interior && (bank || ship.weapons))
    thumbButton(
      ui,
      "phone-group",
      label,
      "guns",
      corner(88, 159, 88, 54),
      () => open(nav.open === "group" ? "" : "group"),
      { selected: nav.open === "group" },
    );
  const orders: Command[] = [];
  const mine = tip?.rows.filter((r) => /^(mine-|carve)/.test(r.id)) ?? [];
  const info =
    berth?.error ||
    berth?.refusal ||
    berth?.approach?.text ||
    berth?.gate?.text ||
    (berth && dockingWords(berth)) ||
    selected?.error ||
    selected?.note ||
    tip?.note ||
    s.contextNotice?.lines[0];
  const subject =
    berth?.station ??
    (selected ? s.objectDetails?.name : undefined) ??
    (mine.length ? tip?.name : undefined) ??
    hint?.text ??
    "Targets";
  const chip = berth ? dockingChip(berth)?.text : selected?.chip?.text;
  // Re-read the offered action every frame. A second, distinct tap confirms
  // the exit even when a slow scene takes several seconds to repaint.
  if (nav.open === "leave" && leave?.allowed) {
    orders.push(
      ["stay", "Stay", () => open()],
      ["leave", leave.label, () => m.objectAction?.(leave.id)],
    );
  } else if (nav.open === "group") {
    for (const g of bank?.groups ?? [])
      if (g.guns + g.missiles)
        orders.push([
          "group-" + g.number,
          "Group " + g.number + " · " + (g.guns + g.missiles),
          () => m.selectGroup?.(g.number),
        ]);
    if (!bank)
      for (const k of ["guns", "missiles"] as const)
        if (ship.weapons?.[k].count)
          orders.push([
            k,
            k === "guns" ? "Guns" : "Missiles",
            () => m.selectShipWeapon?.(k),
          ]);
    if (missile) {
      if (missile.variant !== "standard")
        orders.push(["lock", "Lock", () => press(controls, "lock")]);
      for (const k of ["standard", "breaker", "seeker"] as const)
        orders.push([k, nameText(k), () => m.payload?.(k)]);
      if (missile.warhead)
        for (const k of ["he", "emp", "cluster"] as const)
          orders.push([k, k.toUpperCase(), () => m.warhead?.(k)]);
    }
  } else if (nav.open === "more") {
    orders.push([
      "view",
      s.interior ? "Outside" : "Deck",
      () => press(controls, "view"),
    ]);
    if (m.supercruise && !held)
      orders.push(["super", "Supercruise", m.supercruise]);
    if (ship.defense && m.defense)
      orders.push([
        "defense",
        ship.defense.enabled ? "Defense off" : "Defense on",
        m.defense,
      ]);
    if (ship.ping && m.ping) {
      const { disabled, note } = pingReading(ship.ping);
      orders.push(["ping", disabled ? note : "Sensor ping", m.ping, disabled]);
    }
    if (ship.dark && m.dark) orders.push(["dark", "Run dark", m.dark]);
    for (const k of ["front", "spot"] as const)
      if (ship.lamps?.[k] !== undefined)
        orders.push([
          k,
          k === "front" ? "Front lights" : "Spotlight",
          () => m.lamps?.(k),
        ]);
    if (s.sharedEntry && !s.sharedEntry.admitted && m.sharedEntry)
      orders.push([
        "join",
        s.sharedEntry.reviewRequired ? "Review" : "Join system",
        s.sharedEntry.reviewRequired
          ? m.sharedEntry.review
          : m.sharedEntry.join,
        !s.sharedEntry.canJoin || s.sharedEntry.pending,
      ]);
  } else {
    if (berth && dock) orders.push(...berthOrders(berth, dock));
    for (const row of mine)
      orders.push([
        row.id,
        row.label,
        () => m.objectAction?.(row.id),
        !row.allowed,
      ]);
    for (const row of selected?.rows ?? [])
      orders.push([
        row.id,
        row.label,
        () => m.target?.choose(row.id),
        !row.allowed,
      ]);
    if (hint && !selected)
      orders.push([
        "hint",
        hint.id.startsWith("space:station:")
          ? "Select station"
          : hint.id.startsWith("space:gate:")
            ? "Select gate"
            : hint.text,
        () => m.target?.select(hint.id),
      ]);
    if (m.target?.step)
      orders.push(
        ["next", "Next target", () => m.target?.step?.(1)],
        ["prev", "Previous", () => m.target?.step?.(-1)],
      );
    if (selected)
      orders.push(["clear", "Clear", () => m.objectDetails?.close()]);
  }
  const width = Math.min(360, tall ? a.w : a.w - 310),
    x = a.x + (a.w - width) / 2,
    onTarget =
      !!selected &&
      !!s.objectDetails?.target &&
      (!nav.open || nav.open === "target"),
    stripH = onTarget ? 58 : 50,
    y = b - (tall ? 208 : 4) - stripH;
  const title =
    nav.open === "leave"
      ? "Leave seat?"
      : nav.open === "group"
        ? "Weapons"
        : nav.open === "more"
          ? "Ship controls"
          : nameText(subject) + (chip ? " · " + chip : "");
  if (onTarget)
    drawPhoneTarget(
      ui,
      rect(x, y, width, stripH),
      targetCard(
        s.objectDetails!,
        selected,
        cardActions(selected, (id) => m.target?.choose(id), m.target!.docking),
      ),
      m.target!.readings(),
      { on: !!nav.open, toggle: () => open(nav.open ? "" : "target") },
    );
  else
    drawButton(
      ui,
      "phone-strip",
      title,
      rect(x, y, width, stripH),
      () => open(nav.open ? "" : "target"),
      { icon: nav.open ? "chevron-down" : "chevron-up", fontSize: 17 },
    );
  if (!nav.open) return;
  const detail =
    nav.open === "target"
      ? [
          info,
          m.target
            ?.readings()
            .map((r) => r.label + " " + r.value)
            .join("  "),
        ].filter(Boolean)
      : [];
  const height = Math.min(
    y - a.y - 64,
    Math.ceil(orders.length / 2) * 56 + detail.length * 21 + 12,
  );
  const body = rect(x, y - height - 8, width, height);
  drawPlate(ui, body, { opacity: 0.98 });
  scrollView(
    ui,
    "phone-orders",
    rect(body.x + 6, body.y + 6, body.w - 12, body.h - 12),
    nav.scroll,
    (r) => {
      detail.forEach((v, i) =>
        drawText(ui, v!, r.x + 4, r.y + i * 21, {
          size: 15,
          width: r.w - 8,
          color: palette.gold,
        }),
      );
      const w = (r.w - 8) / 2;
      orders.forEach(([id, text, act, disabled], i) =>
        drawButton(
          ui,
          "order-" + id,
          text,
          rect(
            r.x + (i % 2) * (w + 8),
            r.y + detail.length * 21 + Math.floor(i / 2) * 56,
            w,
            48,
          ),
          () => {
            open();
            act();
          },
          { disabled: disabled || s.pending, fontSize: 15 },
        ),
      );
      return detail.length * 21 + Math.ceil(orders.length / 2) * 56;
    },
  );
}
