/** Pages of the panels on the walls that no window has (#1775): the map with the way
 * to a place, the berths, and the pictures of cameras. The first two show what
 * everybody may know of the station. */
import {
  type CamerasNow,
  createBerthsSource,
  createCamerasSource,
  createMapSource,
  type ScreenSource,
} from "@sidereal/canvas-ui/screens";
import type { BerthNow } from "@sidereal/content/station-berth-board";
import type { PageKind, PageScreenPlace } from "@sidereal/sim/page-screens";
import {
  type CompiledStation,
  stationToWing,
} from "@sidereal/sim/station-structure";
import { waysOf } from "./station-map-service";

export function createPanelPages(host: {
  station(): CompiledStation | undefined;
  places(): readonly PageScreenPlace[];
  berths(): readonly BerthNow[] | undefined;
  /** What a camera panel offers. Undefined: the server tells this player nothing. */
  cameras(screenId: string): CamerasNow | undefined;
  choose(screenId: string, cameraId: string): void;
  /** Light the way to a room for this player, or put it out. */
  guide(room: string | undefined): void;
  change(): void;
}) {
  /** A panel keeps its page: what somebody has opened on it stays open. */
  let made = new Map<string, ScreenSource | undefined>(),
    of: CompiledStation | undefined;
  function create(
    station: CompiledStation,
    id: string,
    page: PageKind,
  ): ScreenSource | undefined {
    const { plan } = station;
    if (page === "berths") {
      const berths = plan.berths.filter(({ kind }) => kind !== "eva");
      return createBerthsSource(() => {
        const now = host.berths();
        return berths.map(({ id: name }) => ({
          ...{ id: name, name },
          now: now?.find(({ berthId }) => berthId === name),
        }));
      });
    }
    if (page === "cameras")
      return createCamerasSource(
        () => host.cameras(id),
        {
          choose: (cameraId) => host.choose(id, cameraId),
          // Those of a station are wired by its plan.
          wirable: () => [],
          wire() {},
        },
        { change: () => host.change() },
      );
    const place = host.places().find((it) => it.id === id),
      room = place && station.rooms.get(place.room),
      wing = plan.wings.find((it) => it.id === room?.wing);
    if (page !== "map" || !place || !wing) return undefined;
    const { deck, at } = place;
    return createMapSource(
      waysOf(plan),
      {
        ...{ wing: wing.id, deck, room: place.room },
        at: stationToWing(wing, [at[0], at[1]]),
      },
      (to) => host.guide(to),
      { change: () => host.change() },
    );
  }
  return (id: string, page: string): ScreenSource | undefined => {
    const station = host.station();
    if (!station) return undefined;
    if (of !== station) [of, made] = [station, new Map()];
    if (!made.has(id)) made.set(id, create(station, id, page as PageKind));
    return made.get(id);
  };
}
