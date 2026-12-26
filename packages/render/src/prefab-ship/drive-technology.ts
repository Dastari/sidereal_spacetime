import type { PrefabMount } from "@sidereal/content/ship-prefab";
import {
  OPEN_TECHNOLOGY,
  technologyOf,
  type Technology,
} from "@sidereal/content/technology";

export type PlumeShell = {
  core?: boolean;
  /** The first two coordinates are axial distance and radius, the third is density. */
  rings: [number, number, number][];
  /** Phase of a travelling ring in turns. All its vertices move as one unit. */
  phase?: number;
};

type Stage = Exclude<Technology, 1>;
export interface DriveProfile {
  key: string;
  stage: Stage;
  cold: boolean;
  length: number;
  width: number;
  ripple: number;
}

/** One profile per fitted bank, independent of actuator count. No hidden technology
 * is presented as an upgrade, even for an out-of-date ship document. */
export function driveProfiles(
  mounts: readonly Pick<PrefabMount, "id" | "component">[],
  open: Technology = OPEN_TECHNOLOGY,
) {
  const profiles = new Map<string, DriveProfile>();
  if (open === 1) return profiles;
  for (const { id, component } of mounts) {
    if (!/^(ion-drive|thrust-block|resonance-drive|rcs)\./.test(component))
      continue;
    const stage = technologyOf(component);
    if (stage === 1 || stage > open) continue;
    const cold = component.startsWith("rcs.");
    profiles.set("mount-" + id, {
      key: (cold ? "cold" : "hot") + stage,
      stage,
      cold,
      // Allow for successively smaller nozzle radii. The jet gets longer even
      // at the narrow outer outlets of a multi-engine bank.
      length: [1, 1, 1.28, 1.63, 2.06, 2.59][stage]!,
      width: [1, 1, 0.89, 0.83, 0.712, 0.645][stage]!,
      ripple: [0, 0.08, 0.041, 0.027, 0.016, 0.008][stage]!,
    });
  }
  return profiles;
}

/** Additional geometry uses the existing exhaust material, heat and dark-running controls. */
export function driveShells(stage: Stage): PlumeShell[] {
  const shells: PlumeShell[] = [
    {
      rings: [
        [0, 1.39, 0.16],
        [0.115, 0.946, 0.11],
        [0.55, 0.288, 0],
      ],
    },
    {
      rings: [
        [0, 1, 0.72],
        [0.18, 0.84, 0.36],
        [0.65, 0.413, 0.16],
        [1, 0.021, 0],
      ],
    },
  ];
  if (stage === 2) {
    shells.push({
      core: true,
      rings: [
        [0, 0.662, 0.96],
        [0.156, 0.5, 0.742],
        [0.364, 0.374, 0.506],
        [0.9, 0.02, 0],
      ],
    });
  } else if (stage === 3) {
    const rings: PlumeShell["rings"] = [[0, 0.667, 1]];
    for (let i = 0; i < 4; i++)
      rings.push(
        [0.082 + 0.219 * i, 0.141, 0.91],
        [0.181 + 0.219 * i, 0.553 - 0.085 * i, 0.62 - 0.055 * i],
      );
    rings.push([1, 0.021, 0]);
    shells.push({ core: true, rings });
  } else {
    shells.push({
      core: true,
      rings: [
        [0, 0.706, 1],
        [0.121, 0.336, 0.929],
        [0.486, stage === 5 ? 0.151 : 0.211, 0.827],
        [0.839, 0.06, 0.49],
        [1, 0.014, 0],
      ],
    });
    if (stage === 5)
      for (let i = 0; i < 4; i++) {
        const mid = 0.1 + i * 0.24;
        shells.push({
          phase: i * 0.25,
          rings: [
            [mid - 0.012, 0.521, 0],
            [mid, 0.64, 0.874],
            [mid + 0.012, 0.484, 0],
          ],
        });
      }
  }
  return shells;
}
