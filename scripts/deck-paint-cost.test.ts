import { it } from "vitest";
import { build, preview } from "vite";
import { mkdtempSync, mkdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

// Manual, isolated measurement on a Source quality runner. No time thresholds.
it.runIf(process.env.MEASURED_WRITE === "1")(
  "cost of fixed paints, A B B A",
  async () => {
    const root = "scripts/prefab-render-harness";
    const { launchChrome, cdp, WEBGPU_FLAGS, sleep } = await import(
      "./prefab-render-harness/" + "cdp.mjs"
    );
    const outDir = mkdtempSync(resolve(tmpdir(), "deck-cost-"));
    const configFile = root + "/vite.config.ts";
    await build({
      configFile,
      logLevel: "error",
      build: {
        outDir,
        minify: false,
        rolldownOptions: {
          input: [resolve(root + "/babylon-bench/index.html")],
        },
      },
      plugins: [
        {
          name: "bench-deck",
          enforce: "pre",
          transform(code, id) {
            if (id.endsWith("/babylon-bench/fixtures.ts"))
              return code.replace("camera.radius = 18;", "camera.radius = 67;");
            if (id.endsWith("/babylon-bench/record.ts"))
              return code
                .replace(
                  "scene = s;",
                  "scene = s; s.getEngine().getDeltaTime=()=>16;",
                )
                .replace(
                  "ready = performance.now();",
                  "window.atReady = {...window.cost, shaders, ms: performance.now()-started}; ready=performance.now();",
                );
            if (id.endsWith("/wayfarer-authored-study.ts"))
              return code
                .replace(
                  "const usedMaterials = new Set(",
                  "const packing=performance.now(); const usedMaterials = new Set(",
                )
                .replace(
                  "const report = {",
                  "if(options.regionPaints) window.cost.batchAndUpload=performance.now()-packing; const report = {",
                );
            if (id.endsWith("/vertex-paint.ts"))
              return code
                .replace(
                  "const paints = new Map",
                  "const then=performance.now();const paints = new Map",
                )
                .replace(
                  "material.albedoColor.set(1, 1, 1);",
                  "material.albedoColor.set(1, 1, 1); window.cost.merge=performance.now()-then;",
                );
          },
        },
      ],
    });
    const server = await preview({
      configFile,
      logLevel: "error",
      build: { outDir },
      preview: { port: 5914, strictPort: true, host: "127.0.0.1" },
    });
    const home = process.env.HOME;
    if (process.env.GITHUB_ACTIONS) {
      process.env.HOME = mkdtempSync(resolve(tmpdir(), "deck-chrome-"));
      const dir = resolve(
        process.env.HOME,
        ".cache/ms-playwright/chromium_headless_shell-ci/chrome-headless-shell-linux64",
      );
      mkdirSync(dir, { recursive: true });
      symlinkSync("/usr/bin/google-chrome", dir + "/chrome-headless-shell");
    }
    try {
      for (const backend of ["webgpu", "webgl"])
        for (const chunks of [0, 1, 1, 0]) {
          const gpu = backend === "webgpu";
          const { chrome, endpoint } = await launchChrome(480, 270, [
            "--disable-gpu-watchdog",
            "--disable-gpu-process-crash-limit",
            ...(gpu
              ? [
                  ...WEBGPU_FLAGS,
                  "--use-angle=vulkan",
                  "--use-vulkan=swiftshader",
                  "--disable-vulkan-surface",
                ]
              : []),
          ]);
          const client = await cdp(endpoint);
          try {
            const { targetId } = await client.send("Target.createTarget", {
              url: "about:blank",
            });
            const { sessionId } = await client.send("Target.attachToTarget", {
              targetId,
              flatten: true,
            });
            const send = (method: string, p = {}) =>
              client.send(method, p, sessionId);
            const evaluate = async (expression: string) => {
              const { result, exceptionDetails } = await send(
                "Runtime.evaluate",
                { expression, returnByValue: true, awaitPromise: true },
              );
              if (exceptionDetails)
                throw Error(JSON.stringify(exceptionDetails).slice(0, 600));
              return result.value;
            };
            await send("Page.enable");
            await send("Performance.enable", { timeDomain: "threadTicks" });
            await send("Page.addScriptToEvaluateOnNewDocument", {
              source: `
          window.cost={compile:0,sync:0,async:0,link:0,merge:0};
          function count(proto,k,field){const fn=proto[k];proto[k]=function(...a){const t=performance.now();const r=fn.apply(this,a);cost.compile+=performance.now()-t;cost[field]++;return r}}
          if(window.GPUDevice){count(GPUDevice.prototype,'createRenderPipeline','sync');count(GPUDevice.prototype,'createRenderPipelineAsync','async')}
          count(WebGL2RenderingContext.prototype,'linkProgram','link');
        `,
            });
            await send("Page.navigate", {
              url:
                "http://127.0.0.1:5914/babylon-bench/?scene=D&authored=1&quality=high&wgsl=1&next=0&audit=1&backend=" +
                backend +
                "&chunks=" +
                chunks,
            });
            const limit = Date.now() + 300000;
            for (;;) {
              await sleep(400);
              if (Date.now() > limit || chrome.exitCode !== null)
                throw Error("Bench did not settle");
              const state = await evaluate("window.__error||window.__ready");
              if (state === true) break;
              if (state) throw Error(state);
            }
            const setup = await evaluate(`(async()=>{
          const s=__scene,e=s.getEngine(),loops=e._activeRenderLoops.slice();
          e.stopRenderLoop();
          let draws=0;
          for(const k of ["drawElementsType","drawArraysType"]){const fn=e[k];e[k]=function(...a){draws++;return fn.apply(this,a)}}
          window.tick=async(n)=>{draws=0;for(let i=0;i<n;i++)await new Promise(resolve=>requestAnimationFrame(()=>{e.beginFrame();for(const fn of loops)fn();e.endFrame();resolve()}));return draws/n};
          await tick(6);return {atReady,settled:cost,frame:s.getFrameId()};
        })()`);
            const cpu = async () =>
              (await send("Performance.getMetrics")).metrics.find(
                (m: { name: string }) => m.name === "ScriptDuration",
              ).value;
            const t = await cpu(),
              draws = await evaluate("tick(24)"),
              cpuMs = (((await cpu()) - t) * 1000) / 24;
            console.log(
              "DECK COST",
              JSON.stringify({
                backend,
                chunks,
                ...setup,
                draws,
                cpuMs,
                after: await evaluate("cost"),
              }),
            );
          } finally {
            client.close();
            chrome.kill();
          }
        }
    } finally {
      process.env.HOME = home;
      await server.close();
    }
  },
  3200000,
);
