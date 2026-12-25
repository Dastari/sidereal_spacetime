import type { Plugin } from "vite";

const LOADS = "baseModule().catch(handlePreloadError)";
/**
 * Parts of the program that are loaded later go through `siderealPart` of
 * `packages/render/src/asset-downloads.ts`, which asks again when one does not
 * arrive. Vite puts every `import()` of the program through one helper.
 */
export const laterParts = (): Plugin => ({
  name: "sidereal-later-parts",
  apply: "build",
  transform(code, id) {
    if (!id.includes("vite/preload-helper")) return;
    if (code.split(LOADS).length !== 2)
      this.error("Vite loads the parts of the program in a new way");
    return code.replace(
      LOADS,
      "(globalThis.siderealPart?.(baseModule) ?? baseModule()).catch(handlePreloadError)",
    );
  },
});
