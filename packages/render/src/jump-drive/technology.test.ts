import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@babylonjs/loaders/glTF";
import { quantumTankSize } from "@sidereal/content/jump-parts";
import { technologyPacks } from "@sidereal/content/technology-art";
import { playback } from "../orbital-motion";
import { MachineState } from "../machine-state";
import { jumpUpgrade, loadJumpPart, poseJumpPart, showTank } from "./index";
import { shownPart } from "../prefab-ship/part-looks";

const pack = Object.entries(technologyPacks).find(([name]) =>
  name.endsWith("jump.json"),
)![1];
const archive = gunzipSync(
  readFileSync(
    new URL(
      "../../../../assets/source/ship-kit/technology/jump.kit.gz",
      import.meta.url,
    ),
  ),
);
let offset = 0;
const files = new Map(
  pack.pieces.map((p) => {
    const bytes = archive.subarray(offset, (offset += p.bytes));
    return [p.sha256, bytes] as const;
  }),
);

it("keeps the original hardware and verifies the whole graded clip set including miniature models", () => {
  expect(jumpUpgrade("warp-drive.lg")).toBeUndefined();
  expect(jumpUpgrade("quantum-tank.md")).toBeUndefined();
  expect(pack.pieces).toHaveLength(32);
  for (const p of pack.pieces) {
    const original = p.id.replace(/^far\./, ""),
      component = original.slice(original.indexOf(".") + 1);
    expect(jumpUpgrade(component)?.id).toBe(original);
    const bytes = files.get(p.sha256)!;
    const doc = JSON.parse(
      bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)),
    );
    const names = new Set(doc.nodes.map((node: { name: string }) => node.name));
    const clips = doc.animations.map((a: { name: string }) => a.name);
    if (component.startsWith("warp-drive.")) {
      expect(clips).toEqual([
        "off",
        "idle",
        "charge",
        "hold",
        "jump",
        "cooldown",
        "damaged",
        "destroyed",
      ]);
      for (const node of [
        "glass",
        "broken",
        "ball",
        "crack",
        "flap.0",
        component.includes(".t5.") ? "bearing" : "beam.0",
      ])
        expect(names.has(node), p.id + " " + node).toBe(true);
    } else {
      expect(quantumTankSize(component)).toBe(
        component.endsWith(".md") ? "medium" : "large",
      );
      expect(clips).toEqual(["fill"]);
      expect(names.has("valve") && names.has("level")).toBe(true);
      if (!component.includes(".t2.")) expect(names.has("drift")).toBe(true);
    }
  }
});

it("selects verified shelf bytes, seats the bearing, removes the lid with the glass and restores the tank after a fault", async () => {
  const engine = new NullEngine();
  vi.stubGlobal("fetch", async (url: string) => {
    const digest = url.split("/").at(-1)!.replace(".bin", "");
    return new Response(new Uint8Array(files.get(digest)!));
  });
  try {
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const parent = new TransformNode("ship", scene);
    const grade = jumpUpgrade("warp-drive.t5.lg")!;
    const shelf = await shownPart("warp-drive.t5.lg", true);
    expect(shelf.sha256).toBe(
      pack.pieces.find((p) => p.id === "far." + grade.id)!.sha256,
    );
    const drive = (await loadJumpPart(
      scene,
      grade,
      "federation",
      parent,
      () => false,
    ))!;
    const bearing = drive.nodes.find((n) => n.name === "bearing")!.node!;
    const lid = drive.nodes.find((n) => n.name === "lid")!.drawn[0];
    poseJumpPart(drive, "off", 0);
    const low = bearing.position.y;
    poseJumpPart(drive, "hold", 0.6);
    expect(bearing.position.y).toBeGreaterThan(low + 0.4);
    poseJumpPart(drive, "destroyed", 1);
    expect(lid.isVisible).toBe(false);
    poseJumpPart(drive, "idle", 0.1);
    expect(lid.isVisible).toBe(true);

    const tank = (await loadJumpPart(
      scene,
      jumpUpgrade("quantum-tank.t5.md")!,
      "industrial",
      parent,
      () => false,
    ))!;
    const level = tank.nodes.find((n) => n.name === "level")!.node!;
    const valve = tank.nodes.find((n) => n.name === "valve")!.node!;
    const m = new MachineState(),
      c = playback();
    function step(fuel = 0.73) {
      m.advance(c, "mount:tank", 0.1);
      showTank(tank, fuel, m, 2);
    }
    c.state = "off";
    step();
    expect(tank.lamp.emissiveIntensity).toBe(0);
    c.state = "running";
    step();
    expect(m.phase).toBe("starting");
    for (let i = 0; i < 25; i++) step();
    expect(level.scaling.y).toBeCloseTo(0.73);
    const at = valve.position.y;
    c.state = "overload";
    step();
    expect(valve.position.y).toBeGreaterThan(at);
    expect(tank.lamp.emissiveColor.r).toBe(1);
    c.state = "running";
    c.damage = new Map([["mount:tank", 0.5]]);
    step();
    expect(m.phase).toBe("damaged");
    c.damage = new Map([["mount:tank", 1]]);
    step();
    expect(valve.isEnabled()).toBe(false);
    c.damage = undefined;
    step();
    expect(m.phase).toBe("repaired");
    expect(valve.isEnabled()).toBe(true);
    expect(valve.position.y).toBeCloseTo(at);
    step(0);
    expect(level.isEnabled()).toBe(false);
    parent.dispose();
  } finally {
    vi.unstubAllGlobals();
    engine.dispose();
  }
});
