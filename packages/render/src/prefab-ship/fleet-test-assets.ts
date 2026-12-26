import { technologyPacks } from "@sidereal/content/technology-art";
import { gunzipSync } from "node:zlib";
import { manifest as pins } from "./orbital-kit";
import cabin from "./cabin-kit.json";
import { fleetUrl } from "./fleet-components";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const runtime = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);
const fleet = new Map<string, Buffer>();
export function fleetAsset(name: string) {
  if (!fleet.size) {
    const archive = gunzipSync(
      readFileSync(
        join(runtime, "../source/ship-kit/orbital-r001/orbital.kit.gz"),
      ),
    );
    let offset = 512 * 512 * 12;
    fleet.set(fleetUrl(pins.surfaceSha256), archive.subarray(0, offset));
    for (const p of pins.pieces) {
      fleet.set(fleetUrl(p.sha256), archive.subarray(offset, offset + p.bytes));
      offset += p.bytes;
    }
    for (const [file, pack] of Object.entries(technologyPacks)) {
      const name = file
        .split("/")
        .at(-1)!
        .replace(/\.json$/, ".kit.gz");
      const bytes = gunzipSync(
        readFileSync(join(runtime, "../source/ship-kit/technology", name)),
      );
      offset = 0;
      for (const p of pack.pieces) {
        fleet.set(fleetUrl(p.sha256), bytes.subarray(offset, offset + p.bytes));
        offset += p.bytes;
      }
    }
    const cabinKit = gunzipSync(
      readFileSync(join(runtime, "../source/ship-kit/cabin-r001/cabin.kit.gz")),
    );
    offset = 0;
    for (const p of cabin.pieces) {
      fleet.set(
        fleetUrl(p.sha256),
        cabinKit.subarray(offset, offset + p.bytes),
      );
      offset += p.bytes;
    }
  }
  const raw = fleet.get(name);
  // Parts with a new shape are files of their own.
  if (!raw && name.startsWith("/assets/ship-components/look-r001/"))
    return new Response(
      Uint8Array.from(readFileSync(join(runtime, name.slice(8)))),
    );
  if (!raw) throw Error(name);
  return new Response(Uint8Array.from(raw));
}
