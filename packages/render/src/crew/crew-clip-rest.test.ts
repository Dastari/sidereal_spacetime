import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  CREW_ANIMS,
  CREW_FIRST_ANIMS_URL,
  CREW_REFIT,
  CREW_STUDY,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import "@babylonjs/loaders/glTF";
import { expect, it } from "vitest";
import { clipRestOf } from "./crew-clip-rest";

const { file } = CREW_STUDY.animation;
const load = (scene: Scene, url: string) =>
  SceneLoader.LoadAssetContainerAsync(
    "",
    new Uint8Array(
      readFileSync(
        new URL("../../../../assets/runtime" + url.slice(7), import.meta.url),
      ),
    ),
    scene,
    undefined,
    ".glb",
  );
const tracks = (group: AnimationGroup) =>
  new Map(
    group.targetedAnimations.map(({ target, animation }) => [
      `${target.name}:${animation.targetProperty}`,
      animation,
    ]),
  );

const FILES = [
  ["the whole file", crewStudyUrl(file)],
  ["the file for the first picture", CREW_FIRST_ANIMS_URL],
];
it.each(FILES)(
  "holds every joint as authored: %s",
  async (_, url) => {
    expect(crewStudyUrl(file)).toContain(CREW_ANIMS.revision);
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const [slim, full] = await Promise.all([
      load(scene, url),
      load(scene, `/assets/crew/${CREW_REFIT.revision}/${file}`),
    ]);
    const rest = clipRestOf(slim);
    const wanted = full.animationGroups.filter(
      ({ name }) =>
        url !== CREW_FIRST_ANIMS_URL || CREW_ANIMS.first.clips.includes(name),
    );
    expect(slim.animationGroups.map((g) => g.name)).toEqual(
      wanted.map((g) => g.name),
    );
    const worst = { position: 0, rotation: 0, scaling: 0 };
    const unheld = new Set<string>();
    wanted.forEach((group, i) => {
      const before = slim.animationGroups[i];
      const left = before.targetedAnimations.length;
      const after = rest.complete(before);
      // Once is enough, for all bodies in the scene.
      const count = after.targetedAnimations.length;
      expect(rest.complete(before).targetedAnimations).toHaveLength(count);
      expect(left).toBeLessThan(count);
      // Every joint is turned, and nothing else.
      expect(
        [...tracks(after).keys()]
          .filter((k) => k.endsWith("Quaternion"))
          .sort(),
      ).toEqual(
        [...tracks(group).keys()]
          .filter((k) => k.endsWith("Quaternion"))
          .sort(),
      );
      expect([after.from, after.to]).toEqual([group.from, group.to]);
      const have = tracks(after);
      for (const [name, was] of tracks(group)) {
        const is = have.get(name);
        expect(is?.framePerSecond ?? was.framePerSecond).toBe(
          was.framePerSecond,
        );
        for (let k = 0; k <= 4; k++) {
          const frame = group.from + ((group.to - group.from) * k) / 4;
          const a = was.evaluate(frame) as Vector3 | Quaternion;
          if (a instanceof Quaternion) {
            const b = is!.evaluate(frame) as Quaternion;
            const near = Math.min(a.subtract(b).length(), a.add(b).length());
            worst.rotation = Math.max(worst.rotation, 2 * near);
          } else if (name.endsWith(":scaling"))
            worst.scaling = Math.max(
              worst.scaling,
              Vector3.Distance(a, Vector3.One()),
            );
          else {
            if (!is) unheld.add(name.split(":")[0]);
            const node = group.targetedAnimations.find(
              (t) => t.animation === was,
            )!.target;
            worst.position = Math.max(
              worst.position,
              Vector3.Distance(
                a,
                is ? (is.evaluate(frame) as Vector3) : node.position,
              ),
            );
          }
        }
      }
    });
    // Metres, radians and shares: nothing anyone can see.
    expect(worst.position).toBeLessThan(2e-5);
    expect(worst.rotation).toBeLessThan(2e-4);
    expect(worst.scaling).toBeLessThan(2e-5);
    // What the clips or the gaze shift is held; the rest never leaves its place.
    for (const name of ["root", "pelvis", "head", "prop.L", "prop.R"])
      expect(unheld).not.toContain(name);
    scene.dispose();
    engine.dispose();
  },
  60000,
);
