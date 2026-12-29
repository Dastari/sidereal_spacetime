/** Draws the ship from above, first its roof, then its inside, each with the outline of every part. */
import {
  cutParts,
  drawMap,
  frameOf,
  rimOf,
  type MapCut,
  type MapFrame,
  type MapLayer,
  type MapMesh,
} from "./raster";

export type MapSide = "roof" | "inside";
export interface MapAsk {
  side: MapSide;
  meshes: MapMesh[];
  /** Part `i` has number `i + 1`. */
  parts: readonly { id: string; inside: boolean }[];
  /** Points of the picture along its longer side. */
  long: number;
}
export interface MapPart {
  side: MapSide;
  /** Its box in points of the picture, and the place on it where a line ends. */
  x: number;
  y: number;
  w: number;
  h: number;
  at: readonly [number, number];
  /** The part by itself, and a white light round it that reaches `pad` farther on each side. */
  cut: ImageBitmap;
  rim: ImageBitmap;
  pad: number;
}
export interface MapAnswer {
  side: MapSide;
  frame: MapFrame;
  picture: ImageBitmap;
  parts: [id: string, part: MapPart][];
}

const image = (pixels: Uint8ClampedArray<ArrayBuffer>, w: number, h: number) =>
  createImageBitmap(new ImageData(pixels, w, h));
async function partOf(
  side: MapSide,
  { pixels, width }: MapLayer,
  { x, y, w, h, at, mask }: MapCut,
  long: number,
): Promise<MapPart> {
  const own = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const to = (j * w + i) * 4;
      if (!mask[to / 4]) continue;
      const from = ((y + j) * width + x + i) * 4;
      own.set(pixels.subarray(from, from + 4), to);
    }
  const rim = rimOf(mask, w, h, long / 330, long / 60);
  const [cut, light] = await Promise.all([
    image(own, w, h),
    image(rim.pixels, rim.w, rim.h),
  ]);
  return { side, x, y, w, h, at, cut, rim: light, pad: rim.pad };
}

let frame: MapFrame | undefined;
/** Parts that belong inside, as the roof shows them: for those that the inside does not show. */
let spare: { layer: MapLayer; cuts: Map<number, MapCut> } | undefined;
const answered = new Set<string>();
async function draw({ side, meshes, parts, long }: MapAsk) {
  frame ??= frameOf(meshes, long);
  const steps = drawMap(meshes, frame);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const layer = step.value,
    cuts = cutParts(layer),
    found: [string, MapPart][] = [];
  for (const [i, part] of parts.entries()) {
    if (answered.has(part.id)) continue;
    // The inside comes last, so it answers for what the roof did not show.
    const cut = side === "inside" || !part.inside ? cuts.get(i + 1) : undefined,
      other = side === "inside" && !cut ? spare?.cuts.get(i + 1) : undefined;
    if (!cut && !other) continue;
    answered.add(part.id);
    found.push([
      part.id,
      cut
        ? await partOf(side, layer, cut, long)
        : await partOf("roof", spare!.layer, other!, long),
    ]);
  }
  if (side === "roof") spare = { layer, cuts };
  const picture = await image(layer.pixels, layer.width, layer.height);
  const answer: MapAnswer = { side, frame, picture, parts: found };
  self.postMessage(answer, {
    transfer: [picture, ...found.flatMap(([, p]) => [p.cut, p.rim])],
  });
}
let queue = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<MapAsk>) => {
  queue = queue.then(() => draw(data));
  // Reaches `onerror` outside.
  queue.catch((error) =>
    setTimeout(() => {
      throw error;
    }),
  );
};
