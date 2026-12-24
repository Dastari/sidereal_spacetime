import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";

/** Which side of the ship's centre line a drive sits on, to a quarter metre. */
const side = (offset: number, plus: string, minus: string, centre: string) =>
  offset > 0.25 ? plus : offset < -0.25 ? minus : centre;

function mounted(id: string, doc?: ShipPrefabDocumentV1) {
  const mount = doc?.mounts.find((m) => m.id === id);
  if (!doc || !mount) return "Engine";
  const [x, y] = prefabOrigin(doc);
  const beam = side(mount.at[1] - y, "Port", "Starboard", "Centre");
  if (!mount.component.startsWith("rcs")) return beam + " main drive";
  const end = side(mount.at[0] - x, "Bow", "Stern", "Middle");
  return `${end} ${beam.toLowerCase()} thruster`;
}
/** One entry for each engine and thruster on the ship, with all its nozzles, named by
 * where it sits. Engines that share a name are numbered. */
export function shipEngines(
  fittings: readonly {
    kind: string;
    sourceDeviceId: string;
    powered: boolean;
  }[],
  doc?: ShipPrefabDocumentV1,
) {
  const on = new Map<string, boolean>();
  for (const { kind, sourceDeviceId, powered } of fittings) {
    const id = kind === "actuator" && prefabSourceMountId(sourceDeviceId);
    if (id) on.set(id, (on.get(id) ?? true) && powered);
  }
  const ids = [...on.keys()].sort((a, b) => a.localeCompare(b));
  const names = ids.map((id) => mounted(id, doc));
  const used = new Map<string, number>();
  return ids.map((mountId, i) => {
    const name = names[i];
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    const shared = names.indexOf(name) !== names.lastIndexOf(name);
    return {
      mountId,
      label: shared ? `${name} ${n}` : name,
      on: on.get(mountId)!,
    };
  });
}
