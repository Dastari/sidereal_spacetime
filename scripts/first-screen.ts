import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { minifySync, type Plugin } from "vite";
import { uiTheme } from "../packages/ui/src/theme";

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
    handler: (html) =>
      html.replace(
        "</title>",
        () => `</title><script data-first>${firstScreenCode()}</script>`,
      ),
  },
});
