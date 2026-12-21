import { API, formatDiagnosticsWithColorAndContext } from "typescript/sync";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
const rawOverrides: Record<string, string> = JSON.parse(
  readFileSync(".runtime/airlock-shared-preview.json", "utf8"),
);
const canonical = (name: string) => {
  try {
    return realpathSync(resolve(name));
  } catch {
    return resolve(name);
  }
};
const files = Object.fromEntries(
  Object.entries(rawOverrides).map(([name, text]) => [canonical(name), text]),
);
const configPath = canonical("tsconfig.json");
const api = new API();
try {
  const snapshot = api.createSnapshot({
    openProjects: [configPath],
    fileSystem: { kind: "layer", files },
  });
  const project = snapshot.getConfiguredProject(configPath);
  if (!project) throw new Error(`Failed to open project ${configPath}`);
  const diagnostics = [
    ...project.program.getSyntacticDiagnostics(),
    ...project.program.getBindDiagnostics(),
    ...project.program.getSemanticDiagnostics(),
  ];
  if (diagnostics.length) {
    console.error(formatDiagnosticsWithColorAndContext(diagnostics, api));
    process.exitCode = 1;
  } else {
    console.log(
      "Airlock shared registration typechecks in memory; source remains untouched.",
    );
  }
} finally {
  api.close();
}
