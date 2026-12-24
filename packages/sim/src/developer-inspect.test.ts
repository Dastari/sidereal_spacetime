import { expect, test } from "vitest";
import {
  developerPageOf,
  readableColumn,
  readableMoment,
  readableName,
  readableValue,
} from "./developer-inspect";

test("names read like names", () => {
  expect(readableName("shipPowerDevice")).toBe("Ship power device");
  expect(readableName("fed-s-wren")).toBe("Fed s wren");
  expect(readableName("evaBody")).toBe("EVA body");
  expect(readableColumn("massKg")).toBe("Mass");
  expect(readableColumn("lastDamageMicros")).toBe("Last damage");
  expect(readableColumn("supplyJson")).toBe("Supply");
  expect(readableColumn("shipId")).toBe("Ship ID");
  expect(readableColumn("sessions")).toBe("Sessions");
});
test("values have units", () => {
  const read = (column: string, value: unknown) =>
    readableValue(column, value, 100_000_000n);
  expect(read("massKg", 41250.4)).toEqual({ text: "41 250", unit: "kg" });
  expect(read("heading", Math.PI / 2)).toEqual({ text: "90", unit: "°" });
  expect(read("vx", 12.345)).toEqual({ text: "12.35", unit: "m/s" });
  expect(read("throttleFraction", 0.5)).toEqual({ text: "50", unit: "%" });
  expect(read("lastDamageMicros", { $bigint: "88000000" })).toEqual({
    text: "12 s ago",
  });
  expect(read("revision", { $bigint: "7" })).toEqual({ text: "7" });
  expect(read("operational", true)).toEqual({ text: "yes" });
  expect(read("note", "")).toEqual({ text: "none" });
  expect(read("owner", { $identity: "a".repeat(64) }).text).toBe(
    "aaaaaaaaaaaa…",
  );
  expect(read("documentJson", { $long: "{", $length: 240000 }).text).toBe(
    "240 000 characters",
  );
});
test("moments read from the server's clock", () => {
  const now = 1_780_000_000_000_000n;
  expect(readableMoment(0n, now)).toBe("never");
  expect(readableMoment(18446744073709551615n, now)).toBe("no end");
  expect(readableMoment(now + 90_000_000n, now)).toBe("in 1 min 30 s");
  expect(readableMoment(2_000_000n, now)).toBe("2 s");
});
test("tables find a page by their name", () => {
  expect(developerPageOf("ship")).toBe("main");
  expect(developerPageOf("shipWorldMotion")).toBe("motion");
  expect(developerPageOf("shipPowerDevice")).toBe("power");
  expect(developerPageOf("combatReceipt")).toBe("log");
  expect(developerPageOf("inventoryItem")).toBe("cargo");
  expect(developerPageOf("stationDoorState")).toBe("build");
});
