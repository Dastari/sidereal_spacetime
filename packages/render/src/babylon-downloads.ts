/** Sends the files the engine loads by itself through `asset-downloads.ts`. */
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import { FileToolsOptions } from "@babylonjs/core/Misc/fileTools";
import { WebRequest } from "@babylonjs/core/Misc/webRequest";
import {
  AGAIN_MS,
  downloads,
  isGameFile,
  isPassing,
  offline,
} from "./asset-downloads";
import { askForPicture } from "./late-files";

/** One dark dot stands in for a picture that is missing, and not the bright
 * checkerboard of the engine. */
const NO_PICTURE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQEZMBAACIAEePFJ8uAAAAAElFTkSuQmCC";

let installed = false;
export function installBabylonDownloads() {
  if (installed) return;
  installed = true;
  EngineStore.FallbackTexture = NO_PICTURE;
  FileToolsOptions.PreprocessUrl = (url) => downloads.address(url);
  // Models and pictures. A broken line has the status 0.
  FileToolsOptions.DefaultRetryStrategy = (url, { status }, tries) => {
    const passing = status === 0 || isPassing(status),
      wait = (passing && AGAIN_MS[offline() ? Math.min(tries, 1) : tries]) || 0;
    downloads.again(url, wait);
    if (passing && !wait) askForPicture(url);
    return wait || -1;
  };
  WebRequest.CustomRequestModifiers.push((request, url) => {
    // Requests made with `fetch` pass a stand-in here; the page counts those.
    if (!(request instanceof XMLHttpRequest) || !isGameFile(url)) return;
    downloads.begin(url);
    request.addEventListener("progress", ({ loaded }) =>
      downloads.progress(url, loaded),
    );
    request.addEventListener("error", () => downloads.fail(url));
    request.addEventListener("abort", () => downloads.end(url));
    request.addEventListener("load", () => {
      if (request.status >= 400) downloads.fail(url);
      else downloads.again(url, 0);
    });
  });
}
