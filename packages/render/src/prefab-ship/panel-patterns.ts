/** Top-down 4×4 material atlas. Each cell covers two metres square.
 * Red is brightness (220 = neutral), green controls bare metal and blue
 * masks wear. Colour, scuffs and lighting belong to the surface shader. */
export const PANEL_FLOORS = [
  "Concourse",
  "Quarter tiles",
  "Cargo rails",
  "Access hatch",
  "Drain grates",
  "Grip tread",
  "Running bond",
  "Lift deck",
] as const;
export const PANEL_WALLS = [
  "Flush lining",
  "Wainscot",
  "Service doors",
  "Air return",
  "Armour",
  "Buttress",
  "Cable trunk",
  "Pressure seal",
] as const;

const PANELS = [...PANEL_FLOORS, ...PANEL_WALLS];
const CELL = 256;
const SIZE = CELL * 4;
type Finish = readonly [light: number, metal: number, wear: number];
const enamel: Finish = [220, 135, 20];
const alloy: Finish = [199, 234, 37];
const steel: Finish = [163, 220, 51];
const gasket: Finish = [52, 60, 113];

function opaque(finish: Finish) {
  return new Uint32Array(Uint8Array.of(...finish, 255).buffer)[0];
}

/** Stamp cut-corner plates straight into the upload buffer. A single distance
 * field defines each bevel and its wear falloff, including diagonal cuts. */
function tile(pixels: Uint8ClampedArray, words: Uint32Array, index: number) {
  const base = (index % 4) * CELL + Math.floor(index / 4) * CELL * SIZE;
  function plate(
    x: number,
    y: number,
    w: number,
    h: number,
    cut = 4,
    finish: Finish = enamel,
    lip = 2,
    relief = 1,
  ) {
    const [light, metal, wear] = finish;
    // Skip distance work across flat interiors beyond the diagonal cut
    // and the wear falloff. Small parts take only the detailed path.
    const border = Math.max(13, Math.ceil(cut / 2) + lip + 8);
    const core = w > 2 * border && h > 2 * border;
    const fill = core ? opaque(finish) : 0;
    for (let v = 0; v < h; v++) {
      let p = 4 * (base + (y + v) * SIZE + x);
      const dy = Math.min(v, h - v - 1);
      for (let u = 0; u < w; u++, p += 4) {
        if (core && u === border && dy >= border) {
          const count = w - 2 * border;
          words.fill(fill, p / 4, p / 4 + count);
          u += count;
          p += 4 * count;
        }
        const dx = Math.min(u, w - u - 1);
        const corner = (dx + dy - cut) * Math.SQRT1_2;
        if (corner < 0) continue;
        const d = Math.min(dx, dy, corner);
        const bevel = d < lip;
        const bright = dx < dy ? u < w / 2 : v < h / 2;
        const edge = bright
          ? light + (255 - light) * relief
          : light * (1 - 0.44 * relief);
        pixels[p] = bevel ? edge : light;
        pixels[p + 1] = bevel ? 245 : metal;
        pixels[p + 2] = bevel
          ? 239 * relief
          : wear +
            relief *
              (Math.max(0, 145 - 19 * (d - lip)) +
                Math.max(0, 50 - 2 * (dx + dy)));
      }
    }
  }
  function bolt(x: number, y: number) {
    // Recessed socket with a machined lip and a tapered runoff mask.
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const r2 = dy * dy + dx * dx;
        if (r2 > 10) continue;
        const p = 4 * (base + (y + dy) * SIZE + x + dx);
        pixels[p] =
          r2 >= 8 ? (dy > 0 ? 255 : 87) : r2 >= 4 ? 54 : dy === 0 ? 77 : 198;
        pixels[p + 1] = r2 >= 4 && r2 < 8 ? 60 : 245;
        pixels[p + 2] = 230;
      }
    }
    const reach = Math.min(CELL - 1 - y, 14 + ((x * 3 + y * 7) % 21));
    for (let i = 4; i < reach; i++) {
      for (let dx = -2; dx <= 2; dx++) {
        const p = 4 * (base + (y + i) * SIZE + x + dx) + 2;
        pixels[p] = Math.max(
          pixels[p],
          ((207 - 36 * Math.abs(dx)) * (reach - i)) / (reach - 4),
        );
      }
    }
  }
  function panel(
    x: number,
    y: number,
    w: number,
    h: number,
    cut = 5,
    finish = enamel,
    lip = 2,
  ) {
    plate(x, y, w, h, cut, finish, lip);
    const inset = Math.max(8, Math.ceil(cut / 2) + 4 + lip);
    for (const u of [x + inset, x + w - inset - 1])
      for (const v of [y + inset, y + h - inset - 1]) bolt(u, v);
  }
  function inset(x: number, y: number, w: number, h: number, cut = 5) {
    plate(x, y, w, h, cut, gasket, 0);
    plate(x + 1, y + 1, w - 2, h - 2, cut - 1, [82, 92, 126], 1);
  }
  function grille(x: number, y: number, w: number, h: number, pitch: number) {
    inset(x, y, w, h);
    for (let v = y + 5; v < y + h - 5; v += pitch)
      plate(x + 4, v, w - 8, pitch - 4, 1, steel, 1);
  }
  function latch(x: number, y: number) {
    inset(x, y, 34, 14, 4);
    plate(x + 5, y + 4, 24, 6, 1, alloy, 1);
  }
  function hinge(x: number, y: number) {
    plate(x, y, 16, 30, 2, steel);
    plate(x + 5, y + 2, 6, 26, 1, alloy, 1);
    inset(x + 2, y + 13, 12, 4, 1);
  }
  function teeth(x: number, y: number, n: number) {
    inset(x, y, n * 5 + 6, 16, 2);
    for (let u = 0; u < n; u++) plate(x + 4 + u * 5, y + 2, 3, 12, 0, alloy, 1);
  }
  switch (PANELS[index]) {
    case "Concourse":
      panel(1, 1, 254, 254, 5, enamel, 1);
      for (const n of [65, 191]) {
        bolt(9, n);
        bolt(246, n);
      }
      break;
    case "Quarter tiles":
      for (const x of [1, 129])
        for (const y of [1, 129])
          panel(x, y, 126, 126, 7, x === y ? enamel : [213, 152, 24], 1);
      break;
    case "Cargo rails":
      panel(67, 1, 122, 254, 9);
      for (const x of [1, 229]) panel(x, 1, 26, 254, 3, alloy);
      for (const x of [29, 191]) {
        plate(x, 1, 36, 254, 3, steel);
        inset(x + 9, 2, 18, 252);
        for (const y of [44, 172]) {
          plate(x + 4, y, 28, 40, 5, alloy);
          inset(x + 9, y + 6, 18, 28);
          plate(x + 8, y + 16, 20, 8, 1, steel, 1);
        }
      }
      break;
    case "Access hatch":
      panel(1, 1, 254, 254, 6, alloy);
      inset(17, 17, 222, 222, 31);
      plate(21, 21, 214, 214, 29, enamel, 3);
      for (const y of [37, 205]) latch(111, y);
      for (const x of [14, 226]) for (const y of [81, 145]) hinge(x, y);
      for (const x of [33, 222]) for (const y of [64, 191]) bolt(x, y);
      break;
    case "Drain grates":
      panel(1, 1, 254, 173, 6);
      for (const x of [1, 129]) {
        panel(x, 177, 126, 78, 5, alloy);
        grille(x + 16, 185, 94, 62, 9);
      }
      break;
    case "Grip tread":
      panel(1, 1, 254, 254, 5, alloy);
      inset(16, 16, 224, 224);
      plate(18, 18, 220, 220, 5, [184, 184, 23]);
      for (let j = 0; j < 14; j++)
        for (let i = 0; i < 14; i++) {
          const across = (i + j) % 2 === 0;
          plate(
            25 + i * 15 + (across ? 0 : 4),
            25 + j * 15 + (across ? 4 : 0),
            across ? 12 : 4,
            across ? 4 : 12,
            1,
            alloy,
            1,
            0.45,
          );
        }
      break;
    case "Running bond":
      for (const y of [1, 129]) {
        panel(1, y, 254, 62, 4, enamel, 1);
        for (const x of [1, 129])
          panel(x, y + 64, 126, 62, 4, [213, 152, 24], 1);
      }
      break;
    case "Lift deck":
      plate(1, 1, 254, 254, 8, steel);
      for (const x of [1, 130])
        for (const y of [1, 130]) panel(x, y, 125, 125, 21, alloy);
      for (const x of [36, 174]) for (const y of [15, 225]) teeth(x, y, 8);
      inset(56, 56, 144, 144, 42);
      plate(60, 60, 136, 136, 40, steel, 3);
      plate(69, 69, 118, 118, 34, enamel, 2);
      for (const x of [100, 155]) for (const y of [86, 169]) bolt(x, y);
      latch(111, 121);
      break;
    case "Flush lining":
      panel(1, 1, 254, 254, 6);
      for (const x of [10, 245]) for (const y of [77, 178]) bolt(x, y);
      for (const x of [34, 200]) {
        inset(x, 240, 22, 9, 2);
        plate(x + 3, 242, 16, 5, 1, alloy, 1);
      }
      break;
    case "Wainscot":
      panel(1, 1, 254, 158, 4);
      plate(1, 161, 254, 13, 1, alloy, 2);
      for (const x of [1, 129]) panel(x, 177, 126, 78, 6, steel);
      break;
    case "Service doors":
      for (const x of [1, 129]) {
        panel(x, 1, 126, 254, 10);
        const handle = x === 1 ? 98 : 139;
        inset(handle, 95, 19, 66);
        plate(handle + 6, 103, 7, 50, 2, alloy);
        for (const y of [34, 194]) hinge(x === 1 ? 2 : 238, y);
        for (const y of [21, 28, 35]) inset(x + 35, y, 56, 4, 2);
      }
      break;
    case "Air return":
      panel(1, 1, 254, 87, 6, alloy);
      for (const x of [16, 132]) grille(x, 14, 108, 61, 9);
      panel(1, 91, 254, 164);
      for (const x of [18, 204]) latch(x, 224);
      break;
    case "Armour":
      plate(1, 1, 254, 254, 9, steel, 4);
      for (const y of [2, 181]) panel(6, y, 244, 73, 17, alloy, 4);
      for (const x of [36, 169]) for (const y of [51, 189]) teeth(x, y, 9);
      panel(1, 77, 254, 102, 23, enamel, 5);
      for (const x of [1, 225]) {
        plate(x, 106, 30, 44, 5, steel);
        bolt(x + 15, 118);
        bolt(x + 15, 138);
      }
      break;
    case "Buttress":
      panel(1, 1, 178, 254, 9);
      plate(182, 1, 73, 254, 4, steel, 3);
      plate(191, 1, 55, 254, 6, alloy, 4);
      for (const y of [1, 205]) panel(184, y, 69, 50, 7);
      inset(210, 62, 17, 132);
      plate(215, 65, 7, 126, 2, steel, 1);
      break;
    case "Cable trunk":
      panel(1, 1, 254, 147);
      plate(1, 151, 254, 63, 2, steel);
      inset(1, 158, 254, 49, 2);
      for (const y of [163, 183]) plate(1, y, 254, 15, 1, alloy, 3);
      for (const x of [25, 205]) panel(x, 150, 26, 65, 4);
      panel(1, 217, 254, 38, 5);
      break;
    case "Pressure seal":
      plate(1, 1, 254, 254, 5, steel, 4);
      panel(8, 8, 240, 240, 35, alloy, 4);
      inset(34, 31, 188, 194, 19);
      plate(40, 37, 176, 182, 15, enamel, 3);
      for (const x of [54, 201]) for (const y of [62, 193]) bolt(x, y);
      for (const y of [10, 219]) {
        plate(74, y, 108, 27, 7, steel);
        teeth(91, y + 5, 14);
      }
      for (const x of [11, 218])
        for (const y of [77, 151]) {
          plate(x, y, 27, 28, 4, steel);
          bolt(x + 13, y + 14);
        }
      break;
  }
}

export function createPanelAtlas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas2D unavailable for panel atlas");
  const image = ctx.createImageData(SIZE, SIZE);
  const pixels = image.data;
  // Seal all borders with the same narrow dark gasket so unrelated
  // neighbours meet cleanly. Construct the fill word in native byte order.
  const words = new Uint32Array(
    pixels.buffer,
    pixels.byteOffset,
    pixels.length / 4,
  );
  words.fill(opaque(gasket));
  for (let i = 0; i < PANELS.length; i++) tile(pixels, words, i);
  // Deterministic horizontal brushing. Keep the wear channel independent.
  let seed = 1337;
  let grain = 0;
  for (let p = 0; p < pixels.length; p += 4) {
    if (pixels[p] === gasket[0]) continue;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    grain = grain * 0.9 + ((seed >>> 29) - 3.5) * 0.59;
    pixels[p] += grain;
    pixels[p + 1] += grain * 2;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
