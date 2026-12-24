import { expect, it } from "vitest";
import { decodeReviewedNativePayload } from "./reviewed-native-planet-encoding";

function minimal(value: number) {
  const header = Buffer.from(
    JSON.stringify({
      kit: { variants: [{ positions: { $nativeBuffer: 0 } }] },
      buffers: [{ type: "f64", offset: 0, length: 1 }],
    }),
  );
  const start = Math.ceil((16 + header.length) / 8) * 8,
    b = Buffer.alloc(start + 8);
  b.write("SDNPK001");
  b.writeUInt32LE(header.length, 8);
  b.writeUInt32LE(8, 12);
  header.copy(b, 16);
  b.writeDoubleLE(value, start);
  return b;
}

it("decodes explicit little endian binary64/uint32 into detached typed arrays including signed zero and rejects corrupt bounds/nonfinite values", () => {
  const negZeroBuf = minimal(-0);
  const negZero = decodeReviewedNativePayload(
    negZeroBuf,
    "native-packed-v1",
  ) as any;
  expect(negZero.variants[0].positions).toBeInstanceOf(Float64Array);
  expect(negZero.variants[0].positions.buffer).not.toBe(negZeroBuf.buffer);
  expect(negZero.variants[0].positions[0]).toBe(-0);
  expect(
    (decodeReviewedNativePayload(minimal(1.125), "native-packed-v1") as any)
      .variants[0].positions[0],
  ).toBe(1.125);
  const u32Header = Buffer.from(
    JSON.stringify({
      kit: { variants: [{ indices: { $nativeBuffer: 0 } }] },
      buffers: [{ type: "u32", offset: 0, length: 3 }],
    }),
  );
  const u32Start = Math.ceil((16 + u32Header.length) / 8) * 8;
  const u32Buf = Buffer.alloc(u32Start + 12);
  u32Buf.write("SDNPK001");
  u32Buf.writeUInt32LE(u32Header.length, 8);
  u32Buf.writeUInt32LE(12, 12);
  u32Header.copy(u32Buf, 16);
  u32Buf.writeUInt32LE(0, u32Start);
  u32Buf.writeUInt32LE(1, u32Start + 4);
  u32Buf.writeUInt32LE(2, u32Start + 8);
  const u32Decoded = decodeReviewedNativePayload(
    u32Buf,
    "native-packed-v1",
  ) as any;
  expect(u32Decoded.variants[0].indices).toBeInstanceOf(Uint32Array);
  expect(u32Decoded.variants[0].indices.buffer).not.toBe(u32Buf.buffer);
  expect([...u32Decoded.variants[0].indices]).toEqual([0, 1, 2]);
  expect(() =>
    decodeReviewedNativePayload(minimal(NaN), "native-packed-v1"),
  ).toThrow("nonfinite");
  const bad = minimal(1);
  bad.writeUInt32LE(0xffffffff, 8);
  expect(() => decodeReviewedNativePayload(bad, "native-packed-v1")).toThrow(
    "bounds",
  );
  expect(() =>
    decodeReviewedNativePayload(minimal(1).subarray(0, -1), "native-packed-v1"),
  ).toThrow("bounds");
  const magic = minimal(1);
  magic[0] = 0;
  expect(() => decodeReviewedNativePayload(magic, "native-packed-v1")).toThrow(
    "magic",
  );
});
