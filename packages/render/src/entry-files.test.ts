import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import { prefabById } from "@sidereal/content/prefabs";
import { FIRST_SHIP } from "@sidereal/content/ship-starts";
import { SHIP_URLS, WORLD_URLS } from "./entry-files";
import {
  fixtureModel,
  fleetModel,
  fleetUrl,
} from "./prefab-ship/fleet-components";
import { partLookUrl } from "./prefab-ship/part-looks";
import { shipLampModel } from "@sidereal/content/ship-lamps";
import { shipModelUrls } from "./prefab-ship/ship-models";

// A wrong address here fails without a word, and the loading is only slower again.
it("knows only files of the game", () =>
  every([...WORLD_URLS, ...SHIP_URLS], (url) => {
    expect(existsSync(url.replace("/assets/", "assets/runtime/"))).toBe(true);
  }));

it("knows the machines and the furniture of the first ship of a player", () => {
  const urls = shipModelUrls(prefabById(FIRST_SHIP)!);
  for (const part of [
    fleetModel("reactor.md"),
    fleetModel("crew-bunk.sm"),
    fixtureModel("prop.cabin.galley"),
    fixtureModel("prop.props_bridge.pilot_chair"),
  ])
    expect(urls).toContain(fleetUrl(part!.sha256));
  expect(urls).toContain(partLookUrl("module.radiator.md"));
  expect(urls).toContain(shipLampModel("front-light.sm"));
  expect(new Set(urls).size).toBe(urls.length);
  // The others are made when the game is built.
  for (const url of urls.filter((url) => url.endsWith(".glb")))
    expect(existsSync(url.replace("/assets/", "assets/runtime/")), url).toBe(
      true,
    );
});

it("resolves existing runtime model URLs for larger prefabs such as Bastion", () => {
  const bastion = prefabById("fed.l.bastion-plan");
  expect(bastion).toBeDefined();
  const urls = shipModelUrls(bastion!);
  expect(urls.length).toBeGreaterThan(0);
  expect(new Set(urls).size).toBe(urls.length);
  for (const url of urls.filter((url) => url.endsWith(".glb")))
    expect(existsSync(url.replace("/assets/", "assets/runtime/")), url).toBe(
      true,
    );
});
