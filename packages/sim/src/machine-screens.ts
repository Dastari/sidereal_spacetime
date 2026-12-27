import { machineLayout, machineTechnology } from "@sidereal/content/factory";
import { HEADINGS } from "@sidereal/content/conveyor";
import { stationThingId } from "@sidereal/content/station-things";
import { placeTheme, type ScreenTheme } from "@sidereal/content/world-screens";
import type { FactoryLayout } from "./conveyor-layout";
import type { FactoryLineRow } from "./factory-line-client";
import type { PageScreenPlace } from "./page-screens";
import { FIXTURE_REACH_M } from "./station-armoury";
import type { CompiledStation } from "./station-structure";

type Line = Pick<FactoryLineRow, "id" | "x" | "y" | "layoutJson" | "deckId"> & {
  stateJson?: string;
};
/** A line's orders and stock can change without moving any of its glass. */
const layouts = new Map<string, FactoryLayout>();
function layoutOf(row: Line) {
  let layout = layouts.get(row.layoutJson);
  if (!layout) {
    if (layouts.size >= 32) layouts.clear();
    layout = JSON.parse(row.layoutJson) as FactoryLayout;
    layouts.set(row.layoutJson, layout);
  }
  return layout;
}

/** technology.py Tool.skid, on the exposed service hatch of the outer
 * lane. The other hatches are inside the bank. Ordinary models have lamps
 * but no status display. One sheet already lets the user select any lane. */
export function machineScreens(
  lines: Iterable<Line>,
  deckId: string | undefined,
  deck: number,
  station?: CompiledStation,
  shipTheme: ScreenTheme = "plain",
): PageScreenPlace[] {
  if (!deckId) return [];
  const pages: PageScreenPlace[] = [];
  for (const line of lines) {
    if (line.deckId !== deckId) continue;
    let state:
      { broken?: string[]; status?: Record<string, string> } | undefined;
    for (const m of layoutOf(line).machines) {
      const level = machineTechnology(m.facility, m.technology);
      if (level === 1) continue;
      // A damaged hatch hinges open and a wreck loses it altogether.
      if (line.stateJson) {
        state ??= JSON.parse(line.stateJson) as NonNullable<typeof state>;
        if (state.broken?.includes(m.id) || state.status?.[m.id] === "damaged")
          continue;
      }
      const x = line.x + m.x,
        y = line.y + m.y,
        room = station?.roomAt(deck, x, y),
        { depthM } = machineLayout(m.facility, m.size),
        out = (depthM - 0.2 - 0.13 * (level - 2)) / 2 + 0.129,
        [cos, sin] = HEADINGS[m.turns];
      if (station && !room) continue;
      pages.push({
        id: stationThingId("machine", line.id + "#" + m.id),
        page: "machine",
        about: "",
        deck,
        room: room?.id ?? "",
        at: [x - 0.118 * cos + out * sin, y - 0.118 * sin - out * cos, 0.45],
        facingDeg: (540 - m.turns * 90) % 360,
        leanDeg: 0,
        widthM: 0.291,
        heightM: 0.097,
        theme: station ? placeTheme(station.plan, room) : shipTheme,
        mount: "built",
        reachM: FIXTURE_REACH_M,
      });
    }
  }
  return pages;
}
