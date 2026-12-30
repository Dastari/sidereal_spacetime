import { uiTheme } from "@sidereal/ui/theme";
import {
  capacitorMeter,
  darkTimer,
  powerMeter,
  incomingAlarm,
  pingReading,
} from "../ship-hud";
import { formatReadyIn } from "../kit/display/ring-timer";
import { shieldFaces } from "../ship-ring";
import { cardActions, drawPhoneTarget, targetCard } from "../target-card";
import { warnings } from "./access";
import { shipSpeed, stopDistanceText } from "../helm-strip";
import type { GameUIState } from "../index";
import { drawButton } from "../kit/display/button";
import { drawText, nameText, textWidth } from "../kit/display/text";
import { drawAlarm, drawPlate, drawShade } from "../kit/display/hud";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import { thumbButton, thumbWords } from "../kit/phone/thumb";
import { palette, type CanvasUI } from "../toolkit";
import type { Rect } from "../layout";
import { GOAL_LEAST } from "./goal";
import {
  dockingChip,
  dockingWords,
  primary,
  type DockingPanelActions,
  type DockingPanelState,
} from "../docking-panel";
import {
  instruments,
  ownPlace,
  pads,
  press,
  rect,
  SIGNS,
  speedRect,
  speedShown,
  STRIP_ROOM,
  stripOnTop,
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
    grid = ship.crewReadings && !ship.crewPower ? undefined : ship.grid,
    power = grid && powerMeter(grid),
    capacitors = capacitorMeter(grid?.capacitors),
    fuel = ship.propellant,
    hull = ship.integrity;
  const shMax = sh.reduce((n, t) => n + t.capacityHp, 0),
    remaining = sh.reduce((n, t) => n + (t.powered ? t.chargeHp : 0), 0);
  const percent = (v: number) =>
    Number.isFinite(v) ? Math.round(v * 100) + "%" : "–";
  const shields = remaining / shMax,
    hp = hull ? hull.hp / hull.maxHp : NaN,
    gas = fuel ? fuel.remainingL / fuel.capacityL : NaN;
  const a = instruments(
    p,
    {
      ...{ sign: "hull", part: Number.isFinite(hp) ? hp : undefined },
      text: Number.isFinite(hp) ? String(Math.round(hp * 100)) : "–",
      faces: shieldFaces(ship.shields),
    },
    [
      ...(shMax
        ? [{ icon: "shield", text: percent(shields), part: shields } as const]
        : []),
      ...[power, capacitors].flatMap((meter) =>
        meter
          ? [
              {
                icon: meter.icon,
                text: meter.summary,
                warning: meter === capacitors ? capacitors.warning : undefined,
                part: meter.fraction,
                color:
                  meter.color === uiTheme.colors.energy
                    ? palette.muted
                    : meter.color,
              },
            ]
          : [],
      ),
      { icon: "fuel", text: percent(gas), part: gas, pieces: true },
    ],
  );
  const { leftHanded, touchSize } = controls.bindings.settings,
    { fire, reflect, corner } = pads(a, leftHanded, touchSize),
    b = a.y + a.h,
    right = a.x + a.w,
    tall = a.h > a.w,
    onTop = stripOnTop(ui, a),
    own = ownPlace(ui);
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
  const speed = speedRect(a, onTop);
  if (speedShown(a, speed)) {
    // The speed is what one looks for, the course beside it is quiet.
    const braking = ship.brake;
    const words = braking
      ? braking.mode === "emergency"
        ? "EMERGENCY STOP"
        : "BRAKE"
      : shipSpeed(s.speed ?? 0);
    const course = braking
      ? braking.stopM !== undefined && Number.isFinite(braking.stopM)
        ? stopDistanceText(braking.stopM)
        : ""
      : s.heading === undefined || speed.w < 118
        ? ""
        : Math.round(s.heading) + "°";
    const size = braking && braking.mode === "emergency" ? 14 : 20,
      side = course ? textWidth(ui, course, 15) + 10 : 0,
      x = speed.x + (speed.w - textWidth(ui, words, size) - side) / 2;
    drawShade(ui, { ...speed, x, w: speed.w - 2 * (x - speed.x) }, 0.5);
    if (course)
      drawText(ui, course, x, speed.y + 13, {
        ...{ size: 15, color: palette.muted },
      });
    drawText(ui, words, x + side, speed.y + (size < 20 ? 13 : 10), {
      size,
      color:
        braking?.mode === "emergency"
          ? palette.red
          : braking
            ? palette.gold
            : ship.cruiseActive
              ? palette.green
              : palette.text,
    });
  }
  const leave =
    tip?.leave ??
    tip?.rows.find((r) => /leave|exit|stand/i.test(r.id + " " + r.label));
  if (nav.open === "leave" && !leave?.allowed) open();
  // The orders take the place of the thumbs while they are open: of all of them upright, of those at the
  // trigger sideways. The own ship stays in sight.
  const listing = !!nav.open;
  if (leave?.allowed)
    thumbButton(
      ui,
      "phone-leave",
      "Leave",
      "seat",
      rect(
        right - (tall ? 72 : SIGNS + 72),
        a.y + (onTop ? 124 : tall ? 58 : 0),
        72,
        52,
      ),
      // In a berth nothing can go wrong, so nobody is asked.
      () =>
        held
          ? m.objectAction?.(leave.id)
          : open(nav.open === "leave" ? "" : "leave"),
      { selected: nav.open === "leave" },
    );
  const bank = ship.fire,
    missile = bank?.missile,
    activeSlot = bank?.groups.find((g) => g.number === bank.number);
  const label = bank
    ? "Group " + bank.number
    : ship.weapons?.selected === "guns"
      ? "Guns"
      : "Missiles";
  const status = ship.grid?.brownout
      ? "Too little power"
      : (s.autopilot ?? bank?.active.blocked ?? activeSlot?.chargeStatus),
    alarm = !!incomingAlarm(ship) && !!p.alarm,
    news = tall
      ? onTop
        ? rect(a.x, a.y + 124, a.w - 80, own.y - a.y - 124)
        : rect(a.x, a.y + 118, a.w, Math.min(112, own.y - a.y - 118))
      : rect(a.x + 102, a.y + 58, a.w - 112, own.y - a.y - 58);
  // Before all that the game says. The rest stands under it.
  if (alarm) {
    if (tall) {
      // On the shortest upright phones the row over it has the speed and the seat.
      if (onTop) news.y = Math.min(news.y + 54, own.y - 34);
      // The other place: between the own ship and the strip or the thumbs.
      const under = b - (onTop ? 236 : 310);
      p.alarm!(
        { x: ui.width / 2, y: news.y },
        ...(under > own.y + own.h ? [{ x: ui.width / 2, y: under }] : []),
      );
    } else
      p.alarm!(
        // Beside the chat, clear of the middle.
        { ...{ x: a.x + 62, y: a.y + 60 }, from: "left" },
        { ...{ x: right, y: a.y + 62 }, from: "right" },
      );
    news.y += 42;
    news.h = own.y - news.y;
  }
  warnings(
    ui,
    s,
    p.say,
    news,
    {
      ...{ text: status, alarm },
      // Between the chat and the seat.
      ...(onTop ? { at: rect(a.x + 102, a.y + 142, a.w - 182, 20) } : {}),
    },
    onTop
      ? () => {
          // Under the chat.
          const y = a.y + (alarm ? 220 : 178),
            h = own.y - 4 - y;
          if (h >= GOAL_LEAST) p.goal?.(rect(a.x, y, a.w, h));
        }
      : p.goal,
  );
  const low = !listing || !tall,
    armed = !listing;
  if (low && !held && !s.interior && m.cruise && ship.cruiseAvailable)
    thumbButton(
      ui,
      "phone-cruise",
      "Cruise",
      "gauge",
      reflect(rect(a.x, b - 194, 76, 54)),
      m.cruise,
      { selected: ship.cruiseActive },
    );
  if (low)
    thumbButton(
      ui,
      "phone-more",
      "More",
      "more",
      reflect(rect(a.x + 84, b - 194, 62, 54)),
      () => open(nav.open === "more" ? "" : "more"),
      { selected: nav.open === "more" },
    );
  if (armed && !held && !s.interior && ship.afterburner)
    thumbButton(
      ui,
      "phone-boost",
      ship.afterburner.locked ? "Hot" : "Boost",
      "thruster",
      corner(150, 70, 60, 56),
      () => press(controls, "afterburner"),
      {
        pressed: ship.afterburner.active,
        disabled: ship.afterburner.locked,
        badge:
          ship.afterburner.locked || ship.afterburner.heat >= 0.75
            ? {
                text: Math.round(ship.afterburner.heat * 100) + "%",
                tone: ship.afterburner.locked ? "empty" : "low",
              }
            : undefined,
      },
    );
  if (armed && !held && !s.interior)
    thumbButton(
      ui,
      "phone-brake",
      "Brake",
      "stop",
      corner(156, 134, 60, 56),
      () => press(controls, "brake"),
      {
        pressed: controls.isHeld("brake") || !!ship.brake,
        danger: ship.brake?.mode === "emergency",
      },
    );
  if (armed && !held && canShoot(s)) trigger(p, fire, activeSlot?.timer);
  if (armed && !held && !s.interior && (bank || ship.weapons))
    thumbButton(
      ui,
      "phone-group",
      label,
      "guns",
      corner(88, 159, 88, 54),
      () => open(nav.open === "group" ? "" : "group"),
      {
        selected: nav.open === "group",
        badge: activeSlot?.badge,
        warning: activeSlot?.warning,
        timer: activeSlot?.timer,
      },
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
    tip?.note;
  const subject =
    berth?.station ??
    (selected ? s.objectDetails?.name : undefined) ??
    (mine.length ? tip?.name : undefined) ??
    "Targets";
  /** Right here and nothing chosen: one press takes it. */
  const offer = selected || berth || mine.length || nav.open ? undefined : hint;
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
      if (g.guns + g.missiles) {
        const readyS = g.timer ? (g.timer.readyAt - ui.now) / 1000 : 0;
        const summary = [
          g.chargeStatus,
          g.warning
            ? g.warning.tone === "low"
              ? "Power for " + g.warning.text.replace("/", " of ")
              : "Low energy"
            : "",
          g.badge?.text ?? String(g.guns + g.missiles),
          readyS > 0 ? formatReadyIn(readyS) : "",
        ]
          .filter(Boolean)
          .join(" · ");
        if (readyS > 0) ui.wake(250);
        orders.push([
          "group-" + g.number,
          "Group " + g.number + " · " + summary,
          () => m.selectGroup?.(g.number),
        ]);
      }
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
      const { disabled, note, timer } = pingReading(ship.ping, ui.now);
      if (timer && timer.readyAt > ui.now) ui.wake(250);
      orders.push(["ping", disabled ? note : "Sensor ping", m.ping, disabled]);
    }
    if (ship.dark && m.dark) {
      const dt = darkTimer(ship.dark, ui.now);
      const leftS = dt ? (dt.readyAt - ui.now) / 1000 : 0;
      if (leftS > 0) ui.wake(250);
      orders.push([
        "dark",
        leftS > 0 ? formatReadyIn(leftS) : "Run dark",
        m.dark,
        leftS > 0,
      ]);
    }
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
    y = onTop ? a.y + STRIP_ROOM : b - (tall ? 208 : 4) - stripH;
  const title =
    nav.open === "leave"
      ? "Leave seat?"
      : nav.open === "group"
        ? "Weapons"
        : nav.open === "more"
          ? "Ship controls"
          : offer
            ? `${nameText(offer.name)} · ${offer.text.replace(/\.$/, "")}`
            : nameText(subject) + (chip ? " · " + chip : "");
  const short = Math.min(width, textWidth(ui, title, 16) + 74);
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
      {
        on: !!nav.open,
        below: tall,
        toggle: () => open(nav.open ? "" : "target"),
      },
    );
  else
    thumbWords(
      ui,
      "phone-strip",
      title,
      // While it only waits it is no wider than its words.
      nav.open
        ? rect(x, y, width, stripH)
        : rect(ui.width / 2 - short / 2, y + 3, short, 44),
      () =>
        offer ? m.target?.select(offer.id) : open(nav.open ? "" : "target"),
      {
        icon: offer
          ? "crosshair"
          : !nav.open === tall
            ? "chevron-down"
            : "chevron-up",
        lit: !!offer,
      },
    );
  if (!nav.open) return;
  const detail =
    nav.open === "target"
      ? [
          info,
          m.target
            ?.readings()
            // The strip has the distance and the speed.
            .slice(onTarget ? 2 : 0)
            .map((r) => r.label + " " + r.value)
            .join("  "),
        ].filter(Boolean)
      : [];
  const need = (columns: number) =>
    Math.ceil(orders.length / columns) * 56 + detail.length * 21 + 12;
  let body: Rect,
    columns = 2;
  if (tall) {
    const top = Math.max(y + stripH, own.y + own.h) + 8;
    // Down to the end: half a stick below it looks broken.
    body = rect(x, top, width, b - top);
  } else {
    const wide = Math.min(300, right - own.x - own.w - 8),
      top = a.y + 58;
    columns = wide < 260 ? 1 : 2;
    const h = Math.min(y - 8 - top, need(columns));
    body = reflect(rect(right - wide, y - 8 - h, wide, h));
  }
  // A list to choose from is a page: it has its ground, and its words need no dark line.
  ui.bare = false;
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
      const w = (r.w - 8 * (columns - 1)) / columns;
      orders.forEach(([id, text, act, disabled], i) =>
        drawButton(
          ui,
          "order-" + id,
          text,
          rect(
            r.x + (i % columns) * (w + 8),
            r.y + detail.length * 21 + Math.floor(i / columns) * 56,
            w,
            48,
          ),
          () => {
            open();
            act();
          },
          { disabled: disabled || s.pending, fontSize: w < 140 ? 14 : 15 },
        ),
      );
      return detail.length * 21 + Math.ceil(orders.length / columns) * 56;
    },
  );
}
