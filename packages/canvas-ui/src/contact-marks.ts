import { rgba } from "./toolkit";
import { memoryLook } from "./chart-memory";

/**
 * What sensors tell, as marks on the map. It is the same language as a sensor ping in space: a filled face with a
 * thin bright edge in the light of the ping, enemies in red. A station has a grid, a rock thin facets, a wreck a
 * broken edge, and what a ping found goes out in blocks.
 */
export const SENSOR_COLOR = "#6bccff";
export const SENSOR_ENEMY = "#ff5c45";
export type ContactKind = "ship" | "station" | "rock" | "wreck" | "cargo";
export interface ContactLook {
  readonly kind: ContactKind;
  readonly hostile: boolean;
  /** Somebody knows whose it is: it has a solid heart. */
  readonly known?: boolean;
  /** A ping holds it in its light for so long yet (s). */
  readonly pingS?: number;
  /** It ends with the light of the ping: nothing else hears it. */
  readonly pingOnly?: boolean;
  /** Not heard any more, only remembered, since so long (s): hollow, with a broken edge. */
  readonly ageS?: number;
}
const KINDS: Readonly<Record<string, ContactKind>> = {
  Rock: "rock",
  Wreck: "wreck",
  Cargo: "cargo",
};
/** What only an active ping reports; the other words are what a receiver hears. */
const PING_WORDS = new Set(["Pulse", "Wreck", "Cargo"]);
export function contactLook(q: {
  readonly channel?: string;
  readonly station?: boolean;
  readonly hostile: boolean;
  readonly atWar: boolean;
  readonly faction: string;
  readonly pingS?: number;
}): ContactLook {
  const channel = q.channel ?? "";
  return {
    kind: q.station ? "station" : (KINDS[channel] ?? "ship"),
    hostile: q.hostile || q.atWar,
    known: q.faction !== "Unknown",
    pingS: q.pingS,
    pingOnly:
      q.pingS !== undefined && (PING_WORDS.has(channel) || channel === "Rock"),
  };
}
export const contactColor = (hostile: boolean) =>
  hostile ? SENSOR_ENEMY : SENSOR_COLOR;

/** The last seconds of a ping's light, in which its marks go out. */
const LEAVES_S = 1.6;
/** Half of a mark, in pixels, and one of its blocks. */
const HALF = 12,
  BLOCK = 4;
/** 0 to 1: how much of a mark is still there. */
export const contactShare = ({ pingS, pingOnly }: ContactLook) =>
  pingOnly && pingS !== undefined
    ? Math.min(1, Math.max(0, pingS / LEAVES_S))
    : 1;
/** The order in which the blocks go: always the same, and never row by row. */
const order = (i: number) => {
  const h = Math.sin(i * 127.1 + 298.1) * 43758.5453;
  return h - Math.floor(h);
};

const ROCK = [
  [-3, -10],
  [5, -9],
  [10, -2],
  [8, 6],
  [1, 10],
  [-7, 7],
  [-10, -2],
] as const;
function outline(c: CanvasRenderingContext2D, kind: ContactKind) {
  c.beginPath();
  if (kind === "station") c.rect(-9, -9, 18, 18);
  else if (kind === "cargo") c.rect(-6, -6, 12, 12);
  else {
    const points =
      kind === "rock"
        ? ROCK
        : ([
            [0, -11],
            [11, 0],
            [0, 11],
            [-11, 0],
          ] as const);
    for (const [x, y] of points) c.lineTo(x, y);
    c.closePath();
  }
}
/** The thin lines on its face. */
function lines(c: CanvasRenderingContext2D, kind: ContactKind) {
  c.beginPath();
  const line = (...[x, y, u, v]: [number, number, number, number]) => {
    c.moveTo(x, y);
    c.lineTo(u, v);
  };
  if (kind === "station")
    for (const at of [-3, 3]) {
      line(at, -9, at, 9);
      line(-9, at, 9, at);
    }
  else if (kind === "rock") {
    line(-3, -10, -1, -1);
    line(-1, -1, 10, -2);
    line(-1, -1, -7, 7);
  } else if (kind === "wreck") {
    // Broken in two.
    line(-3, -8, 2, -2);
    line(2, -2, -2, 2);
    line(-2, 2, 3, 8);
  } else if (kind === "cargo") line(-6, 0, 6, 0);
  c.stroke();
}
/** Its thin lines and its bright edge. */
function drawing(
  c: CanvasRenderingContext2D,
  kind: ContactKind,
  color: string,
  old: boolean,
) {
  c.strokeStyle = rgba(color, old ? 0.55 : 0.75);
  c.lineWidth = 1;
  lines(c, kind);
  outline(c, kind);
  if (old) c.setLineDash([3, 3]);
  else if (kind === "wreck") c.setLineDash([5, 3]);
  c.strokeStyle = color;
  c.lineWidth = kind === "rock" ? 1.3 : 2;
  c.stroke();
  c.setLineDash([]);
}
/** One mark round `x`, `y`. `paper` lies under it, so that lines of the map do not run through its face. `calm`:
 * it fades and does not break up into blocks. */
export function drawContactMark(
  c: CanvasRenderingContext2D,
  look: ContactLook,
  { x, y }: { readonly x: number; readonly y: number },
  { paper, calm = false }: { readonly paper: string; readonly calm?: boolean },
) {
  const share = contactShare(look),
    { kind, hostile, pingS } = look,
    color = contactColor(hostile),
    old = look.ageS !== undefined;
  if (share <= 0) return;
  c.save();
  c.translate(x, y);
  c.lineJoin = "round";
  if (old) c.globalAlpha *= memoryLook({ ageS: look.ageS! }).alpha;
  if (share < 1)
    if (calm) c.globalAlpha *= share;
    else {
      // Only its face goes in blocks. Its drawing stays, faint, so that everybody can tell to the end what it is.
      const light = c.globalAlpha;
      // The dark under it goes too, or a black hole would be left on the map.
      c.globalAlpha = light * Math.min(1, share * 2.5);
      outline(c, kind);
      c.fillStyle = paper;
      c.fill();
      c.globalAlpha = light * 0.5 * Math.min(1, share * 5);
      drawing(c, kind, color, old);
      c.globalAlpha = light;
      c.beginPath();
      const row = (HALF * 2) / BLOCK;
      for (let i = 0; i < row * row; i++)
        if (order(i) < share)
          c.rect(
            (i % row) * BLOCK - HALF,
            Math.floor(i / row) * BLOCK - HALF,
            BLOCK,
            BLOCK,
          );
      c.clip();
    }
  outline(c, kind);
  c.fillStyle = paper;
  c.fill();
  if (!old) {
    // In the light of a ping its face is brighter than from what a receiver hears.
    c.fillStyle = rgba(color, pingS ? 0.62 : kind === "wreck" ? 0.2 : 0.34);
    c.fill();
  }
  drawing(c, kind, color, old);
  if (kind === "ship" && look.known && !old) {
    c.beginPath();
    for (const [u, v] of [
      [0, -4],
      [4, 0],
      [0, 4],
      [-4, 0],
    ] as const)
      c.lineTo(u, v);
    c.closePath();
    c.fillStyle = pingS ? "#ffffff" : color;
    c.fill();
  }
  // Not by its colour alone.
  if (hostile) {
    c.beginPath();
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      const near = kind === "station" ? 11 : 8;
      c.moveTo(u * near, v * near);
      c.lineTo(u * (near + 5), v * (near + 5));
    }
    c.stroke();
  }
  c.restore();
}
/** A sensor tells the place to the nearest hundred metres: how far off it may be (m). */
const ROUGH_M = 71;
/** Close enough, the map shows that it is somewhere in there, not in the middle. */
export function drawRoughPlace(
  c: CanvasRenderingContext2D,
  { x, y }: { readonly x: number; readonly y: number },
  scale: number,
  color: string,
  light = 1,
) {
  const radius = ROUGH_M / scale;
  if (radius < 18) return;
  c.save();
  c.globalAlpha *= light;
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.fillStyle = rgba(color, 0.08);
  c.fill();
  c.setLineDash([2, 6]);
  c.lineWidth = 1.2;
  c.strokeStyle = rgba(color, 0.6);
  c.stroke();
  c.restore();
}
