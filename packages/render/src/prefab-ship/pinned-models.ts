import { verifyImmutableAssetSha256 } from "../asset-digest";

const cache = new Map<string, Promise<Uint8Array>>();
/** One model file that a list in this repository names by its digest. A failed load can be tried again. */
export function pinnedModel(url: string, sha256: string) {
  const key = `${url}\0${sha256}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = (async () => {
      const response = await fetch(url);
      if (!response.ok) throw Error(`Ship model unavailable: ${url}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!(await verifyImmutableAssetSha256(bytes, sha256)).ok)
        throw Error(`Ship model digest mismatch: ${url}`);
      return bytes;
    })().catch((error) => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
  }
  return pending;
}
