import type { GiantHeart, GiantShell } from "@sidereal/sim/giant-asteroid";

/** Not one of the game: a lump with a straight way from the south into one round hall. */
export const TEST_SHELL: GiantShell = {
    ...{ seed: 7, stone: "none", dents: [] },
    body: [{ x: 0, y: 0, r: 180, tall: 0.6 }],
    mouth: [
      { x: 0, y: -190, r: 40, up: 90, down: 20 },
      { x: 0, y: -110, r: 30, up: 24, down: 18 },
    ],
  },
  TEST_HEART: GiantHeart = {
    ...{ cut: 6, seams: [] },
    hollows: [
      [
        { x: 0, y: -60, r: 28, up: 24, down: 18 },
        { x: 0, y: 30, r: 70, up: 40, down: 22 },
      ],
    ],
  };
