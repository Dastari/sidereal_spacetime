import { mergeConfig } from "__REPO__/node_modules/vite/dist/node/index.js";
import client from "__REPO__/apps/client/vite.config";
const config: any = mergeConfig(client as never, {});
config.define["import.meta.env.VITE_DATABASE"] = JSON.stringify(process.env.PLAY_DB);
config.server.proxy = { "/v1": { target: process.env.PLAY_URL, ws: true } };
config.server.hmr = false;
config.cacheDir = "__REPO__/tmp-pad/play/vite-cache";
// The review reads the picture from inside; the source files stay as they are.
config.plugins = [...(config.plugins ?? []), { name: "review-hooks", enforce: "pre", transform(code: string, id: string) {
  if (!id.endsWith("packages/render/src/index.ts")) return;
  const at = "    scene.render();\n    if (drawnAside) {"; if (!code.includes(at)) throw Error("hook lost");
  return code.replace(at, "    (globalThis as any).__scene = scene; ((globalThis as any).__shown ??= []).push([performance.now(), displayed.x, displayed.y, state.transitSpeed ?? -1, shipRoot.scaling.z, shipRoot.position.x, shipRoot.position.z, camera.radius, gatesNow?.waves?.map((w) => [w.kind, w.at])]);\n" + at);
} }];
export default config;
