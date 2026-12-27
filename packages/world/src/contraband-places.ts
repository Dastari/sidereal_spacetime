/**
 * Server only (#718): where contraband changes hands on a station, for how much,
 * and how likely a scan finds it. Never import this into a client package, and
 * never name a place in one: `contraband-secrecy.test.ts` looks for both.
 *
 * Points are in the frame of the room's wing, metres. All numbers are the
 * coordinator's defaults.
 */
import { RESTRICTED_TRADE as terms } from "@sidereal/content/economy-private";
export interface ContactOffer {
  readonly definitionId: string;
  readonly price: number;
  /** For each character, each day. */
  readonly perDay: number;
}
export interface Contact {
  readonly id: string;
  readonly place: string;
  readonly sells: boolean;
  readonly offers: readonly ContactOffer[];
}
export interface HiddenContact extends Contact {
  readonly room: string;
  /** Where somebody stands to use it. */
  readonly stand: readonly [number, number];
  /** The piece of furniture that it is. */
  readonly piece: {
    readonly kind: string;
    readonly at: readonly [number, number];
  };
}
export const CONTACT_REACH_M = 1.2;
export const HIDDEN_CONTACTS: Readonly<
  Record<string, readonly HiddenContact[]>
> = {
  keystone: [
    {
      id: "mess-machine",
      place: "Drinks machine with a second slot",
      room: "mess",
      stand: [82.4, 21.5],
      piece: { kind: "vend.drink", at: [83.38, 21.5] },
      sells: true,
      offers: [
        {
          definitionId: "contraband-bilgefire",
          get price() {
            return terms.purchase;
          },
          get perDay() {
            return terms.bought;
          },
        },
      ],
    },
    {
      id: "arrivals-locker",
      place: "Locker with a false back",
      room: "arrivals",
      stand: [112.65, 107.4],
      piece: { kind: "locker.row.2", at: [112.65, 106.47] },
      sells: false,
      offers: [
        {
          definitionId: "contraband-bilgefire",
          get price() {
            return terms.sale;
          },
          get perDay() {
            return terms.sold;
          },
        },
      ],
    },
  ],
};

/** Both desks are open to everybody. A walk between them must never
 * earn the premium for smuggling through a checkpoint. */
export const PORT_CONTACTS = [
  {
    id: "port-stores",
    shop: "outpost-trader",
    place: "Buy Bilgefire",
    sells: true,
    offers: [
      {
        definitionId: "contraband-bilgefire",
        get price() {
          return Math.max(terms.purchase, terms.sale);
        },
        get perDay() {
          return terms.bought;
        },
      },
    ],
  },
  {
    id: "port-workshop",
    shop: "freight",
    place: "Sell Bilgefire",
    sells: false,
    offers: [
      {
        definitionId: "contraband-bilgefire",
        get price() {
          return Math.min(terms.purchase, terms.sale);
        },
        get perDay() {
          return terms.sold;
        },
      },
    ],
  },
] as const;

export type ScanKind = "arch" | "patrol";
/** Chance that one scan finds goods in an open bag. */
export const SCAN_FINDS: Readonly<Record<ScanKind, number>> = {
  get arch() {
    return terms.arch;
  },
  get patrol() {
    return terms.patrol;
  },
};
/** How long a scan that found nothing counts for the same goods. */
export const SCAN_REMEMBERS_MS = 30 * 60_000;
export const PATROL_SCAN_M = 8;
/** Lines that scan whoever walks over them, by station plan. */
export const SCAN_LINES: Readonly<
  Record<string, readonly { readonly room: string; readonly y: number }[]>
> = { keystone: [{ room: "security", y: 103.5 }] };
