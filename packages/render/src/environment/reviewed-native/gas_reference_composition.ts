import { reliefAssembly } from "./native-relief";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

/** Fixed native gas geometry. One rigid rotation from Blender Z-up to an
 * inclined spin axis keeps the storm belts and ring planes aligned. */
export function composeGasReference(kit: ReviewedComposerInput) {
  const { emit, finish } = reliefAssembly(kit);
  for (const mesh of kit.variants) emit(mesh.name, mesh.name);
  const banks = finish();
  const tilt = 0.38,
    c = Math.cos(tilt),
    s = Math.sin(tilt);
  for (const bank of banks) {
    for (const v of [bank.positions, bank.normals]) {
      for (let i = 0; i < v.length; i += 3) {
        const x = v[i],
          y = v[i + 1],
          z = v[i + 2];
        v[i] = c * x - s * z;
        v[i + 1] = s * x + c * z;
        v[i + 2] = -y;
      }
    }
  }
  return banks;
}
