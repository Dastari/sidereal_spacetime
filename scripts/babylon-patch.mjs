/**
 * Puts the patch in patches/ on the installed Babylon.js: speed fixes that upstream has merged and
 * not yet published. Runs after `npm ci` and before a build; a second run changes nothing.
 *
 *   node scripts/babylon-patch.mjs            apply
 *   node scripts/babylon-patch.mjs --undo     back to the published package
 *   node scripts/babylon-patch.mjs --check    only say whether it is applied
 *
 * The patch is plain `git diff --full-index`: each `index old..new` line names the exact content
 * before and after, and a file that is neither stops the run. Nothing is loaded from a network.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The name git gives a file with this content. */
const blob = (text) => {
  const bytes = Buffer.from(text);
  return createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
};

export function readPatch(text) {
  return text
    .split(/^diff --git .*\n/m)
    .slice(1)
    .map((part) => {
      const [, from, to] = /^index ([0-9a-f]{40})\.\.([0-9a-f]{40})/m.exec(
        part,
      );
      const [, path] = /^\+\+\+ b\/(.+)$/m.exec(part);
      const hunks = [
        ...part.matchAll(
          /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@.*\n((?:[ +\-\\].*\n?)*)/gm,
        ),
      ].map(([, before, after, body]) => ({
        before: +before,
        after: +after,
        lines: body.replace(/\n$/, "").split("\n"),
      }));
      return { path, from, to, hunks };
    });
}

/** Line numbers are exact because the content before is known; no guessing where a hunk belongs. */
export function patched(text, { hunks }, undo = false) {
  const lines = text.split("\n"),
    out = [];
  let at = 0;
  for (const hunk of hunks) {
    const start = (undo ? hunk.after : hunk.before) - 1;
    while (at < start) out.push(lines[at++]);
    for (const line of hunk.lines) {
      const sign = line[0],
        kept = line.slice(1);
      if (sign === "\\") continue;
      if (sign === " ") out.push(kept);
      if (sign === (undo ? "-" : "+")) out.push(kept);
      else at++;
    }
  }
  return [...out, ...lines.slice(at)].join("\n");
}

export function applyPatch(root, patch, mode = "apply") {
  const undo = mode === "undo",
    work = [];
  let waiting = 0;
  for (const file of readPatch(patch)) {
    const path = join(root, file.path),
      text = readFileSync(path, "utf8"),
      found = blob(text);
    const [have, want] = undo ? [file.to, file.from] : [file.from, file.to];
    if (found === want) continue;
    if (found !== have)
      throw Error(
        `${file.path} is neither the published file nor the patched one. Run npm ci; after a Babylon update remove the patch.`,
      );
    waiting++;
    const next = patched(text, file, undo);
    if (blob(next) !== want)
      throw Error(`${file.path}: the patch gave another file`);
    work.push([path, next]);
  }
  // Every file is checked before the first one changes; two runs at once write the same content.
  if (mode !== "check")
    for (const [path, next] of work) {
      const temp = `${path}.${process.pid}`;
      writeFileSync(temp, next);
      renameSync(temp, path);
    }
  return waiting;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    mode = process.argv.includes("--undo")
      ? "undo"
      : process.argv.includes("--check")
        ? "check"
        : "apply";
  // scripts/babylon-compare.mjs has put another Babylon in place on purpose.
  if (process.env.SIDEREAL_BABYLON_CANDIDATE) process.exit(0);
  for (const name of readdirSync(join(root, "patches"))) {
    const version = /^@babylonjs\+core\+(.+)\.patch$/.exec(name)?.[1],
      pin = join(root, "node_modules/@babylonjs/core/package.json");
    if (!version || !existsSync(pin)) continue;
    const installed = JSON.parse(readFileSync(pin, "utf8")).version;
    if (installed !== version)
      throw Error(
        `patches/${name} is for ${version}, installed is ${installed}: remove the patch once the release contains its commits.`,
      );
    const changed = applyPatch(
      root,
      readFileSync(join(root, "patches", name), "utf8"),
      mode,
    );
    if (changed)
      console.log(
        `${name}: ${changed} files ${{ apply: "patched", undo: "restored", check: "not patched" }[mode]}`,
      );
    if (mode === "check" && changed) process.exitCode = 1;
  }
}
