/** Draws a composed outer wall with the pieces of the station kit. */
import type { StationSink } from "../station/geometry";
import type { StationFront } from "../station/facades";
import type { Facade } from "./facade";
import type { StationKit } from "./kit-file";

/** Middle of the plate of `facade.code.8`, and the height of its letters. */
const CODE = {
  x: { 8: 5.2, 5: 2.7 },
  width: { 8: 4.9, 5: 3.7 },
  y: -0.5,
  z: [2.1, 4.45],
  size: [0.95, 1.9],
} as const;
const LETTER_WIDTH: Record<string, number> = {
  1: 0.95,
  i: 0.62,
  m: 2.05,
  w: 2.45,
};
/** Middle of a letter of size 1 above its origin. */
const LETTER_MIDDLE = 2.01;
/**
 * `solid`: everything but glass. `stage`: the lit room behind the glass that
 * stands in for the real one. `clear`: the panes. Give `room` to draw only what
 * belongs to one room, so that the game can swap it.
 */
export function stampFacade(
  kit: StationKit,
  sink: StationSink,
  { parts }: Facade,
  layer: "solid" | "beam" | "stage" | "clear",
  {
    lod,
    room,
  }: { lod?: 0 | 1; room?: (id: string | undefined) => boolean } = {},
) {
  for (const { id, at, z, stretch, room: own, over, text } of parts) {
    // Beams over the mouths of bays are drawn by themselves, or with all the rest.
    if (layer === "beam" && !over) continue;
    if ((layer !== "solid" || over) && !(room?.(over ?? own) ?? true)) continue;
    kit.stamp(sink, id, at, 0, z, 0, {
      stretch: [stretch, 1, 1],
      lod,
      layer: layer === "stage" ? "glow" : layer === "beam" ? "solid" : layer,
    });
    if (layer === "solid" && text) {
      const plate = id.includes(".code.5") ? 5 : 8;
      code(
        sink.at(at + CODE.x[plate] * stretch, CODE.y),
        text,
        id.endsWith(".2"),
        z,
        CODE.width[plate] * Math.min(1, stretch),
      );
    }
  }
  function code(
    to: StationSink,
    text: string,
    tall: boolean,
    z: number,
    most: number,
  ) {
    const gap = 0.22,
      letters = [...text.toLowerCase()],
      width = (c: string) => (LETTER_WIDTH[c] ?? 1.42) + gap,
      total = letters.reduce((sum, c) => sum + width(c), 0) - gap,
      size = Math.min(CODE.size[tall ? 1 : 0], most / total);
    let x = (-total / 2) * size;
    for (const c of letters) {
      if (kit.has(`decal.char.${c}`))
        kit.stamp(
          to,
          `decal.char.${c}`,
          x,
          0,
          z + CODE.z[tall ? 1 : 0] - LETTER_MIDDLE * size,
          0,
          {
            stretch: [size, 1, size],
            lod,
          },
        );
      x += width(c) * size;
    }
  }
}
/** The piece at the end of a front, where the next one begins. */
export function stampFacadeCorner(
  kit: StationKit,
  sink: StationSink,
  { length, corner }: Pick<StationFront, "length" | "corner">,
  layer: "solid" | "stage" | "clear",
  {
    lod,
    room,
  }: { lod?: 0 | 1; room?: (id: string | undefined) => boolean } = {},
) {
  if (!corner || (layer !== "solid" && !(room?.(corner.room) ?? true))) return;
  const { kind, decks, bend, z, keel } = corner,
    options = { lod, layer: layer === "stage" ? "glow" : layer } as const;
  if (keel && layer === "solid")
    kit.stamp(sink, "facade.corner.keel.1", length, 0, 0, 0, options);
  if (kind !== "wedge")
    kit.stamp(sink, `facade.corner.${kind}.${decks}`, length, 0, z, 0, options);
  else if (layer === "solid")
    kit.stamp(
      sink.at(length, 0, 0, bend / 2),
      `facade.pylon.${decks}`,
      -1,
      0,
      0,
      0,
      options,
    );
}
