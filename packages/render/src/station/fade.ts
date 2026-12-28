/**
 * Parts that arrive after the first picture come in over a moment instead of
 * popping. A solid mesh drops a matching share of its pixels, so what lies
 * behind its walls does not shine through; see-through parts use their alpha.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Material } from "@babylonjs/core/Materials/material";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

export const FADE_IN_MS = 600;
const NAME = "StationFade";

/** The code is always present, so a fade never waits for a shader. */
class StationFade extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, NAME, 300);
    this._enable(true);
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getClassName() {
    return NAME;
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    if (type !== "fragment") return null;
    const code =
      language === ShaderLanguage.WGSL
        ? `
if (mesh.visibility < 0.996 && fract(52.9829189 * fract(dot(floor(fragmentInputs.position.xy), vec2f(0.06711056, 0.00583715)))) >= mesh.visibility) { discard; }
`
        : `
if (visibility < 0.996 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) >= visibility) discard;
`;
    return { CUSTOM_FRAGMENT_MAIN_BEGIN: code };
  }
}

/** Lets the solid meshes of a material follow their `visibility`. Also for what stands outside of a station
 * and never fades, such as a gate or a crane: with the same code it needs no shaders of its own. */
export function fadeableMaterial(material: Material) {
  material.transparencyMode = Material.MATERIAL_OPAQUE;
  new StationFade(material);
}

type Fades = Pick<AbstractMesh, "visibility">;
/** The other way, from what shows of them now. Returns how much is left. `back` undoes it. */
export function createFadeOut(meshes: readonly Fades[], lengthMs = 0) {
  const before = meshes.map(({ visibility }) => visibility);
  let from: number | undefined;
  const show = (left: number) => {
    meshes.forEach((mesh, i) => (mesh.visibility = before[i]! * left));
    return left;
  };
  return Object.assign(
    (nowMs: number) =>
      show(Math.max(0, 1 - (nowMs - (from ??= nowMs)) / Math.max(1, lengthMs))),
    { back: () => void show(1) },
  );
}

/** Runs from the first call; true while the picture still changes. */
export function createFadeIn(
  /** Asked in each step, as more of them may come during the fade. */
  meshes: () => readonly Fades[],
  lengthMs = 0,
) {
  let from: number | undefined,
    done = false;
  return (nowMs: number) => {
    if (done) return false;
    from ??= nowMs;
    const share = nowMs - from < lengthMs ? (nowMs - from) / lengthMs : 1;
    for (const mesh of meshes()) mesh.visibility = share;
    done = share === 1;
    return true;
  };
}
