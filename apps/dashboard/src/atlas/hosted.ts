import type { LocalTemplate } from "@sidereal/render/prefab-ship";
import { manifest as pins } from "@sidereal/render/orbital-kit";
import {
  verifiedVisual,
  type VisualManifest,
} from "@sidereal/render/asset-library";
import type { Entry } from "./library";

export function hostedLibrary(manifest: VisualManifest) {
  const { assets } = manifest;
  let shared: Promise<Uint8Array> | undefined;
  const maps = () =>
    (shared ??= verifiedVisual(assets["surface/orbital"]).catch((e) => {
      shared = undefined;
      throw e;
    }));
  const original = (r: Entry) =>
    assets[(r.path ? "published/" : "component/") + r.id];
  const kit = (r: Entry) =>
    r.kitId ? assets["orbital/" + r.kitId] : undefined;
  const pin = (r: Entry, baseline = false) =>
    (!baseline && kit(r)) || original(r) || kit(r);
  async function geometry(r: Entry, signal: AbortSignal, baseline = false) {
    const active = pin(r, baseline);
    if (!active) return;
    const [bytes, texture] = await Promise.all([
      verifiedVisual(active, signal),
      active === kit(r) ? maps() : undefined,
    ]);
    return { bytes, maps: texture };
  }
  async function assembly(
    signal: AbortSignal,
    kind: "ship" | "station",
  ): Promise<LocalTemplate> {
    const pieces = new Map<
      string,
      LocalTemplate["pieces"] extends ReadonlyMap<string, infer T> ? T : never
    >();
    const list = pins.pieces.filter((p) =>
      kind === "station"
        ? /^(station|dorsal|prop)\./.test(p.id)
        : !/^(station|munition|battery)\./.test(p.id),
    );
    async function worker() {
      while (!signal.aborted) {
        const p = list.pop();
        if (!p) return;
        pieces.set(p.id, {
          ...p,
          bytes: await verifiedVisual(assets["orbital/" + p.id], signal),
        });
      }
    }
    await Promise.all(Array.from({ length: 5 }, worker));
    return { pieces, maps: await maps(), colours: {} };
  }
  return { pin, kit, original, geometry, assembly, maps };
}
