import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import {
  componentPaint,
  shieldEmitterLight,
  shieldEmitterSurface,
} from "@sidereal/content/ship-component-paint";
import { expect, it } from "vitest";
import manifest from "./orbital-kit.json";
import { loadAuthoredStudy } from "./wayfarer-authored-study";

it("keeps the emitter's rotating bands and lenses in one hue on each grade and size", () => {
  for (const theme of [
    "industrial",
    "riftjack",
    "federation",
    "aurelian",
    "security",
    "crystalline",
  ] as const) {
    const hue = shieldEmitterLight(theme);
    for (const size of ["sm", "md"])
      for (const grade of ["", "t2.", "t3.", "t4.", "t5."]) {
        const id = "module.shield-emitter." + grade + size;
        for (const surface of [
          "emit_a",
          "emit_b",
          "emit_a~field",
          "emit_a@low~field",
        ])
          expect(shieldEmitterSurface(id, surface)).toBe(true);
        expect(componentPaint(theme, id, "blue~field")).toEqual(
          hue.map((c) => c * 0.57),
        );
        expect(shieldEmitterSurface(id, "primary")).toBe(false);
      }
  }
  expect(shieldEmitterLight("industrial")).toEqual([1, 0.38, 0.018]);
  expect(shieldEmitterLight("riftjack")).toEqual([1, 0.089, 0.009]);
  expect(shieldEmitterLight("security")).toEqual([1, 1, 1]);
});

it("never repaints neighbouring equipment with an emitter's pooled lamps", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  try {
    const kit = gunzipSync(
      readFileSync(
        new URL(
          "../../../../assets/source/ship-kit/orbital-r001/orbital.kit.gz",
          import.meta.url,
        ),
      ),
    );
    let offset = 512 * 512 * 4 * 3;
    const pin = manifest.pieces.find((p) => {
      if (p.id === "module.shield-emitter.sm") return true;
      offset += p.bytes;
      return false;
    })!;
    const bytes = new Uint8Array(kit.subarray(offset, offset + pin.bytes));
    const { palette } = JSON.parse(
      readFileSync(
        new URL(
          "../../../../assets/runtime/ship-study/template-authored-r001/manifest.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    // Same mesh and slots on a different module force a material pool collision.
    const pieces = [pin.id, "module.radar-array.md"].map((id) => ({
      ...pin,
      id,
      file: "",
      frame: "piece-local" as const,
    }));
    const study = await loadAuthoredStudy(
      scene,
      pieces,
      pieces.map(({ id }) => ({
        object: "mount:" + id,
        piece: id,
        role: "equipment",
        matrix: [
          [1, 0, 0, 0],
          [0, 1, 0, 0],
          [0, 0, 1, 0],
          [0, 0, 0, 1],
        ],
      })),
      palette,
      [0, 0],
      async () => bytes,
      {
        themed: true,
        reuseSources: true,
        paintKit: new Map(),
        mergeStaticSolid: true,
      },
    );
    for (const name of [
      "emit_a",
      "emit_b",
      "emit_a~field",
      "emit_a@low~field",
    ]) {
      const lamps = study.meshes.filter((m) => m.material?.name === name);
      expect(new Set(lamps.map((m) => m.material)).size, name).toBe(2);
    }
    study.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
