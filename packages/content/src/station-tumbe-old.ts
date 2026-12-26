/**
 * Tumbe with the repair bay whose floor opened round a ship, for stations that still stand on those
 * revisions: 1 as it was, and 2 with the bay and the landing pad, so that a ship can be brought over.
 * Goes with the rest of that floor once no station is on them (owner, 2026-12-26).
 */
import old from "./station-tumbe-old.v1.json";
import { TUMBE_FURNISH, type StationFurnish } from "./station-furnish";
import { TUMBE_PLAN, type StationPlan } from "./station-plan";

type Parts = {
  readonly [
    K in
      "wings" | "joints" | "rooms" | "berths" | "lanes" | "routes" | "outside"
  ]: NonNullable<StationPlan[K]>;
};
const OLD = {
    wings: [old.wing],
    joints: [old.joint],
    rooms: [old.room],
    berths: [old.berth],
    lanes: [old.lane],
    routes: [old.route],
    outside: [old.hold],
  } as unknown as Parts,
  onPad = ({ wing }: { wing?: string }) => wing === "pad",
  /** The pier took medium ships; large ones had no berth here. */
  berths = [
    ...TUMBE_PLAN.berths.map((berth) =>
      berth.id === "T2" ? { ...berth, maxClass: "M" as const } : berth,
    ),
    ...OLD.berths,
  ],
  signs = (group: string) =>
    TUMBE_PLAN.fixtures.map((fixture) =>
      fixture.kind === "berth-board" ? { ...fixture, group } : fixture,
    ),
  without = <T extends { id: string }>(rows: readonly T[], ...ids: string[]) =>
    rows.filter(({ id }) => !ids.includes(id));

/** The bay and the landing pad. */
export const TUMBE_BOTH_PLAN: StationPlan = {
  ...TUMBE_PLAN,
  revision: 2,
  wings: [...TUMBE_PLAN.wings, ...OLD.wings],
  joints: [...TUMBE_PLAN.joints, ...OLD.joints],
  // The landing bay has the code that the repair bay had.
  rooms: [
    ...TUMBE_PLAN.rooms,
    ...OLD.rooms.map((room) => ({ ...room, code: "2-F9" })),
  ],
  berths,
  lanes: [...TUMBE_PLAN.lanes, ...OLD.lanes],
  routes: [...TUMBE_PLAN.routes, ...OLD.routes],
  outside: [...TUMBE_PLAN.outside!, ...OLD.outside],
  fixtures: signs("north,east,west,yard"),
};

/** As it was before. */
export const TUMBE_OLD_PLAN: StationPlan = {
  ...TUMBE_PLAN,
  revision: 1,
  wings: [...without(TUMBE_PLAN.wings, "pad"), ...OLD.wings],
  joints: [...without(TUMBE_PLAN.joints, "core-pad"), ...OLD.joints],
  rooms: [...TUMBE_PLAN.rooms.filter((r) => !onPad(r)), ...OLD.rooms],
  doors: TUMBE_PLAN.doors.filter((d) => !onPad(d)),
  links: [],
  berths: without(berths, "P1"),
  lanes: [...without(TUMBE_PLAN.lanes, "west"), ...OLD.lanes],
  routes: [
    ...without(TUMBE_PLAN.routes, "to-pads", "pads-lift", "pads-own"),
    ...OLD.routes,
  ],
  outside: [...without(TUMBE_PLAN.outside!, "hold-west"), ...OLD.outside],
  fixtures: signs("north,east,yard"),
};

const { workshop, bay } = old.furnish as unknown as Record<
    "workshop" | "bay",
    Record<"rooms" | "blockers" | "high" | "hung", never>
  >,
  /** What stands where the old bay is still open: the last two pieces along the south wall. */
  IN_THE_WAY = [5, 10.5] as const,
  clear = <T extends readonly unknown[]>(rows: readonly T[], x: 0 | 1) =>
    rows.filter(
      (row) =>
        !(
          (row[x + 1] as number) < -5 &&
          (row[x] as number) > IN_THE_WAY[0] &&
          (row[x] as number) < IN_THE_WAY[1]
        ),
    ),
  furnish = (revision: number, open: boolean): StationFurnish => {
    const { rooms, blockers, high, hung } = TUMBE_FURNISH;
    return {
      ...TUMBE_FURNISH,
      revision,
      rooms: {
        ...rooms,
        bay: bay.rooms,
        workshop: open ? clear(rooms.workshop!, 1) : workshop.rooms,
      },
      blockers: {
        ...blockers,
        bay: bay.blockers,
        workshop: open ? clear(blockers.workshop!, 0) : workshop.blockers,
      },
      high: {
        ...high,
        bay: bay.high,
        workshop: open ? clear(high.workshop!, 0) : workshop.high,
      },
      hung: { ...hung, ...(!open && { workshop: workshop.hung }) },
    };
  };
export const TUMBE_OLD_FURNISH = furnish(1, false),
  TUMBE_BOTH_FURNISH = furnish(2, true);
