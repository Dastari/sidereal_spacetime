import { describe, expect, test } from "vitest";
import {
  hasDockingControl,
  KEYSTONE_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import {
  DEVELOPER_STATION_REVISION_BASE,
  editStation,
  formatStationRevision,
  isDeveloperStationRevision,
  isServiceFixture,
  readStationCommands,
  stationComparison,
  stationProtectedIds,
} from "./station-draft";

describe("station-draft rules", () => {
  test("edits room details, adds/moves/removes a non-service fixture, and undoes cleanly", () => {
    const wharf = KEYSTONE_PLAN.rooms.find((r) => r.id === "wharf")!;
    const step1 = editStation(KEYSTONE_PLAN, [
      {
        do: "set-room",
        id: "wharf",
        patch: { name: "The North Wharf", glassMode: "open" },
      },
    ]);
    expect(step1.ok).toBe(true);
    if (!step1.ok) return;
    expect(step1.document.rooms.find((r) => r.id === "wharf")?.name).toBe(
      "The North Wharf",
    );

    const cx = Math.floor((wharf.rect[0] + wharf.rect[2]) / 2);
    const cy = Math.floor((wharf.rect[1] + wharf.rect[3]) / 2);
    const step2 = editStation(
      step1.document,
      [
        {
          do: "add-fixture",
          fixture: {
            id: "sign-walk-test",
            wing: wharf.wing,
            deck: wharf.deck,
            room: wharf.id,
            kind: "sign",
            at: [cx, cy],
            rotationDeg: 0,
            text: "WELCOME",
          },
        },
      ],
      { baseline: KEYSTONE_PLAN },
    );
    expect(step2.ok).toBe(true);
    if (!step2.ok) return;

    const diff = stationComparison(KEYSTONE_PLAN, step2.document);
    expect(diff.totalDiffs).toBe(2);
    expect(diff.changes.some((c) => c.id === "room-mod:wharf")).toBe(true);
    expect(diff.changes.some((c) => c.id === "fix-add:sign-walk-test")).toBe(
      true,
    );

    // Undo both steps back to baseline
    const undo2 = editStation(step2.document, step2.undo, {
      baseline: KEYSTONE_PLAN,
    });
    expect(undo2.ok).toBe(true);
    if (!undo2.ok) return;
    const undo1 = editStation(undo2.document, step1.undo, {
      baseline: KEYSTONE_PLAN,
    });
    expect(undo1.ok).toBe(true);
    if (!undo1.ok) return;
    expect(stationComparison(KEYSTONE_PLAN, undo1.document).totalDiffs).toBe(0);
  });

  test("refuses removing protected rooms, doors, and service fixtures, and refuses invalid geometry", () => {
    const prot = stationProtectedIds(KEYSTONE_PLAN);
    const protRoom = [...prot.rooms][0]!;
    const protDoor = [...prot.doors][0]!;
    const serviceFixture = KEYSTONE_PLAN.fixtures.find(isServiceFixture)!;

    const r1 = editStation(KEYSTONE_PLAN, [
      { do: "remove-room", id: protRoom },
    ]);
    expect(r1.ok).toBe(false);
    const r2 = editStation(KEYSTONE_PLAN, [
      { do: "remove-door", id: protDoor },
    ]);
    expect(r2.ok).toBe(false);
    const r3 = editStation(KEYSTONE_PLAN, [
      { do: "remove-fixture", id: serviceFixture.id },
    ]);
    expect(r3.ok).toBe(false);
    const r4 = editStation(KEYSTONE_PLAN, [
      {
        do: "set-fixture",
        id: serviceFixture.id,
        patch: { rotationDeg: 90 },
      },
    ]);
    expect(r4.ok).toBe(false);

    // Fixture outside room bounds is rejected in plain words using room name
    const r5 = editStation(KEYSTONE_PLAN, [
      {
        do: "add-fixture",
        fixture: {
          id: "oob-sign",
          wing: KEYSTONE_PLAN.wings[0]!.id,
          deck: 2,
          room: "wharf",
          kind: "sign",
          at: [9999, 9999],
          rotationDeg: 0,
        },
      },
    ]);
    expect(r5.ok).toBe(false);
    if (!r5.ok) {
      expect(r5.problems[0]?.text).toContain('Room "The Wharf"');
    }

    // Resizing a room below 2x2 m or into an adjacent room is refused in plain words
    const h1 = KEYSTONE_PLAN.rooms.find((r) => r.id === "h1")!;
    const tiny = editStation(KEYSTONE_PLAN, [
      {
        do: "set-room",
        id: h1.id,
        patch: { rect: [h1.rect[0], h1.rect[1], h1.rect[0] + 1, h1.rect[3]] },
      },
    ]);
    expect(tiny.ok).toBe(false);
    if (!tiny.ok) {
      expect(tiny.problems[0]?.text).toContain("at least 2 × 2 m");
    }

    // Developer revision namespace stays disjoint from shipped authored revisions
    expect(isDeveloperStationRevision(1)).toBe(false);
    expect(isDeveloperStationRevision(DEVELOPER_STATION_REVISION_BASE)).toBe(
      true,
    );
    expect(formatStationRevision(1)).toBe("Shipped rev 1");
    expect(formatStationRevision(DEVELOPER_STATION_REVISION_BASE + 1)).toBe(
      "Dev rev 1",
    );
  });

  test("allows adding a passable room and door on the 1 m grid and refuses unreachable rooms", () => {
    const wharf = KEYSTONE_PLAN.rooms.find((r) => r.id === "wharf")!;
    const [x0, , x1, y1] = wharf.rect;
    // Unreachable room (no door) is refused by stationPlanErrors
    const bad = editStation(KEYSTONE_PLAN, [
      {
        do: "add-room",
        room: {
          id: "annex-test",
          wing: wharf.wing,
          deck: wharf.deck,
          rect: [x0, y1, x0 + 4, y1 + 4],
          kind: "room",
          district: wharf.district,
          name: "North Annex",
          code: "2-A1",
          access: "public",
          storeys: 1,
        },
      },
    ]);
    expect(bad.ok).toBe(false);

    // Adding the room + a passable arch door on the shared wall succeeds (when not overlapping outer glass or other rooms)
    // Place on a free outer edge without glass if needed, using a clean minimal plan
    const mini = {
      ...KEYSTONE_PLAN,
      id: "mini",
      rooms: [
        {
          ...wharf,
          outer: undefined,
          rect: [0, 0, 10, 10] as [number, number, number, number],
        },
      ],
      doors: [],
      links: [],
      joints: [],
      fixtures: [],
      berths: [
        {
          ...KEYSTONE_PLAN.berths[0]!,
          room: wharf.id,
          at: [5, 0] as [number, number],
          normal: [0, -1] as [number, number],
        },
      ],
      cargoBays: [],
      lanes: [],
      outside: [],
    };
    const ok = editStation(mini, [
      {
        do: "add-room",
        room: {
          id: "annex-test",
          wing: wharf.wing,
          deck: wharf.deck,
          rect: [0, 10, 6, 14],
          kind: "room",
          district: wharf.district,
          name: "North Annex",
          code: "2-A1",
          access: "public",
          storeys: 1,
        },
      },
      {
        do: "add-door",
        door: {
          id: "door-annex",
          wing: wharf.wing,
          deck: wharf.deck,
          a: wharf.id,
          b: "annex-test",
          axis: "x",
          at: [3, 10],
          width: 2,
          kind: "arch",
        },
      },
    ]);
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.document.rooms).toHaveLength(2);
    expect(ok.document.doors).toHaveLength(1);
    // And newly added (non-baseline) room + door CAN be removed again before publish
    const undo = editStation(ok.document, ok.undo, { baseline: mini });
    expect(undo.ok).toBe(true);
    if (undo.ok) expect(undo.document.rooms).toHaveLength(1);
    void x1;
  });

  test("docking control is switched, compared, and kept by plans from before it", () => {
    const { dockingControl, ...older } = KEYSTONE_PLAN;
    expect(dockingControl).toBe(true);
    expect(hasDockingControl(TUMBE_PLAN)).toBe(true);
    expect(hasDockingControl({ id: "tumbe" })).toBe(true);
    expect(hasDockingControl({ id: "tumbe", dockingControl: false })).toBe(
      false,
    );
    expect(hasDockingControl(older)).toBe(true);
    expect(hasDockingControl({ ...older, id: "somewhere-else" })).toBe(false);
    const commands = readStationCommands([
      { do: "set-services", dockingControl: false },
    ]);
    const off = editStation(older, commands, { baseline: KEYSTONE_PLAN });
    if (!off.ok) throw Error(off.problems[0]!.text);
    expect(hasDockingControl(off.document)).toBe(false);
    expect(stationComparison(older, off.document).lines).toEqual([
      "Turns docking control off",
    ]);
    const undone = editStation(off.document, off.undo);
    expect(undone.ok && hasDockingControl(undone.document)).toBe(true);
    expect(() =>
      readStationCommands([{ do: "set-services", dockingControl: "yes" }]),
    ).toThrow();
  });
});
