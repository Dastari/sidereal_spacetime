/** A station switchboard and the drone range. The window and the page share
 * readings, choices and requests. A passer-by sees only the device symbol. */
import { inventoryDefinition } from "@sidereal/content/inventory";
import { MAX_DRONES, MAX_DRONE_LEVEL } from "@sidereal/sim/drones";
import type { ComponentControlState } from "../../component-control";
import {
  FIRST_ORDER,
  droneChoices,
  fallText,
  prizeRows,
  type DroneConsoleState,
  type DroneConsoleActions,
  type DroneOrder,
} from "../../drone-console";
import { nameText } from "../../kit/display/text";
import type { ScreenSheet, ScreenTile } from "../sheet";
import type { ScreenSource } from "../sheet-view";

type Options = { window: () => void; change: () => void };
const full = (options: Options) => ({
  id: "window",
  label: "Window",
  icon: "expand" as const,
  run: options.window,
});
export function createSwitchSource(
  read: () => ComponentControlState,
  flip: (id: string, on: boolean) => void,
  options: Options,
): ScreenSource {
  let selected: string | undefined;
  const back = () => {
    if (!selected) return false;
    selected = undefined;
    options.change();
    return true;
  };
  return {
    room: () => ({ title: "Power", icon: "bolt" }),
    back,
    sheet(): ScreenSheet {
      const s = read(),
        title = "Station power",
        icon = "bolt";
      if (!s.ready || s.empty)
        return {
          id: "off",
          title,
          short: "Power",
          icon,
          text: s.empty?.detail ?? "Waiting for readings",
        };
      const entries = [...s.breakers, ...s.entries],
        device = s.entries.find((e) => e.id === selected),
        pick = device ?? s.breakers.find((e) => e.id === selected);
      if (pick) {
        const parts = device?.figures ?? [];
        const refusal =
          pick.refusal ||
          (device && !device.switchable ? "No switch here" : undefined);
        const next = !pick.on;
        return {
          id: pick.id,
          title: nameText(pick.name),
          icon,
          back,
          headline: s.error || refusal || pick.state,
          headlineTone: s.error || refusal ? "warning" : undefined,
          tiles: parts.map(({ label, value }, i) => ({
            id: String(i),
            label,
            value,
          })),
          text: !parts.length && device ? device.missing.join(". ") : undefined,
          keys: [
            {
              id: "switch",
              icon: "bolt",
              label: next ? "Switch on" : "Switch off",
              disabled: !!s.pending || !!refusal,
              pending: s.pending === pick.id,
              run: () => flip(pick.id, next),
            },
            full(options),
          ],
        };
      }
      return {
        id: "switchboard",
        title,
        short: "Power",
        icon,
        headline: s.error || s.alerts[0]?.title,
        tiles: [
          ...s.meters.map(({ label, text }, i) => ({
            id: "meter-" + i,
            label,
            value: text,
          })),
          ...entries.map((e) => ({
            id: e.id,
            label: nameText(e.name),
            value: e.state,
            run: () => {
              selected = e.id;
              options.change();
            },
          })),
        ],
        keys: [full(options)],
      };
    },
  };
}

type ArenaPage = "setup" | "scores" | "falls" | "prizes";
export function createArenaSource(
  read: () => DroneConsoleState,
  actions: DroneConsoleActions,
  options: Options,
  start: ArenaPage,
): ScreenSource {
  const order = { ...FIRST_ORDER };
  let page = start,
    field: keyof DroneOrder | undefined;
  const go = (next: ArenaPage) => {
    page = next;
    field = undefined;
    options.change();
  };
  const back = () => {
    if (!field && page === start) return false;
    go(field ? page : start);
    return true;
  };
  const other = (label: string, next: ArenaPage) => ({
    id: next,
    icon: next === "prizes" ? ("gift" as const) : ("history" as const),
    label,
    run: () => go(next),
  });
  const numbers = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      label: String(i + 1),
      value: i + 1,
    }));
  return {
    room: () => ({ title: "Arena", icon: "drone" }),
    back,
    sheet(): ScreenSheet {
      const s = read(),
        disabled = !!(s.pending || s.blocked),
        common = {
          headline: s.error || s.blocked,
          icon: "drone" as const,
          back: page !== start || field ? back : undefined,
        };
      if (page === "scores")
        return {
          ...common,
          id: page,
          title: "Damage board",
          short: "Damage",
          tiles: s.scores.map((row) => ({
            id: row.id,
            label: nameText(row.name),
            value: Math.round(row.damage) + " · " + row.kills + " kills",
          })),
          text: s.scores.length ? undefined : "No scores yet",
          keys: [
            other("Last hits", "falls"),
            other("Prizes", "prizes"),
            full(options),
          ],
        };
      if (page === "falls")
        return {
          ...common,
          id: page,
          title: "Last hits",
          tiles: s.falls.map((f) => ({
            id: f.id,
            label: nameText(f.drone),
            value: fallText(f),
          })),
          keys: [other("Scores", "scores"), full(options)],
        };
      if (page === "prizes") {
        const prizes = droneChoices.side
          .flatMap((side) => prizeRows(side.value, s.prizes))
          .sort(
            (a, b) => Number(b.state === "won") - Number(a.state === "won"),
          );
        return {
          ...common,
          id: page,
          title: "Prizes",
          tiles: prizes.map((p) => ({
            id: p.definitionId,
            label: nameText(inventoryDefinition(p.definitionId).name),
            value:
              p.state === "won"
                ? "Collect"
                : p.state === "collected"
                  ? "Collected"
                  : "Level " + p.level,
            disabled: disabled || p.state !== "won",
            run: () => actions.collect(p.definitionId),
          })),
          keys: [full(options)],
        };
      }
      const fields: ScreenTile[] = [];
      let choices: ScreenSheet | undefined;
      function setting<K extends keyof DroneOrder>(
        key: K,
        label: string,
        values: readonly { value: DroneOrder[K]; label: string }[],
      ) {
        if (field === key)
          choices = {
            ...common,
            id: key,
            title: label,
            tiles: values.map(({ label, value }, i) => ({
              id: String(i),
              label: nameText(label),
              chosen: order[key] === value,
              run: () => {
                order[key] = value;
                go("setup");
              },
            })),
          };
        fields.push({
          id: key,
          label,
          value: nameText(
            values.find((v) => v.value === order[key])?.label ?? "",
          ),
          run: () => {
            field = key;
            options.change();
          },
        });
      }
      setting("droneType", "Drone", droneChoices.droneType);
      setting("count", "How many", numbers(MAX_DRONES));
      setting("level", "Level", [
        { label: "Match mine", value: 0 },
        ...numbers(MAX_DRONE_LEVEL),
      ]);
      setting("side", "Fight as", droneChoices.side);
      setting("behaviour", "Behaviour", droneChoices.behaviour);
      setting("armourId", "Armour", s.armour);
      setting("fire", "Fires back", droneChoices.fire);
      setting("returns", "Comes back", droneChoices.returns);
      if (choices) return choices;
      fields.push(
        {
          id: "ammo",
          label: "My ammunition",
          value: s.endlessAmmo ? "Endless" : "Limited",
          disabled,
          run: () => actions.ammo(!s.endlessAmmo),
        },
        other("Damage board", "scores"),
        other("Prizes", "prizes"),
      );
      return {
        ...common,
        id: page,
        title: "Drone console",
        short: "Drones",
        headline:
          common.headline || `${s.standing} in the arena · Room for ${s.room}`,
        tiles: fields,
        keys: [
          {
            id: "spawn",
            icon: "play",
            label: "Send",
            disabled: disabled || order.count > s.room,
            run: () => actions.spawn({ ...order }),
          },
          {
            id: "clear",
            icon: "trash",
            label: "Clear",
            disabled: disabled || !(s.standing || s.wave),
            run: actions.clear,
          },
          full(options),
        ],
      };
    },
  };
}

/** A bedside reader only has the vitals of the person using it. No patient
 * identity, nearby characters or health values enter the room picture. */
export function createVitalsSource(
  read: () =>
    | Pick<
        import("../../combat-feedback").VitalsFeedback,
        "health" | "maxHealth" | "radiationDose" | "radiationExposed"
      >
    | undefined,
): ScreenSource {
  return {
    room: () => ({ title: "Medical", icon: "heart" }),
    sheet() {
      const v = read();
      const head = { id: "vitals", title: "My vitals", icon: "heart" } as const;
      if (!v) return { ...head, text: "Waiting for readings" };
      return {
        ...head,
        figure: {
          art: "heart",
          label: "Health",
          value: Math.ceil(v.health) + " / " + Math.ceil(v.maxHealth),
          share: v.health / Math.max(1, v.maxHealth),
        },
        tiles: [
          {
            id: "dose",
            label: "Radiation dose",
            value: Math.floor(v.radiationDose ?? 0) + "%",
          },
          {
            id: "exposed",
            label: "Exposure",
            value: v.radiationExposed ? "Leave now" : "Clear",
            tone: v.radiationExposed ? "danger" : "good",
          },
        ],
      };
    },
  };
}
