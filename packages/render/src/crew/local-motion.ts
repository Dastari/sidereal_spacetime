/** Only the controlled crew member. Remote samples have their own interpolation
 * and the vessel/camera have separate smoothing. No position extrapolation. */
interface LocalPose {
  selfCharacterId?: string;
  constructionDeckId?: string;
  seated?: boolean;
  eva?: object | null;
  localX: number;
  localY: number;
}

export function advanceLocalCrew(
  displayed: Pick<LocalPose, "localX" | "localY">,
  previous: LocalPose | undefined,
  next: LocalPose,
  dt: number,
) {
  const dx = next.localX - displayed.localX,
    dy = next.localY - displayed.localY;
  const snap =
    !previous ||
    previous.selfCharacterId !== next.selfCharacterId ||
    previous.constructionDeckId !== next.constructionDeckId ||
    !!previous.seated !== !!next.seated ||
    !!previous.eva !== !!next.eva ||
    dx * dx + dy * dy > 4;
  // At 20 Hz this closes 75% of one on-foot step in one server interval.
  // A floating body needs a little more damping between physics samples.
  if (snap) {
    displayed.localX = next.localX;
    displayed.localY = next.localY;
  } else {
    const fraction = 1 - Math.exp(-dt * (next.eva ? 22 : 28));
    displayed.localX += dx * fraction;
    displayed.localY += dy * fraction;
  }
  return snap;
}
