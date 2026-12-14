import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { publicCrewPart } from "./crew-public-assets";
import { CREW_STUDY, crewStudyUrl } from "../packages/content/src/crew-study";

it("resolves every published study fit without accepting non-public or unrecognised paths", async () => {
  const dir = mkdtempSync(join(tmpdir(), "public-crew-"));
  const publicDir = join(dir, "public");
  try {
    for (const part of Object.values(CREW_STUDY.parts))
      for (const { file } of Object.values(part.files)) {
        const url = crewStudyUrl(file);
        const asset = join(publicDir, decodeURIComponent(url));
        mkdirSync(join(asset, ".."), { recursive: true });
        writeFileSync(asset, "");
        expect(await publicCrewPart(publicDir, url + "?v=1"), url).toBe(asset);
      }
    const base = "/assets/crew/study-v2-r002/parts/hair/";
    for (const name of [
      "../../../../secret",
      "%2e%2e%2fsecret.glb",
      "a%2Fb.glb",
      "evil\\nested.glb",
      "a.b%40all.glb.js",
      "x.y%40all%2523full.glb",
      "a.b%40all%23full.glb/../../env",
    ])
      expect(await publicCrewPart(publicDir, base + name)).toBeUndefined();
    const outside = join(dir, "private.glb");
    writeFileSync(outside, "");
    symlinkSync(outside, join(publicDir, base, "a.b@all.glb"));
    expect(
      await publicCrewPart(publicDir, base + "a.b%40all.glb"),
    ).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
