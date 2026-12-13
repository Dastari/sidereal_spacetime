import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { playback } from "../orbital-motion";
import {
  InstrumentMotion,
  instrumentCoordinates,
} from "./orbital-instrument-motion";
import type { Transfer } from "./orbital-print";

const face = (art: Transfer["art"], width = 1, x = 1): Transfer => ({
  art,
  width,
  x,
  y: 0,
  z: 1,
  height: 1,
  nx: 0,
  ny: 1,
  text: "",
});

it("encodes compact and wide glass independently of static signage and staggered neighbours", () => {
  const signs = (
    [
      "adapter",
      "grille",
      "room",
      "poster",
      "orbit",
      "badge",
      "registry",
    ] as const
  ).map((art) => face(art));
  expect(instrumentCoordinates(signs)).toBeUndefined();
  const data = instrumentCoordinates([
    face("course"),
    face("scanner", 2),
    face("scanner", 2, 2),
    ...signs,
  ])!;
  expect(data).toHaveLength(16 * (3 + signs.length));
  expect(data.slice(0, 2)).toEqual([4, 124]);
  expect(data[3]).toBe(0);
  expect(data[19]).toBe(1);
  expect(data[18]).not.toEqual(data[34]);
  expect(
    data
      .slice(48)
      .filter((_, i) => i % 4 === 2)
      .every((x) => x === 0),
  ).toBe(true);
});

it("stops the screen clock in pause and off, with instant state changes and a continuous phase on restart", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const material = new StandardMaterial("batch", scene, true);
    const display = new InstrumentMotion(material);
    const buffer = new UniformBuffer(engine);
    const write = vi.spyOn(buffer, "updateFloat2").mockImplementation(() => {});
    const controls = playback();
    const advance = () => {
      display.advance(0.1, controls);
      display.bindForSubMesh(buffer);
      return write.mock.calls.at(-1)!.slice(1);
    };
    const [phase] = advance();
    expect(phase).toBeCloseTo(0.039);
    controls.paused = true;
    expect(advance()).toEqual([phase, 1]);
    controls.state = "overload";
    expect(advance()).toEqual([phase, 2]);
    controls.paused = false;
    const [fast] = advance();
    expect(fast).toBeCloseTo(0.133);
    controls.state = "off";
    expect(advance()).toEqual([fast, 0]);
    controls.state = "running";
    expect(advance()[0]).toBeCloseTo(0.172);
    buffer.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
