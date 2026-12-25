/**
 * Planet kits as the game loads them, written by `scripts/pack_planets.mjs`.
 *
 * SDNPK002, header bytes, data bytes (two uint32, little endian), the header as
 * JSON, then the data. Every list of numbers is stored the way it packs best:
 *
 * - `f32`: each different corner value (`width` numbers) once, in the order of
 *   first use, then for every corner how far back its value lies (0: the next
 *   new one). Both lie byte by byte: all first bytes, then all second ones.
 * - `u32`, `u8`: the numbers, byte by byte in the same way.
 * - `sequence`: 0, 1, 2, … without any data.
 *
 * The decoded kit holds the numbers the graphics card gets, in the order and
 * number of the source.
 */
export type ReviewedNativeEncoding = "native-packed-v2";
export const REVIEWED_NATIVE_PAYLOAD_LIMIT = 64 * 1024 * 1024;
export const REVIEWED_NATIVE_HEADER_LIMIT = 4 * 1024 * 1024;
export const REVIEWED_NATIVE_MAGIC = "SDNPK002";
const MAX_NUMBERS = 16_777_216;
const fields = {
  positions: 3,
  normals: 3,
  uvs: 2,
  indices: 0,
  triangleMaterials: 0,
} as const;
function invalid(message: string): never {
  throw new Error(`Invalid reviewed native payload: ${message}`);
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid("object required");
  return value as Record<string, unknown>;
}
function uint(value: unknown, max = MAX_NUMBERS): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > max)
    invalid("nonnegative integer required");
  return Number(value);
}

export function decodeReviewedNativePayload(
  bytes: Uint8Array,
  encoding: ReviewedNativeEncoding,
): unknown {
  if (!bytes.byteLength || bytes.byteLength > REVIEWED_NATIVE_PAYLOAD_LIMIT)
    invalid("64MiB bound");
  const text = new TextDecoder("utf-8", { fatal: true });
  if (
    encoding !== "native-packed-v2" ||
    bytes.byteLength < 16 ||
    text.decode(bytes.subarray(0, 8)) !== REVIEWED_NATIVE_MAGIC
  )
    invalid("encoding or magic");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    headerLength = view.getUint32(8, true),
    start = 16 + headerLength;
  if (
    !headerLength ||
    headerLength > REVIEWED_NATIVE_HEADER_LIMIT ||
    start + view.getUint32(12, true) !== bytes.byteLength
  )
    invalid("header/data bounds");
  const kit = record(JSON.parse(text.decode(bytes.subarray(16, start))));
  if (!Array.isArray(kit.variants)) invalid("variants");
  let at = start;
  /** `count` groups of `width` numbers of `size` bytes, first bytes first. */
  const planes = (count: number, width: number, size: number) => {
    const numbers = new Uint32Array(count * width);
    if (at + count * width * size > bytes.byteLength) invalid("data bounds");
    for (let n = 0; n < width; n++)
      for (let byte = 0; byte < size; byte++) {
        const shift = byte * 8;
        for (let i = n; i < numbers.length; i += width)
          numbers[i]! |= bytes[at++]! << shift;
      }
    return numbers;
  };
  const read = (raw: unknown, width: number) => {
    const list = record(raw),
      length = uint(list.length);
    if (width) {
      if (list.type !== "f32" || length % width) invalid("numeric type");
      const corners = length / width,
        values = planes(uint(list.values, corners), width, 4),
        back = planes(corners, 1, uint(list.bytes, 4)),
        numbers = new Uint32Array(length),
        known = values.length / width;
      let next = 0;
      for (let i = 0; i < corners; i++) {
        const from = back[i] ? next - back[i]! : next++;
        if (from < 0 || from >= known) invalid("corner value");
        for (let n = 0; n < width; n++)
          numbers[i * width + n] = values[from * width + n]!;
      }
      if (next !== known) invalid("unused corner value");
      const floats = new Float32Array(numbers.buffer);
      for (const value of floats)
        if (!Number.isFinite(value)) invalid("nonfinite attribute");
      // Moons bend copies of these lists: with 32 bits their normals would round
      // on the way and not come out as reviewed.
      return Float64Array.from(floats);
    }
    if (list.type === "sequence")
      return new Uint32Array(length).map((_, index) => index);
    if (list.type !== "u32" && list.type !== "u8") invalid("numeric type");
    return planes(length, 1, list.type === "u8" ? 1 : 4);
  };
  for (const raw of kit.variants) {
    const variant = record(raw);
    for (const [field, width] of Object.entries(fields))
      if (variant[field] !== undefined)
        variant[field] = read(variant[field], width);
  }
  if (at !== bytes.byteLength) invalid("trailing data");
  return kit;
}
