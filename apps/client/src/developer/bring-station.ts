/**
 * A published revision comes to a station in the world (#876): the same step after publishing in
 * the people room and in the station designer. The change itself asks first, as every live one.
 */
import {
  iconPainter,
  nameText,
  type PaletteCommand,
} from "@sidereal/canvas-ui/kit";
import {
  DEVELOPER_STATION_REVISION_BASE,
  formatStationRevision,
} from "@sidereal/sim/station-draft";
import type {
  DeveloperChange,
  DeveloperShops,
} from "@sidereal/sim/developer-change";

export interface BringHost {
  /** Asks and then changes the running world. Not there: the reader may not. */
  readonly live?: (
    change: DeveloperChange,
    title: string,
    acceptLabel: string,
  ) => void;
  readonly choose: (
    placeholder: string,
    items: readonly PaletteCommand[],
  ) => void;
}
type Stations = DeveloperShops["stations"];

export function bringStation(
  { live, choose }: BringHost,
  stations: Stations | undefined,
  planId: string,
  revision: number,
) {
  const here = (stations ?? []).filter((s) => s.planId === planId),
    go = (s: Stations[number]) =>
      live?.(
        {
          ...{ do: "design", kind: "station", id: s.id },
          design: `${planId}@${revision}`,
        },
        `Bring ${formatStationRevision(revision)} to ${nameText(s.name)}?`,
        "Apply revision",
      );
  if (here.length === 1) return go(here[0]!);
  choose(
    "To which station?",
    here.map((s) => ({
      id: s.id,
      label: nameText(s.name),
      detail: formatStationRevision(s.planRevision),
      group: "Stations",
      icon: iconPainter("station"),
      run: () => go(s),
    })),
  );
}
/** Whether a station of this plan does not have the newest published revision yet. */
export const stationsBehind = (
  { live }: BringHost,
  stations: Stations | undefined,
  planId: string,
  newest: number,
) =>
  !!live &&
  newest > DEVELOPER_STATION_REVISION_BASE &&
  !!stations?.some((s) => s.planId === planId && s.planRevision < newest);
