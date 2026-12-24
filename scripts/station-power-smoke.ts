/**
 * Power on a plan station (#490) over real websockets. One walks from the Atrium
 * to the switch panel in the reactor hall while Two waits at the Atrium's lift:
 * sections go dark and come back for both, and the lift refuses Two without power.
 */
import assert from "node:assert/strict";
import { KEYSTONE_SERVICES } from "../packages/content/src/station-services";
import { stationBreakerId } from "../packages/sim/src/station-power";
import { stationSections } from "../packages/sim/src/station-sections";
import { stationStructure } from "../packages/sim/src/station-structure";
import type { StationPlayer } from "./station-smoke";

type Wait = (fn: () => boolean, message: string) => Promise<void>;
/** From the Atrium by the stair to the works lobby, the belts and the hall. */
export const WAY_TO_THE_PANEL: readonly (readonly [number, number])[] = [
  [124, 86],
  [144.5, 86],
  // The foot of the stair: from there on the works deck is the floor.
  [144.5, 98],
  [144.5, 101],
  [138, 101],
  [134, 95],
  [134, 83],
  [174, 83],
  [174, 92.2],
];

/** Two stands at the landing of `liftId` on deck 2. */
export async function stationPowerSmoke(
  one: StationPlayer,
  two: StationPlayer,
  stranger: StationPlayer,
  liftId: string,
  wait: Wait,
) {
  const { plan } = stationStructure("keystone", 1)!;
  const row = () => [...one.c.db.ownStationPower.iter()][0]!;
  const levels = (p: StationPlayer) =>
    [...p.c.db.visibleStationSections.iter()]
      .map(({ sectionId, level }) => `${sectionId}:${level}`)
      .sort()
      .join();
  const flip = (targetId: string, on: boolean, p = one) =>
    p.c.reducers.setStationSwitch({
      targetId,
      on,
      expectedRevision: row().revision,
    });
  await wait(() => !!row(), "staff read the panel");
  assert.equal(row().sections.length, KEYSTONE_SERVICES.sections.length);
  assert.equal(levels(one), "");
  assert.equal(stranger.c.db.ownStationPower.count(), 0n);

  const market = stationBreakerId("market");
  await assert.rejects(flip(market, false));
  await one.walkTo(WAY_TO_THE_PANEL);
  assert.equal([...one.c.db.ownStationVisit.iter()][0]?.deck, 1);
  await assert.rejects(flip(market, false, stranger));
  await flip(market, false);
  await wait(
    () =>
      levels(one) === "market:emergency" && levels(two) === "market:emergency",
    "the Market is dark for both",
  );
  assert.equal(levels(stranger), "");

  const section = stationSections(plan)!.ofLink.get(liftId)!;
  await flip(stationBreakerId(section), false);
  await wait(
    () => levels(two).includes(`${section}:emergency`),
    "the lift's section is dark",
  );
  await assert.rejects(
    two.c.reducers.callStationLift({ liftId, deck: 2 }),
    /No power/,
  );
  await flip(stationBreakerId(section), true);
  await flip(market, true);
  await wait(() => !levels(one) && !levels(two), "every section is lit again");
  await two.c.reducers.callStationLift({ liftId, deck: 2 });

  // Without a reactor the batteries keep the doors, lifts and lights going, and say how
  // fast they empty. How much the rest gets depends on the machines that run just now.
  const reactors = ["reactor-1", "reactor-2", "reactor-3"];
  for (const id of reactors) await flip(id, false);
  await wait(
    () => row().devices.some((d) => d.id === "battery-1" && d.rateW < 0),
    "batteries carry the load",
  );
  assert.doesNotMatch(levels(one), /emergency/);
  for (const id of reactors) await flip(id, true);
  await wait(
    () =>
      reactors.every((id) => row().devices.find((d) => d.id === id)!.running) &&
      !levels(one),
    "the reactors run again",
  );
  return { darkSections: 2, liftNeedsPower: true };
}
