import { expect, it } from "vitest";
import {
  cabinIcon,
  itemIconUrl,
  shipPartIcon,
} from "@sidereal/content/item-models";
import cabin from "../packages/content/src/cabin-icons.catalog.json";
import item from "../packages/content/src/item-icons.catalog.json";
import ship from "../packages/content/src/ship-part-icons.catalog.json";
import { clientCatalogue } from "./lean-catalogues";

it("keeps just the version used by every browser icon URL", () => {
  for (const [name, group, icons, url] of [
    ["item", "items", item.items, itemIconUrl],
    ["ship-part", "parts", ship.parts, shipPartIcon],
    ["cabin", "parts", cabin.parts, cabinIcon],
  ] as const) {
    const id = `/packages/content/src/${name}-icons.catalog.json`;
    const versions = Object.fromEntries(
      Object.keys(icons).map((key) => [
        key,
        {
          sha256: new URL(url(key)!, "https://game.test").searchParams.get("v"),
        },
      ]),
    );
    expect(clientCatalogue(id, { [group]: icons })).toEqual({
      [group]: versions,
    });
  }
});

it("leaves other pins intact and keeps reducing ordinary model files", () => {
  const pin = { sha256: "0123456789abcdef", model: "source" };
  const file = { file: "model.glb", sha256: pin.sha256, bytes: 123 };
  expect(
    clientCatalogue("/other-icons.catalog.json", { parts: { pin }, file }),
  ).toEqual({
    parts: { pin },
    file: { file: file.file },
  });
});

import { technologyPacks } from "@sidereal/content/technology-art";
import { technologyOf } from "@sidereal/content/technology";

it("ships only open technology with verified models and the same icon URLs", () => {
  for (const [file, pack] of Object.entries(technologyPacks)) {
    const path =
      "/packages/content/src/technology-art/" + file.split("/").pop();
    expect(clientCatalogue(path, pack, 1)).toEqual({ pieces: [], parts: {} });
    for (const open of [3, 5] as const) {
      const parts = Object.fromEntries(
        Object.keys(pack.parts)
          .filter((id) => technologyOf(id) <= open)
          .map((id) => [id, { sha256: shipPartIcon(id)!.split("?v=")[1] }]),
      );
      expect(clientCatalogue(path, pack, open)).toEqual({
        pieces: pack.pieces.filter((p) => technologyOf(p.id) <= open),
        parts,
      });
    }
  }
});
