import { tunedRow } from "./economy-factors";
/**
 * The station that a player can own (owner's decision 2026-12-26): a finished one, bought from the
 * yard, one for each character. The numbers are proposals.
 */
export const OWN_STATION = tunedRow(
  "own-station",
  "Buildings",
  {
    prefabId: "fed.l.own-station",
    /**
     * Its hull and the parts that shops sell cost 124,000 credits one by one, 220,000 with those that no
     * shop has (batteries, radar, computer), and the dearest ship 58,820.
     * With patrols at some 2,400 credits an hour it is about 60 hours of flying, as much as the largest
     * hull plan.
     */
    credits: 150_000,
    /** The hull plan that its size needs, as for every ship. */
    plan: "L" as const,
    /** Free space between it and every station, jump gate and depot (m). */
    clearM: 1000,
    /** As far from the station that sells it as the tugs bring it (m). */
    farM: 20_000,
    /** Its colours. The other sets that ships are sold in light it in cyan and magenta side by side. */
    themes: ["federation", "industrial", "riftjack"] as readonly string[],
    /** People whom the owner can let in. */
    guests: 8,
    /** What cannot break falls no lower than this share of its health. */
    holdsShare: 0.4,
  },
  { credits: ["Personal station", "credits", 1, 100000000] },
  true,
);
