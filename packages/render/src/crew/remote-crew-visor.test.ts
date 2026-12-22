import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { CrewAppearance } from "./appearance";
import type { VisorEvent } from "./crew-visor";
import { createRemoteCrew, type RemoteCrewState } from "./remote-crew";

const worn = vi.hoisted(() => ({
  looks: [] as CrewAppearance[],
  move: undefined as ((event: VisorEvent) => void) | undefined,
}));
vi.mock("./voxel-crew-outfit", () => ({
  createVoxelCrewOutfit: (
    _scene: unknown,
    _crew: unknown,
    options: { onVisor?: (event: VisorEvent) => void },
  ) => {
    worn.move = options.onVisor;
    return {
      apply: (look: CrewAppearance) => worn.looks.push(look),
      dispose() {},
    };
  },
}));

it("a crewmate's visor follows the server's row, and its moves are reported with their name", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const onVisor = vi.fn();
  const remote = createRemoteCrew(scene, new TransformNode("ship", scene), {
    assetUrl:
      "data:model/gltf-binary;base64," +
      readFileSync(
        new URL(
          "../../../../assets/runtime/crew/voxel/r005/crew-body.glb",
          import.meta.url,
        ),
      ).toString("base64"),
    now: () => 0,
    onVisor,
  });
  const mate = (appearance: CrewAppearance): RemoteCrewState => ({
    id: "mate-1",
    name: "Mate",
    localX: 2,
    localY: 0,
    elevation: 0,
    connected: true,
    sprinting: false,
    seated: false,
    dead: false,
    aimActive: false,
    aimAngle: 0,
    shotSequence: 0n,
    heldItem: null,
    appearance,
  });
  try {
    // The row names only an open visor. A missing value is known to be closed, so that the next
    // change is a move.
    remote.sync([mate({})], { x: 0, y: 0 });
    await vi.waitFor(() => expect(worn.looks).toHaveLength(1));
    expect(worn.looks[0].visorOpen).toBe(false);
    remote.sync([mate({ visorOpen: true })], { x: 0, y: 0 });
    expect(worn.looks.at(-1)!.visorOpen).toBe(true);
    worn.move!({ open: true, seconds: 0.28 });
    expect(onVisor).toHaveBeenCalledExactlyOnceWith("mate-1", {
      open: true,
      seconds: 0.28,
    });
  } finally {
    remote.dispose();
    scene.dispose();
    engine.dispose();
  }
});
