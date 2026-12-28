/** The panel of a machine: what it makes, how far it is, and its two or three keys. */
import type { MachineActions, MachineView } from "../../machines/view";
import { laneBusy, laneLine, type MachineLanes } from "../../machines/lanes";
import { MACHINE_STATES } from "../../machines/status";
import { drawItemArt, type MachineArt } from "../../machines/parts";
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
  let choosing = false;
  const open = (next: boolean) => {
    choosing = next;
    options.change();
  };
  const back = () => {
    if (!choosing) return false;
    open(false);
    return true;
  };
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
    lanes?: MachineLanes,
  ): ScreenSheet {
    const state = MACHINE_STATES[v.state],
      parts: ScreenTile[] = v.inputs.map((input) => {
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
    const tiles =
      lanes && lanes.views.length > 1
        ? [
            ...lanes.views.map((lane, i): ScreenTile => ({
              ...{ id: `lane-${i + 1}`, label: `Lane ${i + 1}` },
              value: laneBusy(lane)
                ? MACHINE_STATES[lane.state].label
                : laneLine(lane),
              chosen: i === lanes.shown,
              tone: laneBusy(lane)
                ? TONES[lane.stop?.tone ?? MACHINE_STATES[lane.state].tone]
                : "quiet",
              run: () => {
                lanes.pick(i);
                options.change();
              },
            })),
            ...parts,
          ]
        : parts;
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
      ...{ id: "machine", title: v.name, icon: state.icon },
      figure: {
        ...{ art: picture(v.output.item), value: state.label },
        label: nameText(v.output.item.name),
        ...{ tone: TONES[state.tone], share: share(v) },
      },
      ...{ tiles, keys },
    };
  }
  return {
    back,
    wake() {
      const v = look().view;
      return share(v) === undefined ? undefined : 500;
    },
    sheet() {
      const { view: v, actions, lanes } = look();
      if (!choosing) return home(v, actions, lanes);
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
