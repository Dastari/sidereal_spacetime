import { vi } from "vitest";

/** A canvas that knows its transform and takes every call. */
export function inkContext() {
  type M = { a: number; b: number; c: number; d: number; e: number; f: number };
  let m: M = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const kept: M[] = [];
  return {
    fillStyle: "#fff",
    globalAlpha: 1,
    lineWidth: 1,
    miterLimit: 10,
    lineJoin: "round",
    font: "10px x",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: () => void kept.push({ ...m }),
    restore: () => void (m = kept.pop() ?? m),
    setTransform: (a: number, b: number, c: number, d: number, e = 0, f = 0) =>
      void (m = { a, b, c, d, e, f }),
    translate: (x: number, y: number) =>
      void (m = { ...m, e: m.e + m.a * x, f: m.f + m.d * y }),
    rotate() {},
    scale: (x: number, y: number) =>
      void (m = { ...m, a: m.a * x, d: m.d * y }),
    getTransform: () => m,
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: (text: string) => ({ width: text.length * 8 }),
    ...Object.fromEntries(
      (
        "beginPath closePath rect roundRect arc arcTo ellipse clip clearRect fillRect strokeRect " +
        "fillText strokeText moveTo lineTo quadraticCurveTo bezierCurveTo stroke fill drawImage " +
        "setLineDash"
      )
        .split(" ")
        .map((name) => [name, vi.fn()]),
    ),
  } as unknown as CanvasRenderingContext2D;
}
