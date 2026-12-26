/** node scripts/prefab-render-harness/tall-hall-live.mjs OUTPUT_DIRECTORY
 * The real r4 and r5 plans, with sample freight rows for the inside views. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";
const out = process.argv[2],
  port = 5584,
  width = 960,
  height = 576;
mkdirSync(out, { recursive: true });
const sheetOnly = process.argv.includes("--sheet");
mkdirSync("output/ship-plans", { recursive: true });
writeFileSync(
  "output/ship-plans/albatross-r4.json",
  readFileSync(
    "packages/world/src/fixtures/fed-l-albatross-plan-r4.prefab.json",
  ),
);
const vite = sheetOnly ? undefined : await startHarness(port);
try {
  const { chrome, endpoint } = await launchChrome(width, height);
  try {
    const session = await cdp(endpoint);
    const { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId } = await session.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const page = (method, params) => session.send(method, params, sessionId);
    const run = async (expression) => {
      const { result, exceptionDetails } = await page("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails)
        throw Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text,
        );
      return result.value;
    };
    session.on(({ method, params }) => {
      if (method === "Runtime.exceptionThrown")
        console.error(params.exceptionDetails.exception?.description);
      if (
        method === "Network.responseReceived" &&
        params.response.status >= 400
      )
        console.error(params.response.url);
    });
    if (!sheetOnly) {
      await page("Runtime.enable");
      await page("Network.enable");
      for (const revision of [4, 5]) {
        await page("Page.navigate", {
          url: `http://127.0.0.1:${port}/ship-structure.html?view=flight&new&prefab=fed.l.albatross-plan${revision === 4 ? "&plan=albatross-r4" : ""}`,
        });
        await sleep(600);
        for (let i = 0; i < 600; i++) {
          const ok = await run("window.__kitError || window.__kitReady").catch(
            () => false,
          );
          if (ok === true) break;
          if (ok || i === 599) throw Error(ok || "ship load timed out");
          await sleep(250);
        }
        const capture = async (name, x, y, orbit, zoom, beta, height) => {
          const counts = await run(
            `__kit.look(${JSON.stringify({ x, y, orbit, zoom, beta, height })})`,
          );
          const data = await run(
            '__kit.engine.getRenderingCanvas().toDataURL().split(",")[1]',
          );
          writeFileSync(
            join(out, revision + "-" + name + ".png"),
            Buffer.from(data, "base64"),
          );
          console.log(revision, name, counts.draws, counts.triangles);
        };
        await capture("top", 18.6, 0, 90, 16.5, 0.015, 0);
        await capture("port", 16, -1, -55, 17.1, 1.04, 0.3);
        await capture("starboard", 16, 1, 55, 17.1, 1.04, 0.3);
        await capture("flight", 21.5, 0, 90, 55, 0.015, 0);
        await run(`(async()=>{
          const {scene,shown}=__kit;
          shown.setInterior(true);
          const {createShipCargo}=await import("/@fs/"+${JSON.stringify(process.cwd())}+"/packages/render/src/ship-cargo.ts");
          const {prefabById}=await import("/@fs/"+${JSON.stringify(process.cwd())}+"/packages/content/src/prefabs/index.ts");
          const doc=${revision}===4?await(await fetch("/assets/ship-plans/albatross-r4.json")).json():prefabById("fed.l.albatross-plan");
          if(${revision}===5&&!shown.holdCrane)throw Error("Bridge kit missing");
          const deck={doc,deckId:"main",shipId:"ship",floor:3/16};
          let ready;
          const wait=new Promise(res=>ready=res);
          const cargo=createShipCargo(scene,scene.getTransformNodeByName("ship"),deck,{loaded:ready,crane:shown.holdCrane});
          const rows=[[10,6],[11,6],[10,7],[11,7],[13,4],[14,4],[13,5],[20,7],[21,7],[22,7],[20,6],[21,6],[22,6],[23,6],[19,-6],[20,-6],[21,-6],[22,-6]].map(([x,y],i)=>({id:"crate"+i,x,y,baseZM:0,revision:1n,quarterTurns:0,shipId:"ship",deckId:"main",sizeClass:"cargo-crate-small"}));
          if(${revision}===5)rows[0].lift={x:23,y:4,baseM:0,startMicros:1000000n,pausedMicros:10100000n};
          cargo.update(rows,"main",true);
          await Promise.race([wait,new Promise((_,reject)=>setTimeout(()=>reject(Error("Cargo did not load")),30000))]);
        })()`);
        await capture("deck", 18.6, 0, 90, 16.5, 0.015, 0);
        await capture("hold", 17, 5, 85, 8.7, 0.68, 1.6);
      }
    }
    await page("Page.navigate", { url: "about:blank" });
    await sleep(350);
    await run("window.framesForSheet={};true");
    for (const revision of [4, 5])
      for (const name of [
        "top",
        "port",
        "starboard",
        "flight",
        "deck",
        "hold",
      ]) {
        const key = revision + "-" + name,
          bytes = readFileSync(join(out, key + ".png")).toString("base64");
        await run(
          `(async()=>{const img=new Image();img.src='data:image/png;base64,${bytes}';await img.decode();window.framesForSheet['${key}']=img;})()`,
        );
      }
    const board = await run(`(${sheet.toString()})()`);
    writeFileSync(
      join(out, "albatross-r4-r5.png"),
      Buffer.from(board, "base64"),
    );
    session.close();
  } finally {
    chrome.kill();
  }
} finally {
  vite?.kill();
}
function sheet() {
  const canvas = document.createElement("canvas");
  const rows = [
    ["top", "Roof armour", 460],
    ["port", "Port quarter", 442],
    ["starboard", "Starboard quarter", 442],
    ["deck", "Main deck", 460],
    ["hold", "Port hold", 540],
    ["flight", "Flying height", 240],
  ];
  canvas.width = 1992;
  canvas.height = 182 + rows.reduce((s, r) => s + r[2] + 58, 0);
  const c = canvas.getContext("2d");
  c.fillStyle = "#091019";
  c.fillRect(0, 0, canvas.width, canvas.height);
  function label(t, x, y, size, color = "#ebf3fb") {
    c.fillStyle = color;
    c.font = "600 " + size + "px sans-serif";
    c.fillText(t, x, y);
  }
  label("ALBATROSS", 24, 59, 42);
  label("PORT HOLD     /     BRIDGE CRANE", 330, 56, 26, "#9bb5cc");
  label(
    "43 × 20 m hull     /     1 deck     /     2 cargo grids of 18 × 6 m",
    1255,
    56,
    24,
    "#b0c1d4",
  );
  label("04     Standard holds", 24, 125, 32);
  label("05     Raised port hold", 1008, 125, 32, "#ffc251");
  let y = 145;
  for (const [name, title, high] of rows) {
    label(title.toUpperCase(), 24, y + 36, 20, "#92aabe");
    y += 52;
    for (const rev of [4, 5])
      c.drawImage(
        window.framesForSheet[rev + "-" + name],
        0,
        (576 - high) / 2,
        960,
        high,
        24 + 984 * (rev - 4),
        y,
        960,
        high,
      );
    y += high + 6;
  }
  return canvas.toDataURL().split(",")[1];
}
