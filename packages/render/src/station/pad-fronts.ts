import type { CompiledStation } from "@sidereal/sim/station-structure";
import type { StationFront } from "./facades";
import type { StationSink } from "./geometry";

/** Include the upper storeys of both the bay and its lift shaft, even when
 * another void lies between the storey and its floor. */
export function padRooms(station: CompiledStation) {
  const ids = new Map<string, "bay" | "shaft">();
  for (const berth of station.plan.berths) {
    if (berth.kind !== "pad") continue;
    for (const id of [berth.room, berth.hangar]) {
      const floor = id && station.rooms.get(id);
      if (!floor) continue;
      const kind = id === berth.hangar ? "shaft" : "bay";
      ids.set(floor.id, kind);
      for (const room of station.rooms.values())
        if (
          room.kind === "void" &&
          room.wing === floor.wing &&
          room.deck > floor.deck &&
          room.deck < floor.deck + floor.storeys &&
          room.rect.every((v, i) => v === floor.rect[i])
        )
          ids.set(room.id, kind);
    }
  }
  return ids;
}

/** Only the solid runs around the pads change. The mouth and its moving
 * beam, all glazing, the lamps and the lip seen against space stay kit pieces.
 * The panel backs and the undersides of the plinths face into the shaft. */
export function approachFront(
  sink: StationSink,
  front: StationFront,
  shaft: boolean,
): StationFront {
  // The three storeys below the landing deck read as a recessed band
  // between two ledges. Keep the kit lamps and corners on those ledges.
  // Never bridge an opening or cover a window with this solid wall.
  if (
    shaft &&
    front.facade.blocks.every(
      ({ kind }) =>
        kind === "plate" || kind === "buttress" || kind === "service",
    )
  ) {
    const top = front.decks * 5,
      end = front.length;
    sink.box("secondary", [0, -0.92, -1.1], [end, 0, top - 1.15], {
      skip: "db",
    });
    sink.box("metal", [0, -1.7, -1.1], [end, -0.6, 0.35], { skip: "db" });
    // The upper ledge shows as a second rim around the roof. Keep
    // its plates, vents and stripes. Only a narrow seam shows below.
    if (front.decks === 1) {
      sink.box("secondary", [0, -1.9, top - 1.15], [end, -0.3, top - 0.1], {
        skip: "db",
      });
      sink.box("primary", [0, -1.52, top - 0.12], [end, 0.72, top + 0.05], {
        skip: "db",
        shade: 0.9,
      });
    }
    if (front.facade.parts.some(({ id }) => id.startsWith("facade.keel.")))
      sink.box("dark", [0, -1.44, -3.6], [end, -0.3, -1.1], { skip: "db" });
    const parts = front.facade.parts.filter(
      ({ id }) =>
        id.includes(".lamp.") ||
        (front.decks === 2 && id.startsWith("facade.cornice.")),
    );
    return { ...front, facade: { ...front.facade, parts } };
  }
  const parts = front.facade.parts.filter(({ id, at, z, length }) => {
    const end = at + length,
      tall = id.endsWith(".2");
    if (id.startsWith("facade.keel.")) {
      sink.box("dark", [at, -1.44, z - 3.6], [end, -0.3, z - 1.1], {
        skip: "db",
      });
    } else if (id.startsWith("facade.base.") && !id.includes(".lamp.")) {
      sink.box("metal", [at, -1.7, z - 1.1], [end, -0.6, z + 0.35], {
        skip: "db",
      });
    } else if (id.startsWith("facade.pylon.")) {
      sink.box(
        "secondary",
        [at, -2.15, z - 1.16],
        [end, -0.45, z + (tall ? 9.96 : 4.96)],
        { skip: "db" },
      );
    } else if (
      /^facade\.(plate|fans|tanks|grid|boxes|louvre|pipes)\./.test(id)
    ) {
      const plant = !id.startsWith("facade.plate.");
      sink.box(
        plant ? "metal" : "secondary",
        [at, plant ? -1.1 : -0.74, z + 0.05],
        [end, -0.25, z + (tall ? 8.85 : 4.15)],
        { skip: "db" },
      );
    } else return true;
    return false;
  });
  return { ...front, facade: { ...front.facade, parts } };
}
