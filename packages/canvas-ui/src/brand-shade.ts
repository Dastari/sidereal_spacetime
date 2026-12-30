/** What lies behind the logo: a wide and a near dark shadow a little below it, so that it
 * stands clear of the bright grid. Soft, so one picture serves every size of the logo. */
const WIDTH = 580,
  HEIGHT = 112,
  /** Room for the softest part. */
  AIR = 72;
type Layer = readonly [color: string, blur: number, down: number];
const LAYERS: readonly Layer[] = [
  ["rgba(0, 5, 26, 0.8)", 44, 14],
  ["rgba(0, 5, 26, 0.85)", 7, 6],
];
let shade: HTMLCanvasElement | undefined;

function picture(logo: CanvasImageSource) {
  const image = document.createElement("canvas"),
    c = image.getContext("2d");
  image.width = WIDTH + 2 * AIR;
  image.height = HEIGHT + 2 * AIR;
  if (!c) return;
  // The logo itself falls outside: only what it casts is kept.
  const away = image.width * 2;
  for (const [color, blur, down] of LAYERS) {
    c.shadowColor = color;
    c.shadowBlur = blur;
    c.shadowOffsetX = away;
    c.shadowOffsetY = down;
    c.drawImage(logo, AIR - away, AIR, WIDTH, HEIGHT);
  }
  return image;
}

/** The logo with its shadow, `w` wide. */
export function drawBrandMark(
  c: CanvasRenderingContext2D,
  logo: HTMLImageElement,
  x: number,
  y: number,
  w: number,
) {
  shade ??= picture(logo);
  const k = w / WIDTH;
  if (shade)
    c.drawImage(
      shade,
      x - AIR * k,
      y - AIR * k,
      shade.width * k,
      shade.height * k,
    );
  c.drawImage(logo, x, y, w, HEIGHT * k);
}
