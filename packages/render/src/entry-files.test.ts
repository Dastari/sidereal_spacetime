import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { SHIP_URLS, WORLD_URLS } from "./entry-files";
import { fleetSurfaceUrl } from "./prefab-ship/fleet-components";

// A wrong address here fails without a word, and the loading is only slower again.
const files = [...WORLD_URLS, ...SHIP_URLS]
  // The build takes this one out of an archive and checks it there.
  .filter((url) => url !== fleetSurfaceUrl);
it.each(files)("%s is a file of the game", (url) => {
  expect(existsSync(url.replace("/assets/", "assets/runtime/"))).toBe(true);
});
