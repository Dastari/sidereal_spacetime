/** A stick and buttons for thumbs, drawn over the game world. Several fingers
 * work at once, so these read the pointer events themselves. */
import { uiTheme } from "@sidereal/ui/theme";
import { SPACE_BRAKE } from "@sidereal/sim/space-brake";
import { HELM_ABILITIES } from "../ability-bar";
import { drawIcon } from "../kit/display/icon";
import { alpha, drawText } from "../kit/display/text";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import {
  ACTION_IDS,
  actionRow,
  type ActionId,
  type Situation,
} from "./actions";
import type { ControlSettings } from "./bindings";
import type { PlayerControls, Vector } from "./controls";

export interface TouchSituation {
  readonly situation: Situation;
  /** A weapon is up, or a ship's guns are chosen: the big button fires. */
  readonly aiming: boolean;
  /** Buttons that would do nothing now. */
  readonly hidden?: ReadonlySet<ActionId>;
}
export interface TouchButton {
  readonly rect?: Rect;
  readonly id: ActionId;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}
export interface TouchLayout {
  readonly stick: {
    readonly x: number;
    readonly y: number;
    readonly r: number;
  };
  /** Where a thumb may come down for the stick. It then centres on the thumb. */
  readonly stickZone: Rect;
  /** The first one is the big one. */
  readonly buttons: readonly TouchButton[];
}

export function touchButtons({ situation, aiming, hidden }: TouchSituation) {
  const usable = ACTION_IDS.filter((id) => {
    const row = actionRow(id);
    return (
      row.touch &&
      (row.touch.when ?? row.when).includes(situation) &&
      !hidden?.has(id)
    );
  }).sort((a, b) => actionRow(a).touch!.order - actionRow(b).touch!.order);
  return aiming
    ? usable
    : usable.filter((id) => id !== "fire" && id !== "reload");
}

/** Everything inside `area`, the part of the screen between the instruments. */
export function touchLayout(
  area: Rect,
  now: TouchSituation,
  settings: Pick<ControlSettings, "leftHanded" | "touchSize">,
): TouchLayout {
  const size = Math.min(
    settings.touchSize,
    // Both thumbs need their half, and a short screen less height.
    area.w / 340,
    Math.max(0.62, area.h / 190),
  );
  const edge = 12;
  const mirror = (x: number) =>
    settings.leftHanded ? area.x * 2 + area.w - x : x;
  const bottom = area.y + area.h - edge;
  const radius = 54 * size;
  const big = 34 * size,
    small = 23 * size;
  const at = {
    x: area.x + area.w - edge - big,
    y: bottom - big,
  };
  // Two rings round the big button: from the left of it to straight above.
  const ring = (count: number, distance: number, start: number) =>
    Array.from({ length: count }, (_, i) => {
      const angle =
        Math.PI +
        (start + (i * (90 - 2 * start)) / Math.max(1, count - 1)) *
          (Math.PI / 180);
      return {
        x: at.x + Math.cos(angle) * distance,
        y: at.y + Math.sin(angle) * distance,
      };
    });
  const places = [
    at,
    ...ring(3, big + small + 12 * size, 0),
    ...ring(4, big + small * 3 + 20 * size, 3),
  ];
  const buttons = touchButtons(now)
    .slice(0, places.length)
    .map((id, i) => ({
      id,
      x: mirror(places[i].x),
      y: Math.min(places[i].y, bottom - (i ? small : big)),
      r: i ? small : big,
    }));
  const zone = Math.min(area.w * 0.45, 260);
  return {
    stick: {
      // At large UI sizes leave a gap for Exit between the thumbs.
      x: mirror(
        area.x +
          edge +
          radius +
          (area.w < 240 && now.situation === "helm" ? 0 : 8),
      ),
      y: bottom - radius,
      r: radius,
    },
    stickZone: {
      x: settings.leftHanded ? area.x + area.w - zone : area.x,
      y: Math.max(area.y, bottom - 240),
      w: zone,
      h: Math.min(area.h, 240 + edge),
    },
    buttons,
  };
}

/** The stick and every button as rectangles, for what has to stay clear of them. */
export function touchRects(
  ...of: Parameters<typeof touchLayout>
): readonly Rect[] {
  const { stick, buttons } = touchLayout(...of);
  return [stick, ...buttons].map(({ x, y, r }) => ({
    x: x - r,
    y: y - r,
    w: r * 2,
    h: r * 2,
  }));
}

/** From here a window puts its buttons beside its text. */
export const WIDE_ROOM = 420;
/** Where a window may stand over the world while two thumbs steer: never on the
 * stick or a button. Upright it leaves the own ship in the middle in sight.
 * Across there is only the strip above the stick. */
export function touchWindowRoom(
  { w, h }: Pick<Rect, "w" | "h">,
  /** Under the buttons at the top. */
  top: number,
  /** `touchRects`: the stick first. */
  [stick, ...buttons]: readonly Rect[],
  /** The prompt between or above the thumbs. */
  prompt: Rect,
  /** The left edge of the level and the menu. */
  menuX: number,
): Rect {
  const edge = 8,
    tall = Math.min(340, w - edge * 2),
    floor = Math.min(
      edge + tall > w / 2 - 40 ? h / 2 - 40 : h,
      ...[stick!, ...buttons, prompt]
        .filter((r) => r.x < edge * 2 + tall)
        .map((r) => r.y - edge),
    );
  for (const y of [top + edge, edge])
    if (floor - y >= 216) return { x: edge, y, w: tall, h: floor - y };
  // A small upright phone at a large interface size still needs the full
  // width. The actions come first when the ship leaves too little height.
  if (w < h) {
    const bottom = Math.min(...[stick!, ...buttons].map((r) => r.y), prompt.y);
    return { x: edge, y: edge, w: tall, h: bottom - edge - 3 };
  }
  const left = stick!.x < w / 2,
    reach = left
      ? Math.min(...buttons.map((b) => b.x), w) - edge * 2
      : w - edge * 2 - Math.max(...buttons.map((b) => b.x + b.w), 0),
    beside = left ? menuX - edge * 2 : 0,
    wide = Math.min(560, beside < WIDE_ROOM ? reach : Math.min(reach, beside));
  return {
    x: left ? edge : w - edge - wide,
    y: edge,
    w: wide,
    h: stick!.y - 4 - edge,
  };
}

/** Where the instruments go while two thumbs have the lower corners: one row
 * over the action bar, and prompts between the thumbs or above them. */
export function touchHudRects(
  bar: Rect,
  top: number,
  width: number,
  now: TouchSituation,
  settings: Pick<ControlSettings, "leftHanded" | "touchSize">,
  /** The readings of a tablet: rings, which stand under the thumbs. */
  rings?: Rect,
) {
  const status = rings ?? { x: bar.x, y: bar.y - 34, w: bar.w, h: 30 };
  const area = {
    x: 0,
    y: Math.min(top, bar.y + bar.h - 120),
    w: width,
    h: Math.max(120, status.y - 6 - top),
  };
  const { stick, buttons } = touchLayout(area, now, settings);
  const rims = [stick, ...buttons];
  const crown = Math.min(...rims.map(({ y, r }) => y - r));
  const left = Math.max(
    ...rims.filter(({ x }) => x < width / 2).map(({ x, r }) => x + r + 10),
  );
  const right = Math.min(
    ...rims.filter(({ x }) => x >= width / 2).map(({ x, r }) => x - r - 10),
  );
  const between = right - left >= 200;
  const interaction = between
    ? { x: (left + right - 184) / 2, y: status.y - 47, w: 184, h: 39 }
    : { x: width - 200, y: Math.max(top + 6, crown - 49), w: 184, h: 39 };
  const weaponW = Math.min(300, between ? right - left : width - 24);
  const airlock = { ...interaction, y: interaction.y - 47, h: 43 };
  const weapon = {
    x: between ? (left + right - weaponW) / 2 : (width - weaponW) / 2,
    y: between ? interaction.y - 72 : top + 6,
    w: weaponW,
    h: 64,
  };
  // The skill buttons of the helm: beside the prompt, between upright thumbs,
  // or over the prompts.
  const gap = right - left,
    skills = HELM_ABILITIES;
  return {
    area,
    status,
    /** Where the thumbs begin. */
    crown,
    /** A phone held across: hardly any room between the top buttons and the stick. */
    low: stick.y - stick.r - top < 130 && right - left >= 200,
    /** Free from the top buttons down to the instruments. */
    between: { x: left, w: right - left },
    interaction,
    airlock,
    weapon,
    skills:
      gap >= interaction.w + 2 * (skills.w + 8)
        ? { ...skills, x: left, y: status.y - 54 }
        : !between && gap >= skills.w
          ? { ...skills, x: (left + right - skills.w) / 2, y: status.y - 54 }
          : {
              ...skills,
              x: interaction.x + interaction.w - skills.w,
              y: (between ? weapon : airlock).y - 54,
            },
  };
}

const near = (b: TouchButton, x: number, y: number) =>
  b.rect ? inside(b.rect, x, y) : Math.hypot(x - b.x, y - b.y) <= b.r + 5;
const inside = (r: Rect, x: number, y: number) =>
  x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h;
/** Past the rim by this much, the stick sprints. */
const SPRINT_AT = 1.45;

type Finger =
  | { readonly kind: "stick"; readonly x: number; readonly y: number }
  | {
      readonly kind: "button";
      readonly id: ActionId;
      readonly x: number;
      readonly y: number;
      longTimer?: ReturnType<typeof setTimeout>;
      longBoost?: boolean;
    }
  | { kind: "view"; x: number; y: number; moved: boolean };

export function createTouchControls(
  ui: CanvasUI,
  controls: PlayerControls,
  /** Nothing while a window is open, or for a player with no use for them. */
  read: () =>
    | {
        readonly area: Rect;
        readonly now: TouchSituation;
        readonly phone?: TouchLayout;
      }
    | undefined,
) {
  const fingers = new Map<number, Finger>();
  let thumb: Vector | undefined;
  let spread: number | undefined;
  const layout = () => {
    const state = read();
    return (
      state?.phone ??
      (state && touchLayout(state.area, state.now, controls.bindings.settings))
    );
  };
  const point = (e: PointerEvent) => {
    const r = ui.canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / ui.scale,
      y: (e.clientY - r.top) / ui.scale,
    };
  };
  const consume = (e: PointerEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const steer = (finger: Finger & { kind: "stick" }, x: number, y: number) => {
    const { r } = layout()?.stick ?? { r: 54 };
    const dx = (x - finger.x) / r,
      dy = (y - finger.y) / r;
    const far = Math.hypot(dx, dy);
    const { moveDeadZone } = controls.bindings.settings;
    thumb = far > 1 ? { x: dx / far, y: dy / far } : { x: dx, y: dy };
    controls.touchMove(far > moveDeadZone ? thumb : { x: 0, y: 0 });
    const sprinting = controls.isHeld("sprint");
    if (controls.situation() === "foot") {
      if (far > SPRINT_AT && !sprinting) controls.touchDown("sprint");
      else if (far < 1.1 && sprinting) controls.touchUp("sprint");
    }
    ui.invalidate();
  };
  const down = (e: PointerEvent) => {
    if (e.pointerType !== "touch" || e.target !== ui.canvas) return;
    controls.use("touch");
    const now = layout();
    if (!now) return;
    const { x, y } = point(e);
    const button = now.buttons.find((b) => near(b, x, y));
    if (button) {
      consume(e);
      const entry: Finger & { kind: "button" } = {
        kind: "button",
        id: button.id,
        x,
        y,
      };
      if (button.id === "brake") {
        entry.longTimer = setTimeout(() => {
          entry.longTimer = undefined;
          if (fingers.get(e.pointerId) !== entry) return;
          entry.longBoost = true;
          controls.touchDown("afterburner");
          ui.invalidate();
        }, SPACE_BRAKE.touchLongHoldMs);
      }
      fingers.set(e.pointerId, entry);
      controls.touchDown(button.id);
      if (button.id === "fire") controls.holdAim();
      ui.invalidate();
      return;
    }
    // Panels and tooltips under the finger keep their taps.
    if (ui.hits.some((h) => inside(h.rect, x, y))) return;
    if (
      inside(now.stickZone, x, y) &&
      ![...fingers.values()].some((f) => f.kind === "stick")
    ) {
      consume(e);
      const finger = { kind: "stick", x, y } as const;
      fingers.set(e.pointerId, finger);
      steer(finger, x, y);
      return;
    }
    if (
      now.buttons.some((b) => b.rect) &&
      controls.aiming() &&
      controls.situation() === "foot"
    )
      consume(e);
    fingers.set(e.pointerId, { kind: "view", x, y, moved: false });
    spread = undefined;
  };
  const move = (e: PointerEvent) => {
    const finger = fingers.get(e.pointerId);
    if (!finger) return;
    const { x, y } = point(e);
    if (finger.kind === "stick") {
      consume(e);
      steer(finger, x, y);
    } else if (finger.kind === "button") {
      consume(e);
      // Hold to fire, drag to aim: the same thumb does both.
      if (finger.id !== "fire") return;
      const dx = x - finger.x,
        dy = y - finger.y,
        far = Math.hypot(dx, dy);
      if (far > 9) {
        const length = Math.min(1, far / 60);
        controls.touchAim({ x: (dx / far) * length, y: (dy / far) * length });
      }
    } else {
      const views = [...fingers.values()].filter((f) => f.kind === "view");
      const dx = x - finger.x;
      if (views.length === 2) {
        consume(e);
        finger.x = x;
        finger.y = y;
        const [a, b] = views;
        const next = Math.hypot(a.x - b.x, a.y - b.y);
        if (spread) controls.turn(0, (spread - next) * 4);
        spread = next;
        finger.moved = true;
      } else if (
        controls.aiming() &&
        controls.situation() === "foot" &&
        read()?.phone
      ) {
        const dy = y - finger.y,
          dist = Math.hypot(dx, dy);
        if (dist > 8) {
          consume(e);
          controls.touchAim({ x: dx / dist, y: dy / dist });
          finger.moved = true;
        }
      } else if (!controls.aiming()) {
        // A tap still reaches the world. A drag is only for the view.
        if (!finger.moved && Math.hypot(dx, y - finger.y) < 9) return;
        consume(e);
        finger.moved = true;
        finger.x = x;
        finger.y = y;
        controls.turn(dx * ui.scale * controls.bindings.settings.turnSpeed, 0);
      }
    }
  };
  const lift = (e: PointerEvent) => {
    const finger = fingers.get(e.pointerId);
    if (!finger) return;
    fingers.delete(e.pointerId);
    spread = undefined;
    if (finger.kind === "stick") {
      consume(e);
      thumb = undefined;
      controls.touchUp("sprint");
      controls.touchMove({ x: 0, y: 0 });
    } else if (finger.kind === "button") {
      consume(e);
      if (finger.longTimer !== undefined) {
        clearTimeout(finger.longTimer);
        finger.longTimer = undefined;
      }
      if (
        finger.longBoost &&
        ![...fingers.values()].some(
          (f) => f.kind === "button" && (f.id === "afterburner" || f.longBoost),
        )
      )
        controls.touchUp("afterburner");
      if (
        ![...fingers.values()].some(
          (f) => f.kind === "button" && f.id === finger.id,
        ) ||
        e.type === "pointercancel"
      )
        controls.touchUp(finger.id, e.type === "pointercancel");
    }
    ui.invalidate();
  };
  const release = () => {
    if (!fingers.size) return;
    for (const f of fingers.values())
      if (f.kind === "button" && f.longTimer !== undefined)
        clearTimeout(f.longTimer);
    fingers.clear();
    thumb = undefined;
    controls.leaveTouch();
    ui.invalidate();
  };
  // Before the canvas kit, which follows a single pointer.
  const options = { capture: true, passive: false } as const;
  window.addEventListener("pointerdown", down, options);
  window.addEventListener("pointermove", move, options);
  window.addEventListener("pointerup", lift, options);
  window.addEventListener("pointercancel", lift, options);
  window.addEventListener("blur", release);

  return {
    layout,
    /** Draw them, or let go of everything when a window has opened. */
    draw() {
      const now = layout();
      if (!now) return release();
      const c = ui.ctx;
      const held = [...fingers.values()].find((f) => f.kind === "stick");
      const centre = held ?? now.stick;
      const { r } = now.stick;
      c.save();
      c.lineWidth = 2;
      c.beginPath();
      c.arc(centre.x, centre.y, r, 0, Math.PI * 2);
      c.fillStyle = alpha(uiTheme.surface.inset, 0.38);
      c.fill();
      c.strokeStyle = alpha(palette.blue, held ? 0.9 : 0.45);
      c.stroke();
      if (controls.isHeld("sprint")) {
        c.beginPath();
        c.arc(centre.x, centre.y, r * 1.2, 0, Math.PI * 2);
        c.strokeStyle = alpha(palette.gold, 0.9);
        c.stroke();
      }
      c.beginPath();
      c.arc(
        centre.x + (thumb?.x ?? 0) * r,
        centre.y + (thumb?.y ?? 0) * r,
        r * 0.42,
        0,
        Math.PI * 2,
      );
      c.fillStyle = alpha(palette.blue, held ? 0.65 : 0.3);
      c.fill();
      c.restore();
      for (const button of now.buttons) {
        if (button.rect) continue;
        const { id, x, y, r } = button;
        const { touch, label } = actionRow(id);
        const pressed = controls.isHeld(id);
        const tone =
          id === "fire" ||
          (id === "brake" && pressed && controls.isHeld("afterburner"))
            ? palette.red
            : id === "brake"
              ? palette.gold
              : palette.blue;
        c.save();
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fillStyle = pressed
          ? alpha(tone, 0.6)
          : alpha(uiTheme.surface.inset, 0.62);
        c.fill();
        c.lineWidth = pressed ? 3 : 1.6;
        c.strokeStyle = alpha(tone, pressed ? 1 : 0.75);
        c.stroke();
        c.restore();
        const s = r * (r > 28 ? 0.95 : 1.05);
        drawIcon(
          ui,
          { x: x - s / 2, y: y - s / 2 - (r > 28 ? 5 : 0), w: s, h: s },
          touch!.icon,
          { color: pressed ? "#ffffff" : palette.text },
        );
        if (r > 28)
          drawText(ui, label, x, y + r * 0.42, {
            size: 12,
            align: "center",
            color: palette.text,
            width: r * 1.7,
          });
      }
    },
    release,
    dispose() {
      release();
      window.removeEventListener("pointerdown", down, options);
      window.removeEventListener("pointermove", move, options);
      window.removeEventListener("pointerup", lift, options);
      window.removeEventListener("pointercancel", lift, options);
      window.removeEventListener("blur", release);
    },
  };
}
