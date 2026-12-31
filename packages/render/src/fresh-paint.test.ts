import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { skipSearchForFreshPaint } from "./fresh-paint";

test("a paint nothing was drawn with is not searched for, a drawn one still is", async () => {
  skipSearchForFreshPaint();
  skipSearchForFreshPaint();
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("camera", new Vector3(0, 0, -5), scene).setTarget(
    Vector3.Zero(),
  );
  for (const Paint of [PBRMaterial, StandardMaterial]) {
    const box = CreateBox("box", {}, scene),
      part = box.subMeshes[0]!,
      paint = new Paint("paint", scene),
      searched = vi.spyOn(part, "_mayRenderWithMaterial" as never);
    paint.backFaceCulling = false;
    paint.alphaMode = 1;
    paint.maxSimultaneousLights = 2;
    expect(searched).not.toHaveBeenCalled();
    box.material = paint;
    await scene.whenReadyAsync();
    scene.render();
    expect(part.materialDefines?.isDirty).toBe(false);
    paint.maxSimultaneousLights = 3;
    expect(part.materialDefines?.isDirty).toBe(true);
    scene.render();
    expect(part.materialDefines?.isDirty).toBe(false);
    // A plugin that comes later takes the layout back: its draws are gone then and are made anew.
    class Late extends MaterialPluginBase {
      constructor() {
        super(paint, "Late", 100, { LATE: true });
        this._enable(true);
      }
    }
    new Late();
    paint.maxSimultaneousLights = 4;
    scene.render();
    expect(part.materialDefines).toMatchObject({ LATE: true, isDirty: false });
    box.dispose();
  }
  scene.dispose();
  engine.dispose();
});
