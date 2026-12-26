/** The plain page of a security monitor: thin frames, the name of each place and
 * the time. The pictures shine through where it is clear. */
import type {
  ScreenFeedFrame,
  ScreenFeedState,
} from "@sidereal/content/world-screens";
import type { ScreenDrawing } from "./drawing";

export interface CameraPageFeed extends ScreenFeedFrame {
  /** The name of the place, from the plan. */
  name: string;
  /** Its code on the signs, and which of its cameras. */
  code: string;
  main: boolean;
  state: ScreenFeedState;
}
const WORDS: Record<ScreenFeedState, string> = {
  live: "",
  connecting: "Connecting",
  "no-signal": "No signal",
  "no-access": "No access",
};
const TONE = {
  ground: "#0b1230",
  line: "#2f7dff",
  text: "#eaf3ff",
  code: "#7fc4ff",
  live: "#ff3b4e",
  strip: "rgba(6,10,28,0.72)",
};
const font = (px: number) =>
  `700 ${Math.round(px)}px Rajdhani, "Arial Narrow", sans-serif`;

export function createCameraPage(
  feeds: () => readonly CameraPageFeed[],
  /** Hours and minutes as the station shows them. */
  time: (nowMs: number) => string,
): ScreenDrawing {
  let drawn = "",
    shownTime = "";
  return {
    feeds,
    paint(g, { width, height }, screen, nowMs) {
      const all = feeds(),
        clock = time(nowMs),
        key = JSON.stringify([width, height, all]);
      if (key === drawn && clock === shownTime) return undefined;
      const whole = key !== drawn,
        metre = width / screen.widthM,
        main = all.find((f) => f.main),
        /** What is left below the large picture. */
        foot = main && {
          x: main.x * width,
          y: (main.y + main.h) * height,
          w: main.w * width,
          h: height * (1 - main.y - main.h),
        },
        timeAt = foot && foot.h > 0.3 * metre ? foot : undefined;
      drawn = key;
      shownTime = clock;
      if (whole) {
        g.fillStyle = TONE.ground;
        g.fillRect(0, 0, width, height);
        for (const f of all) {
          const x = f.x * width,
            y = f.y * height,
            w = f.w * width,
            h = f.h * height,
            big = f.main ? 0.15 : 0.105,
            strip = big * metre * 1.25,
            line = Math.max(2, 0.012 * metre);
          g.clearRect(x, y, w, h);
          g.fillStyle = TONE.strip;
          g.fillRect(x, y + h - strip, w, strip);
          g.strokeStyle = f.main ? TONE.line : "#24407e";
          g.lineWidth = line;
          g.strokeRect(x + line / 2, y + line / 2, w - line, h - line);
          g.textBaseline = "middle";
          g.textAlign = "left";
          g.font = font(big * metre);
          g.fillStyle = TONE.text;
          g.fillText(
            f.name,
            x + strip * 0.35,
            y + h - strip * 0.46,
            w - strip * 0.7,
          );
          if (f.state !== "live") {
            g.textAlign = "center";
            g.font = font(big * metre * 1.3);
            g.fillText(WORDS[f.state], x + w / 2, y + (h - strip) / 2, w * 0.9);
          } else if (f.main) {
            g.fillStyle = TONE.live;
            g.beginPath();
            g.arc(x + strip * 0.6, y + strip * 0.6, strip * 0.2, 0, 7);
            g.fill();
          }
        }
      }
      if (!timeAt || !main)
        return whole ? { x: 0, y: 0, w: width, h: height } : undefined;
      const { x, y, w, h } = timeAt,
        gap = 0.06 * metre,
        part = {
          x: Math.round(x + gap),
          y: Math.round(y + gap),
          w: Math.round(w - gap * 2),
          h: Math.round(h - gap * 2),
        };
      g.fillStyle = TONE.ground;
      g.fillRect(part.x, part.y, part.w, part.h);
      g.textBaseline = "middle";
      g.textAlign = "left";
      g.fillStyle = TONE.code;
      g.font = font(0.2 * metre);
      g.fillText(main.code, part.x + gap, part.y + part.h * 0.28, part.w * 0.6);
      g.fillStyle = TONE.text;
      g.font = font(0.3 * metre);
      g.fillText(clock, part.x + gap, part.y + part.h * 0.72, part.w * 0.6);
      return whole ? { x: 0, y: 0, w: width, h: height } : part;
    },
  };
}
