import { controlCornerCut, cornerShare } from "../../component-state";

/** Shared hotbar surface and progress path. Start at the top centre and
 * travel at constant speed across both straight and clipped edges. */
export function hotbarPath(
  c: Pick<
    CanvasRenderingContext2D,
    "beginPath" | "moveTo" | "lineTo" | "closePath"
  >,
  cx: number,
  cy: number,
  half: number,
  progress = 1,
) {
  const r = Math.max(0, half);
  const cut = controlCornerCut(
    2 * r,
    2 * r,
    Math.min(7, r * 0.25) * cornerShare(),
  );
  const side = r - cut;
  const diagonal = Math.SQRT2 * cut;
  let left = Math.max(0, Math.min(1, progress)) * (8 * side + 4 * diagonal);
  let x = cx,
    y = cy - r;
  c.beginPath();
  c.moveTo(x, y);
  const edge = (dx: number, dy: number, length: number) => {
    if (left <= 0 || !length) return;
    const t = Math.min(1, left / length);
    x += dx * t;
    y += dy * t;
    c.lineTo(x, y);
    left -= length;
  };
  edge(side, 0, side);
  edge(cut, cut, diagonal);
  edge(0, 2 * side, 2 * side);
  edge(-cut, cut, diagonal);
  edge(-2 * side, 0, 2 * side);
  edge(-cut, -cut, diagonal);
  edge(0, -2 * side, 2 * side);
  edge(cut, -cut, diagonal);
  edge(side, 0, side);
  if (progress >= 1) c.closePath();
  return { x, y };
}
