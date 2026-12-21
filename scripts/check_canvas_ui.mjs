/** Enforce the owner’s canvas-only player UI boundary; nonvisual lifecycle code is allowed. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { API, ScriptKind, ScriptTarget } from "typescript/sync";
import {
  isCallExpression,
  isImportDeclaration,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isStringLiteral,
} from "typescript/ast";
export function canvasUiViolations(
  text,
  name = "source.tsx",
  kit = false,
  sharedApi,
) {
  const errors = [];
  const api = sharedApi ?? new API();
  let retained;
  try {
    retained = api.createSourceFile(name, text, {
      languageVersion: ScriptTarget.Latest,
      scriptKind: name.endsWith(".tsx") ? ScriptKind.TSX : ScriptKind.TS,
    });
    const source = retained.sourceFile;
    function visit(node) {
      if (isImportDeclaration(node)) {
        const spec = node.moduleSpecifier.text;
        if (
          /^@sidereal\/ui\/(game|gallery|.*\.css)$/.test(spec) ||
          /^(@mui\/|@radix-ui\/|antd$|react-bootstrap$)/.test(spec) ||
          (kit && /^(react|react-dom)(\/|$)/.test(spec))
        )
          errors.push("Game controls must use the canvas kit: " + spec);
      }
      if (isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(source);
        if (/^[a-z]/.test(tag))
          errors.push("DOM player UI is forbidden: <" + tag + ">");
      }
      if (
        isCallExpression(node) &&
        node.arguments.length > 0 &&
        isStringLiteral(node.arguments[0])
      ) {
        const call = node.expression.getText(source),
          tag = node.arguments[0].text;
        if (
          call === "React.createElement" ||
          call === "createElement" ||
          (/\.createElement$/.test(call) && !["canvas", "div"].includes(tag))
        )
          errors.push("DOM player UI is forbidden: " + tag);
      }
      node.forEachChild(visit);
    }
    visit(source);
    return errors;
  } finally {
    retained?.dispose();
    if (!sharedApi) api.close();
  }
}
export function checkCanvasUi(root = process.cwd()) {
  const errors = [];
  let count = 0;
  const api = new API();
  try {
    function scan(directory, kit) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) scan(path, kit);
        else if (
          /\.(ts|tsx)$/.test(entry.name) &&
          !entry.name.includes(".test.")
        ) {
          count++;
          for (const error of canvasUiViolations(
            readFileSync(path, "utf8"),
            entry.name,
            kit,
            api,
          ))
            errors.push(relative(root, path) + ": " + error);
        } else if (!kit && entry.name.endsWith(".css"))
          errors.push(
            relative(root, path) + ": Game skins belong to the canvas kit.",
          );
      }
    }
    scan(join(root, "apps/client/src"), false);
    scan(join(root, "packages/canvas-ui/src"), true);
    if (errors.length) throw new Error(errors.join("\n"));
    return count;
  } finally {
    api.close();
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`Canvas UI boundary: ${checkCanvasUi()} source files checked.`);
}
