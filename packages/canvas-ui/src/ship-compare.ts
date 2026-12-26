/** What a ship can do as rows of label and figure, alone or beside another ship. */
import type { HullPlanShips } from "@sidereal/content/hull-plans";
import type { ShipFacts } from "@sidereal/sim/ship-facts";
import type { Fact } from "./kit/data/facts";

const LINE_ROOM = {
  nothing: { rank: 0, text: "No room" },
  smelter: { rank: 1, text: "One machine" },
  line: { rank: 2, text: "Room for a whole one" },
} as const;
const some = (n: number, unit = "") => (n ? `${n}${unit}` : "None");

/** With another ship, each figure that differs reads "theirs → this" and is green or red. */
export function shipFactRows(ship: ShipFacts, than?: ShipFacts): Fact[] {
  const row = (
    label: string,
    rank: (s: ShipFacts) => number,
    write: (s: ShipFacts) => string,
  ): Fact => {
    const value = write(ship),
      before = than && write(than);
    if (!than || before === value) return { label, value };
    return {
      label,
      value: `${before} → ${value}`,
      tone: rank(ship) > rank(than) ? "success" : "danger",
    };
  };
  const { line } = ship;
  return [
    {
      label: "Hull plan",
      value:
        than && than.size !== ship.size
          ? `${than.size} → ${ship.size}`
          : ship.size,
    },
    row(
      "Beds",
      (s) => s.beds,
      (s) => some(s.beds),
    ),
    row(
      "Cargo floor",
      (s) => s.cargoM2,
      (s) => some(s.cargoM2, " m²"),
    ),
    row(
      "Guns",
      (s) => s.guns,
      (s) => some(s.guns),
    ),
    row(
      "Cruise speed",
      (s) => s.cruiseMs,
      (s) => `${s.cruiseMs} m/s`,
    ),
    row(
      "Acceleration",
      (s) => s.accelerationMs2,
      (s) => `${s.accelerationMs2.toFixed(1)} m/s²`,
    ),
    ...(line
      ? [
          than && !than.line
            ? { label: "Production line", value: LINE_ROOM[line].text }
            : row(
                "Production line",
                (s) => LINE_ROOM[s.line!].rank,
                (s) => LINE_ROOM[s.line!].text,
              ),
        ]
      : []),
  ];
}
/** The same in one line of text. */
export const shipFactLine = (s: ShipFacts) =>
  [
    `Plan ${s.size}`,
    s.beds ? `${s.beds} beds` : "no bed",
    s.cargoM2 ? `${s.cargoM2} m² cargo floor` : "no cargo floor",
    s.guns === 1 ? "1 gun" : s.guns ? `${s.guns} guns` : "no gun",
    `${s.cruiseMs} m/s`,
  ].join(" · ");

const span = ([a, b]: readonly [number, number]) =>
  a === b ? some(a) : `${a} to ${b}`;
/** "4 to 6 beds, 4 to 112 m² of cargo floor, 1 to 3 guns, up to 150 m/s." */
export const planShipsText = (p: HullPlanShips) =>
  [
    p.beds[1] ? `${span(p.beds)} beds` : "no beds",
    p.cargoM2[1] ? `${span(p.cargoM2)} m² of cargo floor` : "no cargo floor",
    `${span(p.guns)} guns`,
    `up to ${p.cruiseMs} m/s`,
  ].join(", ");
