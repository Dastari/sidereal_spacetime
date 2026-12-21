/** Pinned gait set: cycles authored at the game's own ground speeds. Provisional, not owner-approved. */
import raw from "./crew-gaits.catalog.json";

export type CrewGaitClip = {
  frames: number;
  fps: number;
  tier: string;
  /** Game metres per second at the displayed crew scale. */
  speed: number;
  /** Share of the cycle each foot is down. */
  duty: number;
  /** Travel direction in degrees, clockwise from the facing. */
  heading: number;
};
export const CREW_GAITS = raw as unknown as {
  revision: string;
  file: string;
  sha256: string;
  bytes: number;
  scale: number;
  /** Joint order of the packed keys. */
  joints: string[];
  clips: Record<string, CrewGaitClip>;
};
export const crewGaitUrl = (file: string) =>
  `/assets/crew/${CREW_GAITS.revision}/${file}`;
