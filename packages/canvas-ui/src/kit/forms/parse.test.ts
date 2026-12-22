import { describe, expect, it } from "vitest";
import {
  applyPattern,
  bindingKeys,
  distanceUnits,
  formatDurationField,
  formatNumber,
  formatPhone,
  formatQuantity,
  formatTimeField,
  massUnits,
  parseCode,
  parseCredits,
  parseDuration,
  parseEmail,
  parseHeading,
  parseHost,
  parseHostPort,
  parseNumber,
  parsePhone,
  parsePort,
  parsePosition,
  parseQuantity,
  parseTimeField,
  parseUrl,
  passwordStrength,
  splitTags,
  suggestEmail,
  volumeUnits,
} from "./parse";

const bad = { error: expect.any(String) };

describe("reading typed values", () => {
  it("reads and writes numbers", () => {
    expect(parseNumber("14,250.5")).toEqual({ value: 14250.5 });
    expect(parseNumber("\u221212")).toEqual({ value: -12 });
    for (const text of ["", "-", "1e9", "12a", "1.2.3"])
      expect(parseNumber(text)).toEqual(bad);
    expect(formatNumber(14250.5, 2)).toBe("14,250.5");
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(-0.001, 2)).toBe("0");
    expect(formatNumber(NaN)).toBe("");
  });

  it("reads quantities with units and keeps the exact amount", () => {
    expect(parseQuantity("1.5 t", massUnits)).toEqual({ value: 1500 });
    expect(parseQuantity("250", massUnits)).toEqual({ value: 250 });
    expect(parseQuantity("250 l", volumeUnits)).toEqual({ value: 0.25 });
    expect(parseQuantity("2 m3", volumeUnits)).toEqual({ value: 2 });
    expect(parseQuantity("3 Mm", distanceUnits)).toEqual({ value: 3e6 });
    expect(parseQuantity("3 parsecs", distanceUnits)).toEqual(bad);
    expect(formatQuantity(14500, massUnits)).toBe("14.5 t");
    expect(formatQuantity(1234.5678, massUnits)).toBe("1,234.568 kg");
    expect(formatQuantity(0, massUnits)).toBe("0 kg");
    for (const value of [1, 999, 1500, 60000, 1250000]) {
      const text = formatQuantity(value, massUnits);
      expect(parseQuantity(text, massUnits)).toEqual({ value });
    }
  });

  it("reads durations, times, credits and headings", () => {
    expect(parseDuration("1h 30m")).toEqual({ value: 5400 });
    expect(parseDuration("1:30")).toEqual({ value: 5400 });
    expect(parseDuration("90")).toEqual({ value: 5400 });
    expect(parseDuration("2 days")).toEqual({ value: 172800 });
    expect(parseDuration("soon")).toEqual(bad);
    expect(formatDurationField(93784)).toBe("1d 2h 3m 4s");
    expect(formatDurationField(0)).toBe("0s");
    expect(parseTimeField("9:30 pm")).toEqual({ value: 1290 });
    expect(parseTimeField("2130")).toEqual({ value: 1290 });
    expect(parseTimeField("930")).toEqual({ value: 570 });
    expect(parseTimeField("7")).toEqual({ value: 420 });
    expect(parseTimeField("24:00")).toEqual(bad);
    expect(parseTimeField("13 pm")).toEqual(bad);
    expect(formatTimeField(-5)).toBe("23:55");
    expect(parseCredits("12.5k")).toEqual({ value: 12500 });
    expect(parseCredits("3m cr")).toEqual({ value: 3e6 });
    expect(parseCredits("lots")).toEqual(bad);
    expect(parseHeading("-45")).toEqual({ value: 315 });
    expect(parseHeading("360°")).toEqual({ value: 0 });
  });

  it("reads a pasted position", () => {
    const at = (x: number, y: number) => ({ value: { x, y } });
    expect(parsePosition("1240, -88")).toEqual(at(1240, -88));
    expect(parsePosition("X 1,240 Y -88")).toEqual(at(1240, -88));
    expect(parsePosition("(12.5 -3) ")).toEqual(at(12.5, -3));
    expect(parsePosition("1.2, 3 km")).toEqual(at(1200, 3000));
    expect(parsePosition("1240")).toEqual(bad);
  });

  it("checks addresses", () => {
    expect(parseHost("https://Relay.Example:4433/path")).toEqual({
      value: "relay.example",
    });
    expect(parseHost("10.0.0.300")).toEqual(bad);
    expect(parseHost("bad_host")).toEqual(bad);
    expect(parsePort("70000")).toEqual(bad);
    expect(parseHostPort("wss://relay.example:4433/a")).toEqual({
      value: { host: "relay.example", port: 4433 },
    });
    expect(parseUrl("example.com/a")).toEqual({
      value: "https://example.com/a",
    });
    expect(parseUrl("javascript:alert(1)")).toEqual(bad);
    expect(parseUrl("data:text/html,x")).toEqual(bad);
    expect(parseEmail(" mailto:Pilot@Example.com ")).toEqual({
      value: "Pilot@example.com",
    });
    for (const text of ["pilot", "a@b", "a..b@example.com", "a b@example.com"])
      expect(parseEmail(text)).toEqual(bad);
    expect(suggestEmail("pilot@gmial.com")).toBe("pilot@gmail.com");
    expect(suggestEmail("pilot@gmail.com")).toBeUndefined();
    expect(suggestEmail("pilot@example.com")).toBeUndefined();
    expect(parsePhone("+44 (20) 7946-0958")).toEqual({
      value: "+442079460958",
    });
    expect(parsePhone("12")).toEqual(bad);
    expect(parsePhone(formatPhone("+442079460958"))).toEqual({
      value: "+442079460958",
    });
  });

  it("fits text to a pattern and finds a code", () => {
    expect(applyPattern("ky7741b", "AA-9999-A")).toBe("KY-7741-B");
    expect(applyPattern("ky", "AA-9999-A")).toBe("KY");
    expect(applyPattern("KY-77", "AA-9999-A")).toBe("KY-77");
    expect(parseCode("Your code is 447 1 or 447190.", 6)).toBe("447190");
    expect(parseCode("44-71-90", 6)).toBe("447190");
  });

  it("rates passwords", () => {
    expect(passwordStrength("short")).toBe(0);
    expect(passwordStrength("aaaaaaaaaaaaaaaaaaaa")).toBe(1);
    expect(passwordStrength("copper-lantern9")).toBeGreaterThan(2);
  });

  it("splits tags and names keys", () => {
    expect(splitTags("ore, ice;\n gas ,")).toEqual(["ore", "ice", "gas"]);
    expect(bindingKeys("Ctrl+Shift+KeyK")).toEqual(["Ctrl", "Shift", "K"]);
    expect(bindingKeys("ArrowUp")).toEqual(["↑"]);
    expect(bindingKeys("Numpad4")).toEqual(["Num 4"]);
  });
});
