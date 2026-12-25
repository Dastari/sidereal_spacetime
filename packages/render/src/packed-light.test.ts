import { expect, test } from "vitest";
import { packLight, unpackLight } from "./packed-light";

const read = (bytes: Uint8Array) =>
  unpackLight(Float32Array.from(bytes, (v) => v / 255));

test("light keeps its strength and its colour in four bytes, dark or bright", () => {
  for (let most = 0.001; most < 55; most *= 1.13)
    for (const tint of [
      [1, 1, 1],
      [1, 0.42, 0.03],
      [0.1, 0.35, 1],
    ]) {
      const from = tint.map((v) => v * most),
        to = read(packLight([...from, 1]));
      for (let k = 0; k < 3; k++)
        expect(Math.abs(to[k]! - from[k]!)).toBeLessThan(most / 480);
      expect(to[3]).toBe(1);
    }
  expect([...read(packLight([0, 0, 0, 1]))]).toEqual([0, 0, 0, 1]);
});

test("a colour with a full fourth part is a plain one", () => {
  expect([...unpackLight([0.5, 0.25, 1, 1])]).toEqual([0.5, 0.25, 1, 1]);
});

test("what is packed stays the same when a batch takes it over", () => {
  const bytes = packLight([12.3, 3.1, 0.4, 1, 0.0021, 0.0021, 0.0021, 1]);
  expect(bytes[3]).toBeLessThan(255);
  expect(
    Uint8Array.from(
      Float32Array.from(bytes, (v) => v / 255),
      (v) => Math.round(v * 255),
    ),
  ).toEqual(bytes);
});
