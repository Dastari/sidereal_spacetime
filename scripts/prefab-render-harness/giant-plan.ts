/** The plan of the first pictures of a giant asteroid, for review only. No plan that is in a world stands
 * in this repository, for its ways are for players to find. */
import type { GiantHeart, GiantShell } from "@sidereal/sim/giant-asteroid";

export const REVIEW_SHELL: GiantShell = {
  ...{ seed: 41, stone: "none" },
  body: [
    { x: -60, y: 20, r: 165, tall: 0.62 },
    { x: 95, y: 35, r: 150, tall: 0.6 },
    { x: 175, y: -55, r: 95, tall: 0.6 },
    { x: -150, y: -60, r: 105, tall: 0.62 },
    { x: 10, y: 110, r: 110, tall: 0.55 },
  ],
  dents: [
    { x: -120, y: 90, h: 88, r: 46 },
    { x: 60, y: 120, h: 70, r: 34 },
    { x: 150, y: 10, h: 82, r: 40 },
    { x: -50, y: 40, h: 112, r: 30 },
    { x: -190, y: -70, h: 50, r: 36 },
    { x: 20, y: 0, h: 100, r: 52 },
  ],
  // Open to the sky: a gorge that one sees from above.
  mouth: [
    { x: -18, y: -205, r: 46, up: 170, down: 24 },
    { x: -20, y: -140, r: 34, up: 130, down: 21 },
    { x: -30, y: -108, r: 27, up: 24, down: 18 },
  ],
};
export const REVIEW_HEART: GiantHeart = {
  cut: 6,
  hollows: [
    [
      { x: -70, y: -70, r: 26, up: 22, down: 18 },
      { x: -78, y: -15, r: 28, up: 24, down: 18 },
      { x: -30, y: 25, r: 30, up: 26, down: 20 },
      { x: 30, y: 45, r: 58, up: 44, down: 24 },
      { x: 88, y: 40, r: 62, up: 46, down: 24 },
    ],
    [
      { x: -78, y: -15, r: 20, up: 18, down: 15 },
      { x: -125, y: 12, r: 17, up: 16, down: 14 },
      { x: -150, y: 40, r: 34, up: 26, down: 17 },
    ],
    [
      { x: 110, y: 20, r: 20, up: 18, down: 15 },
      { x: 150, y: -25, r: 15, up: 14, down: 13 },
      { x: 172, y: -58, r: 30, up: 22, down: 16 },
    ],
  ],
  seams: [
    { mineral: "crystal", x: -170, y: 52, r: 34 },
    { mineral: "crystal", x: -140, y: 66, r: 24 },
    { mineral: "ice", x: 190, y: -66, r: 34 },
    { mineral: "titanium", x: 128, y: 84, r: 40 },
    { mineral: "copper", x: -100, y: -44, r: 30 },
  ],
};
