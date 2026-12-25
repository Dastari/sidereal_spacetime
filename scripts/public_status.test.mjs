import test from "node:test";
import assert from "node:assert/strict";
import { gameStatus } from "./public_status.mjs";

const ID = "ab".repeat(32);

/** A page server whose database answers as `world` says. */
function setup(world) {
  const asked = [];
  const page = gameStatus(
    { target: "http://db.test", database: "demo" },
    async (url) => {
      asked.push(url);
      if (!world.answers) throw Error("refused");
      if (url.endsWith("/identity")) return new Response(ID);
      if (url.endsWith("/metrics"))
        return new Response(
          `reducer_wasmtime_fuel_used{db="${"cd".repeat(32)}",reducer="step_world"} 99\n` +
            `reducer_wasmtime_fuel_used{db="${ID}",reducer="step_world"} ${world.steps()}\n`,
        );
      return new Response("");
    },
    async () => {},
  );
  async function get(url, method = "GET") {
    const res = {
      writeHead(code, headers) {
        Object.assign(this, { code, headers });
      },
      end(body) {
        this.body = body;
      },
    };
    let passed = false;
    await page({ url, method }, res, () => (passed = true));
    return passed ? "passed on" : res;
  }
  return { get, asked };
}

test("says up only while the world steps, and gives nothing else away", async () => {
  let steps = 5;
  const up = await setup({ answers: true, steps: () => steps++ }).get(
    "/status.json",
  );
  assert.deepEqual([up.code, up.body], [200, '{"game":"up"}']);

  for (const [world, game] of [
    [{ answers: true, steps: () => 5 }, "starting"],
    [{ answers: true, steps: () => 0 }, "starting"],
    [{ answers: false }, "down"],
  ]) {
    const { get } = setup(world);
    const json = await get("/status.json");
    assert.deepEqual([json.code, json.body], [503, `{"game":"${game}"}`]);
    const page = await get("/status");
    assert.equal(page.code, 503);
    assert.doesNotMatch(page.body, /127\.0\.0\.1|db\.test|demo|[0-9a-f]{64}/);
  }
});

test("many visitors ask the database once, and other paths pass", async () => {
  let steps = 1;
  const { get, asked } = setup({ answers: true, steps: () => steps++ });
  await Promise.all(Array.from({ length: 50 }, () => get("/status")));
  assert.equal(asked.filter((url) => url.endsWith("/ping")).length, 1);
  assert.equal(await get("/"), "passed on");
  assert.equal(await get("/status/x"), "passed on");
  assert.equal((await get("/status", "POST")).code, 405);
});
