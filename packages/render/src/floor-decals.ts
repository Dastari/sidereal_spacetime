/** Metre-space decals shared by station and ship decks. The paint pass leaves
 * a dark recessed bed beneath each powered bar. Its matching light pass can
 * be dimmed without changing any safety markings or rebuilding either map. */
export const floorLights = {
  passage: "#69e7ff",
  inbound: "#63ffd1",
  dispatch: "#ffc450",
  gallery: "#bcb5ff",
  threshold: "#fff0c9",
} as const;
type Paint = CanvasRenderingContext2D;
const ink = "#17253d";
export function path(
  ctx: Paint,
  colour: string,
  width: number,
  ...coords: number[]
) {
  ctx.beginPath();
  for (let i = 0; i < coords.length; i += 2)
    ctx.lineTo(coords[i], coords[i + 1]);
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke();
}
export function chevron(
  ctx: Paint,
  x: number,
  y: number,
  angle: number,
  colour: string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  for (const offset of [-0.22, 0.22])
    path(
      ctx,
      colour,
      0.22,
      -0.62,
      offset - 0.2,
      0,
      offset + 0.2,
      0.62,
      offset - 0.2,
    );
  ctx.restore();
}
export function warning(ctx: Paint, x: number, y: number, width: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, width, 0.48);
  ctx.fillStyle = floorLights.dispatch;
  const pitch = width / Math.max(1, Math.round(width / 0.62));
  for (let i = 0; i < width - 0.01; i += pitch) {
    ctx.beginPath();
    ctx.moveTo(i + 0.04 * pitch, 0.04);
    ctx.lineTo(i + 0.5 * pitch, 0.04);
    ctx.lineTo(i + 0.91 * pitch, 0.44);
    ctx.lineTo(i + 0.45 * pitch, 0.44);
    ctx.fill();
  }
  ctx.restore();
}
export function eyelet(ctx: Paint, x: number, y: number) {
  for (const [radius, colour] of [
    [0.184, ink],
    [0.132, "#b9c6d1"],
    [0.079, "#10172a"],
  ] as const) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
  }
}
/** Recessed grille with edge strips and separated slats. */
export function grille(ctx: Paint, x: number, y: number, width: number) {
  ctx.fillStyle = "#b5b6b8";
  ctx.fillRect(x - 0.056, y - 0.06, width + 0.112, 0.56);
  ctx.fillStyle = ink;
  ctx.fillRect(x, y, width, 0.44);
  ctx.fillStyle = "#656870";
  for (let offset = 0.09; offset < width - 0.09; offset += 0.15)
    ctx.fillRect(x + offset, y + 0.035, 0.068, 0.37);
}

/** Restricted aprons wrap a fixture with bevelled corners and an entry stripe. */
export function apron(
  ctx: Paint,
  x: number,
  y: number,
  width: number,
  depth: number,
) {
  const right = x + width,
    top = y + depth,
    bevel = 0.28;
  const border = [
    x + bevel,
    y,
    right - bevel,
    y,
    right,
    y + bevel,
    right,
    top - bevel,
    right - bevel,
    top,
    x + bevel,
    top,
    x,
    top - bevel,
    x,
    y + bevel,
    x + bevel,
    y,
  ];
  path(ctx, ink, 0.27, ...border);
  path(ctx, floorLights.dispatch, 0.13, ...border);
  warning(ctx, x + 0.49, y - 0.23, width - 0.98);
}
/** Four isolated tiedown sockets, reinforced corners and a thin keep-clear line. */
export function perimeter(
  ctx: Paint,
  x: number,
  y: number,
  w: number,
  h: number,
  colour: string,
) {
  ctx.strokeStyle = colour;
  ctx.lineWidth = 0.094;
  ctx.strokeRect(x, y, w, h);
  for (const u of [-1, 1])
    for (const v of [-1, 1]) {
      const a = x + (u === 1 ? 0 : w),
        b = y + (v === 1 ? 0 : h);
      path(ctx, colour, 0.22, a + 0.65 * u, b, a, b, a, b + 0.65 * v);
      eyelet(ctx, a + 0.34 * u, b + 0.34 * v);
    }
}
export function ring(ctx: Paint, x: number, y: number, r: number) {
  for (const [offset, colour] of [
    [1.25, ink],
    [1.05, floorLights.passage],
    [0.9, "#384968"],
    [-0.92, floorLights.dispatch],
    [-1.06, ink],
  ] as const) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, r + offset, 0, 2 * Math.PI);
    ctx.fill();
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    chevron(ctx, x + Math.cos(a) * r, y + Math.sin(a) * r, a, "#e7f6ff");
  }
}
export function lane(ctx: Paint, colour: string, ...points: number[]) {
  path(ctx, ink, 3.24, ...points);
  path(ctx, colour, 3.02, ...points);
  path(ctx, "#425573", 2.57, ...points);
  ctx.setLineDash([1.1, 0.21]);
  path(ctx, "#f4faff", 2.29, ...points);
  ctx.setLineDash([]);
  path(ctx, "#596e8b", 2.11, ...points);
}

/** Stencils face the approaching traveller in a +Y-up plan. */
export function stencil(
  ctx: Paint,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, -1);
  // Author at a stable font size to avoid sub-pixel CSS font rounding.
  ctx.scale(height / 80, height / 80);
  ctx.font = "900 100px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f3f9ff";
  ctx.fillText(text, 0, 0, (80 * width) / height);
  ctx.restore();
}

export function insetBar(
  ctx: Paint,
  lighting: boolean,
  colour: string,
  x: number,
  y: number,
  length: number,
  angle = 0,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const edge = -length / 2;
  if (lighting) {
    // Local spill is baked into the light map, never the colour texture.
    const gradient = ctx.createLinearGradient(0, -0.84, 0, 0.84);
    gradient.addColorStop(0, "#00000000");
    gradient.addColorStop(0.5, colour + "69");
    gradient.addColorStop(1, "#00000000");
    ctx.fillStyle = gradient;
    ctx.fillRect(edge, -0.84, length, 1.68);
    ctx.fillStyle = colour;
    ctx.fillRect(edge + 0.12, -0.088, length - 0.24, 0.176);
  } else {
    ctx.fillStyle = "#afbac6";
    ctx.fillRect(edge - 0.06, -0.21, length + 0.12, 0.42);
    ctx.fillStyle = "#101a2e";
    ctx.fillRect(edge, -0.165, length, 0.33);
    ctx.fillStyle = "#4f6280";
    for (const u of [edge + 0.045, -edge - 0.115])
      ctx.fillRect(u, -0.12, 0.07, 0.24);
  }
  ctx.restore();
}
export function threshold(
  ctx: Paint,
  lighting: boolean,
  width: number,
  colour: string,
) {
  if (!lighting) warning(ctx, -width / 2, -0.7, width);
  for (const side of [-1, 1])
    insetBar(
      ctx,
      lighting,
      colour,
      side * (width / 2 - 0.24),
      -1.38,
      1.04,
      Math.PI / 2,
    );
}
