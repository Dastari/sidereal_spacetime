import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { minifySync, type HtmlTagDescriptor, type Plugin } from "vite";
import { uiTheme } from "../packages/ui/src/theme";

/** Match the initial FontFace requests in typography.ts. Extra character
 * ranges (-more) stay on demand. Let the entry scripts take priority. */
export function fontPreloads(
  assets: { originalFileNames: string[]; fileName: string }[],
): HtmlTagDescriptor[] {
  return assets
    .filter(({ originalFileNames }) =>
      originalFileNames.some(
        (name) =>
          name.includes("/canvas-ui/src/fonts/") &&
          name.endsWith(".woff2") &&
          !name.endsWith("-more.woff2"),
      ),
    )
    .map(({ fileName }) => ({
      tag: "link",
      injectTo: "head",
      attrs: {
        rel: "preload",
        as: "font",
        type: "font/woff2",
        crossorigin: true,
        fetchpriority: "low",
        href: "/" + fileName,
      },
    }));
}

const FILE = fileURLToPath(
  new URL("../packages/canvas-ui/src/first-screen.js", import.meta.url),
);
const { colors, fonts, type, control } = uiTheme,
  { background, text, textSecondary, raised, primary } = colors,
  THEME = JSON.stringify({
    colors: { background, text, textSecondary, raised, primary },
    fonts,
    title: type.title,
    body: type.body,
    label: type.label,
    touch: control.touch,
  });
/** The script with the colours and the type of the game, for any browser. */
export const firstScreenCode = () => {
  const { code, errors } = minifySync(
    "first-screen.js",
    readFileSync(FILE, "utf8").replace("= THEME", () => `= ${THEME}`),
    { compress: { target: "es2015" } },
  );
  if (errors.length) throw new Error(errors[0]!.message);
  return code;
};
/**
 * Writes the first screen into the page itself, in front of the program: it
 * speaks when the program does not arrive.
 */
export const firstScreen = (): Plugin => ({
  name: "sidereal-first-screen",
  transformIndexHtml: {
    order: "post",
    handler: (html, { bundle }) => ({
      html: html.replace(
        "</title>",
        () => `</title><script data-first>${firstScreenCode()}</script>`,
      ),
      tags: fontPreloads(
        Object.values(bundle ?? {}).filter((file) => file.type === "asset"),
      ),
    }),
  },
});
