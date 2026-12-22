import { afterEach, describe, expect, test, vi } from "vitest";
import {
  drawArcGauge,
  drawBattery,
  drawCountdown,
  drawRing,
  drawSignal,
  drawTank,
} from "./gauges";
import { drawAttitude, drawCompassTape, headingDelta } from "./instruments";
import {
  drawBalance,
  drawCapacityBar,
  drawLevelScale,
  drawMeter,
  drawMeterCell,
  drawMeterStack,
  drawMilestoneTrack,
  drawProgress,
  levelTone,
  meterReading,
  meterText,
} from "./meters";
import { chartFixture } from "./test-chart";
import { drawHeroStat, drawKpiRow, drawStatTile } from "./tiles";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("meters", () => {
  test("a level warns in the direction that is bad", () => {
    const low = { warnAt: 0.3, dangerAt: 0.1, direction: "low-bad" } as const;
    expect([0.5, 0.3, 0.1].map((v) => levelTone(v, low))).toEqual([
      "data",
      "warning",
      "critical",
    ]);
    expect(levelTone(0.95, { warnAt: 0.7, dangerAt: 0.9 })).toBe("critical");
    expect(levelTone(NaN, low)).toBe("unknown");
  });
  test("a balance leans from the middle and names a critical value", () => {
    const said = (value: number | null) => {
      let bars: number[][] = [];
      const f = chartFixture((ui) => (r) => {
        const fill = vi.spyOn(ui.ctx, "fillRect");
        const used = drawBalance(
          ui,
          { ...r, w: 200 },
          { label: "Standing", value, dangerAt: -75, id: "standing" },
        );
        bars = fill.mock.calls.filter(([, y, , h]) => y === 39 && h === 7);
        fill.mockRestore();
        return used;
      });
      expect(f.used()).toBe(27);
      return { text: f.find("standing").a11y!.label, bars };
    };
    expect(said(50).text).toBe("Standing +50");
    expect(said(50).bars).toContainEqual([120, 39, 50, 7]);
    expect(said(-75).text).toBe("Standing −75, critical");
    expect(said(-75).bars).toContainEqual([45, 39, 75, 7]);
    expect(said(null).text).toBe("Standing no reading");
  });
  test("a reading and its spoken form agree", () => {
    const shield = { label: "Shield", value: 256, max: 320 };
    expect(meterReading(shield)).toBe("256 / 320");
    expect(meterText(shield)).toBe("Shield 256 of 320");
    expect(meterReading({ label: "Fuel", value: 40 })).toBe("40%");
    expect(
      meterText({
        label: "Air",
        value: 8,
        unit: "%",
        dangerAt: 0.1,
        direction: "low-bad",
      }),
    ).toBe("Air 8%, critical");
    expect(meterText({ label: "Air", value: null })).toBe("Air no reading");
  });
  test("one with an id is a stop for the keyboard and screen reader", () => {
    const f = chartFixture((ui) => (r) => {
      drawMeter(ui, r, {
        id: "vital-health",
        label: "Health",
        value: 80,
        max: 100,
        icon: "heart",
      });
      drawMeter(ui, { ...r, y: 80 }, { label: "Shield", value: 20, max: 100 });
    });
    f.tabTo("vital-health");
    expect(f.find("vital-health").a11y?.label).toBe("Health 80 of 100");
    expect(f.ui.hits.filter((h) => h.label === "Shield")).toEqual([]);
  });
  test("every state draws, and the stack returns its height", () => {
    const meters = [
      { label: "Full", value: 400, max: 100, segments: 10 },
      { label: "None", value: 0, max: 0 },
      { label: "Unknown", value: undefined },
      { label: "Off", value: 40, disabled: true },
      { label: "Busy", value: 40, pending: true, previous: 80, target: 60 },
      {
        label: "Inline",
        value: 95,
        layout: "inline" as const,
        warnAt: 0.8,
        dangerAt: 0.9,
      },
    ];
    const f = chartFixture(
      (ui) => (r) => drawMeterStack(ui, r, meters),
      200,
      300,
    );
    expect(f.bad).toEqual([]);
    expect(f.says("Off")).toBe(true);
    expect(f.says("—")).toBe(true);
    expect(f.used()).toBeGreaterThan(150);
    expect(f.used()).toBeLessThan(260);
  });
  test("a cell drops its bar before its number", () => {
    const f = chartFixture(
      (ui) => (r) =>
        drawMeterCell(ui, { ...r, w: 50, h: 30 }, { label: "Heat", value: 47 }),
    );
    expect(f.says("47%")).toBe(true);
  });
  test("capacity names free space, and what is over", () => {
    const make = (weapons: number) =>
      chartFixture(
        (ui) => (r) =>
          drawCapacityBar(ui, r, {
            label: "Power",
            unit: "MW",
            capacity: 60,
            parts: [
              { key: "e", label: "Engines", value: 34 },
              { key: "w", label: "Weapons", value: weapons, reserved: true },
            ],
          }),
      );
    expect(make(10).says("Free")).toBe(true);
    const over = make(40);
    expect(over.says("Over")).toBe(true);
    expect(over.says("14 MW")).toBe(true);
    expect(over.says("74 / 60 MW")).toBe(true);
  });
  test("jobs name their state, and unknown progress stays still when asked", () => {
    const f = chartFixture((ui) => (r) => {
      drawProgress(ui, r, { label: "Printing", value: 0.38, meta: "3 of 8" });
      drawProgress(
        ui,
        { ...r, y: 80 },
        { label: "Searching", value: null, time: 4, reducedMotion: true },
      );
      drawProgress(
        ui,
        { ...r, y: 130 },
        { label: "Refuel", value: 0.6, state: "paused" },
      );
      drawProgress(
        ui,
        { ...r, y: 180 },
        { label: "Weld", value: 1, state: "done" },
      );
      drawProgress(
        ui,
        { ...r, y: 230 },
        { label: "Clamp", value: 0.2, state: "failed" },
      );
    });
    for (const text of ["38%", "3 of 8", "Paused", "Done", "Failed"])
      expect(f.says(text), text).toBe(true);
    expect(f.bad).toEqual([]);
  });
  test("milestones and rated levels name where things stand", () => {
    const f = chartFixture((ui) => (r) => {
      const used = drawMilestoneTrack(ui, r, {
        label: "Standing",
        value: 3400,
        max: 6000,
        milestones: [
          { value: 0, label: "Neutral" },
          { value: 3000, label: "Ally" },
          { value: 6000, label: "Hero" },
        ],
        markers: [{ value: 3400, label: "You" }],
      });
      const levels = [
        { key: "low", label: "Low", tone: "good" as const },
        { key: "high", label: "High", tone: "critical" as const },
      ];
      drawLevelScale(
        ui,
        { ...r, y: r.y + used },
        { label: "Threat", levels, value: "high", previous: "low" },
      );
      drawLevelScale(
        ui,
        { ...r, y: r.y + used + 60 },
        { label: "Radiation", levels, value: null },
      );
    });
    for (const text of ["Ally", "You", "High", "Not rated"])
      expect(f.says(text), text).toBe(true);
    expect(f.words().join(" ")).toContain("Before: Low");
    expect(f.bad).toEqual([]);
  });
});

describe("gauges", () => {
  test.each([
    [220, 200],
    [90, 90],
    [40, 30],
    [8, 8],
  ])("all kinds draw in %i by %i, with and without a reading", (w, h) => {
    const f = chartFixture(
      (ui) => (r) => {
        for (const value of [0, 71, 400, -20, null]) {
          for (const style of ["needle", "fill"] as const)
            for (const sweep of ["half", "wide"] as const)
              drawArcGauge(ui, r, {
                label: "Load",
                value,
                max: 100,
                style,
                sweep,
                target: 60,
                zones: [{ from: 60, to: 100, tone: "warning" }],
              });
          drawTank(ui, r, {
            label: "Fuel",
            value,
            max: 100,
            unit: "kg",
            rate: -3,
            time: 2,
            warnAt: 0.3,
          });
          const f = value === null ? null : value / 100;
          drawRing(ui, r, { label: "Scan", value: f, segments: 8 });
          drawRing(ui, r, { value: f });
          drawBattery(ui, r, { charge: f, charging: true });
          drawSignal(ui, r, { strength: f });
        }
      },
      w,
      h,
    );
    expect(f.bad).toEqual([]);
  });
  test("a dial does not print its scale over the reading", () => {
    const f = chartFixture(
      (ui) => (r) => drawArcGauge(ui, r, { value: 312, max: 500, unit: "m/s" }),
      170,
      190,
    );
    const reading = f.texts.find((t) => t.text === "312 m/s")!;
    const half = (reading.text.length * 7) / 2;
    for (const t of f.texts)
      if (t !== reading && Math.abs(t.y - reading.y) < 14)
        expect(Math.abs(t.x - reading.x), t.text).toBeGreaterThan(
          half + (t.text.length * 7) / 2,
        );
  });
  test("a countdown shows whole seconds, minutes, then ready", () => {
    const f = chartFixture((ui) => (r) => {
      const w = 100;
      drawCountdown(ui, { ...r, w, h: w }, { remaining: 12.2, total: 60 });
      drawCountdown(
        ui,
        { ...r, x: 140, w, h: w },
        { remaining: 95, total: 120 },
      );
      drawCountdown(ui, { ...r, x: 260, w, h: w }, { remaining: 0, total: 60 });
    });
    for (const text of ["13", "1:35", "Ready"])
      expect(f.says(text), text).toBe(true);
  });
  test("signal and battery use words as well as bars", () => {
    const f = chartFixture((ui) => (r) => {
      drawSignal(ui, { ...r, h: 26 }, { strength: 0.1 });
      drawSignal(ui, { ...r, y: 60, h: 26 }, { strength: null });
      drawBattery(ui, { ...r, y: 100, h: 26 }, { charge: 0.18 });
      drawBattery(ui, { ...r, y: 140, h: 26 }, { charge: null });
    });
    for (const text of ["Weak", "No link", "18%", "No reading"])
      expect(f.says(text), text).toBe(true);
  });
});

describe("instruments", () => {
  test("the shortest turn crosses north", () => {
    expect(headingDelta(350, 10)).toBe(20);
    expect(headingDelta(10, 350)).toBe(-20);
  });
  test("the tape reads the heading, the turn and off-screen marks", () => {
    const f = chartFixture(
      (ui) => (r) =>
        drawCompassTape(
          ui,
          { ...r, h: 78 },
          {
            heading: 359.7,
            target: 20,
            marks: [
              { bearing: 5, label: "Station" },
              { bearing: 180, label: "Wreck" },
            ],
          },
        ),
    );
    expect(f.says("000°")).toBe(true);
    expect(f.says("20° right")).toBe(true);
    expect(f.says("Station")).toBe(true);
    expect(f.words().join()).toMatch(/Wreck 180°/);
    const none = chartFixture(
      (ui) => (r) =>
        drawCompassTape(ui, { ...r, h: 78 }, { heading: null, target: 20 }),
    );
    expect(none.words()).toEqual(["No heading"]);
  });
  test("attitude gives both angles in words, or says there is no reading", () => {
    const f = chartFixture(
      (ui) => (r) => drawAttitude(ui, r, { pitch: -12, roll: 52 }),
    );
    expect(f.says("Pitch 12° down")).toBe(true);
    expect(f.says("Roll 52° right")).toBe(true);
    const narrow = chartFixture(
      (ui) => (r) => drawAttitude(ui, r, { pitch: -12, roll: 52 }),
      130,
      160,
    );
    expect(narrow.says("12° down")).toBe(true);
    const none = chartFixture(
      (ui) => (r) => drawAttitude(ui, r, { pitch: null, roll: 4 }),
    );
    expect(none.says("No reading")).toBe(true);
    expect([...f.bad, ...none.bad]).toEqual([]);
  });
});

describe("tiles", () => {
  test("one with an action works by click and key, and speaks its change", () => {
    const activate = vi.fn();
    const f = chartFixture(
      (ui) => (r) =>
        drawStatTile(
          ui,
          "fuel",
          { ...r, h: 110 },
          {
            label: "Fuel",
            value: 34,
            unit: "%",
            delta: -6,
            deltaLabel: "in 1 min",
            tone: "warning",
            data: [3, 2, 1],
            activate,
          },
        ),
    );
    const hit = f.find("fuel");
    expect(hit.a11y?.role).toBe("card");
    expect(hit.a11y?.valueText).toBe("34%, warning, −6% in 1 min");
    f.click("fuel");
    f.tabTo("fuel");
    f.key("Enter");
    expect(activate).toHaveBeenCalledTimes(2);
  });
  test("updating keeps the last value and blocks the action", () => {
    const activate = vi.fn();
    const f = chartFixture(
      (ui) => (r) =>
        drawStatTile(
          ui,
          "a",
          { ...r, h: 90 },
          {
            label: "Balance",
            value: 1200,
            unit: "cr",
            pending: true,
            activate,
          },
        ),
    );
    expect(f.says("1,200 cr")).toBe(true);
    expect(f.says("Updating")).toBe(true);
    f.click("a");
    expect(activate).not.toHaveBeenCalled();
    expect(f.find("a").a11y?.valueText).toBe("1,200 cr, updating");
  });
  test("a plain reading takes no focus", () => {
    const f = chartFixture(
      (ui) => (r) =>
        drawStatTile(ui, "a", { ...r, h: 90 }, { label: "Range", value: null }),
    );
    expect(f.has("a")).toBe(false);
    expect(f.says("—")).toBe(true);
  });
  test("a row of tiles folds to fit and returns its height", () => {
    const stats = ["a", "b", "c", "d"].map((key) => ({
      key,
      label: key,
      value: 1,
    }));
    const height = (w: number) =>
      chartFixture((ui) => (r) => drawKpiRow(ui, "k", r, stats), w, 500).used();
    expect(height(700)).toBe(96);
    expect(height(320)).toBe(96 * 2 + 8);
    expect(height(200)).toBe(44 * 4 + 24);
  });
  test("the leading figure takes a number or a word", () => {
    const f = chartFixture((ui) => (r) => {
      drawHeroStat(ui, r, { eyebrow: "Value", value: 184_250, unit: "cr" });
      drawHeroStat(
        ui,
        { ...r, y: 150 },
        { eyebrow: "Check", value: "Hold", tone: "warning" },
      );
    });
    expect(f.says("184,250")).toBe(true);
    expect(f.says("Hold")).toBe(true);
    expect(f.says("warning")).toBe(true);
  });
});
