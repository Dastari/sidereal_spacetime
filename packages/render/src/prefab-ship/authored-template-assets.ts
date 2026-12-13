import {
  AUTHORED_TEMPLATE_KIT_BASE,
  AUTHORED_TEMPLATE_KIT_MANIFEST_SHA256,
  readAuthoredTemplateKit,
} from "@sidereal/content/authored-template-kit";
import {
  WAYFARER_AUTHORED_STUDY_PINS,
  readWayfarerAuthoredStudy,
} from "@sidereal/content/wayfarer-authored-study";
import { assetSha256 } from "../asset-digest";
import { readAuthoredAssetLighting } from "../authored-asset-lighting";

export const PROP_BASE = "/assets/ship-study/wayfarer-authored-r001/";
const LIGHT_URL =
  "/assets/ship-study/wayfarer-object-lighting-r002/descriptor.json";
const LIGHT_PIN =
  "58e7ab323edbadc488dcbc707e40a431249011bebf59ecfe205df1359540a017";
const DESCRIPTOR_PIN =
  "41cf60784e063d72dc63cbb3df22538a490e18f1bb210232b719db7b6d1dda21";

// GLBs are already checked by fetchAndVerifyAuthoredPiece before import.
export async function templateBytes(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw Error(`Authored template asset unavailable: ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function json(url: string, pin: string): Promise<unknown> {
  const bytes = await templateBytes(url);
  if ((await assetSha256(bytes)) !== pin)
    throw Error(`Changed authored template source: ${url}`);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function loadAssets() {
  const [kit, props, lighting] = await Promise.all([
    json(
      AUTHORED_TEMPLATE_KIT_BASE + "manifest.json",
      AUTHORED_TEMPLATE_KIT_MANIFEST_SHA256,
    ).then(readAuthoredTemplateKit),
    Promise.all([
      json(
        PROP_BASE + "manifest.json",
        WAYFARER_AUTHORED_STUDY_PINS.manifestSha256,
      ),
      json(
        PROP_BASE + "layout.json",
        WAYFARER_AUTHORED_STUDY_PINS.layoutSha256,
      ),
      json(PROP_BASE + "descriptor.json", DESCRIPTOR_PIN),
    ]).then(([manifest, layout, descriptor]) =>
      readWayfarerAuthoredStudy(manifest, layout, descriptor),
    ),
    json(LIGHT_URL, LIGHT_PIN).then(readAuthoredAssetLighting),
  ]);
  if (kit.lighting)
    for (const [pin, asset] of readAuthoredAssetLighting(kit.lighting))
      lighting.set(pin, asset);
  return { kit, props, lighting };
}

// These five public documents are fixed for this build. Share even the first
// in-flight read, but never cache a rejected load or a ship's private changes.
let shared: ReturnType<typeof loadAssets> | undefined;
export function templateAssets() {
  return (shared ??= loadAssets().catch((error) => {
    shared = undefined;
    throw error;
  }));
}
