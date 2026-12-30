import type { Message } from "./message-line";

/** What the ship or the place around the player is doing, for the one line of messages. */
export interface ContextNotice extends Pick<
  Message,
  "event" | "action" | "tone" | "rank" | "seconds" | "folds" | "knownS"
> {
  /** Optional explicit message identity so consecutive events with the same title stay distinct. */
  readonly id?: string;
  readonly title: string;
  /** All of it, for the tooltip. */
  readonly lines: readonly string[];
  /** For the line itself: what to do first. */
  readonly short?: string;
  readonly icon?: Message["icon"];
}
