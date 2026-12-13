import type { LocalTemplate } from "./ship-view";
import manifest from "./orbital-kit.json";
export { manifest };

/** Validate the complete local set before rebuilding. No author-supplied manifests or URLs. */
export async function readOrbitalKit(
  files: readonly File[],
): Promise<LocalTemplate> {
  const [file] = files;
  if (files.length !== 1 || file.size !== manifest.bytes)
    throw Error("Choose the original orbital.kit.gz from orbital-r001");
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
  );
  if (
    Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("") !==
    manifest.sha256
  )
    throw Error("Orbital review pin mismatch");
  // Verify the compressed payload before decompression. It contains no paths or URLs.
  const data = new Uint8Array(
    await new Response(
      file.stream().pipeThrough(new DecompressionStream("gzip")),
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
        { sha256: pin.sha256, triangles: pin.triangles, bytes },
      ] as const;
    }),
  );
  if (cursor !== data.length) throw Error("Invalid Orbital archive length");
  // Linear paint swatches on the native template slots. Gameplay materials remain pinned.
  return {
    colours: {
      riftjack: {
        primary: [0.155, 0.13, 0.145],
        secondary: [0.028, 0.023, 0.034],
        trim: [0.355, 0.019, 0.029],
        accent: [0.55, 0.028, 0.026],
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
