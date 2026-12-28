/** Pages of the panels on the walls that no window has (#1775): the map with the way
 * to a place, the berths, and the pictures of cameras. The first two show what
 * everybody may know of the station. */
import {
  type CamerasNow,
  createBerthsSource,
  createCamerasSource,
  createMapSource,
  createServiceSource,
  createVitalsSource,
  type ScreenSource,
  type ServiceNow,
  type WirableCamera,
} from "@sidereal/canvas-ui/screens";
import type { BerthNow } from "@sidereal/content/station-berth-board";
import type { PageKind, PageScreenPlace } from "@sidereal/sim/page-screens";
import {
  type CompiledStation,
  stationToWing,
} from "@sidereal/sim/station-structure";
import { waysFrom } from "./station-map-service";

export function createPanelPages(host: {
  station(): CompiledStation | undefined;
  /** Where the player is: on this station, or in a ship with this plan. */
  here(): object | undefined;
  places(): readonly PageScreenPlace[];
  vitals?: Parameters<typeof createVitalsSource>[0];
  berths(): readonly BerthNow[] | undefined;
  /** The own ships at this station, and what is done for them here. */
  service?(): ServiceNow;
  /** What a camera panel offers. Undefined: the server tells this player nothing. */
  cameras(screenId: string): CamerasNow | undefined;
  /** Camera pictures stand still at the graphics quality of this player. */
  still?(): boolean;
  /** False: the glass in use waits for the picture of this camera. */
  pictured?(screenId: string, cameraId: string | undefined): boolean;
  choose(screenId: string, cameraId: string): void;
  /** Every camera of the own ship, for its owner. Those of a station are wired by its plan. */
  wirable(screenId: string): readonly WirableCamera[];
  wire(screenId: string, cameraId: string, wired: boolean): void;
  /** Light the way to a room for this player, or put it out. */
  guide(room: string | undefined): void;
  change(): void;
}) {
  /** A panel keeps its page: what somebody has opened on it stays open. */
  let made = new Map<string, ScreenSource | undefined>(),
    of: object | undefined;
  function create(id: string, page: PageKind): ScreenSource | undefined {
    if (page === "cameras")
      return createCamerasSource(
        () => {
          const now = host.cameras(id);
          if (!now) return;
          const camera = now.chosen ?? now.cameras[0]?.id,
            waits =
              now.state === "live" && host.pictured?.(id, camera) === false;
          return {
            ...now,
            state: waits ? "connecting" : now.state,
            still: host.still?.(),
          };
        },
        {
          choose: (cameraId) => host.choose(id, cameraId),
          wirable: () => host.wirable(id),
          wire: (cameraId, wired) => host.wire(id, cameraId, wired),
        },
        { change: () => host.change() },
      );
    const station = host.station();
    if (!station) return undefined;
    const { plan } = station;
    if (page === "vitals")
      return createVitalsSource(host.vitals ?? (() => undefined));
    if (page === "berths") {
      const berths = plan.berths.filter(({ kind }) => kind !== "eva");
      const all = createBerthsSource(() => {
        const now = host.berths();
        return berths.map(({ id: name }) => ({
          ...{ id: name, name },
          now: now?.find(({ berthId }) => berthId === name),
        }));
      });
      return host.service
        ? createServiceSource(all, host.service, () => host.change())
        : all;
    }
    const place = host.places().find((it) => it.id === id),
      room = place && station.rooms.get(place.room),
      wing = plan.wings.find((it) => it.id === room?.wing);
    if (page !== "map" || !place || !wing) return undefined;
    const { deck, at } = place;
    return createMapSource(
      waysFrom(plan, place.room),
      {
        ...{ wing: wing.id, deck, room: place.room },
        at: stationToWing(wing, [at[0], at[1]]),
      },
      (to) => host.guide(to),
      { change: () => host.change() },
    );
  }
  return (id: string, page: string): ScreenSource | undefined => {
    const here = host.here();
    if (!here) return undefined;
    if (of !== here) [of, made] = [here, new Map()];
    if (!made.has(id)) made.set(id, create(id, page as PageKind));
    return made.get(id);
  };
}
