import type { Technology } from "./technology";

/**
 * The one switch for the technologies of ship parts (`technology.ts`). At 1 no other technology exists
 * for a player: not in the ship builder, no item, no recipe, no shelf, no plan at the research desk, and
 * no rock holds the ore of technology 4. It goes up when the models are approved. In a file of its own, so
 * that a test can open it.
 */
export const OPEN_TECHNOLOGY: Technology = 1;
