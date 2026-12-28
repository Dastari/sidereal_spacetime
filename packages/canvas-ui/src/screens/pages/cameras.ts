/** Cameras on a screen of a wall (#1761, #1775): one large picture with the name of its
 * place, the list of the cameras that the screen has, and where its owner chooses them.
 * The picture lies behind the page, which is clear there. Whoever may not see it gets
 * no name of any camera. */
import type { ScreenFeedState } from "@sidereal/content/world-screens";
import type { ScreenKeyButton, ScreenSheet, ScreenTone } from "../sheet";
import type { ScreenSource } from "../sheet-view";

export interface ScreenCamera {
  readonly id: string;
  /** Of the room or the hatch, from the plan. */
  readonly name: string;
}
export interface CamerasNow {
  /** Those that the screen has and that this player may see. */
  readonly cameras: readonly ScreenCamera[];
  readonly chosen?: string;
  readonly state: ScreenFeedState;
  /** The player has chosen pictures that stand still, in the graphics settings. */
  readonly still?: boolean;
}
export interface WirableCamera extends ScreenCamera {
  readonly wired: boolean;
}
/** So many cameras has one screen at most. */
export const MOST_WIRED = 8;
const STATES: Readonly<
  Record<ScreenFeedState, { word: string; tone: ScreenTone }>
> = {
  live: { word: "Live", tone: "danger" },
  connecting: { word: "Connecting", tone: "quiet" },
  "no-signal": { word: "No signal", tone: "warning" },
  "no-access": { word: "No access", tone: "quiet" },
};

export function createCamerasSource(
  /** Undefined: this player has no right to it. */
  read: () => CamerasNow | undefined,
  actions: {
    choose(id: string): void;
    /** Empty for whoever may not wire this screen. */
    wirable(): readonly WirableCamera[];
    wire(id: string, wired: boolean): void;
  },
  options: { readonly change: () => void },
): ScreenSource {
  let open: "picture" | "list" | "wire" = "picture";
  const go = (next: typeof open) => () => {
      open = next;
      options.change();
    },
    chosenOf = ({ cameras, chosen }: CamerasNow) =>
      cameras.find(({ id }) => id === chosen) ?? cameras[0];
  const wireKey = (): ScreenKeyButton[] =>
    actions.wirable().length
      ? [
          {
            ...{ id: "wire", label: "Wire a camera", icon: "plug" },
            run: go("wire"),
          },
        ]
      : [];
  function picture(now: CamerasNow): ScreenSheet {
    const camera = chosenOf(now);
    if (!camera)
      return {
        ...{ id: "empty", title: "Cameras", icon: "camera" },
        text: "No camera is wired to this screen.",
        keys: wireKey().map((key) => ({ ...key, variant: "primary" })),
      };
    const { cameras } = now,
      { word, tone } =
        now.still && now.state === "live"
          ? { word: "Still picture", tone: "quiet" as const }
          : STATES[now.state],
      step = (by: number) => () =>
        actions.choose(
          cameras[
            (cameras.indexOf(camera) + by + cameras.length) % cameras.length
          ]!.id,
        );
    return {
      ...{ id: "picture", title: camera.name, icon: "camera", through: true },
      ...{ headline: word, headlineTone: tone },
      keys:
        cameras.length > 1
          ? [
              {
                ...{ id: "camera-before", label: "Previous" },
                ...{ icon: "chevron-left", run: step(-1) },
              },
              {
                ...{ id: "camera-next", label: "Next" },
                ...{ icon: "chevron-right", run: step(1) },
              },
              {
                ...{ id: "list", label: "Cameras", icon: "camera" },
                run: go("list"),
              },
            ]
          : wireKey(),
    };
  }
  const back = () => {
    if (open === "picture") return false;
    // One camera needs no list.
    const listed = open === "wire" && (read()?.cameras.length ?? 0) > 1;
    go(listed ? "list" : "picture")();
    return true;
  };
  return {
    back,
    sheet() {
      const now = read();
      if (!now)
        return {
          ...{ id: "closed", title: "Cameras", icon: "camera" },
          figure: { art: "lock", value: "No access", tone: "quiet" },
        };
      if (open === "wire") {
        const all = actions.wirable(),
          full = all.filter(({ wired }) => wired).length >= MOST_WIRED;
        return {
          ...{ id: "wire", title: "Wire a camera", icon: "plug" },
          back,
          tiles: all.map(({ id, name, wired }) => ({
            ...{ id, label: name, chosen: wired },
            art: wired ? "check" : "camera",
            tone: wired ? "good" : undefined,
            disabled: !wired && full,
            description: `${name}: ${wired ? "take it off" : "put it on"} this screen`,
            run: () => actions.wire(id, !wired),
          })),
        };
      }
      if (open === "list" && now.cameras.length)
        return {
          ...{ id: "list", title: "Cameras", icon: "camera" },
          back,
          tiles: now.cameras.map((camera) => ({
            ...{ id: camera.id, label: camera.name, art: "camera" },
            chosen: camera === chosenOf(now),
            run() {
              actions.choose(camera.id);
              go("picture")();
            },
          })),
          keys: wireKey(),
        };
      return picture(now);
    },
    room() {
      const now = read(),
        camera = now && chosenOf(now);
      if (!now) return { title: "Cameras", icon: "camera", closed: true };
      if (!camera)
        return { title: "Cameras", icon: "camera", word: "No camera" };
      return {
        ...{ title: camera.name, icon: "camera", through: true },
        tone: STATES[now.state].tone,
        ...(now.state !== "live" && { word: STATES[now.state].word }),
      };
    },
  };
}
