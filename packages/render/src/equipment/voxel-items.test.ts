import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, it } from "vitest";
import { crewItemHandSocketRotation } from "./voxel-items";

describe("voxel crew item runtime hook", () => {
  it("maps exported glTF item forward (-Z) onto the hand socket barrel axis (+X) and keeps up (+Y)", () => {
    const forward = new Vector3(0, 0, -1).rotateByQuaternionToRef(
      crewItemHandSocketRotation(),
      new Vector3(),
    );
    expect(forward.x).toBeCloseTo(1, 5);
    expect(forward.y).toBeCloseTo(0, 5);
    expect(forward.z).toBeCloseTo(0, 5);
    const up = Vector3.Up().rotateByQuaternionToRef(
      crewItemHandSocketRotation(),
      new Vector3(),
    );
    expect(up.asArray()).toEqual([0, 1, 0]);
  });
});
