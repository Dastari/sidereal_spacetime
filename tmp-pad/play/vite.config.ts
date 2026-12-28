import { mergeConfig } from "__REPO__/node_modules/vite/dist/node/index.js";
import client from "__REPO__/apps/client/vite.config";
const config: any = mergeConfig(client as never, {});
config.define["import.meta.env.VITE_DATABASE"] = JSON.stringify(process.env.PLAY_DB);
config.server.proxy = { "/v1": { target: process.env.PLAY_URL, ws: true } };
config.server.hmr = false;
config.cacheDir = "__REPO__/tmp-pad/play/vite-cache";
// The review reads the picture from inside; the source files stay as they are.
config.plugins = [...(config.plugins ?? []), { name: "review-hooks", enforce: "pre", transform(code: string, id: string) {
  // The page runs slower than the server: an answer that is late in its own time is none that is lost.
  if (id.endsWith("client/src/intent-transmitter.ts")) return code.replace("STALLED_MS = 8_000", "STALLED_MS = 8e9");
  // What is heard: every single sound with its moment, and the state of the lasting ones.
  if (id.endsWith("client/src/game-audio.ts")) { const a = "    const sound = audible();\n    if (!sound) return;\n    if (cue === \"click\"", b = "      state = next;\n"; if (code.split(a).length !== 2 || code.split(b).length !== 2) throw Error("hook sound"); return code.replace(a, "    (globalThis as any).__cues?.push([Math.round(performance.now()), cue, +(+(level ?? 1)).toFixed(2), +(+(pan ?? 0)).toFixed(2), from?.muffle ?? 0]);\n" + a).replace(b, b + "      (globalThis as any).__sound = next;\n"); }
  if (!id.endsWith("packages/render/src/index.ts")) return;
  const at = "    if (firstFrame || !lastPicture.draw(frameStarted, resized)) {"; if (!code.includes(at)) throw Error("hook lost");
  const end = "    const drawMs = meter ? performance.now() - drawStart : 0;"; if (!code.includes(end)) throw Error("hook lost 2");
  return code.replace(at, "    (globalThis as any).__scene = scene;\n    if ((globalThis as any).__slow?.on) for (const l of scene.layers as any[]) if (/^game-interface/.test(l.name) && !l.bare) { l.bare = true; const draw = l.render; l.render = function () { if (!(globalThis as any).__slow.on) return draw.call(this); }; }\n" + at).replace(end, "    (globalThis as any).__shot?.(canvas);\n" + end);
} }];
export default config;
