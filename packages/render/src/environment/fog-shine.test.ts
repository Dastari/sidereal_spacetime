import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FOG_LIGHTS } from "./area-fog";
import { fogShine } from "./fog-shine";

it("keeps what shines only while there is fog, a volley as one light and the strongest of many", () => {
  const scene = new Scene(new NullEngine()),
    shine = fogShine(scene),
    white = [1, 1, 1] as const;
  shine.add(0, 0, 0, 50, white, 1);
  expect(shine.take(true)).toHaveLength(0);
  shine.add(0, 0, 0, 50, white, 0.5);
  shine.add(4, 0, 2, 50, white, 1);
  expect(shine.take(true)).toMatchObject([{ x: 4, color: [1, 1, 1] }]);
  for (let i = 0; i < 20; i++)
    shine.add(i * 100, 0, 0, 50, white, 0.1 + i / 20);
  const kept = shine.take(false);
  expect(kept).toHaveLength(FOG_LIGHTS);
  expect(Math.min(...kept.map((l) => l.x))).toBe(1200);
  shine.add(0, 0, 0, 50, white, 1);
  expect(shine.take(false)).toHaveLength(0);
});
