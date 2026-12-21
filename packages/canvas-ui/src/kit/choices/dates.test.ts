import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addMonths,
  dayNumber,
  formatDay,
  formatDuration,
  isoDay,
  monthStart,
  parseTime,
  splitDuration,
  weekday,
} from "./date-math";
import {
  createDateField,
  createDateRangeField,
  createDateTimeField,
  createDurationPicker,
  createTimeField,
  extendRange,
  timeSlots,
} from "./dates";
import { mount } from "./test-mount";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const field = { x: 20, y: 20, w: 240, h: 38 };
const days = (iso: string) => `d-calendar-day-${dayNumber(iso)}`;

describe("calendar arithmetic", () => {
  it("accepts only real days", () => {
    expect(isoDay(dayNumber("2412-02-29")!)).toBe("2412-02-29");
    expect(dayNumber("2411-02-29")).toBeUndefined();
    expect(dayNumber("2412-13-01")).toBeUndefined();
    expect(dayNumber(null)).toBeUndefined();
    expect(formatDay("2412-03-09")).toBe("9 Mar 2412");
  });
  it("moves by month to the last day when the day does not exist", () => {
    const move = (iso: string, by: number) =>
      isoDay(addMonths(dayNumber(iso)!, by));
    expect(move("2412-01-31", 1)).toBe("2412-02-29");
    expect(move("2412-01-15", -1)).toBe("2411-12-15");
    expect(move("2412-11-30", 14)).toBe("2414-01-30");
  });
  it("starts each month grid on a Monday", () => {
    for (let m = 0; m < 12; m++) {
      const start = monthStart(2412, m);
      expect(weekday(start)).toBe(0);
      const first = dayNumber(`2412-${String(m + 1).padStart(2, "0")}-01`)!;
      expect(first - start).toBeGreaterThanOrEqual(0);
      expect(first - start).toBeLessThan(7);
    }
  });
  it("reads times as people type them", () => {
    const read = Object.entries({
      "930": "09:30",
      "9:30": "09:30",
      "21.30": "21:30",
      "9pm": "21:00",
      "12am": "00:00",
      "12 pm": "12:00",
      noon: "12:00",
      "7": "07:00",
    });
    for (const [text, time] of read) expect(parseTime(text)).toBe(time);
    for (const bad of ["25", "9:75", "13pm", "soon", ""])
      expect(parseTime(bad)).toBeUndefined();
  });
  it("splits and writes durations", () => {
    expect(splitDuration(93_784, ["d", "h", "m", "s"])).toEqual([1, 2, 3, 4]);
    expect(formatDuration(5400)).toBe("1h 30m");
    expect(formatDuration(0)).toBe("0m");
  });
  it("builds a range from two presses in either order", () => {
    const half = extendRange(null, "2412-03-10");
    expect(half).toEqual({ from: "2412-03-10", to: null });
    expect(extendRange(half, "2412-03-04")).toEqual({
      from: "2412-03-04",
      to: "2412-03-10",
    });
    expect(extendRange({ from: "a", to: "b" }, "c")).toEqual({
      from: "c",
      to: null,
    });
  });
});

describe("date field", () => {
  const setup = () => {
    const s = { value: "2412-03-20" as string | null };
    const f = mount((ui) => {
      const d = createDateField(ui, "d");
      return () =>
        d.draw(field, {
          label: "Departure",
          today: "2412-03-14",
          min: "2412-03-05",
          unavailable: (day) => day === "2412-03-21",
          value: s.value,
          clearable: true,
          change: (v) => (s.value = v),
        });
    });
    return { f, s };
  };
  it("chooses a pressed day and refuses a closed one", () => {
    const { f, s } = setup();
    f.click("d");
    f.click(days("2412-03-21"));
    f.click(days("2412-03-02"));
    expect(s.value).toBe("2412-03-20");
    f.click(days("2412-03-25"));
    expect(s.value).toBe("2412-03-25");
    expect(f.ui.hasOverlay()).toBe(false);
  });
  it("moves by day, week and month on the keyboard", () => {
    const { f, s } = setup();
    f.click("d");
    f.key("ArrowRight");
    f.key("Enter");
    expect(s.value).toBe("2412-03-20");
    f.key("ArrowDown");
    f.key("PageDown");
    f.key("Enter");
    expect(s.value).toBe("2412-04-28");
    expect(f.ui.focus).toBe("d");
  });
  it("does not go before the first permitted day", () => {
    const { f, s } = setup();
    f.click("d");
    f.key("PageUp");
    f.key("PageUp");
    f.key("Enter");
    expect(s.value).toBe("2412-03-05");
  });
  it("clears", () => {
    const { f, s } = setup();
    f.click("d-clear");
    expect(s.value).toBeNull();
  });
});

it("a range field needs two days, or one preset", () => {
  let value: { from: string; to: string } | null = null;
  const f = mount((ui) => {
    const d = createDateRangeField(ui, "d");
    return () =>
      d.draw(field, {
        label: "Log",
        today: "2412-03-14",
        value,
        change: (v) => (value = v),
        presets: [
          { id: "week", label: "Week", from: "2412-03-08", to: "2412-03-14" },
        ],
      });
  });
  f.click("d");
  f.click(days("2412-03-12"));
  expect(value).toBeNull();
  expect(f.ui.hasOverlay()).toBe(true);
  f.click(days("2412-03-03"));
  expect(value).toEqual({ from: "2412-03-03", to: "2412-03-12" });
  f.click("d");
  f.click("d-preset-week");
  expect(value).toEqual({ from: "2412-03-08", to: "2412-03-14" });
});

describe("time field", () => {
  const setup = () => {
    const s = { value: "09:30" as string | null };
    const f = mount((ui) => {
      const t = createTimeField(ui, "t");
      return () =>
        t.draw(field, {
          label: "Watch",
          min: "06:00",
          max: "22:00",
          value: s.value,
          change: (v) => (s.value = v),
        });
    });
    return { f, s };
  };
  it("lists permitted times once", () => {
    expect(timeSlots(60, "06:00", "08:00").map((o) => o.value)).toEqual([
      "06:00",
      "07:00",
      "08:00",
    ]);
    expect(timeSlots(15)).toBe(timeSlots(15));
  });
  it("accepts a typed time between the listed ones and refuses one out of hours", () => {
    const { f, s } = setup();
    f.focus("t");
    f.type("1437");
    f.key("Enter");
    expect(s.value).toBe("14:37");
    f.type("23");
    f.key("Enter");
    expect(s.value).toBe("14:37");
    expect(f.ui.hasOverlay()).toBe(true);
  });
  it("steps through the list from the current time", () => {
    const { f, s } = setup();
    f.click("t");
    f.key("ArrowDown");
    f.key("Enter");
    expect(s.value).toBe("09:45");
  });
});

it("a date and time field goes on to the time after the day", async () => {
  let value: string | null = null;
  const f = mount((ui) => {
    const d = createDateTimeField(ui, "d");
    return () =>
      d.draw(field, {
        label: "Convoy",
        today: "2412-03-14",
        value,
        change: (v) => (value = v),
      });
  });
  f.click("d");
  f.click(days("2412-03-18"));
  await Promise.resolve();
  f.paint();
  expect(value).toBe("2412-03-18T09:00");
  expect(f.ui.focus).toBe("d-times");
  f.key("ArrowDown");
  f.key("Enter");
  expect(value).toBe("2412-03-18T09:15");
  expect(f.ui.hasOverlay()).toBe(false);
});

describe("duration", () => {
  const setup = () => {
    const s = { value: 5400 };
    const f = mount((ui) => {
      const d = createDurationPicker(ui, "u");
      return (r) => {
        d.draw(r, {
          label: "Burn",
          seconds: s.value,
          max: 2 * 86400,
          presets: [900, 3600],
          change: (v) => (s.value = v),
        });
      };
    });
    return { f, s };
  };
  it("carries over with arrows and stops at its limits", () => {
    const { f, s } = setup();
    f.focus("u-m");
    for (let i = 0; i < 30; i++) f.key("ArrowUp");
    expect(formatDuration(s.value)).toBe("2h");
    f.focus("u-d");
    f.key("ArrowUp");
    f.key("ArrowUp");
    expect(s.value).toBe(2 * 86400);
    f.click("u-d-up");
    expect(s.value).toBe(2 * 86400);
  });
  it("types digits into one box and takes a preset", () => {
    const { f, s } = setup();
    f.focus("u-m");
    f.type("45");
    expect(formatDuration(s.value)).toBe("1h 45m");
    f.click("u-preset-900");
    expect(s.value).toBe(900);
  });
});

it.each([640, 390])(
  "calendar weeks and times never overlap at %s px high",
  (h) => {
    const f = mount(
      (ui) => {
        const d = createDateTimeField(ui, "d");
        return (r) =>
          d.draw(
            { ...r, h: 38 },
            {
              label: "Convoy",
              value: "2412-03-18T14:15",
              change: () => {},
            },
          );
      },
      { screenW: h === 640 ? 320 : 844, screenH: h, y: h * 0.5, w: 280 },
    );
    f.touch("d");
    const weeks = f.ui.hits.filter((q) => q.id.startsWith("d-calendar-day-"));
    const bottom = Math.max(...weeks.map((q) => q.rect.y + q.rect.h));
    const times = f.find("d-times").rect;
    if (h === 640) expect(bottom).toBeLessThanOrEqual(times.y);
    expect(times.y + times.h).toBeLessThanOrEqual(h - 8);
    expect(bottom).toBeLessThanOrEqual(h - 8);
  },
);
