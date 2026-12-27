import { readFileSync } from "node:fs";
import { fleetAsset } from "../packages/render/src/prefab-ship/fleet-test-assets";
/** Lets a ship be built without network or graphics: its models come from this
 * checkout, and a canvas paints nothing. Import it before the first ship. */
const stub: object = new Proxy(() => stub, {
  get: (_t, k) =>
    k === "then" ? undefined : k === Symbol.toPrimitive ? () => 0 : stub,
  apply: () => stub,
});
Object.assign(globalThis, {
  fetch: async (url: string) => {
    if (url.startsWith("/assets/ship-components/fleet/"))
      return fleetAsset(url);
    if (!url.startsWith("/assets/")) throw Error(url);
    return new Response(readFileSync("assets/runtime/" + url.slice(8)));
  },
  OffscreenCanvas: class {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext() {
      return stub;
    }
  },
});
