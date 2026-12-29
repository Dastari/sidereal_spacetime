import type { Rect } from "./layout";
/** The coordinate grid is fixed. Only light at its intersections pulses.
 * Rasterise the stars, meridians and terrain once per viewport. */
export function entryGrid(canvas: HTMLCanvasElement) {
  const field = document.createElement("canvas");
  field.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;z-index:8998;pointer-events:none";
  field.style.zIndex = String((Number(canvas.style.zIndex) || 2) - 2);
  field.setAttribute("aria-hidden", "true");
  canvas.before(field);
  const lamps: { x: number; y: number; phase: number }[] = [];
  function paint(w: number, h: number) {
    field.width = w;
    field.height = h;
    const c = field.getContext("2d")!;
    let seed = 4791;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const x = w / 2,
      horizon = h * 0.55,
      step = Math.max(36, h * 0.08);
    const sky = c.createLinearGradient(0, 0, 0, h);
    ["#010519", "#061942", "#113777", "#051636", "#010413"].forEach((s, i) =>
      sky.addColorStop(i / 4, s),
    );
    c.fillStyle = sky;
    c.fillRect(0, 0, w, h);
    function halo(rx: number, ry: number, color: string) {
      c.save();
      c.translate(x, horizon);
      c.scale(rx, ry);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, color);
      g.addColorStop(1, "#096eff00");
      c.fillStyle = g;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
    halo(w * 0.62, h * 0.54, "#095bbcb0");
    halo(w * 0.7, h * 0.15, "#00bfff80");
    const stroke = (color: string) => {
      c.strokeStyle = color;
      c.stroke();
      c.beginPath();
    };
    c.beginPath();
    for (let a = 0; a < x * 1.25; a += step)
      for (const side of [-1, 1]) {
        c.moveTo(x + side * a * 0.86, 0);
        c.quadraticCurveTo(x + side * a, horizon * 0.48, x + side * a, horizon);
      }
    for (let y = horizon; y > 0; y -= step * 0.8) {
      c.moveTo(0, y * 0.95);
      c.quadraticCurveTo(x, y * 1.05, w, y * 0.95);
    }
    stroke("#4294ea26");
    for (let i = 0; i < (w * h) / 2100; i++) {
      const r = 0.5 + random() ** 7 * 1.8;
      c.fillStyle = "rgba(174,224,255," + (0.15 + random() * 0.78) + ")";
      c.fillRect(random() * w, random() * horizon, r, r);
    }
    for (let j = 0; j < 2; j++)
      for (let k = 0; k < 23; k++) {
        const phase = j * 4 + 0.043 * k;
        for (let i = 0; i <= w + 5; i += 5) {
          const u = (i - x) / h,
            v =
              Math.sin(u * 12 + phase) +
              0.6 * Math.cos(u * 22 - phase * 2) +
              0.2 * Math.cos(u * 51 + phase) +
              1.9;
          c.lineTo(
            i,
            horizon -
              (0.035 + 0.965 * (Math.abs(i - x) / x) ** 1.4) *
                (0.026 + v * 0.036) *
                h *
                (1 - k / 28) +
              10 * j,
          );
        }
        stroke(j ? "#22cfff34" : "#7664ff40");
      }
    const van = horizon - 0.047 * h;
    c.save();
    c.beginPath();
    c.rect(0, horizon, w, h - horizon);
    c.clip();
    c.beginPath();
    const gap = h * 0.19;
    for (let n = -Math.ceil((w / gap) * 6); n <= (w / gap) * 6; n++) {
      c.moveTo(x, van);
      c.lineTo(x + n * gap, h);
    }
    stroke("#319bff42");
    lamps.length = 0;
    for (let n = 1; n < 55; n++) {
      const f = 4.42 / (n + 3.4),
        y = van + (h - van) * f;
      if (y < horizon) break;
      c.moveTo(0, y);
      c.lineTo(w, y);
      stroke(n % 4 ? "#2897ff48" : "#40baff83");
      for (let i = -Math.floor(x / (gap * f)); i <= x / (gap * f); i++) {
        if (random() > 0.33) continue;
        const a = x + i * gap * f,
          r = Math.max(1, gap * f * 0.03);
        c.moveTo(a - r, y);
        c.lineTo(a + r, y);
        c.moveTo(a, y - r * 0.6);
        c.lineTo(a, y + r * 0.6);
        if (random() < 0.12) lamps.push({ x: a, y, phase: random() * 6.28 });
      }
      stroke("#65defda0");
    }
    c.restore();
    halo(w * 0.72, h * 0.035, "#45d6ffab");
    c.beginPath();
    c.moveTo(0, horizon);
    c.lineTo(w, horizon);
    stroke("#70efffa0");
  }
  // The sky stays on its own canvas. Only the transparent lower half and
  // the narrow strip of light on the loading bar change between frames.
  let failed = false;
  let motion: ReturnType<typeof start>;
  function stop() {
    motion?.worker.terminate();
    motion?.lights.remove();
    motion?.sweep.remove();
    motion = undefined;
  }
  function start() {
    if (failed || typeof field.transferControlToOffscreen !== "function")
      return;
    // Each layer transfers once. Reconnects and deck changes reuse both.
    const lights = document.createElement("canvas");
    const sweep = document.createElement("canvas");
    let worker: Worker | undefined;
    try {
      worker = new Worker(new URL("./entry-grid.worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onerror = () => {
        if (motion?.worker !== worker) return;
        failed = true;
        stop();
      };
      const grid = lights.transferControlToOffscreen();
      const bar = sweep.transferControlToOffscreen();
      worker.postMessage({ grid, bar }, [grid, bar]);
      lights.style.cssText = field.style.cssText;
      sweep.style.cssText = "position:fixed;pointer-events:none";
      sweep.style.zIndex = canvas.style.zIndex;
      lights.setAttribute("aria-hidden", "true");
      sweep.setAttribute("aria-hidden", "true");
      lights.style.top = "50%";
      lights.style.height = "50%";
      canvas.before(lights);
      sweep.hidden = true;
      canvas.after(sweep);
      return { worker, lights, sweep };
    } catch {
      worker?.terminate();
      failed = true;
    }
  }
  let width = 0,
    height = 0;
  return {
    draw(animate: boolean, loading: boolean) {
      field.hidden = false;

      const scale = Math.min(1, 2160 / Math.max(canvas.width, canvas.height));
      const w = Math.max(1, Math.round(canvas.width * scale)),
        h = Math.max(1, Math.round(canvas.height * scale));
      const resize = w !== width || h !== height;
      if (resize) {
        width = w;
        height = h;
        paint(w, h);
      }
      if (!animate) return stop();
      const init = !motion || motion.lights.hidden;
      motion ??= start();
      if (!motion) return;
      motion.lights.hidden = false;
      if (resize || init) motion.worker.postMessage({ w, h, lamps });
      if (!loading) motion.sweep.hidden = true;
    },
    light(r: Rect | undefined, scale: number, span: number) {
      if (!motion) return;
      const { worker, sweep } = motion;
      if (!r) {
        sweep.hidden = true;
        return;
      }
      const { style } = sweep;
      style.left = r.x * scale + "px";
      style.top = r.y * scale + "px";
      style.width = r.w * scale + "px";
      style.height = r.h * scale + "px";
      sweep.hidden = false;
      worker.postMessage({ strip: r, span });
    },
    hide() {
      field.hidden = true;
      if (!motion || motion.lights.hidden) return;
      // Tearing down a worker here can stall the first game frame while
      // Chromium drains graphics work. Park it until the next load or dispose.
      motion.lights.hidden = motion.sweep.hidden = true;
      motion.worker.postMessage({ pause: true });
    },
    dispose() {
      stop();
      field.remove();
    },
  };
}
