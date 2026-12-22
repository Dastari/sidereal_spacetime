import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import { LAB_FLIGHT_ACTUATORS } from "@sidereal/content/flight";

const PUSH: Record<string, string> = {
  fore: "forward",
  aft: "back",
  port: "to port",
  starboard: "to starboard",
};
/** Which side of the ship's centre line a drive sits on, to a quarter metre. */
const side = (offset: number, plus: string, minus: string, centre: string) =>
  offset > 0.25 ? plus : offset < -0.25 ? minus : centre;

function mounted(sourceId: string, doc: ShipPrefabDocumentV1) {
  const id = prefabSourceMountId(sourceId);
  const mount = doc.mounts.find((m) => m.id === id);
  if (!mount) return;
  const [x, y] = prefabOrigin(doc);
  const beam = side(mount.at[1] - y, "Port", "Starboard", "Centre");
  const nozzle = sourceId.split("#")[1];
  if (!nozzle) return beam + " main drive";
  if (nozzle === "reverser") return beam + " main drive, reverse";
  const end = side(mount.at[0] - x, "Bow", "Stern", "Middle");
  return `${end} ${beam.toLowerCase()} thruster, ${PUSH[nozzle] ?? nozzle}`;
}
function lab(sourceId: string) {
  const d = LAB_FLIGHT_ACTUATORS.find((d) => d.id === sourceId);
  if (!d) return;
  const beam = d.x < 0 ? "Port" : d.x > 0 ? "Starboard" : "Centre";
  return `${beam} ${sourceId.startsWith("drives-main") ? "main drive" : sourceId.startsWith("drives-retro") ? "retro drive" : `${d.y < 0 ? "aft" : "forward"} maneuver drive`}`;
}
/** A name for each engine by where it sits on the ship and which way it pushes.
 * Engines that share both are numbered. */
export function engineNames(
  sourceIds: readonly string[],
  doc?: ShipPrefabDocumentV1,
): string[] {
  const names = sourceIds.map(
    (id) => (doc && mounted(id, doc)) ?? lab(id) ?? "Engine",
  );
  const used = new Map<string, number>();
  return names.map((name) => {
    if (names.indexOf(name) === names.lastIndexOf(name)) return name;
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    return `${name} ${n}`;
  });
}
