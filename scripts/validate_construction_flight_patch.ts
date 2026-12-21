import { API, formatDiagnosticsWithColorAndContext } from "typescript/sync";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const rawOverrides: Record<string, string> = JSON.parse(
  readFileSync(".runtime/construction-flight-shared-preview.json", "utf8"),
);
const files = Object.fromEntries(
  Object.entries(rawOverrides).map(([name, text]) => [resolve(name), text]),
);
const configPath = resolve("tsconfig.json");
const api = new API();
try {
  const snapshot = api.createSnapshot({
    openProjects: [configPath],
    fileSystem: { kind: "layer", files },
  });
  const project = snapshot.getConfiguredProject(configPath);
  if (!project) throw new Error(`Failed to open project ${configPath}`);
  const errors = [
    ...project.program.getSyntacticDiagnostics(),
    ...project.program.getBindDiagnostics(),
    ...project.program.getSemanticDiagnostics(),
  ];
  if (errors.length) {
    console.error(formatDiagnosticsWithColorAndContext(errors, api));
    process.exitCode = 1;
  } else {
    console.log(
      "Construction flight registration typechecks in memory; shared runtime files untouched.",
    );
  }
} finally {
  api.close();
}
