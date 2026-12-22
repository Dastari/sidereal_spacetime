import type { Material } from "@babylonjs/core/Materials/material";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { RegisterMaterialPlugin } from "@babylonjs/core/Materials/materialPluginManager";
import type { Scene } from "@babylonjs/core/scene";

const NAME = "StageDissolve";
const stages = new WeakSet<Scene>();

/** Crew materials are opaque and ignore a mesh's visibility. This drops a matching
 * share of their pixels instead, so nothing inside a fading character shows through.
 * The code is always present: a first fade never waits for a shader. */
class StageDissolve extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, NAME, 300);
    this._enable(true);
  }
  override getClassName() {
    return NAME;
  }
  override getCustomCode(shaderType: string) {
    return shaderType === "fragment"
      ? {
          CUSTOM_FRAGMENT_MAIN_BEGIN: `
#if !defined(ALPHABLEND) && !defined(ALPHATESTANDBLEND)
if (visibility < 0.996 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy / 2.), vec2(0.06711056, 0.00583715)))) >= visibility) discard;
#endif
`,
        }
      : null;
  }
}

/** Call before the scene's first material is made. */
export function dissolveMaterials(scene: Scene) {
  stages.add(scene);
  // Registered per process, so other scenes are left alone.
  RegisterMaterialPlugin(NAME, (material) =>
    stages.has(material.getScene()) &&
    /^(PBR|Standard)Material$/.test(material.getClassName())
      ? new StageDissolve(material)
      : null,
  );
}
