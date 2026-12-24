import path from "node:path";
import babelParser from "@babel/eslint-parser";

function owner(filename) {
  const relative = path.relative(process.cwd(), filename).split(path.sep);
  return ["apps", "packages"].includes(relative[0]) && relative.length > 2
    ? relative.slice(0, 2).join("/")
    : null;
}

function parserOptions(jsx) {
  return {
    requireConfigFile: false,
    babelOptions: {
      babelrc: false,
      configFile: false,
      parserOpts: {
        plugins: jsx ? ["typescript", "jsx"] : ["typescript"],
      },
    },
  };
}

const siderealPlugin = {
  rules: {
    "no-relative-cross-package": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          boundary: "Use a declared package export instead of '{{specifier}}'.",
        },
      },
      create(context) {
        const sourceOwner = owner(context.filename);
        function check(node) {
          const specifier = node?.value;
          if (typeof specifier !== "string" || !specifier.startsWith("."))
            return;
          const targetOwner = owner(
            path.resolve(path.dirname(context.filename), specifier),
          );
          if (sourceOwner && targetOwner && sourceOwner !== targetOwner) {
            context.report({
              node,
              messageId: "boundary",
              data: { specifier },
            });
          }
        }
        return {
          ImportDeclaration: (node) => check(node.source),
          ExportNamedDeclaration: (node) => check(node.source),
          ExportAllDeclaration: (node) => check(node.source),
          ImportExpression: (node) => check(node.source),
          TSImportType: (node) =>
            check(node.source ?? node.argument?.literal ?? node.argument),
          CallExpression: (node) => {
            if (node.callee.name === "require") check(node.arguments[0]);
          },
        };
      },
    },
  },
};

export default [
  { ignores: ["**/dist/**", "**/public/**", "packages/net/src/generated/**"] },
  {
    files: ["apps/**/*.ts", "packages/**/*.ts"],
    languageOptions: {
      parser: babelParser,
      parserOptions: parserOptions(false),
    },
    plugins: { sidereal: siderealPlugin },
    rules: { "sidereal/no-relative-cross-package": "error" },
  },
  {
    files: ["apps/**/*.tsx", "packages/**/*.tsx"],
    languageOptions: {
      parser: babelParser,
      parserOptions: parserOptions(true),
    },
    plugins: { sidereal: siderealPlugin },
    rules: { "sidereal/no-relative-cross-package": "error" },
  },
  {
    // #944: the game shows every name in capitals, whatever the data says.
    files: ["packages/canvas-ui/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            'CallExpression[callee.name=/^(drawText|clampLines|drawTruncatedText)$/]:matches([arguments.1.property.name=/^(n|\\w*N)ame$/], [arguments.3.property.name=/^(n|\\w*N)ame$/]):not(:has(Property[key.name="name"]))',
          message:
            "Draw a name with `name: true`, or pass it through nameText().",
        },
      ],
    },
  },
];
