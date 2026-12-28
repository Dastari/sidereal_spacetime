/** The lanes of a larger machine as orders side by side: what each makes, how it
 * stands, and the one thing to do about it now. */
import { drawItemArt, type MachineArt } from "../../machines/parts";
import { laneBusy } from "../../machines/lanes";
import { lengthText, MACHINE_STATES } from "../../machines/status";
import type { MachineView } from "../../machines/view";
import { nameText } from "../../kit/display/text";
import type { CanvasUI } from "../../toolkit";
import type { ScreenAction, ScreenCard } from "../parts";

const TONES = {
  success: "good",
  warning: "warning",
  danger: "danger",
  neutral: "quiet",
  accent: "none",
  primary: "none",
} as const;
/** The grade of a material stands behind its name. */
const named = (name: string) => {
  const [word, grade] = name.split(" · ");
  return { word: nameText(word!), grade };
};
export function orderCard(
  v: MachineView,
  lane: number,
  art: (ui: CanvasUI) => MachineArt,
  action?: ScreenAction,
): ScreenCard {
  const now = MACHINE_STATES[v.state],
    { output, remainingMs, seconds } = v,
    busy = laneBusy(v),
    working = busy && v.state === "working" && remainingMs !== undefined,
    done = !busy && output.count > 0;
  const state: ScreenCard["state"] = v.order?.paused
    ? { word: "Paused", tone: "quiet", icon: "pause", waiting: true }
    : working
      ? {
          ...{ word: now.label, tone: "none", icon: now.icon },
          share: seconds > 0 ? 1 - remainingMs / 1000 / seconds : 0,
        }
      : done
        ? { word: "Done", tone: "good", icon: "check" }
        : busy
          ? {
              ...{ word: now.label, tone: TONES[now.tone], icon: now.icon },
              waiting: now.tone !== "danger",
            }
          : { word: "Free", tone: "quiet", icon: "clock", waiting: true };
  const short = v.inputs.find((i) => i.count + i.staged < i.batch),
    { word, grade } = named(output.item.name);
  return {
    ...{ id: `lane-${lane}`, label: `Lane ${lane}`, state, action },
    ...{ name: word, short: String(lane), mark: grade },
    art: (ui, r) => drawItemArt(ui, r, output.item, art(ui)),
    facts: [
      working
        ? { label: "Next in", value: lengthText(remainingMs / 1000) }
        : short && busy
          ? {
              label: named(short.item.name).word,
              value: `${short.count + short.staged}/${short.batch}`,
            }
          : { label: "Ready", value: String(output.count) },
    ],
  };
}
