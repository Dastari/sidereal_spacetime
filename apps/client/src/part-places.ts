import {
  deriveInterior,
  placeMount,
  prefabOrigin,
  volumeGeometry,
  type PrefabMount,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  SHIP_LOGIC_DEVICES,
  shipLogicPort,
} from "@sidereal/content/ship-logic";
import { roomNameAt } from "@sidereal/sim/grid-storage";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";

export interface ShipPart {
  name: string;
  /** Where it is, in the words of the ship: "Kitchen", "Stern, port 2". */
  place?: string;
}
/** A part in one line, for a list of what it is connected to. */
export const partLine = ({ name, place }: ShipPart) =>
  place ? `${name}, ${place.toLowerCase()}` : name;

/** The words for a port of one of the ship's signal devices. */
export const logicPortNames =
  (doc: ShipPrefabDocumentV1) =>
  ({ device, port }: { device: string; port: string }) => {
    const kind = doc.logic?.devices.find((d) => d.id === device)?.kind;
    return (kind && shipLogicPort(kind, port)?.label) ?? "Signal";
  };
/** The parts of a design and where they are, by the ids of the ship's object list ("mount:…",
 * "logic:…") and "door:…" for the doors between rooms. Parts that would read the same get numbers,
 * so nobody ever needs an id. */
export function shipParts(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
): ReadonlyMap<string, ShipPart> {
  const catalog = prefabComponentCatalogFor(catalogRevision),
    names = new Map(
      shipComponentCatalogFor(catalogRevision).components.map((d) => [
        d.id,
        d.name,
      ]),
    ),
    geoms = doc.volumes.map(volumeGeometry),
    [x0, y0] = prefabOrigin(doc),
    // Plans write rooms in capitals.
    sentence = (text: string) =>
      text.charAt(0).toUpperCase() + text.slice(1).toLowerCase(),
    label = (id: string | null | undefined) => {
      const room = doc.rooms.find((r) => r.id === id);
      return room && sentence(room.label.trim());
    };
  /** The part of the hull, from the middle of the ship. */
  const side = ([x, y]: readonly [number, number]) => {
    const end = x - x0 > 2 ? "bow" : x - x0 < -2 ? "stern" : "midships",
      beam =
        y - y0 > 0.5 ? "port" : y - y0 < -0.5 ? "starboard" : "centre line";
    return `${end}, ${beam}`;
  };
  const doors = deriveInterior(doc, 0, catalog).doors,
    doorPlace = (id: string) => {
      const door = doors.find((d) => d.id === id);
      if (!door) return undefined;
      const [a, b] = door.rooms.map(label);
      return door.exterior || !a || !b
        ? (a ?? b ?? sentence(side(door.a)))
        : `${a} to ${b.toLowerCase()}`;
    };
  const mountPlace = (mount: PrefabMount) => {
    if (mount.attach === "edge") return doorPlace(mount.id);
    const { anchor } = placeMount(
      mount,
      catalog.get(mount.component),
      geoms,
      doc,
    );
    if (mount.attach === "top") return `Roof, ${side(anchor)}`;
    if (mount.attach === "interior")
      for (const { index } of doc.decks) {
        const room = roomNameAt(doc, index, anchor);
        if (room) return sentence(room.trim());
      }
    return sentence(side(anchor));
  };
  const logic = shipLogicModel(doc, catalog);
  const parts: { id: string; name: string; place?: string }[] = [];
  for (const mount of doc.mounts)
    parts.push({
      id: `mount:${mount.id}`,
      name: names.get(mount.component) ?? mount.component,
      place: mountPlace(mount),
    });
  for (const door of doors)
    if (!door.exterior)
      parts.push({
        id: `door:${door.id}`,
        name: "Door",
        place: doorPlace(door.id),
      });
  for (const device of doc.logic?.devices ?? []) {
    const panel = logic?.panels.find((p) => p.deviceId === device.id),
      chamber = logic?.chambers.find((c) => c.controllerId === device.id);
    parts.push({
      id: `logic:${device.id}`,
      name: SHIP_LOGIC_DEVICES[device.kind].name,
      place: device.door
        ? doorPlace(device.door)
        : chamber
          ? label(chamber.room)
          : panel?.side === "exterior"
            ? "Outside"
            : label(panel?.room),
    });
  }
  const key = ({ name, place }: ShipPart) => `${name}|${place ?? ""}`,
    many = new Map<string, number>(),
    seen = new Map<string, number>();
  for (const part of parts) many.set(key(part), (many.get(key(part)) ?? 0) + 1);
  return new Map(
    parts.map((part) => {
      const k = key(part),
        n = (seen.get(k) ?? 0) + 1;
      seen.set(k, n);
      const place =
        many.get(k)! > 1 ? `${part.place ?? "No"} ${n}` : part.place;
      return [part.id, { name: part.name, place }];
    }),
  );
}
