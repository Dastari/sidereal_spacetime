import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { dressShip } from "./ship-dresser";
import {
  applyExteriorSwaps,
  exteriorOnlyDress,
  exteriorSwapsOf,
  prefabExteriorAssetId,
  prefabExteriorAssetIdForDocument,
  prefabIdOfExterior,
  UNPUBLISHED_EXTERIOR_ID,
} from "./ship-exterior";
import { every } from "@sidereal/content/test-every";

const catalog = defaultPrefabComponentCatalog();

describe("exterior-only dressing (other ships never render interiors)", () => {
  it("every ship keeps the flight exterior and drops every interior placement", () =>
    every(
      PREFAB_SHIPS.map((p) => [p.id, p] as const),
      (_id, prefab) => {
        const full = dressShip(prefab, { catalog });
        const outside = exteriorOnlyDress(full);
        // Nothing deck-only and nothing mounted inside the hull.
        for (const rows of [
          outside.kit,
          outside.generated,
          outside.decals,
          outside.components,
        ])
          expect(rows.every((r) => r.view !== "deck")).toBe(true);
        expect(
          outside.components.some(
            (c) => c.placement.mount.attach === "interior",
          ),
        ).toBe(false);
        expect(outside.objects).toEqual([]);
        expect(outside.lights).toEqual([]);
        expect(outside.labels).toEqual([]);
        expect(outside.contacts).toEqual([]);
        // The hull itself survives unchanged: every flight/both kit piece and exterior mount.
        expect(outside.kit).toEqual(full.kit.filter((k) => k.view !== "deck"));
        expect(outside.components.map((c) => c.mount)).toEqual(
          full.components
            .filter(
              (c) =>
                c.view !== "deck" && c.placement.mount.attach !== "interior",
            )
            .map((c) => c.mount),
        );
        expect(outside.kit.length).toBeGreaterThan(0);
        expect(outside.bounds).toEqual(full.bounds);
      },
    ));

  it("the Wren's interior modules and furniture exist in the deck dressing only", () => {
    const wren = prefabById("fed.s.wren")!;
    const full = dressShip(wren, { catalog });
    expect(
      full.components.some((c) => c.placement.mount.attach === "interior"),
    ).toBe(true);
    expect(full.objects.length).toBeGreaterThan(0);
    expect(full.labels.length).toBeGreaterThan(0);
    const outside = exteriorOnlyDress(full);
    const interiorMounts = new Set(
      wren.mounts.filter((m) => m.attach === "interior").map((m) => m.id),
    );
    expect(outside.components.some((c) => interiorMounts.has(c.mount))).toBe(
      false,
    );
  });
});

describe("published prefab exterior ids", () => {
  it("round-trips a prefab id and rejects anything else", () => {
    expect(prefabExteriorAssetId("fed.s.wren")).toBe("prefab:fed.s.wren");
    expect(prefabIdOfExterior("prefab:fed.s.wren")).toBe("fed.s.wren");
    expect(prefabIdOfExterior(UNPUBLISHED_EXTERIOR_ID)).toBeUndefined();
    expect(prefabIdOfExterior("prefab:../x")).toBeUndefined();
    expect(prefabIdOfExterior("stock-wayfarer-exterior:abc")).toBeUndefined();
    expect(() => prefabExteriorAssetId("Bad Id")).toThrow();
  });

  it("encodes exterior-only mount swaps canonically and ignores interior changes (#1064)", () => {
    const wren = prefabById("fed.s.wren")!;
    // Interior-only changes keep the plain prefab exterior id so the base prototype is shared.
    const interiorChanged = {
      ...wren,
      fixtures: wren.fixtures?.slice(1),
      mounts: wren.mounts.map((m) =>
        m.attach === "interior" && m.id === "bunk"
          ? { ...m, id: "b9-1", at: [m.at[0], m.at[1]] as [number, number] }
          : m,
      ),
    };
    expect(prefabExteriorAssetIdForDocument(wren, interiorChanged)).toBe(
      "prefab:fed.s.wren",
    );

    // Exterior mount swaps produce a deterministic id regardless of internal piece IDs.
    const swap = (idA: string, idB: string) => ({
      ...wren,
      mounts: wren.mounts.map((m) =>
        m.id === "guns-a"
          ? { ...m, id: idA, component: "flak-cannon.sm" }
          : m.id === "guns-b"
            ? { ...m, id: idB, component: "flak-cannon.sm" }
            : m,
      ),
    });
    const a = prefabExteriorAssetIdForDocument(wren, swap("b2-1", "b2-2"));
    const b = prefabExteriorAssetIdForDocument(wren, swap("b99-7", "b99-8"));
    expect(a).toBe(
      "prefab:fed.s.wren;guns-a=flak-cannon.sm,guns-b=flak-cannon.sm",
    );
    expect(b).toBe(a);
    expect(prefabIdOfExterior(a)).toBe("fed.s.wren");
    const swaps = exteriorSwapsOf(a)!;
    expect(swaps).toEqual({
      "guns-a": "flak-cannon.sm",
      "guns-b": "flak-cannon.sm",
    });

    // Rejects unsorted or malformed swap lists.
    expect(
      prefabIdOfExterior(
        "prefab:fed.s.wren;guns-b=flak-cannon.sm,guns-a=flak-cannon.sm",
      ),
    ).toBeUndefined();
    expect(prefabIdOfExterior("prefab:fed.s.wren;")).toBeUndefined();
    expect(
      prefabIdOfExterior("prefab:fed.s.wren;guns-a=Bad Name"),
    ).toBeUndefined();

    // Applying swaps updates only exterior mounts and never touches interior mounts.
    const applied = applyExteriorSwaps(wren, {
      ...swaps,
      bunk: "reactor.sm",
    });
    expect(applied.mounts.find((m) => m.id === "guns-a")?.component).toBe(
      "flak-cannon.sm",
    );
    expect(applied.mounts.find((m) => m.id === "bunk")?.component).toBe(
      "crew-bunk.sm",
    );
  });
});
