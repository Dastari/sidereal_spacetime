/**
 * In a dedicated, idle checkout after npm ci:
 *   node scripts/babylon-compare.mjs preview npm run prefab:harness -- --force
 *   node scripts/babylon-compare.mjs <full Babylon commit> npx vitest run packages/render/src
 *   node scripts/babylon-compare.mjs <commit> --pair node scripts/prefab-render-harness/babylon-sample.mjs "scene=A&backend=webgl&quality=high"
 * Without a command, only resolve, build and fingerprint the two tarballs.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  existsSync,
} from "node:fs";
import { resolve, join } from "node:path";

const [ref, ...rest] = process.argv.slice(2);
const paired = rest[0] === "--pair";
if (paired) rest.shift();
const [command, ...args] = rest;
if (paired && !command) throw Error("--pair requires a command");
const source = /^[0-9a-f]{40}$/.test(ref);
if (!source && !/^(latest|preview|\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?)$/.test(ref))
  throw Error("Supply latest, preview, a version or a full Babylon.js commit");
const installed = resolve("node_modules/@babylonjs");
const baseline = JSON.parse(
  readFileSync(join(installed, "core/package.json")),
).version;
const names = ["core", "loaders"];
const run = (cwd, cmd, ...args) =>
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
const read = (cmd, ...args) =>
  execFileSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
const version = source
  ? ref
  : read("npm", "view", "@babylonjs/core@" + ref, "version");
console.log({ baseline, candidate: version });
if (!source) {
  const [stable] = version.split("-");
  const order = stable.localeCompare(baseline, "en", { numeric: true });
  if (order <= 0)
    throw Error("The candidate is not newer than the installed release");
}
const cache = resolve(".runtime/babylon", version);
mkdirSync(cache, { recursive: true });
const tarballs = names.map((name) => join(cache, name + ".tgz"));
if (!tarballs.every((path) => existsSync(path))) {
  const temp = mkdtempSync(join(cache, "build-"));
  try {
    if (source) {
      const archive = join(temp, "source.tar.gz");
      run(
        temp,
        "curl",
        "--fail",
        "--location",
        "--retry",
        "2",
        "--output",
        archive,
        "https://codeload.github.com/BabylonJS/Babylon.js/tar.gz/" + ref,
      );
      run(temp, "tar", "-xzf", archive, "--strip-components=1");
      run(
        temp,
        "npm",
        "ci",
        "--ignore-scripts",
        "--no-fund",
        "--no-audit",
        "--legacy-peer-deps",
        "--workspace=@dev/build-tools",
        "--workspace=@babylonjs/core",
        "--workspace=@babylonjs/loaders",
        "--include-workspace-root",
      );
      run(temp, "npm", "run", "build", "-w", "@dev/build-tools");
      run(temp, "npm", "rebuild", "@dev/build-tools");
      run(temp, "npm", "run", "build:assets");
      // Public loaders resolve core/* through the development declarations.
      run(temp, "npm", "run", "compile:source", "-w", "@dev/core");
      for (const name of names)
        run(temp, "npm", "run", "build", "-w", "@babylonjs/" + name);
    }
    for (const [i, name] of names.entries()) {
      const pkg = source
        ? join(temp, "packages/public/@babylonjs", name)
        : "@babylonjs/" + name + "@" + version;
      const packed = JSON.parse(
        read(
          "npm",
          "pack",
          "--pack-destination",
          temp,
          "--json",
          "--ignore-scripts",
          pkg,
        ),
      );
      renameSync(join(temp, packed[0].filename), tarballs[i]);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
for (const path of tarballs)
  console.log(
    createHash("sha256").update(readFileSync(path)).digest("hex"),
    path,
  );
if (command) {
  if (paired) run(process.cwd(), command, ...args);
  process.env.SIDEREAL_BABYLON_CANDIDATE = version;
  // A terminal interrupt must also run the restore block after the child exits.
  process.on("SIGINT", () => {
    process.exitCode = 130;
  });
  process.on("SIGTERM", () => {
    process.exitCode = 143;
  });
  // Keep both packages in the usual location. Babylon types and instanceof checks
  // must resolve to one engine across workspaces, and source builds may still
  // carry exactly the previous release's package version.
  const temp = mkdtempSync(resolve("node_modules/.babylon-"));
  const previous = join(temp, "original"),
    next = join(temp, "candidate");
  try {
    for (const [i, name] of names.entries()) {
      const dir = join(next, name);
      mkdirSync(dir, { recursive: true });
      run(dir, "tar", "-xzf", tarballs[i], "--strip-components=1");
      if (
        JSON.parse(readFileSync(join(dir, "package.json"))).name !==
        "@babylonjs/" + name
      )
        throw Error("Wrong package");
    }
    renameSync(installed, previous);
    try {
      renameSync(next, installed);
      run(process.cwd(), command, ...args);
    } finally {
      if (existsSync(installed)) renameSync(installed, next);
      renameSync(previous, installed);
    }
  } finally {
    if (!existsSync(previous)) rmSync(temp, { recursive: true, force: true });
  }
}
