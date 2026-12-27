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
/** Where the drawn front is after so long (m, s), whatever the range. A strong scanner sends it over thousands of
 * metres in the same time: at an even speed it would be out of the picture before anybody has seen it leave. */
const LEAVES_M = 150,
  LEAVES_S = 0.55;

export interface PingNow {
  /** Seconds since it was sent. */
  readonly ageS: number;
  /** Metres from where it was sent, as it is drawn: slow at the hull, faster further out, and at the edge on time.
   * After that it runs on without light, for the glow behind. */
  readonly front: number;
  /** Metres a second of the drawn front there. */
  readonly runsMs: number;
  /** Metres at the even speed that the server reckons with: the chart, where its returns come up. */
  readonly evenM: number;
  /** Light of the front, 1 to 0. */
  readonly light: number;
}
export const pingEndsS = (
  p: Pick<SensorPing, "rangeM" | "speedMs" | "holdSeconds">,
) =>
  p.rangeM / Math.max(1, p.speedMs) + Math.max(p.holdSeconds, AFTERGLOW_S * 4);
/** Seconds of the whole way, and how much the front gains speed on it (1 is even). It passes a place at
 * `wholeS * (metres / rangeM) ** (1 / gains)`. */
export function pingWay({ rangeM, speedMs }: SensorPing) {
  const wholeS = rangeM / Math.max(1, speedMs),
    gains =
      wholeS > LEAVES_S * 1.1 && rangeM > LEAVES_M
        ? Math.log(rangeM / LEAVES_M) / Math.log(wholeS / LEAVES_S)
        : 1;
  return { wholeS, gains: Math.min(3, Math.max(1, gains)) };
}
export function pingAt(p: SensorPing, nowMs: number): PingNow | undefined {
  const ageS = (nowMs - p.startMs) / 1000;
  if (!(ageS >= 0) || ageS > pingEndsS(p)) return;
  const { wholeS, gains } = pingWay(p),
    part = ageS / wholeS,
    front = p.rangeM * (part < 1 ? part ** gains : 1 + gains * (part - 1)),
    runsMs = ((p.rangeM * gains) / wholeS) * Math.min(1, part) ** (gains - 1),
    way = front / Math.max(1, p.rangeM),
    end = Math.min(1, Math.max(0, (1 - way) / (1 - FADES_FROM)));
  // It thins out as it spreads.
  return {
    ...{ ageS, front, runsMs, evenM: ageS * p.speedMs },
    light: end * (1 - 0.45 * Math.min(1, way)),
  };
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
