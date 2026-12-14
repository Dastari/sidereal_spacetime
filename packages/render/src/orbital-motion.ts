import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

export type MachineryState = "off" | "running" | "overload";
export type Playback = {
  state: MachineryState;
  paused: boolean;
  /** Optional view-local levels from the accepted ship. Preview defaults are full power. */
  display?: number;
  supply?: number;
};
export const playback = (): Playback => ({ state: "running", paused: false });

/** Time in seconds, with four staggered phases on the containment jacket and displays. */
export function signalLevel(
  state: MachineryState,
  seconds: number,
  phase: number,
) {
  if (state === "off") return 0;
  return (
    0.5 +
    0.5 *
      Math.cos(
        seconds * (state === "overload" ? 5.8 : 2.3) - (phase * Math.PI) / 2,
      )
  );
}

/** Bind only explicit machinery channels. Shared materials advance once per scene frame.
 * Rotor batches are separated by mount so they never orbit a neighbouring assembly. */
export function machineryMotion(
  meshes: readonly AbstractMesh[],
  controls: Playback,
) {
  const spill: PointLight[] = [];
  const lights = new Map<PBRMaterial, { phase: number; kind: string }>();
  const rotors: { mesh: AbstractMesh; axis: Vector3 }[] = [];
  for (const mesh of meshes) {
    const m = mesh.material;
    if (!(m instanceof PBRMaterial)) continue;
    if (m.name === "rotor") {
      const box = mesh.getBoundingInfo().boundingBox;
      mesh.setPivotPoint(box.center.clone());
      // Keep the light anchored to the mount, independent of the spinning collar.
      // Limit it to the local equipment and deck. Each rotor owns its light.
      if (spill.length < 2) {
        const alongX = box.extendSize.x > box.extendSize.z;
        const size = Math.max(box.extendSize.x, box.extendSize.z);
        const light = new PointLight(
          "reactor-bounce",
          box.center.add(
            new Vector3(
              alongX ? 0 : -size * 0.77,
              size * 0.64,
              alongX ? -size * 0.77 : 0,
            ),
          ),
          mesh.getScene(),
        );
        light.parent = mesh.parent;
        light.range = 2.6 * size;
        light.radius = 0.18 * size;
        light.includedOnlyMeshes = meshes.filter(
          (m) =>
            !m.metadata?.role ||
            ["equipment", "floor"].includes(m.metadata.role),
        );
        mesh.onDisposeObservable.addOnce(() => light.dispose());
        spill.push(light);
      }
      rotors.push({
        mesh,
        axis:
          box.extendSize.y < Math.min(box.extendSize.x, box.extendSize.z)
            ? Vector3.Up()
            : box.extendSize.x > box.extendSize.z
              ? Vector3.Right()
              : Vector3.Forward(),
      });
    }
    const match = /^(core|alarm|trace|ion)(?:\.([0-3]))?$/.exec(m.name);
    if (match) lights.set(m, { phase: Number(match[2] ?? 0), kind: match[1] });
  }
  if (!lights.size && !rotors.length) return;
  let clock = 0,
    previous: MachineryState | undefined,
    previousSupply = 1;
  return (delta: number) => {
    const state = controls.state;
    const supply = controls.supply ?? 1;
    if (
      state === previous &&
      supply === previousSupply &&
      (state === "off" || controls.paused)
    )
      return;
    previousSupply = supply;
    previous = state;
    const dt = controls.paused || state === "off" ? 0 : Math.min(0.1, delta);
    clock += dt;
    if (dt)
      for (const { mesh, axis } of rotors)
        mesh.rotate(axis, dt * (state === "overload" ? 1.85 : 0.57));
    for (const light of spill) {
      light.intensity =
        state === "off"
          ? 0
          : supply * (3.8 + 1.8 * signalLevel(state, clock, 1));
      if (state === "overload") light.diffuse.set(1, 0.11, 0.02);
      else light.diffuse.set(0.015, 0.38, 1);
    }
    for (const [m, { phase, kind }] of lights) {
      const amount = signalLevel(state, clock, phase);
      const hot = state === "overload";
      m.albedoColor.set(0.009, 0.021, 0.044);
      if (state === "off") {
        m.emissiveIntensity = 0;
        continue;
      }
      if (kind === "ion") {
        if (hot) m.emissiveColor.set(1, 0.51, 0.15);
        else m.emissiveColor.set(0.28, 0.82, 1);
        m.emissiveIntensity = 2.5 + amount * 1.6;
      } else if (kind === "alarm") {
        m.emissiveColor.set(1, hot ? 0.022 : 0.32, 0.018);
        m.emissiveIntensity = hot ? 1.6 + 3 * amount : 1.55;
      } else {
        if (hot) m.emissiveColor.set(1, 0.052 + amount * 0.18, 0.009);
        else m.emissiveColor.set(0.001, 0.057 + 0.27 * amount, 1);
        m.emissiveIntensity =
          kind === "core" ? 0.8 + amount * 1.35 : 0.2 + amount * amount * 3.8;
      }
      m.emissiveIntensity *= supply;
    }
  };
}
