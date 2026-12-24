import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
// @ts-expect-error ESM helper has no separate declaration file
import * as cdp from "./prefab-render-harness/cdp.mjs";

const { assertServerCheckout, repo, startHarness } = cdp;

const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  while (servers.length) {
    const s = servers.pop()!;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

async function listen(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<number> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

it("reuses a running prefab-harness server only when it belongs to this checkout (#683)", async () => {
  const port = await listen((req, res) => {
    if (req.url === "/__sidereal-checkout") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ kind: "prefab-harness", repo }));
      return;
    }
    res.end("ok");
  });
  expect(await startHarness(port)).toBeNull();
});

it("refuses a running server from another checkout, wrong kind, or without checkout identity (#683)", async () => {
  const otherCheckoutPort = await listen((req, res) => {
    if (req.url === "/__sidereal-checkout") {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({ kind: "prefab-harness", repo: "/tmp/other-checkout" }),
      );
      return;
    }
    res.end("ok");
  });
  await expect(startHarness(otherCheckoutPort)).rejects.toThrow(
    /\/tmp\/other-checkout/,
  );

  const wrongKindPort = await listen((req, res) => {
    if (req.url === "/__sidereal-checkout") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ kind: "ui-kit-review", repo }));
      return;
    }
    res.end("ok");
  });
  await expect(startHarness(wrongKindPort)).rejects.toThrow(/ui-kit-review/);
  await expect(
    assertServerCheckout(
      `http://127.0.0.1:${wrongKindPort}/scripts/ui-kit-review/index.html`,
      "ui-kit-review",
    ),
  ).resolves.toMatchObject({ kind: "ui-kit-review", repo });

  const legacyPort = await listen((req, res) => {
    if (req.url === "/__sidereal-checkout") {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.end("ok");
  });
  await expect(startHarness(legacyPort)).rejects.toThrow(
    /did not report a checkout identity/,
  );
});
