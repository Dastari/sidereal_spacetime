import type { ChunkPart } from "./structure-chunks";

/** In the prefab harness console run
 * (await import("/structure-chunks-bench.ts")).probeChunks(true) for a deck,
 * false for the exterior. This is a data experiment, with no scene mutations. */
export function probeChunks(deck: boolean) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./structure-chunks-worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) return reject(Error(data.error));
      const { parts, ...report } = data;
      const bytes = parts.reduce(
        (n: number, p: ChunkPart) =>
          n + p.vertices.byteLength + p.indices.byteLength + p.spans.byteLength,
        0,
      );
      resolve({ ...report, bytes });
    };
    const fail = (e: Event) => {
      worker.terminate();
      reject(e);
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.postMessage(deck);
  });
}
