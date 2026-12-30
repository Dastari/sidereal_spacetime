import type { TalentNode } from "@sidereal/content/progression";
import type { ChatLink } from "@sidereal/content/chat-links";
import type { Currency } from "@sidereal/content/currencies";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { EmblemId } from "@sidereal/content/ship-prefab";
import type { KitIcon } from "../kit/display/icon";
import type { SummaryCard } from "../kit/overlays/popover";
import { uiTheme } from "@sidereal/ui/theme";
import { palette } from "../toolkit";

/** What a talk shows (#879). The server sends only this node and the answers this player may see;
 * nothing here can tell what an answer does. */
export type TalkLink =
  | { readonly kind: "skill"; readonly node: TalentNode }
  | {
      readonly kind: "item";
      readonly definition: InventoryDefinition;
      readonly snapshot?: Extract<ChatLink, { kind: "item" }>;
    }
  | {
      readonly kind: "quest" | "place" | "person" | "faction";
      readonly id: string;
      readonly card: SummaryCard;
      /** A place can be put on the player's map. */
      readonly pin?: () => void;
    }
  | {
      readonly kind: "money";
      readonly currency: Currency;
      readonly amount: number;
    };
export type TalkPart =
  string | { readonly label: string; readonly link: TalkLink };
export type TalkMood =
  "neutral" | "friendly" | "annoyed" | "alarmed" | "amused" | "worried";
export type TalkChoiceKind =
  "say" | "ask" | "quest" | "shop" | "pay" | "give" | "threat" | "leave";
/** Where an answer leads, only when the author wants that known. */
export type TalkHint = "fight" | "reward" | "price" | "experience" | "ends";
export interface TalkChoice {
  /** Number of the answer in this node, as the server sent it. */
  readonly n: number;
  readonly kind: TalkChoiceKind;
  readonly text: string;
  /** Not possible now, and why. */
  readonly locked?: string;
  readonly hint?: TalkHint;
  /** Beside the hint: "250". */
  readonly hintText?: string;
}
export interface QuestReward {
  readonly money: readonly { currency: Currency; amount: number }[];
  readonly experience?: number;
  readonly items: readonly { definition: InventoryDefinition; count: number }[];
}
export interface QuestOfferView {
  readonly name: string;
  readonly summary: string;
  readonly level: number;
  readonly repeat?: string;
  readonly steps: readonly string[];
  readonly reward: QuestReward;
}
export interface TalkFaction {
  readonly name: string;
  readonly color: string;
  readonly emblem: Exclude<EmblemId, "none">;
}
export interface TalkView {
  /** Changes with every new node. */
  readonly key: string;
  /** The same spoken line can have a refreshed set of answers. */
  readonly historyKey?: string;
  readonly name: string;
  readonly role: string;
  readonly faction?: TalkFaction;
  readonly mood: TalkMood;
  readonly parts: readonly TalkPart[];
  readonly choices: readonly TalkChoice[];
  readonly offer?: QuestOfferView;
  /** What was said before in this talk, oldest first. */
  readonly history: readonly { readonly own: boolean; readonly text: string }[];
  readonly pending: boolean;
  readonly connected: boolean;
}
export interface TalkActions {
  choose(n: number): void;
  leave(): void;
}

const { colors } = uiTheme;
export const CHOICE_LOOK: Readonly<
  Record<TalkChoiceKind, { icon: KitIcon; color: string; word: string }>
> = {
  say: { icon: "chat", color: palette.blue, word: "Answer" },
  ask: { icon: "help", color: palette.blue, word: "Question" },
  quest: { icon: "task-list", color: colors.accent, word: "Quest" },
  shop: { icon: "store", color: palette.green, word: "Trade" },
  pay: { icon: "credits", color: palette.gold, word: "Pay" },
  give: { icon: "gift", color: palette.gold, word: "Give" },
  threat: { icon: "crosshair", color: colors.signalRed, word: "Threat" },
  leave: { icon: "sign-out", color: palette.muted, word: "Leave" },
};
export const HINT_LOOK: Readonly<
  Record<TalkHint, { icon: KitIcon; color: string; word: string }>
> = {
  fight: {
    icon: "explosion",
    color: colors.signalRed,
    word: "May start a fight",
  },
  reward: { icon: "gift", color: palette.gold, word: "Has a reward" },
  price: { icon: "credits", color: palette.gold, word: "Costs money" },
  experience: { icon: "star", color: colors.accent, word: "Gives experience" },
  ends: { icon: "sign-out", color: palette.muted, word: "Ends the talk" },
};
export const LINK_LOOK: Readonly<
  Record<TalkLink["kind"], { icon: KitIcon; color: string }>
> = {
  skill: { icon: "star", color: palette.blue },
  item: { icon: "backpack", color: palette.green },
  quest: { icon: "task-list", color: colors.accent },
  place: { icon: "map-pin", color: palette.gold },
  person: { icon: "user", color: palette.blue },
  faction: { icon: "flag", color: palette.blue },
  money: { icon: "credits", color: palette.gold },
};
export const plainText = (parts: readonly TalkPart[]) =>
  parts.map((p) => (typeof p === "string" ? p : p.label)).join("");
