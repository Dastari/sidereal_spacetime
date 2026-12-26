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
/** Letters as large as they can be under or over a picture, metres. */
export const letterM = (pictureM: number) =>
  Math.min(0.3, Math.max(0.06, pictureM * 0.2));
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
        letter = letterM((main?.h ?? 0) * screen.heightM);
      words = readable(letter, pxPerM(), words);
      const time = words && main?.state === "live" ? clockOf(nowMs) : "",
        key = JSON.stringify([width, height, words, time, all]);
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
          g.font = font(letter * 1.25 * metre);
          g.fillText(WORDS[f.state], x + w / 2, y + h / 2, w * 0.9);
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
          high = below ? height - under : px * 1.1,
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
            words ? top + high / 2 : main.y * height + dot * 2,
            dot,
            0,
            7,
          );
          g.fill();
        }
        if (words) {
          const from = x + dot * (live ? 3.6 : 1.4),
            line = top + high * 0.54,
            to = x + w - dot;
          g.textBaseline = "middle";
          g.font = font(px);
          g.textAlign = "right";
          g.fillStyle = TONE.time;
          if (time) g.fillText(time, to, line);
          g.textAlign = "left";
          g.fillStyle = TONE.text;
          g.fillText(
            main.name.toUpperCase(),
            from,
            line,
            to - from - (time ? px * 2.5 : 0),
          );
        }
      }
      return { x: 0, y: 0, w: width, h: height };
    },
  };
}
