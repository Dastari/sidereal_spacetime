/**
 * A sensor ping in time: a front that runs out from the ship that sent it, and what it touched that holds its
 * light for some seconds after. The server says where, when, how far and how fast; everything that is drawn
 * reads the same numbers from here, the map too.
 */
export interface SensorPing {
  readonly id: string;
  readonly shipId: string;
  /** Where it was sent, metres in the system. It stays there when the ship flies on. */
  readonly x: number;
  readonly y: number;
  /** When it was sent, by the clock of this computer. */
  readonly startMs: number;
  readonly rangeM: number;
  readonly speedMs: number;
  /** How long things keep the light, from when the front met them. */
  readonly holdSeconds: number;
}
/** At once near one player: of more only the newest are drawn. */
export const MOST_PINGS = 3;
/** Fog glows on for so long behind the front (s). */
export const AFTERGLOW_S = 0.85;
/** The front fades in the last part of its way. */
const FADES_FROM = 0.72;

export interface PingNow {
  /** Seconds since it was sent. */
  readonly ageS: number;
  /** Metres from where it was sent. After the end of its way it runs on without light, for the glow behind. */
  readonly front: number;
  /** Light of the front, 1 to 0. */
  readonly light: number;
}
export const pingEndsS = (
  p: Pick<SensorPing, "rangeM" | "speedMs" | "holdSeconds">,
) =>
  p.rangeM / Math.max(1, p.speedMs) + Math.max(p.holdSeconds, AFTERGLOW_S * 4);
export function pingAt(p: SensorPing, nowMs: number): PingNow | undefined {
  const ageS = (nowMs - p.startMs) / 1000;
  if (!(ageS >= 0) || ageS > pingEndsS(p)) return;
  const front = ageS * p.speedMs,
    way = front / Math.max(1, p.rangeM),
    end = Math.min(1, Math.max(0, (1 - way) / (1 - FADES_FROM)));
  // It thins out as it spreads.
  return { ageS, front, light: end * (1 - 0.45 * Math.min(1, way)) };
}

/** The colour of the light, 0 to 1. In a field with purple gas it is a pale white-blue. */
export function pingTint(
  gas?: readonly [number, number, number],
): [number, number, number] {
  const clear = [0.42, 0.8, 1],
    pale = [0.8, 0.88, 1];
  if (!gas) return clear as [number, number, number];
  const [r, g, b] = gas,
    most = Math.max(r, g, b, 1e-3),
    purple = Math.min(1, Math.max(0, (Math.min(r, b) - g) / most) * 2.2);
  return clear.map((c, i) => c + (pale[i]! - c) * purple) as [
    number,
    number,
    number,
  ];
}
