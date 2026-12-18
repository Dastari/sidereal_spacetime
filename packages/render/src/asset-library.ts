import { assetSha256 } from "./asset-digest";

export interface VisualPin {
  chunks?: Array<{ sha256: string; bytes: number }>;
  sha256: string;
  bytes: number;
  motion?: "Rig" | "Articulated" | "Signals" | "Flight";
  clips?: string[];
}
export interface VisualManifest {
  schema: "sidereal.visual-assets.v1";
  audience: "review" | "published";
  assets: Record<string, VisualPin>;
}

const digest = /^[a-f0-9]{64}$/;
function valid(pin: VisualPin) {
  return (
    pin &&
    digest.test(pin.sha256) &&
    Number.isSafeInteger(pin.bytes) &&
    pin.bytes > 0 &&
    pin.bytes <= 128 * 1024 * 1024
  );
}
export async function readVisualManifest(
  bytes: Uint8Array,
  expected: string,
  audience: VisualManifest["audience"],
) {
  if (!digest.test(expected) || (await assetSha256(bytes)) !== expected)
    throw Error("Asset list revision mismatch");
  const m = JSON.parse(new TextDecoder().decode(bytes)) as VisualManifest;
  if (
    m?.schema !== "sidereal.visual-assets.v1" ||
    m.audience !== audience ||
    !m.assets ||
    Array.isArray(m.assets) ||
    typeof m.assets !== "object" ||
    !Object.values(m.assets).every(valid)
  )
    throw Error("Invalid asset list or release channel");
  return m;
}

/** The caller owns the immutable HTTP cache. Keep no mesh or GPU references here. */
export async function verifiedVisual(
  pin: VisualPin,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (!valid(pin)) throw Error("Invalid visual pin");
  if (pin.chunks) {
    if (
      !Array.isArray(pin.chunks) ||
      !pin.chunks.length ||
      pin.chunks.some((p) => !valid(p) || "chunks" in p) ||
      pin.chunks.reduce((n, p) => n + p.bytes, 0) !== pin.bytes
    )
      throw Error("Invalid visual chunks");
    const bytes = new Uint8Array(pin.bytes);
    let at = 0;
    for (const part of pin.chunks) {
      bytes.set(await verifiedVisual(part, signal), at);
      at += part.bytes;
    }
    if ((await assetSha256(bytes)) !== pin.sha256)
      throw Error("Visual asset revision mismatch");
    return bytes;
  }
  const response = await fetch("/objects/" + pin.sha256 + ".pack", {
    signal,
    cache: "force-cache",
  });
  if (!response.ok || !response.body) throw Error("Missing visual asset");
  const reader = response.body
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const bytes = new Uint8Array(pin.bytes);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > pin.bytes)
        throw Error("Oversized visual asset");
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (offset !== pin.bytes || (await assetSha256(bytes)) !== pin.sha256)
    throw Error("Visual asset revision mismatch");
  return bytes;
}
