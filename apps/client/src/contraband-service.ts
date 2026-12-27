import { nameText } from "@sidereal/canvas-ui/kit";
import type { EffectStatus } from "@sidereal/canvas-ui/effect-status";
import {
  type ContrabandView,
  createContrabandWindow,
} from "@sidereal/canvas-ui/contraband-window";
import { createLawWindow, type LawView } from "@sidereal/canvas-ui/law-window";
import type { InventoryState } from "@sidereal/canvas-ui";
import {
  isContraband,
  LAW,
  LAW_ROOMS,
  substance,
} from "@sidereal/content/contraband";
import { CREDITS } from "@sidereal/content/currencies";
import { inventoryDefinition } from "@sidereal/content/inventory";
import type { DbConnection } from "@sidereal/net";
import { activeCharacter } from "./character-roster";
import { createOperationId } from "./operation-id";
import { createOrders } from "./station-shop-service";
import { purse } from "./wallet-service";

/**
 * Contraband and the law in the client (#718). The server sends an offer only to
 * who stands right beside a hidden place, and a case only when a scan found
 * something. This file knows neither places nor chances and must stay that way.
 */
interface Host {
  close(): void;
  invalidate(): void;
  inventory(): InventoryState;
}
const first = <T>(rows: Iterable<T>): T | undefined => [...rows][0];
const front = (connection: DbConnection) => ({
  balance: purse(connection, CREDITS)?.balance,
  connected: connection.isActive && !!activeCharacter(connection.db)?.connected,
});

/** What "use" does beside a hidden place, or for a person the Watch waits for. */
export function contrabandPrompt(
  connection: DbConnection,
  here?: { planId: string; room?: string },
): { panel: string; label: string } | undefined {
  const found = first(connection.db.ownLawCase.iter());
  if (found?.stage === "waiting")
    return { panel: "law", label: "Interview room" };
  if (
    found?.stage === "open" &&
    here?.room &&
    LAW_ROOMS[here.planId]?.answer.includes(here.room)
  )
    return { panel: "law", label: `Answer the ${LAW.name}` };
  // At a public counter the offer is a second action on the person serving.
  if (here?.planId === "nelcynda") return;
  const offer = first(connection.db.ownContrabandOffers.iter());
  return offer && { panel: "contraband", label: offer.place };
}

export function openContrabandService(connection: DbConnection, host: Host) {
  const { db } = connection,
    orders = createOrders(connection, host);
  let last: ContrabandView | undefined;
  function read(): ContrabandView {
    const rows = [...db.ownContrabandOffers.iter()],
      items = host.inventory().items;
    const state = { ...front(connection), ...orders.state() };
    // They walked away: what they saw stays on the screen, out of reach.
    if (!rows.length)
      return {
        ...(last ?? {
          name: "",
          sign: "",
          icon: "store",
          accent: "amber",
          sells: true,
          offers: [],
        }),
        ...state,
        closed: "Nothing here now",
      };
    const { place, sells } = rows[0]!;
    last = {
      ...state,
      name: place,
      sign: sells ? "FOR SALE" : "WANTED",
      icon: sells ? "bowl" : "backpack",
      accent: "amber",
      sells,
      offers: rows.flatMap((o) => {
        const definition = inventoryDefinition(o.definitionId);
        return definition
          ? [
              {
                definition,
                price: o.price,
                left: o.left,
                carried: items
                  .filter((i) => i.definitionId === o.definitionId)
                  .reduce((sum, i) => sum + (i.quantity ?? 1), 0),
              },
            ]
          : [];
      }),
    };
    return last;
  }
  const display = createContrabandWindow(read, {
    trade(definitionId, price) {
      const sells = first(db.ownContrabandOffers.iter())?.sells,
        { items, revision } = host.inventory(),
        name = nameText(inventoryDefinition(definitionId)?.name ?? "it"),
        order = {
          expectedPrice: BigInt(price),
          expectedRevision: BigInt(revision),
          operationId: createOperationId(),
        };
      if (sells)
        void orders.send(`Bought ${name}`, () =>
          connection.reducers.buyContraband({ definitionId, ...order }),
        );
      else {
        const item = items.find((i) => i.definitionId === definitionId);
        if (item)
          void orders.send(`Sold ${name}`, () =>
            connection.reducers.sellContraband({ itemId: item.id, ...order }),
          );
      }
    },
    close: host.close,
  });
  return {
    display,
    dispose() {
      orders.dispose();
      display.dispose();
    },
  };
}

const goodsOf = (json: string): LawView["goods"] => {
  try {
    return (JSON.parse(json) as [string, number][]).flatMap(([id, count]) => {
      const definition = isContraband(id) && inventoryDefinition(id);
      return definition ? [{ definition, count }] : [];
    });
  } catch {
    return [];
  }
};
export function openLawService(
  connection: DbConnection,
  host: Host & {
    here(): { planId: string; room?: string } | undefined;
    now?(): number;
  },
) {
  const { db } = connection,
    orders = createOrders(connection, host),
    now = host.now ?? (() => performance.now());
  // The server counts once a second; between two rows the clock runs here.
  let counted = { left: -1, at: 0 };
  function read(): LawView {
    const row = first(db.ownLawCase.iter()),
      here = host.here(),
      waiting = row?.stage === "waiting";
    if (row && row.waitLeftMs !== counted.left)
      counted = { left: row.waitLeftMs, at: now() };
    const gone = waiting ? Math.min(1_500, now() - counted.at) : 0;
    return {
      ...front(connection),
      ...orders.state(),
      name: LAW.name,
      sign: waiting ? "PLEASE WAIT" : row ? "CONTRABAND" : "FREE TO GO",
      icon: "shield",
      accent: "cyan",
      waiting,
      goods: goodsOf(row?.goodsJson ?? "[]"),
      finds: row?.finds ?? 0,
      fine: row?.fine ?? 0,
      waitMs: row?.waitMs ?? 0,
      waitLeftMs: Math.max(0, (row?.waitLeftMs ?? 0) - gone),
      here: !!(
        row &&
        here?.room &&
        LAW_ROOMS[here.planId]?.answer.includes(here.room)
      ),
    };
  }
  const display = createLawWindow(read, {
    answer: (choice) =>
      void orders.send("", () =>
        connection.reducers.answerLaw({
          choice,
          expectedRevision: BigInt(host.inventory().revision),
          operationId: createOperationId(),
        }),
      ),
    leave: () =>
      void orders.send("", () => connection.reducers.leaveInterview({})),
    close: host.close,
  });
  return {
    display,
    dispose() {
      orders.dispose();
      display.dispose();
    },
  };
}

/** The `own_substance_state` row. */
export interface OwnSubstanceRow {
  characterId: string;
  substanceId: string;
  startedMicros: bigint;
  boostUntilMicros: bigint;
  comedownFromMicros: bigint;
  comedownUntilMicros: bigint;
}
/** Server moments on this device's clock. What starts while we watch is timed from
 * its arrival; only what was there before has to trust the device's own clock. */
export function createSubstanceClock(
  now = () => performance.now(),
  wallMicros = () => BigInt(Date.now()) * 1000n,
) {
  let started = 0n,
    at = 0,
    primed = false;
  return (
    row: OwnSubstanceRow | undefined,
    loaded = true,
  ): readonly EffectStatus[] => {
    if (!loaded) {
      primed = false;
      return [];
    }
    const seen = primed;
    primed = true;
    if (!row) {
      started = 0n;
      return [];
    }
    if (row.startedMicros !== started) {
      started = row.startedMicros;
      at =
        now() -
        (seen
          ? 0
          : Math.max(0, Number(wallMicros() - row.startedMicros) / 1000));
    }
    const moment = (micros: bigint) =>
        at + Number(micros - row.startedMicros) / 1000,
      name = substance(row.substanceId)?.name,
      from = moment(row.comedownFromMicros);
    return [
      {
        effect: "boost" as const,
        name,
        startedAt: at,
        endsAt: moment(row.boostUntilMicros),
      },
      ...(from <= now()
        ? [
            {
              effect: "comedown" as const,
              startedAt: from,
              endsAt: moment(row.comedownUntilMicros),
            },
          ]
        : []),
    ].filter((e) => e.endsAt > now());
  };
}
