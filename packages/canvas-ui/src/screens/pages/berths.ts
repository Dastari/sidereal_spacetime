/** The berths of a station: free or taken, in as few signs as possible. */
import {
  type BerthNow,
  berthLine,
} from "@sidereal/content/station-berth-board";
import { berthsPicture } from "../pictures";
import type { ScreenSource } from "../sheet-view";
import type { ScreenTone } from "../sheet";

export interface ScreenBerth {
  readonly id: string;
  readonly name: string;
  readonly now?: BerthNow;
}
const STATUS = {
  assigned: "Reserved",
  arriving: "Arriving",
  leaving: "Departing",
  docked: "Docked",
  free: "Free",
};
const TONES: Readonly<
  Record<ReturnType<typeof berthLine>["tone"], ScreenTone>
> = { off: "quiet", on: "quiet", ok: "good", warn: "warning", bad: "danger" };

export function createBerthsSource(
  read: () => readonly ScreenBerth[],
): ScreenSource {
  const isFree = ({ now }: ScreenBerth) => now?.state === "free";
  return {
    sheet() {
      const berths = read(),
        free = berths.filter(isFree).length;
      return {
        ...{ id: "berths", title: "Berths", icon: "ship" },
        directory: true,
        note: `${free} of ${berths.length} free`,
        tiles: berths.map((berth) => {
          const { ship, tone } = berthLine(berth.now),
            open = isFree(berth);
          return {
            ...{
              id: berth.id,
              label: ship || (berth.now ? STATUS[berth.now.state] : "Unknown"),
            },
            ...{
              value: berth.name,
              art: open ? "check" : ship ? "ship" : "dash",
            },
            tone: open ? "good" : TONES[tone],
          };
        }),
      };
    },
    room() {
      const berths = read(),
        free = berths.filter(isFree).length;
      return {
        ...{ title: "Berths", icon: "ship", value: String(free), word: "free" },
        picture: berthsPicture(berths.map((b) => !isFree(b))),
        tone: free ? "good" : "warning",
      };
    },
  };
}
