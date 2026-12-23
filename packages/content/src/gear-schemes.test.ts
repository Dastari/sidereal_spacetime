import { expect, test } from "vitest";
import {
  GEAR_PAINT_CHANNELS,
  PLAYER_GEAR_SCHEMES,
  RESERVED_GEAR_SCHEMES,
  wearsReservedScheme,
} from "./gear-schemes";
import { EMBLEM_IDS } from "./ship-prefab";
import { offeredEmblems, offeredThemes, SHIP_THEMES } from "./ship-themes";

const [watch] = RESERVED_GEAR_SCHEMES;
/** Every colour part a few steps away. */
const shifted = (by: number) =>
  Object.fromEntries(
    GEAR_PAINT_CHANNELS.map((channel) => [
      channel,
      "#" +
        [1, 3, 5]
          .map((i) => {
            const v = parseInt(watch!.paint[channel].slice(i, i + 2), 16);
            return (v < 128 ? v + by : v - by).toString(16).padStart(2, "0");
          })
          .join(""),
    ]),
  );

test("players are offered every faction's colours except the reserved ones", () => {
  expect(RESERVED_GEAR_SCHEMES.map(({ name }) => name)).toEqual([
    "Common Watch",
    "Covert",
  ]);
  expect(PLAYER_GEAR_SCHEMES).toHaveLength(Object.keys(SHIP_THEMES).length - 2);
  for (const { name } of RESERVED_GEAR_SCHEMES)
    expect(PLAYER_GEAR_SCHEMES.map((s) => s.name)).not.toContain(name);
  expect(offeredThemes()).toHaveLength(PLAYER_GEAR_SCHEMES.length);
  for (const id of ["security", "covert"])
    expect(offeredThemes("federation")).not.toContain(id);
  // A ship that has it already still shows what it has.
  expect(offeredThemes("security")).toContain("security");
  expect(offeredEmblems(EMBLEM_IDS)).toEqual(
    EMBLEM_IDS.filter((id) => id !== "lamp" && id !== "eclipse"),
  );
  expect(offeredEmblems(EMBLEM_IDS, "lamp")).toEqual(
    EMBLEM_IDS.filter((id) => id !== "eclipse"),
  );
});

test("the reserved colours are known also when they are a little different", () => {
  expect(wearsReservedScheme(watch!.paint)).toBe(true);
  expect(wearsReservedScheme(shifted(1))).toBe(true);
  expect(wearsReservedScheme(shifted(8))).toBe(true);
  expect(wearsReservedScheme(shifted(9))).toBe(false);
});

test("one other colour, or one left as it came, is a look of one's own", () => {
  expect(wearsReservedScheme({})).toBe(false);
  for (const channel of GEAR_PAINT_CHANNELS) {
    const { [channel]: _, ...rest } = watch!.paint;
    expect(wearsReservedScheme(rest)).toBe(false);
    expect(wearsReservedScheme({ ...rest, [channel]: "#cd2747" })).toBe(false);
  }
  for (const { paint } of PLAYER_GEAR_SCHEMES)
    expect(wearsReservedScheme(paint)).toBe(false);
  for (const { paint } of RESERVED_GEAR_SCHEMES)
    expect(wearsReservedScheme(paint)).toBe(true);
});
