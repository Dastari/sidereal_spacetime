import { createRoot } from "react-dom/client";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "../../apps/dashboard/src/style.css";
import { readVisualManifest } from "@sidereal/render/asset-library";
import Atlas from "../../apps/dashboard/src/atlas/Atlas";

async function start() {
  const revision = document.querySelector<HTMLMetaElement>(
    'meta[name="visual-manifest"]',
  )?.content;
  if (!revision || !/^[0-9a-f]{64}$/.test(revision))
    throw Error("The asset list is missing.");
  const response = await fetch("/" + revision + ".json");
  if (!response.ok) throw Error("Could not load the asset list.");
  const manifest = await readVisualManifest(
    new Uint8Array(await response.arrayBuffer()),
    revision,
    "review",
  );
  const studio = import.meta.env.VITE_STUDIO_ORIGIN;
  createRoot(document.getElementById("root")!).render(
    <Atlas
      manifest={manifest}
      tools={{
        shipyard: studio + "/shipyard/prefabs",
        universe: studio + "/map",
        definitions: studio + "/definitions",
      }}
    />,
  );
}
void start().catch((error) => {
  document.getElementById("root")!.textContent =
    "Atlas could not open. " + error.message;
});
