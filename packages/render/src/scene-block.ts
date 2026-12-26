/**
 * Values of our own in the block of numbers that every material reads from the scene. It is sent once
 * for each view, so frozen materials follow it and no shader is built when a value changes. A block of
 * its own would cost a lamp where only twelve are allowed.
 *
 * Add all values before the first material of the scene is made. `see-player.ts` writes the block into
 * the shaders; whoever reads a value needs only its name (`scene.` before it in WGSL).
 */
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";

export interface ScenePart {
  /** Four numbers each, or a list of so many times four. */
  readonly fields: readonly (readonly [name: string, count?: number])[];
  /** `eye`: the middle of what is drawn. Places are sent as seen from there, so far ones stay exact. */
  write(buffer: UniformBuffer, eye: Vector3): void;
  /** Counts the changes. */
  step(): number;
}
const blocks = new WeakMap<Scene, ScenePart[]>();

/** The last lines of the scene's block in both shader languages, for a plugin's custom code. */
export function sceneBlockCode(
  scene: Scene,
  gpu: boolean,
): Record<string, string> {
  const fields = (blocks.get(scene) ?? []).flatMap(({ fields }) => fields),
    lines = fields.map(([name, count]) =>
      gpu
        ? `${name} : ${count ? `array<vec4<f32>, ${count}>` : "vec4<f32>"},`
        : `vec4 ${name}${count ? `[${count}]` : ""};`,
    );
  return gpu
    ? {
        "!taaJitter\\s*:\\s*vec2<f32>\\s*,\\s*\\}": `taaJitter : vec2<f32>,\n${lines.join("\n")}}`,
      }
    : {
        // The end stands on a line of its own: WebGL2 loses a `;` that is left alone there.
        "!mat4 inverseProjection;\\s*\\}\\s*;": `mat4 inverseProjection;\n${lines.join("\n")}\n};`,
      };
}

function install(scene: Scene, parts: ScenePart[]) {
  const use = scene.setSceneUniformBuffer,
    finish = scene.finalizeSceneUbo,
    written = new WeakMap<UniformBuffer, { at: Vector3; steps: number[] }>();
  // Every view passes here with its own block, before anything is written to it.
  scene.setSceneUniformBuffer = (block) => {
    if (!block.getBuffer())
      for (const { fields } of parts)
        for (const [name, count] of fields)
          if (!block.has(name)) block.addUniform(name, 4, count);
    use.call(scene, block);
  };
  scene.finalizeSceneUbo = () => {
    const block = scene.getSceneUniformBuffer(),
      eye = scene.floatingOriginOffset;
    let last = written.get(block);
    if (!last) written.set(block, (last = { at: new Vector3(NaN), steps: [] }));
    const moved = !last.at.equals(eye);
    // Asked for again by every material.
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!,
        step = part.step();
      if (!moved && last.steps[i] === step) continue;
      if (block.has(part.fields[0]![0])) part.write(block, eye);
      last.steps[i] = step;
    }
    if (moved) last.at.copyFrom(eye);
    return finish.call(scene);
  };
}

/** False on a graphics card without such blocks. */
export function shareWithScene(scene: Scene, part: ScenePart): boolean {
  if (!scene.getEngine().supportsUniformBuffers) return false;
  const known = blocks.get(scene),
    parts = known ?? [];
  parts.push(part);
  if (!known) {
    blocks.set(scene, parts);
    install(scene, parts);
  }
  const first = scene.getSceneUniformBuffer();
  scene.setSceneUniformBuffer(scene.createSceneUniformBuffer());
  first.dispose();
  return true;
}
