import { tunedRow } from "./economy-factors";

/** Saved as the deployment step in the owner's construction queue. */
export const CORE_UNFOLDING = "Unfolding station core";

/** Anchored vessels. The former yard design stays readable for existing worlds. */
export const OWN_STATION = tunedRow(
  "own-station",
  "Buildings",
  {
    prefabId: "fed.l.own-station",
    clearM: 1000,
    farM: 3000,
    unfoldSeconds: 30,
    buildTime: 1,
    guests: 8,
    holdsShare: 0.4,
  },
  {
    clearM: ["Station clearance", "m", 100, 10000],
    farM: ["Core deployment range", "m", 500, 20000],
    unfoldSeconds: ["Station core unfolding", "s", 1, 600],
    buildTime: ["Station build time", "×", 0.001, 10, 3],
  },
  true,
);
