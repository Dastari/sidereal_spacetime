/**
 * The change behind the glass of a hall. From far away a shallow stage set
 * stands behind the panes; near by it is the real hall. The set dissolves over
 * the hall that is already drawn behind it, so nothing jumps. The roof of a
 * hangar goes in the same way, over the bay under it.
 */
export const GLASS_FADE_MS = 700;

/** What is drawn of one hall. */
export interface GlassParts {
  /** The stage set. */
  far?: { visibility: number; setEnabled(shown: boolean): void };
  /** The clear panes and the real hall. */
  near(shown: boolean): void;
}

export function createGlassFade(lengthMs = 0) {
  /** For each hall how much of the stage set is left, and where that goes. */
  const running = new Map<
    string,
    { parts: GlassParts; left: number; to: 0 | 1; at: number }
  >();
  return {
    /** Starts from what is drawn now, also in the middle of a change. */
    show(id: string, parts: GlassParts, near: boolean, nowMs: number) {
      const left = running.get(id)?.left ?? (near ? 1 : 0);
      running.set(id, { parts, left, to: near ? 0 : 1, at: nowMs });
      parts.near(true);
      parts.far?.setEnabled(true);
    },
    /** True while the picture still changes. */
    step(nowMs: number) {
      if (!running.size) return false;
      for (const [id, fade] of running) {
        const { parts, to, at } = fade,
          by = lengthMs > 0 ? Math.max(0, nowMs - at) / lengthMs : 1;
        fade.at = nowMs;
        fade.left = to
          ? Math.min(1, fade.left + by)
          : Math.max(0, fade.left - by);
        const done = fade.left === to;
        // Whole again once it is over: what is not drawn keeps no half state.
        if (parts.far) parts.far.visibility = done ? 1 : fade.left;
        if (!done) continue;
        parts.far?.setEnabled(to === 1);
        parts.near(to === 0);
        running.delete(id);
      }
      return true;
    },
  };
}
