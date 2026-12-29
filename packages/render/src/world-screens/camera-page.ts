/** The plain page of a security monitor: thin frames, and under the main picture its
 * place and the time in large letters. A screen in the world is small on the player's own, so the
 * small pictures have no words at all, and a word that would come out too small to
 * read is left out. The pictures shine through where it is clear. */
import type {
  ScreenFeedFrame,
  ScreenFeedState,
} from "@sidereal/content/world-screens";
import type { ScreenDrawing } from "./drawing";

export interface CameraPageFeed extends ScreenFeedFrame {
  /** The name of the place, from the plan. */
  name: string;
  main: boolean;
  state: ScreenFeedState;
}
const WORDS: Record<ScreenFeedState, string> = {
  live: "",
  connecting: "",
  "no-signal": "NO SIGNAL",
  "no-access": "NO ACCESS",
};
const TONE = {
  ground: "#0b1230",
  line: "#2f7dff",
  thin: "#24407e",
  text: "#f4f9ff",
  time: "#7fd6ff",
  live: "#ff3b4e",
  off: "#ffb02e",
  strip: "rgba(6,10,28,0.78)",
};
/** Letters are never smaller than this on the player's own screen, pixels. */
export const LEAST_LETTER_PX = 14;
/** Height of a capital letter in the height of its line. */
const CAPITAL = 0.7;
/** Letters as large as they can be under or over a picture, metres. On an upright
 * glass the width decides. */
export const letterM = (highM: number, wideM = Infinity) =>
  Math.min(0.3, Math.max(0.06, Math.min(highM * 0.2, wideM * 0.15)));
/** On a glass that is not wider than this the time has a line of its own. */
const TWO_LINES = 1.3;
/** With a little play, so that a word does not come and go at one distance. */
export const readable = (letter: number, pxPerM: number, now = false) =>
  letter * CAPITAL * pxPerM >= LEAST_LETTER_PX * (now ? 0.92 : 1);

/** Hours and minutes, as on the player's own clock. */
export function clockOf(nowMs: number) {
  const at = new Date(nowMs),
    two = (n: number) => String(n).padStart(2, "0");
  return `${two(at.getHours())}:${two(at.getMinutes())}`;
}

const font = (px: number) =>
  `700 ${Math.round(px)}px Rajdhani, "Arial Narrow", sans-serif`;
/** Smaller letters for a word that is too long: letters are never pressed together. */
function write(
  g: CanvasRenderingContext2D,
  text: string,
  [x, y, wide]: readonly [x: number, y: number, wide: number],
  px: number,
) {
  g.font = font(px);
  const long = g.measureText(text).width;
  if (long > wide) g.font = font((px * wide) / long);
  g.fillText(text, x, y);
}

export function createCameraPage(
  feeds: () => readonly CameraPageFeed[],
  /** How large a metre of the glass is for the player now, pixels. */
  pxPerM: () => number,
): ScreenDrawing {
  let drawn = "",
    words = false;
  return {
    feeds,
    paint(g, { width, height }, screen, nowMs) {
      const all = feeds(),
        metre = width / screen.widthM,
        main = all.find((f) => f.main),
        letter = letterM(
          (main?.h ?? 0) * screen.heightM,
          (main?.w ?? 0) * screen.widthM,
        );
      words = readable(letter, pxPerM(), words);
      const time = words && main?.state === "live" ? clockOf(nowMs) : "",
        // The live image is a separate texture. A cut affects this one only
        // when a visible caption, signal indicator or slot layout changes.
        key = JSON.stringify([
          width,
          height,
          words,
          time,
          words && main?.name.toUpperCase(),
          all.map(({ x, y, w, h, main, state }) => [
            x,
            y,
            w,
            h,
            main,
            main && words
              ? state
              : state === "no-access" || state === "no-signal"
                ? "off"
                : main && state === "live",
          ]),
        ]);
      if (key === drawn) return undefined;
      drawn = key;
      g.fillStyle = TONE.ground;
      g.fillRect(0, 0, width, height);
      for (const f of all) {
        const [x, y, w, h] = [
            f.x * width,
            f.y * height,
            f.w * width,
            f.h * height,
          ],
          line = Math.max(2, (f.main ? 0.02 : 0.014) * metre);
        g.clearRect(x, y, w, h);
        g.strokeStyle = f.main ? TONE.line : TONE.thin;
        g.lineWidth = line;
        g.strokeRect(x + line / 2, y + line / 2, w - line, h - line);
        const off = f.state === "no-signal" || f.state === "no-access";
        if (off && f.main && words) {
          g.textBaseline = "middle";
          g.textAlign = "center";
          g.fillStyle = TONE.off;
          write(
            g,
            WORDS[f.state],
            [x + w / 2, y + h / 2, w * 0.9],
            letter * 1.25 * metre,
          );
        } else if (off) {
          // A crossed ring: the same without a word.
          const r = Math.min(w, h) * 0.2;
          g.strokeStyle = TONE.off;
          g.lineWidth = r * 0.3;
          g.beginPath();
          g.arc(x + w / 2, y + h / 2, r, 0, 7);
          g.moveTo(x + w / 2 - r * 0.7, y + h / 2 - r * 0.7);
          g.lineTo(x + w / 2 + r * 0.7, y + h / 2 + r * 0.7);
          g.stroke();
        }
      }
      if (main) {
        const px = letter * metre,
          x = main.x * width,
          w = main.w * width,
          under = (main.y + main.h) * height,
          // Below the picture when there is room, or else over its lower edge.
          below = height - under >= px * 0.8,
          two = !!time && w < main.h * height * TWO_LINES,
          high = below ? height - under : px * (two ? 2.1 : 1.1),
          top = below ? under : under - high,
          dot = Math.max(px * 0.26, 0.03 * metre),
          live = main.state === "live";
        if (words || below) {
          g.fillStyle = below ? TONE.ground : TONE.strip;
          g.fillRect(x, top, w, high);
        }
        if (live) {
          // The dot of a camera that is on: as large as the letters beside it.
          g.fillStyle = TONE.live;
          g.beginPath();
          g.arc(
            words ? x + dot * 1.8 : x + dot * 2,
            words
              ? top + (two ? high * 0.27 : high / 2)
              : main.y * height + dot * 2,
            dot,
            0,
            7,
          );
          g.fill();
        }
        if (words) {
          const from = x + dot * (live ? 3.6 : 1.4),
            line = top + high * (two ? 0.29 : 0.54),
            to = x + w - dot;
          g.textBaseline = "middle";
          g.textAlign = two ? "left" : "right";
          g.fillStyle = TONE.time;
          if (time && two)
            write(g, time, [from, top + high * 0.75, to - from], px);
          else if (time) write(g, time, [to, line, px * 2.4], px);
          g.textAlign = "left";
          g.fillStyle = TONE.text;
          write(
            g,
            main.name.toUpperCase(),
            [from, line, to - from - (time && !two ? px * 2.95 : 0)],
            px,
          );
        }
      }
      return { x: 0, y: 0, w: width, h: height };
    },
  };
}
