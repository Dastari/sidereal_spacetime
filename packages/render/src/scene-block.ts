/**
 * Values of our own in the block of numbers that every material reads from the scene. What changed in it is
 * sent once for each view, so frozen materials follow it and no shader is built when a value changes. A block of
 * its own would cost a lamp where only twelve are allowed.
 *
 * Add all values before the first material of the scene is made. `see-player.ts` writes the block into
 * the shaders; whoever reads a value needs only its name (`scene.` before it in WGSL).
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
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
  // Keep Babylon's entire prefix. New releases may append viewport or
  // multiview fields before our values, just as they do in the CPU buffer.
  return gpu
    ? {
        "!(struct Scene\\s*\\{[^}]*)\\}": `$1\n${lines.join("\n")}}`,
      }
    : {
        // WebGL2 loses a semicolon that is left alone on its own line.
        "!(uniform Scene\\s*\\{[^}]*)\\}\\s*;": `$1\n${lines.join("\n")}\n};`,
      };
}

/** Equal numbers between two changes go along up to this many: one call costs more than 256 bytes. */
const GAP = 64;
const partly = new WeakMap<AbstractEngine, WeakSet<object>>();
/**
 * Babylon sends a whole block again when one number in it changes, and the shadows of the lamps alone are
 * 12 KB (#2441). Of the scene's blocks only the numbers that changed are sent. The returned set takes the
 * data of these blocks; all others go out as before.
 */
function sendChangesOnly(engine: AbstractEngine): WeakSet<object> {
  const known = partly.get(engine);
  if (known) return known;
  const blocks = new WeakSet<object>(),
    /** What the graphics card has now, for each of its buffers: WebGPU keeps several for one block. */
    held = new WeakMap<DataBuffer, Uint32Array>(),
    send = engine.updateUniformBuffer;
  partly.set(engine, blocks);
  engine.updateUniformBuffer = (buffer, data, offset, count) => {
    if (!blocks.has(data) || !(data instanceof Float32Array)) {
      held.delete(buffer);
      return send.call(engine, buffer, data, offset, count);
    }
    // As words: a number that is not one never equals itself.
    const now = new Uint32Array(data.buffer, data.byteOffset, data.length),
      had = held.get(buffer),
      last = now.length;
    const put = (from: number, to: number) =>
      send.call(engine, buffer, data.subarray(from, to), from * 4);
    for (let i = 0; i < last; i++) {
      if (had && now[i] === had[i]) continue;
      const from = i;
      let to = i + 1;
      for (i++; i < last && i - to <= GAP; i++)
        if (!had || now[i] !== had[i]) to = i + 1;
      // Never whole: Windows keeps such a block on the card and would have to wait for it at the next part.
      if (to - from === last) {
        put(0, last >> 1);
        put(last >> 1, last);
      } else put(from, to);
    }
    if (had) had.set(now);
    else held.set(buffer, now.slice());
  };
  return blocks;
}

interface Written {
  readonly at: Vector3;
  readonly steps: number[];
  /** The view its values were last sent for. */
  readonly seen: unknown[];
}
type View = {
  readonly [name in "_viewMatrix" | "_transformMatrix"]?: {
    readonly updateFlag: number;
  };
} & {
  readonly [
    name in
      | "_activeCamera"
      | "_forcedViewPosition"
      | "_mirroredCameraPosition"
      | "_viewPassId"
  ]?: unknown;
};

function install(scene: Scene, parts: ScenePart[]) {
  const engine = scene.getEngine(),
    changing = sendChangesOnly(engine),
    use = scene.setSceneUniformBuffer,
    finish = scene.finalizeSceneUbo,
    written = new WeakMap<UniformBuffer, Written>(),
    view = scene as unknown as View,
    unchanged = (steps: readonly number[]) => {
      for (let i = 0; i < parts.length; i++)
        if (steps[i] !== parts[i]!.step()) return false;
      return true;
    };
  // Every view passes here with its own block, before anything is written to it.
  scene.setSceneUniformBuffer = (block) => {
    if (!block.getBuffer())
      for (const { fields } of parts)
        for (const [name, count] of fields)
          if (!block.has(name)) block.addUniform(name, 4, count);
    use.call(scene, block);
  };
  scene.finalizeSceneUbo = () => {
    const block = scene.getSceneUniformBuffer();
    let last = written.get(block);
    if (!last)
      written.set(
        block,
        (last = { at: new Vector3(NaN), steps: [], seen: [] }),
      );
    // Asked for again by every material that is bound, some hundred times in a picture. All that Babylon
    // writes here belongs to the view, so in the same view the block only has to be tied to the next shader.
    const { seen } = last,
      frame = engine.frameId;
    if (
      (block as unknown as { _needSync?: boolean })._needSync === false &&
      seen[0] === frame &&
      seen[1] === view._viewMatrix?.updateFlag &&
      seen[2] === view._transformMatrix?.updateFlag &&
      seen[3] === view._viewMatrix &&
      seen[4] === view._activeCamera &&
      seen[5] === view._forcedViewPosition &&
      seen[6] === view._mirroredCameraPosition &&
      seen[7] === view._viewPassId &&
      unchanged(last.steps)
    ) {
      block.bindUniformBuffer();
      return block;
    }
    const eye = scene.floatingOriginOffset,
      moved = !last.at.equals(eye);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!,
        step = part.step();
      if (!moved && last.steps[i] === step) continue;
      if (block.has(part.fields[0]![0])) part.write(block, eye);
      last.steps[i] = step;
    }
    if (moved) last.at.copyFrom(eye);
    changing.add(block.getData());
    finish.call(scene);
    seen[0] = frame;
    seen[1] = view._viewMatrix?.updateFlag;
    seen[2] = view._transformMatrix?.updateFlag;
    seen[3] = view._viewMatrix;
    seen[4] = view._activeCamera;
    seen[5] = view._forcedViewPosition;
    seen[6] = view._mirroredCameraPosition;
    seen[7] = view._viewPassId;
    return block;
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
