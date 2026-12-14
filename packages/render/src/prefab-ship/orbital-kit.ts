import type { LocalTemplate } from "./ship-view";
import { assetSha256 } from "../asset-digest";
import manifest from "./orbital-kit.json";
export { manifest };

/** Validate the complete local set before rebuilding. No author-supplied manifests or URLs. */
export async function readOrbitalKit(
  files: readonly File[],
): Promise<LocalTemplate> {
  const [file] = files;
  if (files.length !== 1 || file.size !== manifest.bytes)
    throw Error("Choose the original orbital.kit.gz from orbital-r001");
  const compressed = new Uint8Array(await file.arrayBuffer());
  if ((await assetSha256(compressed)) !== manifest.sha256)
    throw Error("Orbital review pin mismatch");
  // Inflate exactly the bytes we checked, without a second read from disk.
  const data = new Uint8Array(
    await new Response(
      new Blob([compressed])
        .stream()
        .pipeThrough(new DecompressionStream("gzip")),
    ).arrayBuffer(),
  );
  let cursor = 512 * 512 * 4 * 3;
  const maps = data.subarray(0, cursor);
  const pieces = new Map(
    manifest.pieces.map((pin) => {
      const bytes = data.subarray(cursor, cursor + pin.bytes);
      cursor += pin.bytes;
      return [
        pin.id,
        {
          sha256: pin.sha256,
          triangles: pin.triangles,
          exits: pin.exits,
          bytes,
        },
      ] as const;
    }),
  );
  if (cursor !== data.length) throw Error("Invalid Orbital archive length");
  // Linear paint swatches on the native template slots. Gameplay materials remain pinned.
  return {
    colours: {
      riftjack: {
        primary: [0.26, 0.225, 0.202],
        secondary: [0.035, 0.03, 0.039],
        trim: [0.115, 0.085, 0.083],
        accent: [0.32, 0.015, 0.023],
      },
      federation: {
        primary: [0.45, 0.43, 0.49],
        secondary: [0.049, 0.048, 0.093],
        trim: [0.086, 0.093, 0.14],
        accent: [0.35, 0.035, 0.073],
      },
    },
    maps,
    pieces,
  };
}
