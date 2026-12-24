/**
 * Which model a component has (#858). Guns look the same on a ship and on a station. The machines inside a ship
 * keep their own animated models: the round machines are a second version, for stations (owner, 2026-12-24).
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import content from "@sidereal/content/ship-components.v1.json";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { gunKitPiece } from "../gun-kit/pieces";
import { readOrbitalKit } from "../prefab-ship/orbital-kit";
import { KIT_ROOF_ITEMS } from "../station-kit/kit-pieces";
import { machineKitIds, machineKitPiece } from "./pieces";

const onShips = new Set(content.components.map(({ id }) => id));

it("draws what a station shares with ships from a kit, by the name of the component", () => {
  const other = new Set(
    KEYSTONE_SERVICES.equipment
      .map(({ component }) => component)
      .filter(
        (id) =>
          onShips.has(id) &&
          !KIT_ROOF_ITEMS[id] &&
          !machineKitPiece(id) &&
          !gunKitPiece(id),
      ),
  );
  // The magazine stands inside the platform of its gun and is not drawn. The bay heads of the docks show the projector.
  expect([...other].sort()).toEqual([
    "magazine.ballistic.md",
    "tractor-projector.sm",
  ]);
});

const pack = readFileSync(
  new URL(
    "../../../../assets/source/ship-kit/orbital-r001/orbital.kit.gz",
    import.meta.url,
  ),
);
it.skipIf(pack.toString("ascii", 0, 7) === "version")(
  "leaves the machines of ships alone, with everything on them that moves",
  async () => {
    const ships = await readOrbitalKit([
      new File([Uint8Array.from(pack)], "orbital.kit.gz"),
    ]);
    // Materials name what turns, slides or runs with the state of the machine.
    const moving: Record<string, readonly string[]> = {
      reactor: ["rotor", "core.0", "core.1", "core.2", "core.3", "trace.0"],
      "coolant-pump": ["metal~fan0"],
      "shield-generator": ["metal~field", "emit_a~field"],
      "life-support": ["trace.0"],
      "computer-core": ["trace.0"],
      battery: [],
      "fuel-tank": [],
    };
    for (const id of machineKitIds()) {
      const kind = id.split(".")[0]!,
        model = ships.pieces.get(kind === "reactor" ? id : `module.${id}`)!,
        data = Buffer.from(model.bytes),
        { materials } = JSON.parse(
          data.toString("utf8", 20, 20 + data.readUInt32LE(12)),
        ) as { materials: { name: string }[] };
      expect(materials.map(({ name }) => name)).toEqual(
        expect.arrayContaining([...moving[kind]!]),
      );
      expect(model.triangles, id).not.toBe(machineKitPiece(id)!.triangles[0]);
    }
  },
);
