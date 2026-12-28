/**
 * Does a planet look the same in its versions for the distance? Each version is compared with the authored planet
 * at the largest size at which the game shows it.
 *   node scripts/prefab-render-harness/planet-levels.mjs OUT_DIR [--only ice-r026,rocky-r010] [--part 0/3] [--port 5494]
 * Writes OUT_DIR/levels-PART.json and a picture of each: authored, version, and what differs, four times as strong.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5494)),
  [part, parts] = option("part", "0/1").split("/").map(Number),
  SIDE = 420,
  /** Points from the middle of the planet to its edge. */
  PX = { 1: 185, 2: 49 };
const catalog = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/render/src/environment/reviewed-native-planet-catalog.json",
        import.meta.url,
      ),
    ),
  ).map((p) => p.id),
  kinds = option("only", catalog.filter((_, i) => i % parts === part).join())
    .split(",")
    .filter(Boolean);
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(SIDE, SIDE),
  results = [];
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
  client.on((m) => {
    if (m.method === "Runtime.exceptionThrown")
      console.log(m.params.exceptionDetails.exception?.description);
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width: SIDE, height: SIDE, deviceScaleFactor: 1, mobile: false },
  });
  for (const kind of kinds) {
    await send("Page.navigate", {
      url: `http://127.0.0.1:${port}/planets.html?plain`,
    });
    for (
      let i = 0;
      !(await run("!!window.review?.ready").catch(() => 0));
      i++
    ) {
      if (i > 600) throw Error("Never ready");
      await sleep(100);
    }
    const found = await run(`(async () => {
      const view = document.querySelector("#view"), rows = [];
      await review.show(${JSON.stringify(kind)});
      const take = async (level, px) => {
        const far = view.height / 2 / Math.tan(0.26) / px,
          cost = await review.look(level, 40, far),
          flat = document.createElement("canvas");
        flat.width = flat.height = view.height;
        const ink = flat.getContext("2d");
        ink.drawImage(view, (view.width - view.height) / -2, 0);
        return { cost, flat, data: ink.getImageData(0, 0, flat.width, flat.height).data };
      };
      for (const [level, px] of ${JSON.stringify(Object.entries(PX).map(([l, p]) => [Number(l), p]))}) {
        const old = await take(0, px), now = await take(level, px),
          side = old.flat.width, show = document.createElement("canvas"),
          half = Math.min(side / 2, Math.ceil(px * 1.35)), scale = level === 2 ? 4 : 1;
        show.width = half * 2 * scale * 3; show.height = half * 2 * scale;
        const ink = show.getContext("2d");
        ink.imageSmoothingEnabled = false;
        let sum = 0, over = 0, count = 0;
        const mean = [0, 0, 0, 0, 0, 0], diff = new ImageData(side, side);
        for (let i = 0; i < old.data.length; i += 4) {
          const steps = [0, 1, 2].map((k) => now.data[i + k] - old.data[i + k]);
          for (let k = 0; k < 3; k++) diff.data[i + k] = Math.min(255, Math.abs(steps[k]) * 4);
          diff.data[i + 3] = 255;
          const x = (i / 4) % side - side / 2, y = Math.floor(i / 4 / side) - side / 2;
          if (Math.hypot(x, y) > px * 1.08) continue;
          count++;
          const d = (Math.abs(steps[0]) + Math.abs(steps[1]) + Math.abs(steps[2])) / 3;
          sum += d;
          if (d > 40) over++;
          for (let k = 0; k < 3; k++) { mean[k] += old.data[i + k]; mean[k + 3] += now.data[i + k]; }
        }
        const third = document.createElement("canvas");
        third.width = third.height = side;
        third.getContext("2d").putImageData(diff, 0, 0);
        [old.flat, now.flat, third].forEach((from, n) => ink.drawImage(from, side / 2 - half, side / 2 - half, half * 2, half * 2, n * show.height, 0, show.height, show.height));
        rows.push({ level, old: old.cost, now: now.cost, step: +(sum / count).toFixed(2), over: +(over / count).toFixed(3),
          mean: mean.map((v) => Math.round(v / count)), picture: show.toDataURL("image/png") });
      }
      return rows;
    })()`);
    for (const { picture, ...row } of found) {
      results.push({ kind, ...row });
      writeFileSync(
        `${out}/${kind}-${row.level}.png`,
        Buffer.from(picture.split(",")[1], "base64"),
      );
      const { old, now, step, over, mean } = row;
      console.log(
        `${kind} ${row.level}: ${old.meshes} → ${now.meshes} meshes, ${old.triangles} → ${now.triangles} triangles, step ${step}, over ${over}, ${mean.slice(0, 3)} → ${mean.slice(3)}`,
      );
    }
  }
} finally {
  writeFileSync(`${out}/levels-${part}.json`, JSON.stringify(results, null, 1));
  chrome.kill();
  vite?.kill();
}
process.exit(0);
