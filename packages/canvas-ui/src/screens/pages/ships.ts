/** A service desk: the ships of whoever stands at it, and what can be done for each. The
 * server decides every order and its price. */
import { nameText } from "../../kit/display/text";
import {
  repairQuote,
  NO_REPAIR_OFFER,
  type StationRepair,
  type RepairResult,
} from "../../station-repair";
import type { ScreenAction, ScreenTable } from "../parts";
import type { ScreenSource } from "../sheet-view";
import type { ScreenSheet, ScreenTone } from "../sheet";

export interface ServiceShip {
  readonly id: string;
  readonly name: string;
  readonly berth: string;
  readonly state: { readonly word: string; readonly tone?: ScreenTone };
  readonly progress?: string;
  readonly report?: RepairResult;
  readonly services: readonly {
    readonly id: string;
    readonly label: string;
    readonly repair?: StationRepair;
    /** How much of it, and its price. */
    readonly cells: readonly string[];
    readonly run: () => void;
  }[];
}
export interface ServiceNow {
  readonly place: string;
  readonly purse?: string;
  readonly ships: readonly ServiceShip[];
  /** An order is on its way. */
  readonly pending?: boolean;
  /** What the server said to the last one. */
  readonly answer?: { readonly text: string; readonly refused?: boolean };
}
export function createShipsSource(
  read: () => ServiceNow,
  change: () => void,
): ScreenSource {
  let open: string | undefined,
    review: string | undefined,
    /** What was ordered, until its answer was read. */
    asked:
      | {
          ship: string;
          what: string;
          price?: string;
          repairShip?: string;
          prior?: bigint;
        }
      | undefined;
  const toggle = (id?: string) => {
    open = id;
    change();
  };
  const goOn = () => {
    asked = undefined;
    change();
  };
  const closeReview = () => {
    review = undefined;
    change();
  };
  function order(ship: ServiceShip, service: ServiceShip["services"][number]) {
    asked = {
      ship: nameText(ship.name),
      what: service.label,
      price: service.cells.at(-1),
      repairShip: service.repair && ship.id,
      prior: ship.report?.endedMicros,
    };
    review = undefined;
    toggle();
    service.run();
  }
  return {
    back() {
      if (review) {
        closeReview();
        return true;
      }
      if (asked && !read().pending) goOn();
      else if (open) toggle();
      else return false;
      return true;
    },
    sheet(): ScreenSheet {
      const { place, purse, ships, pending, answer } = read(),
        head = { title: place, icon: "ship", purse } as const;
      if (review) {
        // Look up the current quote each frame. A new queue can withdraw it.
        const ship = ships.find((s) => s.id === review),
          service = ship?.services.find((s) => s.repair),
          offer = service?.repair;
        return {
          ...head,
          id: "repair-review",
          title: ship ? nameText(ship.name) : "Repair",
          back: closeReview,
          ...(offer
            ? repairQuote(offer, ship?.report)
            : { text: ship?.progress ?? NO_REPAIR_OFFER }),
          keys:
            ship && service && offer?.affordable
              ? [
                  {
                    id: "repair",
                    label: "Repair",
                    variant: "primary",
                    disabled: pending,
                    run: () => order(ship, service),
                  },
                ]
              : [],
        };
      }
      if (asked && answer && !pending) {
        const { ship, what, price, repairShip } = asked,
          { refused } = answer,
          current = ships.find((s) => s.id === repairShip),
          remaining = current?.services.find((s) => s.repair)?.repair,
          result =
            !refused &&
            !current?.progress &&
            current?.report?.endedMicros !== asked.prior
              ? current?.report
              : undefined,
          text = result
            ? result.text +
              (remaining ? `. ${remaining.repairs} still damaged.` : "")
            : repairShip && !refused
              ? (current?.progress ??
                (remaining
                  ? `${remaining.repairs} still damaged.`
                  : NO_REPAIR_OFFER))
              : answer.text;
        return {
          ...{ ...head, id: "answer", text },
          figure: {
            ...{
              art: refused
                ? "close"
                : result && result.status !== "Complete"
                  ? "repair"
                  : "check",
              label: `${what}, ${ship}`,
            },
            value: refused
              ? "Refused"
              : repairShip
                ? (result?.status ?? "Order accepted")
                : price
                  ? `Paid ${price}`
                  : "Done",
            tone: refused
              ? "danger"
              : result && result.status !== "Complete"
                ? "warning"
                : "good",
          },
          keys: [
            { id: "again", label: "Go on", variant: "primary", run: goOn },
          ],
        };
      }
      const table: ScreenTable = {
        columns: [
          { label: "Ship", part: 5 },
          { label: "State", part: 4 },
          { label: "Berth", part: 2 },
        ],
        rows: ships.map((ship) => {
          const { id, name, berth, state, services } = ship;
          return {
            ...{
              id,
              cells: [nameText(name), state.word, berth],
              tone: state.tone,
            },
            action: services.length
              ? ({
                  // The dialog says that it is on its way.
                  ...{ id, label: "Service", disabled: pending },
                  menu: services.map((s) => ({
                    ...s,
                    run: () => {
                      if (s.repair && s.repair.affordable < s.repair.repairs) {
                        review = id;
                        toggle();
                      } else order(ship, s);
                    },
                  })),
                } satisfies ScreenAction)
              : undefined,
          };
        }),
        ...{ open, toggle },
      };
      return {
        ...{ ...head, id: "ships" },
        wait:
          asked && pending
            ? {
                ...{ art: "ship", title: `${asked.what}, ${asked.ship}` },
                text: asked.price && `The station takes ${asked.price}`,
              }
            : undefined,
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
/** The berths of a station, and beside them the own ships of whoever has one here. To
 * everybody else, and to the room, it is the list of the berths alone. */
export function createServiceSource(
  berths: ScreenSource,
  read: () => ServiceNow,
  change: () => void,
): ScreenSource {
  const ships = createShipsSource(read, change);
  let at: "ships" | "berths" = "ships";
  const mine = () => at === "ships" && !!read().ships.length;
  return {
    back: () => (mine() ? ships : berths).back?.() ?? false,
    sheet() {
      const now = (mine() ? ships : berths).sheet();
      return !read().ships.length
        ? now
        : {
            ...now,
            tabs: (["ships", "berths"] as const).map((id) => ({
              ...{ id, label: id === "ships" ? "Ships" : "Berths" },
              chosen: id === at,
              run() {
                at = id;
                change();
              },
            })),
          };
    },
    room: berths.room,
  };
}
