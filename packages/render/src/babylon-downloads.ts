/** Sends the files the engine loads by itself through `asset-downloads.ts`. */
import { FileToolsOptions } from "@babylonjs/core/Misc/fileTools";
import { WebRequest } from "@babylonjs/core/Misc/webRequest";
import { downloads, isGameFile } from "./asset-downloads";

let installed = false;
export function installBabylonDownloads() {
  if (installed) return;
  installed = true;
  FileToolsOptions.PreprocessUrl = (url) => downloads.address(url);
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
    });
  });
}
