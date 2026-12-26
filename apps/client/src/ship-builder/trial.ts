import {
  createAlertDialog,
  drawButton,
  drawIcon,
  drawPlate,
  drawText,
  drawValueTag,
} from "@sidereal/canvas-ui/kit";
import {
  rangeTargets,
  type DraftFrame,
  type DraftControls,
} from "@sidereal/sim/draft-flight";
import { uiTheme } from "@sidereal/ui/theme";
import type { ShipBench, ShipBenchHost } from "./bench";
import type { ShipBuilderCalls } from "./mode";

const keys = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "Space",
  "Digit1",
  "Digit2",
  "Digit3",
]);
const { colors } = uiTheme;
const course = [
  { x: 0, y: 0, label: "Start" },
  { x: 0, y: 25, label: "25 m" },
  { x: 0, y: 50, label: "Brake · 50 m" },
  { x: 0, y: 75, label: "Turn · 75 m" },
  { x: 50, y: 75, label: "Turn right" },
  { x: -50, y: 75, label: "Turn left" },
];

/** The bench retains the design and undo history. Only controls cross the connection. */
export function trialHelm(
  bench: ShipBench,
  renderer: ShipBenchHost["renderer"],
  calls: ShipBuilderCalls,
  trialId: string,
  done: (reason: string) => void,
  redraw: () => void,
) {
  const { ui } = bench,
    menu = createAlertDialog(ui, "trial-leave");
  const held = new Set<string>(),
    taps: DraftControls = { throttle: 0, turn: 0, fire: false, target: 0 };
  let frame: DraftFrame | undefined,
    stopped = false,
    waiting = false,
    last = performance.now();
  const controls = () => ({
    throttle:
      Number(held.has("KeyW")) - Number(held.has("KeyS")) || taps.throttle,
    turn: Number(held.has("KeyA")) - Number(held.has("KeyD")) || taps.turn,
    fire: held.has("Space") || taps.fire,
    target: taps.target,
  });
  const release = () => {
    held.clear();
    Object.assign(taps, { throttle: 0, turn: 0, fire: false });
  };
  const stop = (reason = "Back at the shipyard") => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    menu.close();
    void calls.leaveTrial({ trialId }).catch(() => {});
    done(reason);
  };
  const poll = async () => {
    if (stopped) return;
    if (!calls.connected() || performance.now() - last > 10_000)
      return stop("Connection lost");
    if (waiting) return;
    waiting = true;
    try {
      const reply = JSON.parse(await calls.fly({ trialId, ...controls() })) as
        DraftFrame | { end: string };
      if (stopped) return;
      if ("end" in reply) return stop(reply.end);
      last = performance.now();
      frame = reply;
      if (!frame.health[taps.target]) {
        const next = frame.health.findIndex((n) => n > 0);
        if (next >= 0) taps.target = next;
        else taps.fire = false;
      }
      redraw();
      ui.invalidate();
    } catch {
      stop("Connection lost");
    } finally {
      waiting = false;
    }
  };
  const timer = setInterval(() => void poll(), 50);
  void poll();
  const key = (e: KeyboardEvent, pressed: boolean) => {
    if (!keys.has(e.code) || menu.isOpen()) return;
    e.preventDefault();
    if (pressed) {
      if (e.code.startsWith("Digit")) taps.target = Number(e.code.at(-1)) - 1;
      if (["KeyW", "KeyS"].includes(e.code)) taps.throttle = 0;
      if (["KeyA", "KeyD"].includes(e.code)) taps.turn = 0;
      if (e.code === "Space") taps.fire = false;
      held.add(e.code);
    } else held.delete(e.code);
  };
  const pose = () => {
    const m = frame?.motion;
    return {
      x: m?.x ?? 0,
      y: (m?.y ?? 0) + 9,
      z: 0,
      alpha: Math.PI / 2,
      beta: 0.28,
      halfExtent: ui.width < 600 ? 48 : 39,
    };
  };
  const point = (x: number, y: number) => {
    const at = renderer.freeCameraView.project(x, y, 0);
    return at && { x: at.x * ui.width, y: at.y * ui.height };
  };
  const draw = () => {
    ui.sceneKeyCodes = keys;
    const w = ui.width,
      h = ui.height,
      small = w < 650,
      top = small ? 78 : 62,
      foot = h - 64;
    const f = frame;
    if (f) {
      const m = f.motion;
      const start = point(m.x, m.y);
      // Metre marks on both sides give speed cues even after leaving the marked run.
      const midX = Math.round(m.x / 10),
        midY = Math.round(m.y / 10);
      for (let i = -Math.ceil((w / h) * 6); i <= Math.ceil((w / h) * 6); i++) {
        for (let j = -5; j <= 6; j++) {
          const at = point((midX + i) * 10, (midY + j) * 10);
          if (at)
            drawText(ui, "+", at.x, at.y, {
              size: 13,
              align: "center",
              color: colors.border,
            });
        }
      }
      for (const mark of course) {
        const at = point(mark.x, mark.y);
        if (!at || at.y < top || at.y > foot) continue;
        drawValueTag(ui, mark.label, at.x - 76, at.y, colors.success);
        drawIcon(ui, { x: at.x + 53, y: at.y - 4, w: 22, h: 22 }, "flag", {
          color: colors.success,
        });
      }
      // The renderer culls points beyond the picture. Keep the bearings at the edge
      // in reach, including when a target is behind the camera.
      const along = (x: number, y: number) => {
        const visible = point(x, y);
        if (visible || !start) return visible;
        const k =
          (2 * Math.max(w, h)) / Math.max(1, Math.hypot(x - m.x, y - m.y));
        return {
          x: start.x + (x - m.x) * k,
          y: start.y - (y - m.y) * k * Math.cos(pose().beta),
        };
      };
      for (const [i, t] of rangeTargets.entries()) {
        if (!f.health[i]) continue;
        const at = along(t.x, t.y);
        if (!at || !start) continue;
        const dx = at.x - start.x,
          dy = at.y - start.y;
        const scale = Math.min(
          1,
          (dx > 0 ? w - 50 - start.x : start.x - 50) / Math.abs(dx || 1),
          (dy > 0 ? foot - 46 - start.y : start.y - top - 28) /
            Math.abs(dy || 1),
        );
        const x = start.x + dx * scale,
          y = start.y + dy * scale;
        const distance = Math.round(Math.hypot(t.x - m.x, t.y - m.y));
        drawButton(
          ui,
          "trial-target-" + i,
          t.id,
          { x: x - 32, y: y - 21, w: 64, h: 42 },
          () => {
            taps.target = i;
          },
          {
            icon: "crosshair",
            selected: i === taps.target,
            description: "Target " + t.id,
          },
        );
        drawValueTag(
          ui,
          distance + " m",
          x,
          y + 23,
          i === taps.target ? colors.warning : colors.textSecondary,
        );
      }
      for (const shot of f.shots) {
        const a = point(shot.x, shot.y),
          b = along(shot.toX, shot.toY);
        if (!a || !b) continue;
        for (let j = 0; j < 24; j++) {
          const k = j / 24;
          drawText(ui, "•", a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, {
            color: colors.warning,
            size: 14,
          });
        }
      }
      drawPlate(ui, { x: 0, y: 0, w, h: top });
      const time =
        Math.floor(f.seconds / 60) +
        ":" +
        String(f.seconds % 60).padStart(2, "0");
      const speed = Math.hypot(m.vx, m.vy).toFixed(1);
      drawText(
        ui,
        (small ? "" : "Practice  ·  ") +
          time +
          "    " +
          speed +
          " m/s    " +
          Math.round((m.omega * 180) / Math.PI) +
          "°/s",
        12,
        9,
        {
          size: small ? 15 : 19,
          face: "title",
          width: w - 126,
          color: colors.primary,
        },
      );
      const heat = Math.round(f.heatKw);
      const load =
        Math.round(f.powerKw) +
        " kW   " +
        Math.abs(heat) +
        (heat > 0 ? " kW heating" : " kW spare cooling");
      const stores =
        Math.round(f.fuel) +
        " L   " +
        f.weapons +
        (f.weapons === 1 ? " gun   " : " guns   ") +
        f.rounds +
        " rounds";
      drawText(
        ui,
        (f.massKg / 1000).toFixed(1) +
          " t   " +
          load +
          (small ? "" : "    " + stores),
        12,
        small ? 32 : 35,
        { size: 14, width: w - 126 },
      );
      if (small) drawText(ui, stores, 12, 54, { size: 14, width: w - 24 });
      if (f.heat > 0)
        drawValueTag(
          ui,
          "Heat " + Math.round(f.heat * 100) + "%",
          w / 2,
          foot - 26,
          colors.warning,
        );
      if (!f.health.some((n) => n > 0))
        drawValueTag(
          ui,
          "All targets cleared",
          w / 2,
          top + 12,
          colors.success,
        );
    }
    drawButton(
      ui,
      "trial-exit",
      "Leave",
      { x: w - 105, y: 9, w: 95, h: 42 },
      () => stop(),
      { icon: "sign-out" },
    );
    const c = controls();
    const actions = [
      [
        "Left",
        "A",
        c.turn === 1,
        () => {
          taps.turn = taps.turn === 1 ? 0 : 1;
        },
      ],
      [
        "Right",
        "D",
        c.turn === -1,
        () => {
          taps.turn = taps.turn === -1 ? 0 : -1;
        },
      ],
      [
        small ? "Go" : "Ahead",
        "W",
        c.throttle === 1,
        () => {
          taps.throttle = taps.throttle === 1 ? 0 : 1;
        },
      ],
      [
        "Back",
        "S",
        c.throttle === -1,
        () => {
          taps.throttle = taps.throttle === -1 ? 0 : -1;
        },
      ],
      ["Brake", "", false, release],
      [
        "Fire",
        "Space",
        c.fire,
        () => {
          taps.fire = !taps.fire;
        },
      ],
    ] as const;
    const width = Math.min(120, (w - 12) / actions.length);
    drawPlate(ui, { x: 0, y: foot, w, h: 64 });
    actions.forEach(([label, hint, selected, toggle], i) =>
      drawButton(
        ui,
        "trial-" + label,
        label,
        { x: w / 2 + width * (i - 3) + 2, y: foot + 8, w: width - 4, h: 48 },
        toggle,
        {
          selected,
          hint: small ? undefined : hint || undefined,
          fontSize: small ? 13 : 16,
          disabled:
            label === "Fire" && (!f?.weapons || !f.health.some((n) => n > 0)),
        },
      ),
    );
    menu.draw({
      title: "Leave practice?",
      message:
        "Your design stays in the builder. Nothing from the copy comes back.",
      acceptLabel: "Leave",
      cancelLabel: "Keep flying",
      accept: () => stop(),
    });
  };
  return {
    draw,
    pose,
    key,
    release,
    stop,
    escape: () => {
      release();
      menu.open();
    },
    get frame() {
      return frame;
    },
  };
}
export type TrialHelm = ReturnType<typeof trialHelm>;
