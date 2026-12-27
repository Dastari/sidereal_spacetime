import { stationDrawRows } from "@sidereal/content/station-furnish";
import { expect, test } from "vitest";
import { PINNED_STATION_PLANS } from "@sidereal/sim/station-structure";
import { stationSurvey } from "./placed-geometry";
import { pipeEnds } from "../packages/render/src/station-furnish/pipe-ends";

test("station openings and moving leaves stay clear, with legible guides above them", () => {
  const scan = stationSurvey();
  try {
    for (const doc of PINNED_STATION_PLANS) {
      if (!doc.furnish || doc.plan.id === "nelcynda") continue;
      const critical = scan
        .survey(doc, true)
        .filter(
          (h) =>
            h.kind === "door" ||
            (h.kind === "sign" &&
              (h.b.startsWith("sign-hanging") || h.a.startsWith("gantry."))),
        );
      expect(critical).toEqual([]);
      for (const id of Object.keys(doc.furnish.rooms)) {
        if (!doc.furnish.pipeReturns?.includes(id)) continue;

        // A service box must never disguise a riser facing away from its run.
        expect(
          pipeEnds(stationDrawRows(doc.furnish, id)).filter(
            (s) =>
              !s.vertical &&
              doc.furnish!.rooms[id][s.index][0] === "pipe.riser",
          ),
        ).toEqual([]);
      }
    }
    // Prove that even a low tray cutting through a real sliding door is detected.
    const { plan, furnish } = PINNED_STATION_PLANS.find(
      (d) => d.plan.id === "keystone",
    )!;
    const door = plan.doors.find((d) => d.kind === "sliding")!;
    const copy = structuredClone(furnish!);
    copy.rooms[door.a] = [["tray.cable.2", ...door.at, 0, 0]];
    const crossings = scan.survey({ plan, furnish: copy }, true, door.a);
    expect(
      crossings.some(
        (h) => h.a === "tray.cable.2#0" && h.b === "opening " + door.id,
      ),
    ).toBe(true);
  } finally {
    scan.dispose();
  }
}, 120000);
