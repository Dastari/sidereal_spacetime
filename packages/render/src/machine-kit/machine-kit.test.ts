import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildShipComponentCatalog } from "@sidereal/content/ship-components-source";
import {
  KEYSTONE_SERVICES,
  TUMBE_SERVICES,
} from "@sidereal/content/station-services";
import { STATION_MACHINES } from "../station-furnish/furnish";
import { readRuntimeKit } from "../station-furnish/furnish-test-kit";
import { machineKitIds, machineKitPiece, machineKitUrl } from "./pieces";

const file = (id: string) =>
  new URL(
    `../../../../assets/runtime/${machineKitUrl(id).replace("/assets/", "")}`,
    import.meta.url,
  );
// The newest list: it has the sizes that only stations use as well.
const { components } = buildShipComponentCatalog(5);
const component = (id: string) => components.find((c) => c.id === id)!;

describe("machines of ships and stations", () => {
  it("has one file for each machine, and no other", () => {
    const folder = new URL(".", file(machineKitIds()[0]!));
    expect(readdirSync(folder).sort()).toEqual(
      machineKitIds()
        .map((id) => machineKitPiece(id)!.file.file)
        .sort(),
    );
  });

  it("draws every machine that a station has", () => {
    expect(STATION_MACHINES.filter((id) => !machineKitPiece(id))).toEqual([]);
    const placed = [KEYSTONE_SERVICES, TUMBE_SERVICES]
      .flatMap(({ equipment }) => equipment)
      .filter(({ mount }) => mount === "floor")
      .map(({ component }) => component);
    expect(new Set(placed)).toEqual(new Set(STATION_MACHINES));
    // The plan gives the game the family and the size of a machine: that names one model.
    const known = STATION_MACHINES.map(
      (id) => `${id.split(".")[0]} ${machineKitPiece(id)!.size[0]}`,
    );
    expect(new Set(known).size).toBe(known.length);
  });

  it("every machine kit piece matches its component manifest, bounds, and ports", () => {
    for (const id of machineKitIds()) {
      const { file: listed, triangles, size, ports } = machineKitPiece(id)!,
        bytes = readFileSync(file(id)),
        { mount, ports: wanted } = component(id);
      expect(bytes.length, id).toBe(listed.bytes);
      expect(createHash("sha256").update(bytes).digest("hex"), id).toBe(
        listed.sha256,
      );
      const [piece, ...more] = readRuntimeKit(machineKitUrl(id));
      expect(more, id).toEqual([]);
      expect(piece!.id, id).toBe(id);

      const [low, high] = mount.envelopeM as readonly (readonly number[])[] as [
        readonly number[],
        readonly number[],
      ];
      expect(size, id).toEqual(low.map((v, k) => +(high[k]! - v).toFixed(3)));
      piece!.lods.forEach((layers, lod) => {
        const parts = [
          ...Object.values(layers)
            .flat()
            .map((part) => ({ ...part, pivot: [0, 0, 0] })),
          // Lamps and moving parts of their own are in the near version.
          ...(lod
            ? []
            : Object.values(piece!.moving).flatMap((moving) =>
                moving!.parts.map((part) => ({
                  ...part,
                  pivot: moving!.pivot,
                })),
              )),
        ];
        expect(
          parts.reduce((n, { indices }) => n + indices.length / 3, 0),
          `${id} lod ${lod}`,
        ).toBe(triangles[lod]);
        for (const { positions, pivot } of parts)
          positions.forEach((v, i) => {
            const at = v + pivot[i % 3]!;
            expect(at, id).toBeGreaterThanOrEqual(low[i % 3]! - 0.005);
            expect(at, id).toBeLessThanOrEqual(high[i % 3]! + 0.005);
          });
      });

      // Lines under the floor must meet the machine: same place, same order.
      expect(
        ports.map(({ at }) => at),
        id,
      ).toEqual(wanted.map(({ position }) => position.slice(0, 2)));
      expect(
        ports.map(({ kind }) => kind),
        id,
      ).toEqual(
        wanted.map(({ channel }) =>
          channel === "ventilation" ? "air" : channel,
        ),
      );
    }
  });
});
