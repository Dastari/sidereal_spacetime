/**
 * Pictures of a sensor ping (sensor-ping.ts), one page load for all of them.
 *   node scripts/prefab-render-harness/sensor-ping-capture.mjs OUT_DIR shots.json [--port 5475] [--size 960x540] [--query "&graphics=low"]
 * shots.json: [{ "name", "place": "clear"|"grey-fog"|"plasma-storm", "view", "half", "at": [seconds after the ping, ...],
 *   "film": pictures a second (then "at" is from and to), "calm", "by", "run": JavaScript }]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, list, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5475)),
  [width, height] = option("size", "960x540").split("x").map(Number);
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const began = Date.now(),
  since = () => `${Math.round((Date.now() - began) / 1000)} s`,
  vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(width, height);
try {
  const client = await cdp(endpoint),
    { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await client.send("Target.attachToTarget", {
      ...{ targetId, flatten: true },
    }),
    send = (method, params) => client.send(method, params, sessionId),
    run = async (expression) => {
      const r = await send("Runtime.evaluate", {
        ...{ expression, returnByValue: true, awaitPromise: true },
      });
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description);
      return r.result.value;
    };
  const said = new Set();
  client.on((m) => {
    const words =
      m.method === "Runtime.exceptionThrown"
        ? m.params.exceptionDetails.exception?.description
        : m.method === "Runtime.consoleAPICalled" && m.params.type !== "log"
          ? m.params.args.map((a) => a.value ?? a.description).join(" ")
          : undefined;
    if (!words || said.has(words)) return;
    said.add(words);
    console.log(words.slice(0, 1500));
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  const url = `http://127.0.0.1:${port}/sensor-ping.html?w=${width}&h=${height}${option("query", "")}`;
  await send("Page.navigate", { url });
  for (let i = 0; !(await run("!!window.__ready")); i++) {
    const error = await run("window.__error");
    if (error) throw Error(error);
    if (i > 900) throw Error("Never ready");
    await sleep(500);
  }
  console.log("ready", since());
  let place;
  for (const shot of JSON.parse(readFileSync(list, "utf8"))) {
    const { name, at, film, place: to = "clear", run: also, ...set } = shot,
      times = film
        ? Array.from(
            { length: Math.round((at[1] - at[0]) * film) },
            (_, i) => at[0] + i / film,
          )
        : at;
    await run(`(async () => {
      Object.assign(__ping, { half: 130, view: "flight", calm: false, by: "own", pingS: -1 }, ${JSON.stringify(set)});
      const engine = __scene.getEngine();
      if (${JSON.stringify(to)} !== ${JSON.stringify(place)}) {
        // The place glides in over seconds of the game, and its things load: small pictures until then.
        __ping.place(${JSON.stringify(to)});
        engine.setHardwareScalingLevel(8);
        for (let i = 0; i < 180; i++) {
          await __ping.frame(90);
          if (i % 6 === 5) await new Promise((r) => setTimeout(r, 400));
        }
        engine.setHardwareScalingLevel(1);
      }
      // Another zoom shows other models, and each of them fades in.
      engine.setHardwareScalingLevel(8);
      for (let i = 0; i < 50; i++) {
        await __ping.frame(60);
        if (i % 10 === 9) await new Promise((r) => setTimeout(r, 300));
      }
      engine.setHardwareScalingLevel(1);
      for (let i = 0; i < 12; i++) await __ping.frame(60);
    })()`);
    place = to;
    if (film) mkdirSync(`${out}/${name}`, { recursive: true });
    // Something to try out or to ask, with the scene of the page.
    if (also)
      console.log(
        name,
        await run(`(async () => JSON.stringify(await ${also}))()`),
      );
    let last;
    for (const [i, t] of times.entries()) {
      const data = await run(`(async () => {
        __ping.pingS = ${t};
        ${film ? "" : "for (let i = 0; i < 2; i++) await __ping.frame(1);"}
        return (await __ping.frame(${film ? 1000 / film : 1}, "image/${film ? "jpeg" : "png"}")).split(",")[1];
      })()`);
      writeFileSync(
        film
          ? `${out}/${name}/${String(i).padStart(4, "0")}.jpg`
          : `${out}/${name}-${t}.png`,
        Buffer.from(data, "base64"),
      );
      last = t;
    }
    console.log(
      ...[name, last, since()],
      await run("JSON.stringify(__ping.facts())"),
    );
  }
} finally {
  chrome.kill();
  vite?.kill();
}
process.exit();
