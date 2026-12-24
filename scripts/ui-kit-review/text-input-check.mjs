/** Check canvas text fields with trusted browser input: keys, clipboard,
 * input-method composition, phone-style insertion and focus hand-over.
 *
 *   node scripts/ui-kit-review/text-input-check.mjs --port=5481
 *
 * Needs a running review server (see vite.config.ts). */
import { rmSync } from "node:fs";
import {
  assertServerCheckout,
  cdp,
  launchChrome,
  sleep,
} from "../prefab-render-harness/cdp.mjs";

const port = /--port=(\d+)/.exec(process.argv.join(" "))?.[1] ?? "5480";
const base = `http://127.0.0.1:${port}/scripts/ui-kit-review/index.html`;
await assertServerCheckout(base, "ui-kit-review");
const { chrome, endpoint, profile } = await launchChrome(1200, 800);
let failures = 0;
try {
  const client = await cdp(endpoint);
  const { targetId } = await client.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await client.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const send = (method, params = {}) => client.send(method, params, sessionId);
  const run = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  await send("Page.enable");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Page.navigate", { url: `${base}?still&page=forms/editing` });
  for (let i = 0; i < 200; i++) {
    if (await run("!!window.kit?.ui.paintMetrics().repaints")) break;
    await sleep(100);
  }
  await sleep(200);

  const value = (id) =>
    run(`kit.ui.hits.find((h) => h.id === "edit-${id}").edit.value`);
  const selection = (id) =>
    run(
      `(({start, end}) => start + "-" + end)(kit.ui.textSelection("edit-${id}"))`,
    );
  const held = () =>
    run(
      `document.activeElement.hasAttribute("data-canvas-text") ? "text" : document.activeElement.tagName.toLowerCase()`,
    );
  const click = async (id, at = 0.98, clicks = 1) => {
    const p = await run(
      `(({x, y, w, h}) => ({x: x + w * ${at}, y: y + h / 2}))(kit.ui.hits.find((h) => h.id === ${JSON.stringify(id)}).rect)`,
    );
    for (let i = 1; i <= clicks; i++)
      for (const type of ["mousePressed", "mouseReleased"])
        await send("Input.dispatchMouseEvent", {
          type,
          ...p,
          button: "left",
          clickCount: i,
        });
    await sleep(80);
  };
  const key = async (key, code, modifiers = 0, extra = {}) => {
    const windowsVirtualKeyCode =
      { Enter: 13, Backspace: 8, ArrowLeft: 37, Escape: 27, Tab: 9 }[key] ??
      key.toUpperCase().charCodeAt(0);
    const text =
      key.length === 1 && !(modifiers & 2) ? { text: key } : undefined;
    const event = {
      key,
      code,
      modifiers,
      windowsVirtualKeyCode,
      ...text,
      ...extra,
    };
    await send("Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      ...event,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code,
      modifiers,
      windowsVirtualKeyCode,
    });
    await sleep(30);
  };
  const settle = () => sleep(80);
  const expect = (name, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failures++;
    console.log(
      `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`}`,
    );
  };

  await click("edit-empty");
  expect(
    "a focused field moves browser focus to the text element",
    await held(),
    "text",
  );
  for (const c of "wren") await key(c, "Key" + c.toUpperCase());
  expect("typed keys insert once", await value("empty"), "wren");
  await key("a", "KeyA", 2);
  expect("Ctrl+A selects all", await selection("empty"), "0-4");
  await key("c", "KeyC", 2, { commands: ["copy"] });
  await key("End", "End", 0, { windowsVirtualKeyCode: 35 });
  await key("v", "KeyV", 2, { commands: ["paste"] });
  await settle();
  expect(
    "native copy and paste need no permission",
    await value("empty"),
    "wrenwren",
  );
  await key("ArrowLeft", "ArrowLeft", 2 + 8);
  await key("x", "KeyX", 2, { commands: ["cut"] });
  await settle();
  expect("native cut removes the selection", await value("empty"), "");
  await key("z", "KeyZ", 2);
  expect("undo restores it", await value("empty"), "wrenwren");
  await key("a", "KeyA", 2);

  await send("Input.imeSetComposition", {
    text: "に",
    selectionStart: 1,
    selectionEnd: 1,
  });
  await send("Input.imeSetComposition", {
    text: "にほん",
    selectionStart: 3,
    selectionEnd: 3,
  });
  await settle();
  expect(
    "composition shows in the field while it runs",
    await value("empty"),
    "にほん",
  );
  await send("Input.insertText", { text: "日本" });
  await settle();
  expect(
    "composition commits its final text once",
    await value("empty"),
    "日本",
  );
  for (const c of " x") await key(c, c === " " ? "Space" : "KeyX");
  expect("typing continues after composition", await value("empty"), "日本 x");
  await send("Input.insertText", { text: "🚀 go" });
  await settle();
  expect(
    "inserted text such as dictation arrives",
    await value("empty"),
    "日本 x🚀 go",
  );

  await click("edit-masked");
  expect(
    "a masked value stays out of the page",
    await run(`document.activeElement.textContent`),
    "•".repeat(12),
  );
  await send("Input.insertText", { text: "9" });
  await settle();
  expect(
    "a masked field still accepts text",
    await value("masked"),
    "harbour-gate9",
  );

  await click("edit-area", 0.1);
  await key("Enter", "Enter", 0, { text: "\r" });
  await settle();
  expect("Enter adds one line", (await value("area")).split("\n").length, 3);
  // The phone keyboard's own caret movement.
  await run(
    `getSelection().setBaseAndExtent(document.activeElement.firstChild, 2, document.activeElement.firstChild, 5)`,
  );
  await settle();
  expect("a moved system selection is adopted", await selection("area"), "2-5");

  await click("kit-page-forms/editing", 0.5);
  expect("another control returns focus to the canvas", await held(), "canvas");
  await click("edit-line");
  await run(`document.activeElement.blur()`);
  await settle();
  expect("closing the keyboard ends editing", await run("kit.ui.focus"), "");
  expect(
    "the text element is never visible",
    await run(
      `(({opacity, pointerEvents}) => [opacity, pointerEvents])(getComputedStyle(document.querySelector("[data-canvas-text]")))`,
    ),
    ["0", "none"],
  );
} finally {
  chrome.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failures ? 1 : 0);
