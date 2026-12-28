/** A service desk: the ships of whoever stands at it, and what can be done for each. */
import type { ScreenAction, ScreenTable } from "../parts";
import type { ScreenSource } from "../sheet-view";
import type { ScreenTone } from "../sheet";

export interface ServiceShip {
  readonly id: string;
  readonly name: string;
  readonly berth: string;
  readonly state: { readonly word: string; readonly tone?: ScreenTone };
  readonly services: readonly {
    readonly id: string;
    readonly label: string;
    /** How much of it, and its price. */
    readonly cells: readonly string[];
    readonly run: () => void;
  }[];
}
export function createShipsSource(
  read: () => {
    readonly place: string;
    readonly purse?: string;
    readonly ships: readonly ServiceShip[];
  },
  change: () => void,
): ScreenSource {
  let open: string | undefined;
  const toggle = (id?: string) => {
    open = id;
    change();
  };
  return {
    back() {
      if (!open) return false;
      toggle();
      return true;
    },
    sheet() {
      const { place, purse, ships } = read(),
        table: ScreenTable = {
          columns: [
            { label: "Ship", part: 5 },
            { label: "State", part: 4 },
            { label: "Berth", part: 2 },
          ],
          rows: ships.map(({ id, name, berth, state, services }) => ({
            ...{ id, cells: [name, state.word, berth], tone: state.tone },
            action: services.length
              ? ({
                  ...{ id, label: "Service" },
                  menu: services.map((s) => ({
                    ...s,
                    run: () => {
                      toggle();
                      s.run();
                    },
                  })),
                } satisfies ScreenAction)
              : undefined,
          })),
          ...{ open, toggle },
        };
      return {
        ...{ id: "ships", title: place, icon: "ship", purse },
        ...(ships.length
          ? { table }
          : {
              figure: { art: "ship", value: "No ship here", tone: "quiet" },
            }),
      };
    },
    room: () => ({ title: read().place, icon: "ship", word: "Service" }),
  };
}
