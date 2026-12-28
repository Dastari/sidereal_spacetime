import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { PLATFORM } from "./character-stage-layout";
import { createStageSet } from "./character-stage-set";

it("keeps the low circular deck underneath the boots without changing the roster footprint", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const platform = createStageSet(
      scene,
      new BaseTexture(scene),
    ).createPlatform();
    const body = platform.parts[0];
    const { minimum, maximum } = body.getBoundingInfo().boundingBox;
    expect(maximum.y).toBeCloseTo(PLATFORM.height);
    expect(maximum.y - minimum.y).toBeLessThan(PLATFORM.radius * 0.15);
    const points = body.getVerticesData("position")!;
    // Sample support around the rim, including between the old eight corners.
    for (let i = 0; i < 64; i++) {
      const angle = (i * Math.PI) / 32;
      let extent = 0;
      for (let j = 0; j < points.length; j += 3) {
        extent = Math.max(
          extent,
          points[j] * Math.sin(angle) + points[j + 2] * Math.cos(angle),
        );
      }
      expect(extent).toBeCloseTo(PLATFORM.radius, 3);
    }
    expect(platform.floor.position.y).toBeLessThan(minimum.y);
    platform.dispose();
  } finally {
    engine.dispose();
  }
});

it("shares disc geometry but moves the light bands independently of the deck and honours a stopped clock", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const stage = createStageSet(scene, new BaseTexture(scene));
    const pad = stage.createPlatform(),
      other = stage.createPlatform();
    expect(pad.parts[0].sourceMesh).toBe(other.parts[0].sourceMesh);
    expect(pad.light.geometry).toBe(other.light.geometry);
    pad.set(1, 1, 1, 1);
    const angle = pad.light.rotation.y;
    pad.set(1, 1, 1, 2);
    expect(pad.light.rotation.y).not.toBe(angle);
    expect(pad.parts[0].rotation.y).toBe(0);
    pad.set(1, 1, 1, 0);
    expect(pad.light.rotation.y).toBe(0);
    other.set(0, 0, 0);
    expect(other.root.isEnabled()).toBe(false);
    other.dispose();
    expect(pad.light.isDisposed()).toBe(false);
    pad.dispose();
    expect(pad.light.isDisposed()).toBe(true);
    expect(pad.floor.isDisposed()).toBe(true);
  } finally {
    engine.dispose();
  }
});
