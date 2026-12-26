/** Drawing only. node scripts/prefab-render-harness/tall-hall-capture.mjs OUTPUT_DIRECTORY */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";
const out = process.argv[2],
  port = 5584,
  width = 1200,
  height = 720;
mkdirSync(out, { recursive: true });
const sheetOnly = process.argv.includes("--sheet");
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
      await page("Page.navigate", {
        url: `http://127.0.0.1:${port}/ship-structure.html?view=flight&new&prefab=fed.l.albatross-plan`,
      });
      for (let i = 0; i < 400; i++) {
        const state = await run("window.__kitError || window.__kitReady").catch(
          () => false,
        );
        if (state === true) break;
        if (state || i === 399) throw Error(state || "ship load timed out");
        await sleep(250);
      }
      await run(
        "import('./tall-hall.ts').then(async mod=>{window.change=await mod.study(__kit.scene)})",
      );
      const views = {
        top: [18.6, 0, 90, 16.5, 0.015, 0],
        port: [16, -1, -55, 17.1, 1.04, 0.3],
        starboard: [16, 1, 55, 17.1, 1.04, 0.3],
        side: [18.6, 0, -90, 16.4, Math.PI / 2, 2.5],
        flight: [21.5, 0, 90, 55, 0.015, 0],
        detail: [17, 5.5, 90, 5.6, 0.25, 5],
        cut: [16, 5.5, 0, 4.49, 1.53, 2.89],
      };
      for (const version of [0, 1, 2]) {
        for (const [name, [x, y, orbit, zoom, beta, height]] of Object.entries(
          views,
        )) {
          if (name === "top" || name === "cut")
            await run(`change(${version},${name === "cut"})`);
          const ortho = name === "side" || name === "cut";
          await run(
            `Object.assign(__kit.scene.activeCamera,{mode:${+ortho},orthoTop:${zoom},orthoBottom:${-zoom},orthoLeft:${(-zoom * width) / 720},orthoRight:${(zoom * width) / 720}}); __kit.look(${JSON.stringify({ x, y, orbit, zoom, beta, height })})`,
          );
          const data = await run(
            '__kit.engine.getRenderingCanvas().toDataURL().split(",")[1]',
          );
          writeFileSync(
            join(out, version + "-" + name + ".png"),
            Buffer.from(data, "base64"),
          );
          console.log(version, name);
        }
      }
    }
    await page("Page.navigate", { url: "about:blank" });
    await sleep(350);
    await run("window.framesForSheet={};true");
    for (const i of [0, 1, 2])
      for (const name of [
        "top",
        "port",
        "starboard",
        "side",
        "cut",
        "detail",
        "flight",
      ]) {
        const id = i + "-" + name,
          bytes = readFileSync(join(out, id + ".png")).toString("base64");
        await run(
          `(async()=>{const img=new Image();img.src='data:image/png;base64,${bytes}';await img.decode();window.framesForSheet['${id}']=img;})()`,
        );
      }
    const board = await run(`(${sheet.toString()})()`);
    writeFileSync(
      join(out, "albatross-port-hold.png"),
      Buffer.from(board, "base64"),
    );
    session.close();
  } finally {
    chrome.kill();
  }
} finally {
  vite?.kill();
}

// Compose the comparison at source resolution. Only the margins between
// views are cropped, always by the same amount on all three columns.
async function sheet() {
  const rows = [
    [
      "top",
      "01    OVERHEAD",
      "Bow right    /    Port hold above the centreline",
      596,
      60,
    ],
    [
      "port",
      "02    PORT QUARTER",
      "Outer shoulder and the cargo door below it",
      600,
      88,
    ],
    [
      "starboard",
      "03    STARBOARD QUARTER",
      "Cooling bank above the single-height hold",
      600,
      88,
    ],
    [
      "side",
      "04    PORT ELEVATION",
      "Metres above the deck    /    Orthographic",
      320,
      200,
    ],
    [
      "detail",
      "05    PORT ROOF",
      "Detail at the cargo door    /    Bridge crane under glass",
      642,
      11,
    ],
    [
      "cut",
      "06    TRANSVERSE SECTION",
      "Looking forward    /    9 m wide hold    /    1.8 m crew member    /    1 m container",
      720,
      0,
    ],
    [
      "flight",
      "07    FLIGHT",
      "Default zoom    /    110 m vertical field    /    Full frame",
      720,
      0,
    ],
  ];
  const canvas = document.createElement("canvas");
  const w = 1200,
    margin = 50,
    gap = 20;
  canvas.width = 3 * w + 2 * gap + 2 * margin;
  canvas.height = 286 + rows.reduce((h, r) => h + r[3] + 80, 0) + 106;
  const pen = canvas.getContext("2d"),
    white = "#f2f5f9",
    muted = "#b2c1d4",
    warm = "#ffc36b",
    cold = "#7dc4ff";
  function rect(x, y, width, height, c) {
    pen.fillStyle = c;
    pen.fillRect(x, y, width, height);
  }
  function type(t, x, y, size, c, bold = false, align = "left") {
    pen.font = (bold ? "bold " : "") + size + "px 'DejaVu Sans',sans-serif";
    pen.fillStyle = c;
    pen.textAlign = align;
    pen.fillText(t, x, y);
  }
  rect(0, 0, canvas.width, canvas.height, "#0c121d");
  type("ALBATROSS    /    PORT HOLD", margin, 90, 76, white, true);
  type(
    "FEDERATION     ·     EXTERIOR STUDY     /     02",
    canvas.width - margin,
    88,
    36,
    cold,
    true,
    "right",
  );
  type(
    "One raised hold for the bridge crane. Both proposals keep the engines and centreline guns in place.",
    margin,
    151,
    36,
    muted,
  );
  type(
    "AWAITING OWNER REVIEW",
    canvas.width - margin,
    151,
    30,
    warm,
    true,
    "right",
  );
  const titles = [
    "TODAY    /    Twin hatches",
    "A    /    Continuous rails",
    "B    /    Armoured ribs",
  ];
  const captions = [
    "Two low holds with a shared roof crane.",
    "A red band marks the door below the long skylight.",
    "Four white ribs divide the glass into three bays.",
  ];
  const colours = [muted, warm, cold];
  for (let i = 0; i < 3; i++) {
    const x = margin + i * (w + gap);
    rect(x, 190, w, 5, colours[i]);
    type(titles[i], x, 245, 43, colours[i], true);
    type(captions[i], x, 286, 30, white);
  }
  let y = 286;
  for (const [name, title, note, h, offset] of rows) {
    type(title, margin, y + 57, 32, white, true);
    type(note, canvas.width - margin, y + 57, 30, muted, false, "right");
    y += 80;
    for (let i = 0; i < 3; i++) {
      const x = margin + i * (w + gap),
        colour = colours[i],
        img = window.framesForSheet[i + "-" + name];
      pen.drawImage(img, 0, offset, w, h, x, y, w, h);
      type(["TODAY", "A", "B"][i], x + 20, y + 42, 27, colour, true);
      if (name === "side") {
        const baseline = y + 360 - offset + (2.5 * 360) / 16.4;
        const roof = baseline - ((i ? 5.4 : 2.7) * 360) / 16.4;
        const mark = x + 1157;
        rect(mark, roof, 3, baseline - roof, cold);
        for (const at of [roof, baseline]) rect(mark - 13, at, 29, 3, cold);
        type(
          i ? "5.4 m   /   Hall" : "2.7 m   /   Hold",
          x + 1174,
          y + 62,
          32,
          cold,
          true,
          "right",
        );
        type("Deck   0 m", x + 1174, y + h - 28, 26, muted, false, "right");
        type(
          i ? "Rail crest   6.1 m" : "Hatch clamps   3.5 m",
          x + 580,
          y + 48,
          31,
          white,
          true,
          "center",
        );
        rect(x + 579, y + 60, 2, i ? 18 : 69, colour);
      }
      if (name === "cut") {
        type(
          i ? "Crane rail   3.3 m" : "Single height",
          x + 1175,
          y + 42,
          26,
          colour,
          true,
          "right",
        );
      }
      if (name === "flight") {
        const length = (20 * 720) / 110;
        rect(x + 40, y + h - 54, length, 3, muted);
        for (const a of [0, length]) rect(x + 40 + a, y + h - 61, 3, 17, muted);
        type("20 m", x + 40, y + h - 76, 26, muted);
      }
    }
    y += h;
  }
  type(
    "Same camera, scale and light across each row. Sections show the hold in isolation. The starboard cooling bank is a visual counterweight.",
    margin,
    y + 66,
    30,
    muted,
  );
  return canvas.toDataURL().split(",")[1];
}
