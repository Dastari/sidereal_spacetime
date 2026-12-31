import { describe, expect, test } from "vitest";
import {
  brokenScreensFromRows,
  NO_BROKEN_SCREENS,
} from "@sidereal/sim/broken-screens";
import { machineScreens, stationPageScreens } from "@sidereal/sim/page-screens";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { stationScreens } from "@sidereal/content/station-screens";
import { pageScreen } from "@sidereal/render/world-screens/page-screens";
import { pageScreenThing } from "./page-screens";
import { stationScreensView } from "./station-screens";
import { stationTips } from "./station-tips";

const station = stationStructure("keystone", 3)!;
const STATION = "keystone";

describe("client broken screens", () => {
  test("zero work when nothing is broken: returns shared empty set", () => {
    expect(brokenScreensFromRows([])).toBe(NO_BROKEN_SCREENS);
    expect(
      brokenScreensFromRows([
        {
          shipId: STATION,
          deckId: "keystone/deck-2",
          roomId: "arrivals",
          side: "",
          panes: [{ targetId: "screen:kiosk:map-kiosk-24", hits: 2 }],
        },
      ]),
    ).toBe(NO_BROKEN_SCREENS);
  });

  test("stationTips hides key hints for broken screens while keeping the map and the shuttle of the berth board", () => {
    const kiosk = station.plan.fixtures.find(
      (f) => f.kind === "map-kiosk" && f.room === "arrivals",
    )!;
    const kioskScreenId = `kiosk:${kiosk.id}`;
    const kioskPlace = stationPageScreens(station).find(
      (p) => p.id === kioskScreenId,
    )!;
    const berthBoard = station.plan.fixtures.find(
      (f) => f.kind === "berth-board",
    )!;
    const berthWing = station.plan.wings.find((w) => w.id === berthBoard.wing)!;
    const [bx, by] = wingToStation(berthWing, berthBoard.at);
    const powerConsole = station.plan.fixtures.find(
      (f) => f.kind === "power-console",
    )!;
    const pWing = station.plan.wings.find((w) => w.id === powerConsole.wing)!;
    const [px, py] = wingToStation(pWing, powerConsole.at);
    const camScreen = stationScreens("keystone").find(
      (s) => s.id === "screen-hq-wall",
    )!;

    const broken = new Set([
      kioskScreenId,
      `console:${powerConsole.id}`,
      camScreen.id,
    ]);

    // 1. Broken map kiosk has no key hint.
    const atKiosk = stationTips(station, {
      spot: {
        station: { stationId: STATION, planId: "keystone", planRevision: 3 },
        deck: kioskPlace.deck,
        x: kioskPlace.at[0],
        y: kioskPlace.at[1],
      },
      people: [],
      lines: [],
      brokenScreens: broken,
    });
    expect(atKiosk.object(pageScreenThing(kioskScreenId))).toBeUndefined();
    expect(atKiosk.object(`station:fixture:${kiosk.id}`)?.offers ?? []).toEqual(
      [],
    );

    // 2. Power console with broken switches glass still offers its intact map screen.
    const atPower = stationTips(station, {
      spot: {
        station: { stationId: STATION, planId: "keystone", planRevision: 3 },
        deck: powerConsole.deck,
        x: px,
        y: py,
      },
      people: [],
      lines: [],
      brokenScreens: broken,
    });
    const powerOffers =
      atPower.object(`station:fixture:${powerConsole.id}`)?.offers ?? [];
    expect(powerOffers.some((o) => o.id === "power")).toBe(false);
    expect(powerOffers.some((o) => o.id === "use-screen")).toBe(false);
    expect(powerOffers.some((o) => o.id === "map")).toBe(true);

    // Intact power console tags its control window with the console's glass id so breaking closes it.
    const atIntactPower = stationTips(station, {
      spot: {
        station: { stationId: STATION, planId: "keystone", planRevision: 3 },
        deck: powerConsole.deck,
        x: px,
        y: py,
      },
      people: [],
      lines: [],
      brokenScreens: NO_BROKEN_SCREENS,
    });
    const intactPower = atIntactPower
      .object(`station:fixture:${powerConsole.id}`)
      ?.offers.find((o) => o.id === "power");
    expect(intactPower?.run).toEqual({
      kind: "panel",
      panel: "component-control",
      screenId: `console:${powerConsole.id}`,
    });

    // 3. A berth board has no glass and keeps both of its offers.
    const atBerth = stationTips(station, {
      spot: {
        station: { stationId: STATION, planId: "keystone", planRevision: 3 },
        deck: berthBoard.deck,
        x: bx,
        y: by,
      },
      people: [],
      lines: [],
      shuttle: true,
      brokenScreens: broken,
    });
    const berthOffers =
      atBerth.object(`station:fixture:${berthBoard.id}`)?.offers ?? [];
    expect(berthOffers.some((o) => o.id === "shuttle")).toBe(true);
    expect(berthOffers.some((o) => o.id === "map")).toBe(true);

    // 4. Broken camera monitor offers no Next/Previous camera hints.
    const atCam = stationTips(station, {
      spot: {
        station: { stationId: STATION, planId: "keystone", planRevision: 3 },
        deck: camScreen.deck,
        x: camScreen.at[0],
        y: camScreen.at[1],
      },
      people: [],
      lines: [],
      feeds: [{ screenId: camScreen.id, slot: 0, cameraId: "cam-vault-1" }],
      brokenScreens: broken,
    });
    expect(atCam.object(pageScreenThing(camScreen.id))).toBeUndefined();
    expect(
      atCam.near.flatMap((t) => t.offers).some((o) => o.id === "camera-next"),
    ).toBe(false);
  });

  test("a machine with a broken display still opens at any size, to take things out", () => {
    const spotRoom = station.plan.rooms.find((r) => r.id === "factory")!;
    const wing = station.plan.wings.find((w) => w.id === spotRoom.wing)!;
    const [fx, fy] = wingToStation(wing, [
      (spotRoom.rect[0] + spotRoom.rect[2]) / 2,
      (spotRoom.rect[1] + spotRoom.rect[3]) / 2,
    ]);
    const deckId = `keystone/deck-${spotRoom.deck}`;
    const line = {
      id: "line-1",
      instanceId: STATION,
      deckId,
      designId: "",
      x: fx,
      y: fy,
      layoutJson: JSON.stringify({
        machines: [
          {
            id: "m-sm",
            facility: "smelter",
            size: "sm",
            technology: 2,
            x: 0,
            y: 0,
            turns: 0,
          },
          {
            id: "m-md",
            facility: "smelter",
            size: "md",
            technology: 2,
            x: 4,
            y: 0,
            turns: 0,
          },
        ],
        belts: [],
        crates: [],
        bounds: { x0: -1, y0: -1, x1: 6, y1: 2 },
      }),
    };
    const pages = machineScreens([line], deckId, spotRoom.deck, station);
    const broken = new Set(pages.map((p) => p.id));
    const tips = stationTips(station, {
      spot: {
        station: { stationId: STATION, planId: "keystone", planRevision: 3 },
        deck: spotRoom.deck,
        x: fx,
        y: fy,
      },
      people: [],
      lines: [line as any],
      machinePages: pages,
      brokenScreens: broken,
    });
    const smOffers = tips.object("station:machine:line-1#m-sm")?.offers ?? [];
    const mdOffers = tips.object("station:machine:line-1#m-md")?.offers ?? [];
    expect(smOffers.some((o) => o.id === "use-screen")).toBe(false);
    expect(smOffers.some((o) => o.id === "open")).toBe(true);
    expect(mdOffers.map((o) => o.id)).toEqual(["open"]);
  });

  test("pageScreen hands over broken state and stationScreensView drops broken feeds", () => {
    const place = stationPageScreens(station).find(
      (p) => p.id === "screen-hq-wall",
    )!;
    const broken = new Set([place.id]);
    const screen = pageScreen(
      place,
      { kind: "station", id: STATION },
      { used: place.id, broken },
      { evacuation: true, drill: false },
    );
    expect(screen.shows).toEqual({ kind: "broken" });
    expect(screen.viewer).toBe("nobody");
    expect(screen.warning).toBeUndefined();

    const view = stationScreensView(
      {
        ownScreenFeeds: {
          iter: () => [
            {
              screenId: place.id,
              slot: 0,
              cameraId: "cam-vault-1",
              state: "live",
              drones: [],
            },
          ],
        },
        visibleScreenPeople: { iter: () => [] },
        visibleScreenLooks: { iter: () => [] },
      },
      broken,
    );
    expect(view.stationScreens.feeds).toEqual([]);
  });
});
