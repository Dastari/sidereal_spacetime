/** The panel of a machine: what it makes, how far it is, and its two or three keys. */
import type { MachineActions, MachineView } from "../../machines/view";
import { laneBusy, type MachineLanes } from "../../machines/lanes";
import { MACHINE_STATES } from "../../machines/status";
import {
  drawItemArt,
  FACILITY_ICONS,
  type MachineArt,
} from "../../machines/parts";
import { nameText } from "../../kit/display/text";
import type { MachineItem } from "../../machines/view";
import type { CanvasUI } from "../../toolkit";
import type {
  ScreenArt,
  ScreenKeyButton,
  ScreenSheet,
  ScreenTile,
  ScreenTone,
} from "../sheet";
import type { ScreenSource } from "../sheet-view";
import type { ScreenAction } from "../parts";
import { orderCard } from "./orders";

const TONES: Partial<Record<string, ScreenTone>> = {
  success: "good",
  warning: "warning",
  danger: "danger",
  neutral: "quiet",
};

export function createMachineSource(
  /** The machine as it is now, and what this person may do with it. */
  look: () => {
    readonly view: MachineView;
    readonly actions: MachineActions;
    /** Of a larger machine; the view and the actions are those of the shown one. */
    readonly lanes?: MachineLanes;
  },
  art: (ui: CanvasUI) => MachineArt,
  options: { readonly window?: () => void; readonly change: () => void },
): ScreenSource {
  let choosing = false,
    /** Of a machine with lanes: one of them is open, else all stand side by side. */
    inLane = false;
  const open = (next: boolean) => {
    choosing = next;
    options.change();
  };
  const back = () => {
    if (choosing) choosing = false;
    else if (inLane) inLane = false;
    else return false;
    options.change();
    return true;
  };
  /** Every lane as an order of its own, with the one thing to do about it now. */
  function lanesPage(v: MachineView, lanes: MachineLanes): ScreenSheet {
    const { window } = options,
      enter = (i: number) => () => {
        lanes.pick(i);
        inLane = true;
        options.change();
      };
    return {
      ...{ id: "lanes", title: v.name, icon: FACILITY_ICONS[v.facility] },
      cards: lanes.views.map((lane, i) => {
        const paused = lane.order?.paused,
          running = lane.order?.active && !paused,
          { pause, start } = look().actions;
        let action: ScreenAction = { id: "open", label: "Open", run: enter(i) };
        if (pause && (paused || running))
          action = {
            id: "pause",
            label: paused ? "Go on" : "Pause",
            ...{ main: paused, pending: lane.pending === "pause" },
            run() {
              // What one may do always belongs to the lane that is picked.
              lanes.pick(i);
              look().actions.pause?.(!paused);
              options.change();
            },
          };
        else if (start) action = { ...action, label: "New order" };
        return { ...orderCard(lane, i + 1, art, action), run: enter(i) };
      }),
      keys: window
        ? [{ id: "window", label: "Full window", icon: "expand", run: window }]
        : [],
    };
  }
  const picture =
    (item: MachineItem): ScreenArt =>
    (ui, r) =>
      drawItemArt(ui, r, item, art(ui));
  const share = (v: MachineView) =>
    v.state === "working" && v.remainingMs !== undefined && v.seconds > 0
      ? Math.min(1, Math.max(0, 1 - v.remainingMs / 1000 / v.seconds))
      : undefined;

  function keysOf(v: MachineView, actions: MachineActions): ScreenKeyButton[] {
    const key = (
      id: string,
      label: string,
      run: (() => void) | undefined,
      icon: ScreenKeyButton["icon"],
      variant: ScreenKeyButton["variant"] = "secondary",
    ): ScreenKeyButton[] =>
      run
        ? [{ ...{ id, label, run, icon, variant }, pending: v.pending === id }]
        : [];
    const { order, output } = v,
      stop = v.stop?.action,
      running = order?.active && !order.paused,
      collect = output.count
        ? key(
            "collect",
            "Take out",
            actions.collect,
            "crate",
            stop === "collect" ? "primary" : "secondary",
          )
        : [];
    if (order?.paused)
      return [
        ...key("stop", "Stop", actions.cancel, "stop", "danger"),
        ...collect,
        ...key(
          "pause",
          "Go on",
          actions.pause && (() => actions.pause!(false)),
          "play",
          "primary",
        ),
      ];
    if (running)
      return [
        ...collect,
        ...key(
          "pause",
          "Pause",
          actions.pause && (() => actions.pause!(true)),
          "pause",
        ),
      ];
    if (actions.start)
      return [
        ...collect,
        {
          ...{ id: "start", label: "Start", icon: "play", variant: "primary" },
          ...{ run: actions.start, disabled: order?.limit === 0 },
        },
      ];
    return actions.setOn
      ? [
          ...collect,
          ...key(
            "on",
            v.on ? "Turn off" : "Turn on",
            () => actions.setOn!(!v.on),
            "power",
            v.on ? "secondary" : "primary",
          ),
        ]
      : collect;
  }
  function home(
    v: MachineView,
    actions: MachineActions,
    lane?: number,
  ): ScreenSheet {
    const state = MACHINE_STATES[v.state],
      tiles: ScreenTile[] = v.inputs.map((input) => {
        const stack = v.carried?.find(
            ({ definitionId }) => definitionId === input.item.id,
          ),
          short = input.count + input.staged < input.batch;
        return {
          ...{ id: "in-" + input.item.id, label: nameText(input.item.name) },
          value: `${input.count + input.staged}/${input.batch}`,
          tone: short ? "warning" : "good",
          ...(stack &&
            actions.load &&
            input.room !== 0 && {
              run: () => actions.load!(stack),
              description: "Put in " + input.item.name,
            }),
        };
      });
    // Beside the other keys, or tiles of their own where those are three already.
    const keys = keysOf(v, actions);
    for (const more of [
      actions.choose &&
        v.recipes.length > 1 && {
          ...{ id: "choose", label: "Make other", run: () => open(true) },
          icon: "list-ordered" as const,
        },
      options.window && {
        ...{ id: "window", label: "Full window", run: options.window },
        icon: "expand" as const,
      },
    ]) {
      if (!more) continue;
      if (keys.length < 3) keys.unshift(more);
      else tiles.push({ ...more, art: more.icon });
    }
    return {
      ...(lane === undefined
        ? { id: "machine", title: v.name }
        : { id: "lane", title: `Lane ${lane + 1}`, back }),
      icon: state.icon,
      figure: {
        art: picture(v.output.item),
        // Without an order nothing is missing.
        value:
          lane === undefined || laneBusy(v)
            ? state.label
            : v.output.count
              ? "Done"
              : "No order",
        label: nameText(v.output.item.name),
        tone: lane === undefined || laneBusy(v) ? TONES[state.tone] : "quiet",
        share: share(v),
      },
      ...{ tiles, keys },
    };
  }
  return {
    back,
    wake() {
      const { view, lanes } = look();
      return (lanes?.views ?? [view]).some((v) => share(v) !== undefined)
        ? 500
        : undefined;
    },
    sheet() {
      const { view: v, actions, lanes } = look();
      const several = lanes && lanes.views.length > 1;
      if (several && !inLane && !choosing) return lanesPage(v, lanes);
      if (!choosing) return home(v, actions, several ? lanes.shown : undefined);
      return {
        ...{ id: "choose", title: "Make", icon: "list-ordered", back },
        tiles: v.recipes.map((product) => {
          const item = v.itemOf(product.id);
          return {
            ...{
              id: product.id,
              label: nameText(item.name),
              art: picture(item),
            },
            chosen: product.id === v.product.id,
            run: () => {
              actions.choose!(product.id);
              open(false);
            },
          };
        }),
      };
    },
    room() {
      const v = look().view,
        state = MACHINE_STATES[v.state];
      return {
        ...{ title: v.process, icon: state.icon, tone: TONES[state.tone] },
        picture: (ui, r) => drawItemArt(ui, r, v.output.item, art(ui)),
        ...(v.output.count
          ? { value: String(v.output.count), word: "ready" }
          : { word: state.label }),
      };
    },
  };
}
