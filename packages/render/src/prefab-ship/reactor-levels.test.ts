/** The reactor in five technologies: every one a machine of its own, that turns, glows and warns. */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { itemModel } from "@sidereal/content/item-models";
import { prefabComponentCatalogAt } from "@sidereal/content/ship-prefab-catalog";
import {
  SHIP_BUILD_CATALOG_REVISION,
  SHIP_TECHNOLOGY_CATALOG_REVISION,
} from "@sidereal/content/ship-components-source";
import {
  TECHNOLOGIES,
  technologyPartId,
  type Technology,
} from "@sidereal/content/technology";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { authoredTemplatePropulsion } from "./authored-template-propulsion";
import { fleetModel } from "./fleet-components";
import { manifest } from "./orbital-kit";

const SIZES = ["sm", "md", "lg", "xl", "xxl"],
  levels = SIZES.flatMap((size) =>
    TECHNOLOGIES.map((t) => ({
      ...{ size, t },
      id: technologyPartId(`reactor.${size}`, t),
    })),
  );

it("has a model and a picture of its own for every size and technology", () => {
  const models = levels.map(({ id }) => fleetModel(id)!.sha256);
  expect(new Set(models).size).toBe(25);
  // Any other kind shows its plain model until it has more.
  expect(fleetModel("radiator.t3.md")).toBe(fleetModel("radiator.md"));
  const icons = JSON.parse(
    readFileSync(
      new URL(
        "../../../content/src/ship-part-icons.catalog.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  for (const { id } of levels) expect(icons, id).toHaveProperty([id]);
  expect(itemModel({ id: "part.reactor.sm" } as never)).toBeDefined();
});

it("turns its pump wheels, lights its four coils in turn and has a warning light and a display", () => {
  const kit = gunzipSync(
    readFileSync(
      new URL(
        "../../../../assets/source/ship-kit/orbital-r001/orbital.kit.gz",
        import.meta.url,
      ),
    ),
  );
  let at = 512 * 512 * 4 * 3;
  const names = new Map<string, string[]>();
  for (const { id, bytes } of manifest.pieces) {
    if (id.startsWith("reactor.")) {
      const json = kit.subarray(at + 20, at + 20 + kit.readUInt32LE(at + 12));
      names.set(
        id,
        JSON.parse(json.toString()).materials.map(
          (m: { name: string }) => m.name.split("@")[0],
        ),
      );
    }
    at += bytes;
  }
  for (const { id, size } of levels)
    expect(names.get(id), id).toEqual(
      expect.arrayContaining([
        ...[0, 1, 2, 3].flatMap((n) => [`core.${n}`, `trace.${n}`]),
        ...["rotor", "alarm", "primary", "secondary"],
        // The second drum turns round its own axis.
        ...(size === "xxl" ? ["rotor~1"] : []),
      ]),
    );
});

it("draws the better reactor in a ship where the plain one stood", () => {
  const kit = new Map(
      manifest.pieces.map((p) => [p.id, { ...p, bytes: new Uint8Array() }]),
    ),
    placed = (t: Technology) => {
      const ship = structuredClone(WREN_PLAN),
        reactor = ship.mounts.find((m) => m.id === "reactor")!,
        catalog = prefabComponentCatalogAt(
          t > 1
            ? SHIP_TECHNOLOGY_CATALOG_REVISION
            : SHIP_BUILD_CATALOG_REVISION,
        );
      reactor.component = technologyPartId(reactor.component, t);
      return authoredTemplatePropulsion(
        dressShip(ship, { catalog }),
        new Map(),
        catalog,
        kit,
      ).instances.find((row) => row.piece.startsWith("reactor."))!;
    };
  const plain = placed(1),
    better = placed(3);
  expect(plain.piece).toBe("reactor.md");
  expect(better).toEqual({ ...plain, piece: "reactor.t3.md" });
});
