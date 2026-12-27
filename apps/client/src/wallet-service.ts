import {
  createWalletWindow,
  type WalletView,
} from "@sidereal/canvas-ui/wallet-window";
import { hostile } from "@sidereal/canvas-ui/factions";
import {
  CHIT_FACTIONS,
  type ChitFaction,
  chitsOf,
  CREDITS,
  type Currency,
  currencyInfo,
  LODESTARS,
} from "@sidereal/content/currencies";
import type { DbConnection } from "@sidereal/net";
import { activeCharacter } from "./character-roster";

type Rows = Pick<DbConnection, "db">;

/** What the player has of one kind of money. Undefined while it is not known. */
export function purse({ db }: Rows, currency: Currency) {
  const actor = activeCharacter(db);
  const wallet = [...db.ownCharacterWallet.iter()].find(
    (w) => w.characterId === actor?.id,
  );
  if (!wallet) return undefined;
  if (currency === CREDITS)
    return { balance: Number(wallet.credits), earned: 0 };
  // No row of the server: never had any.
  const row = [...db.ownCurrencies.iter()].find((r) => r.currency === currency);
  return {
    balance: Number(row?.balance ?? 0),
    earned: Number(row?.earned ?? 0),
  };
}
/** Whether a faction does not deal with the player now. The server checks it again. */
export function atWarWith({ db }: Rows, faction: ChitFaction) {
  const row = [...db.ownFactions.iter()].find((f) => f.id === faction);
  return !!row && (row.hostile ?? hostile(row));
}

/** Why money came or went, as the server writes it down. */
const REASONS: Readonly<Record<string, string>> = {
  patrol: "Patrol flown",
  "player-trade": "Trade with a player",
  "shop-buy": "Bought in a shop",
  "shop-sell": "Sold in a shop",
  order: "Goods brought to a station",
  "haul-deposit": "Deposit for a crate",
  "haul-back": "Deposit back",
  haul: "Crate hauled",
  "ship-rearm": "Ship rearmed",
  "ship-fuel": "Fuel for a ship",
  "ship-repair": "Repair of a ship",
  "ship-repair-stopped": "Unused material of a repair",
  "station-purchase": "Station",
  "new-character": "Starting credits",
  grant: "Grant",
  "test-allowance": "Test credits",
  "contraband-buy": "Private purchase",
  "contraband-sell": "Private sale",
  "law-fine": "Fine paid",
  developer: "Changed by a game designer",
  "jump-gate": "Jump gate",
  quest: "Quest finished",
  gift: "Gift",
  talk: "Paid in a talk",
};
export const reasonText = (reason: string, delta: number) =>
  REASONS[reason] ?? (delta < 0 ? "Payment" : "Income");
export function agoText(ms: number) {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

/** Whether the wallet window has more to show than the credits every shop shows. */
export const hasWallet = ({ db }: Rows) =>
  !db.ownCurrencies.iter().next().done ||
  !db.ownCurrencyChanges.iter().next().done;

export function walletView(connection: DbConnection, now: number): WalletView {
  const { db } = connection;
  const stars = [...db.ownCurrencies.iter()].find(
    (r) => r.currency === LODESTARS,
  );
  return {
    connected: connection.isActive,
    credits: purse(connection, CREDITS)?.balance,
    chits: (Object.keys(CHIT_FACTIONS) as ChitFaction[]).map((faction) => ({
      faction,
      ...(purse(connection, chitsOf(faction)) ?? { balance: 0, earned: 0 }),
      atWar: atWarWith(connection, faction),
    })),
    lodestars: stars && Number(stars.balance),
    changes: [...db.ownCurrencyChanges.iter()]
      .sort((a, b) => Number(b.createdMicros - a.createdMicros))
      .flatMap((c) => {
        const info = currencyInfo(c.currency);
        const delta = Number(c.delta);
        // Money this client does not know yet.
        return info && delta
          ? [
              {
                id: c.id,
                currency: info.id,
                delta,
                text: reasonText(c.reason, delta),
                when: agoText(now - Number(c.createdMicros / 1000n)),
              },
            ]
          : [];
      }),
  };
}

export function openWalletService(connection: DbConnection, close: () => void) {
  const display = createWalletWindow(() => walletView(connection, Date.now()), {
    close,
  });
  return { display, dispose: () => display.dispose() };
}
