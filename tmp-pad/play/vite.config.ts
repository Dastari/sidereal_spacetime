import { mergeConfig } from "__REPO__/node_modules/vite/dist/node/index.js";
import client from "__REPO__/apps/client/vite.config";
const config: any = mergeConfig(client as never, {});
config.define["import.meta.env.VITE_DATABASE"] = JSON.stringify(process.env.PLAY_DB);
config.server.proxy = { "/v1": { target: process.env.PLAY_URL, ws: true } };
config.server.hmr = false;
config.cacheDir = "__REPO__/tmp-pad/play/vite-cache";
export default config;
