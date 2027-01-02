/** A camera that turns around a point, for a picture in metres with its floor in X and Y and up in Z.
 * From straight above and with a narrow lens the same camera gives a plan. */
import type { Rect } from "../../layout";
import { clamp } from "./interaction";

type V3 = readonly [number, number, number];
export interface OrbitCamera {
  /** What it looks at. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Radians: 0 looks north, and a pitch of a quarter turn straight down. */
  readonly yaw: number;
  readonly pitch: number;
  /** Metres from the top to the foot of the picture, where it looks at. */
  readonly span: number;
  /** Degrees. */
  readonly lens: number;
}
export interface OrbitFrame {
  /** Column by column: -1 to 1 across and up, 0 to 1 in depth. */
  readonly eye: Float32Array;
  /** Where a point stands in the interface. None: behind the camera. */
  pixel(x: number, y: number, z: number): readonly [number, number] | undefined;
  /** The place at this height under a pixel. */
  place(
    px: number,
    py: number,
    z: number,
  ): readonly [number, number] | undefined;
}
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function axes({ yaw, pitch }: Pick<OrbitCamera, "yaw" | "pitch">) {
  const [cp, sp, cy, sy] = [
    Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(yaw),
    Math.sin(yaw),
  ];
  return {
    right: [cy, sy, 0] as V3,
    up: [-sy * sp, cy * sp, cp] as V3,
    ahead: [-sy * cp, cy * cp, -sp] as V3,
  };
}
export function orbitFrame(v: OrbitCamera, r: Rect): OrbitFrame {
  const { right, up, ahead } = axes(v),
    lens = 1 / Math.tan((v.lens * Math.PI) / 360),
    away = (v.span / 2) * lens,
    from: V3 = [
      v.x - ahead[0] * away,
      v.y - ahead[1] * away,
      v.z - ahead[2] * away,
    ],
    shape = Math.max(1, r.w) / Math.max(1, r.h),
    near = away * 0.15,
    far = away * 2.5 + 400,
    eye = new Float32Array(16);
  const scale = far / (far - near);
  for (let i = 0; i < 4; i++) {
    const [x, y, z] =
      i < 3
        ? [right[i]!, up[i]!, ahead[i]!]
        : [-dot(right, from), -dot(up, from), -dot(ahead, from)];
    eye[i * 4] = (x * lens) / shape;
    eye[i * 4 + 1] = y * lens;
    eye[i * 4 + 2] = z * scale - (i === 3 ? near * scale : 0);
    eye[i * 4 + 3] = z;
  }
  return {
    eye,
    pixel(x, y, z) {
      const row = (i: number) =>
          eye[i]! * x + eye[i + 4]! * y + eye[i + 8]! * z + eye[i + 12]!,
        w = row(3);
      if (w < 1) return undefined;
      return [
        r.x + ((row(0) / w) * 0.5 + 0.5) * r.w,
        r.y + (0.5 - (row(1) / w) * 0.5) * r.h,
      ];
    },
    place(px, py, z) {
      const across = ((((px - r.x) / r.w) * 2 - 1) * shape) / lens,
        rise = (1 - ((py - r.y) / r.h) * 2) / lens,
        way = [0, 1, 2].map(
          (i) => ahead[i]! + right[i]! * across + up[i]! * rise,
        ),
        t = (z - from[2]) / way[2]!;
      if (!(t > 0) || !Number.isFinite(t)) return undefined;
      return [from[0] + way[0]! * t, from[1] + way[1]! * t];
    },
  };
}
/** Across the floor by so many pixels, as if it was held with the finger. */
export function slideOrbit(
  v: OrbitCamera,
  r: Rect,
  dx: number,
  dy: number,
): OrbitCamera {
  const metres = v.span / Math.max(1, r.h),
    // Seen from low down, a step up on the picture is a long way over the floor.
    rise = metres / Math.max(0.35, Math.sin(v.pitch)),
    [c, s] = [Math.cos(v.yaw), Math.sin(v.yaw)];
  return {
    ...v,
    x: v.x - c * dx * metres - s * dy * rise,
    y: v.y - s * dx * metres + c * dy * rise,
  };
}
/** Closer or further, about the pixel under the pointer. */
export function zoomOrbit(
  v: OrbitCamera,
  r: Rect,
  ratio: number,
  [least, most]: readonly [number, number],
  at?: { readonly x: number; readonly y: number },
): OrbitCamera {
  const span = clamp(v.span * ratio, least, most),
    share = 1 - span / v.span,
    moved = at
      ? slideOrbit(
          v,
          r,
          -(at.x - r.x - r.w / 2) * share,
          -(at.y - r.y - r.h / 2) * share,
        )
      : v;
  return { ...moved, span };
}
/** The same direction, but so that all the points lie in this part of the picture and fill it. */
export function fitOrbit(
  v: OrbitCamera,
  r: Rect,
  room: Rect,
  points: readonly V3[],
  [least, most]: readonly [number, number],
): OrbitCamera {
  if (!points.length || r.w < 1 || r.h < 1) return v;
  const middle = (i: 0 | 1 | 2) => {
    const all = points.map((p) => p[i]);
    return (Math.min(...all) + Math.max(...all)) / 2;
  };
  // About their own middle: from anywhere else the span would be that of another distance.
  let view = { ...v, x: middle(0), y: middle(1), z: middle(2) };
  for (let n = 0; n < 7; n++) {
    const { pixel } = orbitFrame(view, r),
      seen = points.map((p) => pixel(...p));
    if (seen.some((p) => !p)) {
      // Too close: some of it lies behind the eye.
      view = { ...view, span: view.span * 2 };
      continue;
    }
    const xs = seen.map((p) => p![0]),
      ys = seen.map((p) => p![1]),
      [x0, x1, y0, y1] = [
        Math.min(...xs),
        Math.max(...xs),
        Math.min(...ys),
        Math.max(...ys),
      ],
      { right, up } = axes(view),
      metres = view.span / r.h,
      dx = ((x0 + x1) / 2 - (room.x + room.w / 2)) * metres,
      dy = ((y0 + y1) / 2 - (room.y + room.h / 2)) * metres;
    view = {
      ...view,
      x: view.x + right[0] * dx - up[0] * dy,
      y: view.y + right[1] * dx - up[1] * dy,
      z: view.z + right[2] * dx - up[2] * dy,
      span: clamp(
        view.span * Math.max((x1 - x0) / room.w, (y1 - y0) / room.h),
        least,
        most,
      ),
    };
  }
  return view;
}
const between = (a: number, b: number, t: number) => a + (b - a) * t;
/** Part of the way from one view to another. Its size and lens change evenly to the eye. */
export function blendOrbit(
  a: OrbitCamera,
  b: OrbitCamera,
  t: number,
): OrbitCamera {
  if (t >= 1) return b;
  const even = (from: number, to: number) =>
    Math.exp(between(Math.log(from), Math.log(to), t));
  return {
    x: between(a.x, b.x, t),
    y: between(a.y, b.y, t),
    z: between(a.z, b.z, t),
    yaw: between(a.yaw, b.yaw, t),
    pitch: between(a.pitch, b.pitch, t),
    span: even(a.span, b.span),
    lens: even(a.lens, b.lens),
  };
}
