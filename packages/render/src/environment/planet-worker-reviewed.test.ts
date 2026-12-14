import { expect, test, vi } from "vitest";
import { createPlanetWorkerClient } from "./planet-worker-client";
import type {
  ReviewedAssetDescriptor,
  ReviewedRegistration,
} from "./reviewed-native/reviewed-worker-registry";
import { planetRecipe } from "../../../content/src/environment";
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  messages: any[] = [];
  terminated = false;
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(message: any) {
    this.messages.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  reply(message: any) {
    this.onmessage?.({ data: message } as MessageEvent);
  }
}
const descriptor = { id: "gas-r005" } as ReviewedAssetDescriptor;
const registration: ReviewedRegistration = {
  assetKey: "gas-key",
  header: {
    schema: "sidereal.native-planet-kit.v1",
    layout: "gas-bands-and-rings",
    materials: [],
  },
};
test("shared worker leases registration, sends compact builds and releases only final lease", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  FakeWorker.instances = [];
  const client = createPlanetWorkerClient();
  try {
    const first = client.registerReviewed(descriptor),
      second = client.registerReviewed(descriptor),
      worker = FakeWorker.instances[0];
    expect(worker.messages).toHaveLength(1);
    worker.reply({ id: worker.messages[0].id, result: registration });
    expect(await first).toEqual(await second);
    const build = client.buildReviewed("gas-key", {
      bodyId: "body",
      seed: 38,
      lod: 2,
      recipe: planetRecipe("gas", 38),
    });
    expect(worker.messages[1].type).toBe("reviewed-build");
    expect(worker.messages[1]).not.toHaveProperty("nativeKit");
    worker.reply({
      id: worker.messages[1].id,
      result: { batches: [], shadowRadii: [], buildMs: 1 },
    });
    await build;
    await client.releaseReviewed("gas-key");
    expect(worker.messages).toHaveLength(2);
    const release = client.releaseReviewed("gas-key");
    expect(worker.messages[2].type).toBe("reviewed-release");
    worker.reply({ id: worker.messages[2].id, result: { released: true } });
    await release;
    expect(FakeWorker.instances).toHaveLength(1);
  } finally {
    client.dispose();
    vi.unstubAllGlobals();
  }
});
test("fatal worker error invalidates registrations and permits explicit registration retry on a new worker", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  FakeWorker.instances = [];
  const client = createPlanetWorkerClient();
  try {
    const first = client.registerReviewed(descriptor),
      old = FakeWorker.instances[0];
    old.onmessageerror?.();
    await expect(first).rejects.toThrow("decoded");
    expect(old.terminated).toBe(true);
    await expect(
      client.buildReviewed("gas-key", {
        bodyId: "x",
        seed: 38,
        lod: 0,
        recipe: planetRecipe("gas", 38),
      }),
    ).rejects.toThrow("expired");
    const retry = client.registerReviewed(descriptor),
      next = FakeWorker.instances[1];
    next.reply({ id: next.messages[0].id, result: registration });
    expect(await retry).toEqual(registration);
  } finally {
    client.dispose();
    vi.unstubAllGlobals();
  }
});

test("aborting registerReviewed cancels in-flight registration only when final lease aborts", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  FakeWorker.instances = [];
  const client = createPlanetWorkerClient();
  const fullDescriptor = {
    id: "gas-r005",
    runtimeKitSha256: "b".repeat(64),
  } as ReviewedAssetDescriptor;
  try {
    const c1 = new AbortController(),
      c2 = new AbortController();
    const first = client.registerReviewed(fullDescriptor, c1.signal),
      second = client.registerReviewed(fullDescriptor, c2.signal),
      worker = FakeWorker.instances[0];
    expect(worker.messages).toHaveLength(1);
    expect(worker.messages[0].type).toBe("reviewed-register");

    // Aborting first caller while second is still waiting does NOT release worker registration.
    c1.abort();
    await expect(first).rejects.toThrow("cancelled");
    expect(worker.messages).toHaveLength(1);

    // Aborting final caller immediately sends reviewed-release to abort the worker fetch.
    c2.abort();
    await expect(second).rejects.toThrow("cancelled");
    expect(worker.messages).toHaveLength(2);
    expect(worker.messages[1].type).toBe("reviewed-release");
    expect(worker.messages[1].assetKey).toBe(
      `gas-r005:${fullDescriptor.runtimeKitSha256}`,
    );
  } finally {
    client.dispose();
    vi.unstubAllGlobals();
  }
});
