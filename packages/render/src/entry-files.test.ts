import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { SHIP_URLS, WORLD_URLS } from "./entry-files";

// A wrong address here fails without a word, and the loading is only slower again.
it.each([...WORLD_URLS, ...SHIP_URLS])("%s is a file of the game", (url) => {
  expect(existsSync(url.replace("/assets/", "assets/runtime/"))).toBe(true);
});
