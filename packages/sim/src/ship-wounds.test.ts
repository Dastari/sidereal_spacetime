import { expect, test } from "vitest";
import {
  MAX_SHOWN_HOLES,
  readShipWounds,
  writeShipWounds,
} from "./ship-wounds";

test("the wounds of a ship read back as they were written, in any order of rows", () => {
  const holes = [
    { vx: 55, vy: 31 },
    { vx: -56, vy: -1 },
  ];
  const text = writeShipWounds(holes, ["turret", "dish"]);
  expect(writeShipWounds([...holes].reverse(), ["dish", "turret"])).toBe(text);
  const read = readShipWounds(text);
  expect(read.lost).toEqual(["dish", "turret"]);
  expect(read.holes).toContainEqual([55.5 / 16, 31.5 / 16]);
  expect(read.holes).toHaveLength(2);
  expect(writeShipWounds([], [])).toBe("");
  expect(readShipWounds("")).toEqual({ holes: [], lost: [] });
  // A wreck full of holes stays one short row.
  const many = Array.from({ length: 500 }, (_, vx) => ({ vx, vy: 0 }));
  expect(readShipWounds(writeShipWounds(many, [])).holes).toHaveLength(
    MAX_SHOWN_HOLES,
  );
  // The end of a ship stays readable, also of one without a mark outside.
  expect(readShipWounds(writeShipWounds(holes, ["dish"], true))).toEqual({
    ...{ holes: readShipWounds(writeShipWounds(holes, [])).holes },
    ...{ lost: ["dish"], ended: true },
  });
  expect(readShipWounds(writeShipWounds([], [], true)).ended).toBe(true);
  // Without power as well, and with what is known of its parts.
  const dark = readShipWounds(
    writeShipWounds([], [], true, { dish: 65 }, true),
  );
  expect(dark).toMatchObject({ ended: true, dark: true, health: { dish: 65 } });
  expect(readShipWounds(writeShipWounds([], [], false, {}, true))).toEqual({
    ...{ holes: [], lost: [], dark: true },
  });
});
