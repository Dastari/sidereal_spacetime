import { expect, it } from "vitest";
import { gameFiles } from "./game-files";

const part = (name: string, imports: string[] = [], isEntry = false) => ({
  fileName: `assets/${name}.js`,
  facadeModuleId: `/src/${name}.ts`,
  imports: imports.map((other) => `assets/${other}.js`),
  isEntry,
});
const parts = [
  part("main", ["kit"], true),
  part("kit"),
  part("game", ["kit", "crew"]),
  part("crew", ["crew-data"]),
  part("crew-data", ["crew"]),
  part("training", ["charts"]),
  part("charts"),
];
it("lists what comes after sign-in, without what is there already", () => {
  expect(gameFiles(parts, ["/game.ts"])).toEqual([
    "/assets/game.js",
    "/assets/crew.js",
    "/assets/crew-data.js",
  ]);
});
it("stops the build when a part has moved", () => {
  expect(() => gameFiles(parts, ["/gone.ts"])).toThrow("/gone.ts");
});
