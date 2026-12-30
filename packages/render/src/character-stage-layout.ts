/**
 * Camera, crop and standing positions of the character screen. Pure maths, shared
 * by the 3D stage and the canvas interface, so both follow one projection.
 *
 * Stage space is right-handed metres on the painted floor: X right, Y up, Z towards
 * the viewer, origin under the camera. The camera looks along -Z with no roll or
 * pitch, because the painting keeps its verticals parallel; the off-centre horizon
 * is a lens shift.
 */
export const HANGAR_PLATE = {
  width: 1672,
  height: 941,
  /**
   * Solved from the painted floor seams. The seams that run away from the viewer
   * meet at (852.5, 475) within 3 px RMS. Square tiles then give the focal length
   * from the rows (vertical field of view 56 degrees). One tile is 0.357 camera
   * heights wide, so an eye 1.12 m up makes the tiles 0.40 m.
   */
  vanishX: 852.5,
  horizonY: 475,
  focal: 886,
  eyeHeight: 1.12,
  tile: 0.4,
} as const;
const P = HANGAR_PLATE;

export type StageRect = { x: number; y: number; w: number; h: number };
export type StagePoint = { x: number; y: number; z: number };
/** Screen = (plate - origin) * scale, in interface units. */
export type PlateView = { scale: number; x: number; y: number };

export function platePoint(p: StagePoint) {
  const depth = -p.z;
  return {
    x: P.vanishX + (P.focal * p.x) / depth,
    y: P.horizonY - (P.focal * (p.y - P.eyeHeight)) / depth,
  };
}
/** The floor point painted at a plate pixel. */
export function floorPoint(px: number, py: number): StagePoint {
  const depth = (P.focal * P.eyeHeight) / Math.max(1, py - P.horizonY);
  return { x: ((px - P.vanishX) * depth) / P.focal, y: 0, z: -depth };
}
export function projectStage(p: StagePoint, view: PlateView) {
  const at = platePoint(p);
  return {
    x: (at.x - view.x) * view.scale,
    y: (at.y - view.y) * view.scale,
    /** Interface units per metre at this depth. */
    unit: (P.focal / -p.z) * view.scale,
  };
}

/**
 * Cover `region` with the painting and place `subject` (plate pixels) in the middle
 * of `free`. Covering wins: the painting never shows an edge inside the region.
 */
export function fitPlate(
  region: StageRect,
  free: StageRect,
  subject: StageRect,
): PlateView {
  const scale = Math.max(
    region.w / P.width,
    region.h / P.height,
    Math.min(free.w / subject.w, free.h / subject.h),
  );
  const place = (
    screen: number,
    size: number,
    freeAt: number,
    freeSize: number,
    subjectAt: number,
    subjectSize: number,
    plate: number,
  ) => {
    const wanted =
      subjectAt + subjectSize / 2 - (freeAt + freeSize / 2) / scale;
    const first = -screen / scale;
    return Math.min(
      Math.max(wanted, first),
      first + Math.max(0, plate - size / scale),
    );
  };
  return {
    scale,
    x: place(region.x, region.w, free.x, free.w, subject.x, subject.w, P.width),
    y: place(
      region.y,
      region.h,
      free.y,
      free.h,
      subject.y,
      subject.h,
      P.height,
    ),
  };
}

/** Column-major WebGL projection for exactly the part of the painting in view. */
export function plateProjection(
  view: PlateView,
  width: number,
  height: number,
  near = 0.2,
  far = 60,
) {
  const left = (view.x - P.vanishX) / P.focal;
  const right = left + width / view.scale / P.focal;
  const top = (P.horizonY - view.y) / P.focal;
  const bottom = top - height / view.scale / P.focal;
  return [
    2 / (right - left),
    0,
    0,
    0,
    0,
    2 / (top - bottom),
    0,
    0,
    (right + left) / (right - left),
    (top + bottom) / (top - bottom),
    -(far + near) / (far - near),
    -1,
    0,
    0,
    (-2 * far * near) / (far - near),
    0,
  ];
}

export const PLATFORM = { radius: 0.68, height: 0.24 } as const;
/** Height used for frames, name plates and selection areas. */
export const CHARACTER_HEIGHT = 1.78;
/** The holographic frame stands in the plane of the centre character. */
export const FRAME = { width: 1.24, bottom: 0.12, top: 2.1 } as const;

const CENTRE = floorPoint(836, 737);
const SIDE = { left: floorPoint(535, 688), right: floorPoint(1131, 688) };
/** The fourth berth has its own column, clear of both adjacent helmets. */
const REAR = floorPoint(1454, 688);

export type StageSpot = {
  /** Character ID, or undefined for an empty platform. */
  id?: string;
  x: number;
  z: number;
  /** 1 in the centre, 0 elsewhere. */
  focus: number;
  yaw: number;
  /** Presence of the platform and its character on the stage. */
  shown: number;
  /** Presence of the character alone, while it changes platforms by fading. */
  body: number;
};
export type StageArrangement = {
  ids: readonly string[];
  selected?: string;
  /** Hide everyone else while a character is edited. */
  solo?: boolean;
  /** Pull side platforms in on narrow screens (1 = full width). */
  spread?: number;
  /** Total platforms to keep on stage, filled or not. */
  platforms?: number;
};

const ease = (t: number) => t * t * (3 - 2 * t);
/** One change of places, from the first frame to the last. */
export const MOVE_MS = 460;
/** Platforms closer than this touch. */
const CLEARANCE = PLATFORM.radius * 2;
/** How far a platform swings out to pass the one it trades places with. */
const SWING = 0.72;
type Moving = StageSpot & {
  key: string;
  place: number;
  from: StageSpot;
  to: StageSpot;
  start: number;
  /** `slide` keeps its platform, `arc` carries it round the other one and `fade`
   * leaves the platforms where they are. */
  move: "slide" | "arc" | "fade";
};

type Path = Pick<Moving, "from" | "to">;
/** Half an ellipse around the middle of the way. Two characters who trade places
 * are always opposite each other on it; whoever comes forward passes in front. */
function arcPoint({ from, to }: Path, t: number) {
  const dx = (to.x - from.x) / 2,
    dz = (to.z - from.z) / 2;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return { x: to.x, z: to.z };
  const along = -Math.cos(Math.PI * t);
  const forward = Math.sign(to.focus - from.focus) || 1;
  const side =
    (forward * (Math.sign(dx) || 1) * SWING * Math.sin(Math.PI * t)) / length;
  return {
    x: from.x + dx + dx * along - dz * side,
    z: from.z + dz + dz * along + dx * side,
  };
}
/** Whether two characters can carry their platforms past each other and everyone else. */
function clearArc(
  a: Path,
  b: Path,
  others: readonly { x: number; z: number }[],
) {
  for (let i = 0; i <= 24; i++) {
    const at = [arcPoint(a, i / 24), arcPoint(b, i / 24)] as const;
    const apart = (p: { x: number; z: number }, q: { x: number; z: number }) =>
      Math.hypot(p.x - q.x, p.z - q.z) >= CLEARANCE;
    if (!apart(...at) || at.some((p) => !others.every((q) => apart(p, q))))
      return false;
  }
  return true;
}

export type StageLayoutCommand =
  | { type: "arrange"; next: StageArrangement }
  | {
      type: "aim";
      size: { w: number; h: number };
      next: PlateView;
      framing: "glide" | "snap" | "hide";
    }
  | { type: "turn"; id: string; delta: number }
  | { type: "resetTurn"; id: string };

export function createStageLayout() {
  let arrangement: StageArrangement = { ids: [] };
  /** Characters by standing place: centre, left, right, rear. */
  let places: (string | undefined)[] = [];
  let spots: Moving[] = [];
  let view: PlateView = { scale: 1, x: 0, y: 0 };
  let viewFrom = view,
    viewTo = view,
    viewStart = -Infinity;
  let hidden = false;
  let viewport: { w: number; h: number } = { w: P.width, h: P.height };
  let now = 0,
    reduced = false,
    placed = false;
  let revision = 0;
  let lastAim:
    | {
        size: { w: number; h: number };
        next: PlateView;
        framing: "glide" | "snap" | "hide";
      }
    | undefined;
  const listeners = new Set<(cmd: StageLayoutCommand) => void>();
  const emit = (cmd: StageLayoutCommand) => {
    for (const listener of listeners) listener(cmd);
  };
  /** An arrangement that arrived during a move. The move finishes first, so every
   * move starts from a standing place; only the newest one waits. */
  let waiting: StageArrangement | undefined;
  const turns = new Map<string, number>();

  const stand = (place: number): StageSpot => {
    const spread = arrangement.spread ?? 1;
    const at = [CENTRE, SIDE.left, SIDE.right, REAR][place] ?? REAR;
    const x = place ? CENTRE.x + (at.x - CENTRE.x) * spread : at.x;
    // Everyone faces the viewer, with the outer characters turned slightly inwards.
    const inwards = place === 1 ? 0.2 : place === 2 ? -0.2 : 0;
    return {
      x,
      z: at.z,
      focus: place ? 0 : 1,
      yaw: Math.atan2(x, -at.z) * -1 + inwards,
      shown: arrangement.solo && place ? 0 : 1,
      body: 1,
    };
  };
  function assign() {
    const { ids, selected, platforms = 0 } = arrangement;
    const kept = places.map((id) => (id && ids.includes(id) ? id : undefined));
    const current = selected && ids.includes(selected) ? selected : undefined;
    const from = current ? kept.indexOf(current) : -1;
    if (current && from !== 0) {
      // The newcomer and the character in the centre trade places.
      if (from > 0) kept[from] = kept[0];
      const displaced = from > 0 ? undefined : kept[0];
      kept[0] = current;
      if (displaced) {
        const gap = kept.findIndex((id, i) => i > 0 && !id);
        if (gap > 0) kept[gap] = displaced;
        else kept.push(displaced);
      }
    }
    for (const id of ids)
      if (!kept.includes(id)) {
        const gap = kept.findIndex((entry, i) => !entry && i > 0);
        if (gap > 0) kept[gap] = id;
        else {
          while (kept.length < 1) kept.push(undefined);
          kept.push(id);
        }
      }
    // Close gaps left by removed characters; the centre may stay empty.
    const rest = kept.slice(1).filter((id) => !!id);
    places = [kept[0], ...rest];
    while (places.length < platforms) places.push(undefined);
    const previous = spots;
    spots = places.map((id, place) => {
      const to = { id, ...stand(place) };
      const key = id ?? "empty-" + place;
      const old = previous.find((spot) => spot.key === key);
      const at = old ?? {
        ...to,
        shown: placed ? 0 : 1,
        body: placed ? 0 : 1,
      };
      const from = {
        id,
        x: at.x,
        z: at.z,
        focus: at.focus,
        yaw: at.yaw,
        shown: at.shown,
        body: at.body,
      };
      const same =
        !!old &&
        old.to.x === to.x &&
        old.to.z === to.z &&
        old.to.shown === to.shown &&
        old.to.focus === to.focus;
      if (same) return old;
      // The first arrangement is simply there.
      const start = placed ? now : -Infinity;
      const move =
        !old || (id && old.place !== place) ? ("fade" as const) : "slide";
      return { ...from, key, place, from, to, start, move };
    });
    const moved = spots.filter(
      (spot) => spot.move === "fade" && spot.start === now,
    );
    const [a, b] = moved;
    if (
      moved.length === 2 &&
      a.from.shown === 1 &&
      b.from.shown === 1 &&
      a.to.shown === 1 &&
      b.to.shown === 1 &&
      a.from.x === b.to.x &&
      a.from.z === b.to.z &&
      b.from.x === a.to.x &&
      b.from.z === a.to.z &&
      clearArc(
        a,
        b,
        spots.filter((spot) => spot !== a && spot !== b).map(({ to }) => to),
      )
    )
      a.move = b.move = "arc";
    placed = true;
    revision++;
  }
  const arriving = () =>
    !reduced && spots.some((spot) => now - spot.start < MOVE_MS);
  function advance() {
    if (waiting && !arriving()) {
      arrangement = waiting;
      waiting = undefined;
      // Settle the finished move, then start the next one from there.
      pose();
      assign();
    }
    pose();
    const t = reduced
      ? 1
      : ease(Math.max(0, Math.min(1, (now - viewStart) / 560)));
    const next = {
      // Zoom in proportion, so a close-up neither rushes nor stalls.
      scale: viewFrom.scale * Math.pow(viewTo.scale / viewFrom.scale, t),
      x: viewFrom.x + (viewTo.x - viewFrom.x) * t,
      y: viewFrom.y + (viewTo.y - viewFrom.y) * t,
    };
    // The stage sets its camera once per revision, so every step of a glide is one.
    if (next.scale !== view.scale || next.x !== view.x || next.y !== view.y)
      revision++;
    view = next;
  }
  function pose() {
    for (const spot of spots) {
      const raw = reduced ? 1 : Math.min(1, (now - spot.start) / MOVE_MS);
      const t = ease(Math.max(0, raw));
      const { from, to } = spot;
      const mix = (a: number, b: number) => a + (b - a) * t;
      // A fading character changes platforms while nobody can see it.
      const jump = spot.move === "fade" ? (t < 0.5 ? 0 : 1) : t;
      const at =
        spot.move === "arc"
          ? arcPoint(spot, t)
          : {
              x: from.x + (to.x - from.x) * jump,
              z: from.z + (to.z - from.z) * jump,
            };
      spot.x = at.x;
      spot.z = at.z;
      spot.focus = mix(from.focus, to.focus);
      spot.yaw = from.yaw + (to.yaw - from.yaw) * jump;
      spot.shown = mix(from.shown, to.shown);
      spot.body =
        spot.move === "fade"
          ? t < 0.5
            ? from.body * (1 - 2 * t)
            : to.body * (2 * t - 1)
          : mix(from.body, to.body);
    }
  }
  const moving = () => arriving() || (!reduced && now - viewStart < 560);

  return {
    get view() {
      return view;
    },
    get viewport() {
      return viewport;
    },
    get spots(): readonly StageSpot[] {
      return hidden ? [] : spots;
    },
    get revision() {
      return revision;
    },
    get moving() {
      return moving();
    },
    arrange(next: StageArrangement) {
      const key = JSON.stringify(next);
      if (key === JSON.stringify(waiting ?? arrangement) && placed) return;
      const copy = { ...next, ids: [...next.ids] };
      emit({ type: "arrange", next: copy });
      if (arriving()) {
        waiting = copy;
        revision++;
        return;
      }
      waiting = undefined;
      arrangement = copy;
      assign();
      advance();
    },
    /** A new panel may cover the previous camera position. Snap to its
     * preview or hide the stage without unloading the crew. */
    aim(
      size: { w: number; h: number },
      next: PlateView,
      framing: "glide" | "snap" | "hide" = "glide",
    ) {
      const resized = size.w !== viewport.w || size.h !== viewport.h;
      const visibilityChanged = hidden !== (framing === "hide");
      hidden = framing === "hide";
      viewport = { w: size.w, h: size.h };
      if (
        next.scale === viewTo.scale &&
        next.x === viewTo.x &&
        next.y === viewTo.y &&
        !visibilityChanged &&
        !resized
      )
        return;
      lastAim = { size: { ...size }, next: { ...next }, framing };
      emit({ type: "aim", ...lastAim });
      viewFrom =
        resized ||
        visibilityChanged ||
        framing !== "glide" ||
        viewStart === -Infinity
          ? next
          : view;
      viewTo = next;
      viewStart = viewFrom === next ? now - 1e6 : now;
      revision++;
      advance();
    },
    /** Advance to a time. Calling again with the same time changes nothing. */
    step(timeMs: number, reducedMotion = false) {
      now = timeMs;
      reduced = reducedMotion;
      advance();
      return moving();
    },
    /** Where the selected character stands. */
    centre: CENTRE,
    turnOf: (id: string) => turns.get(id) ?? 0,
    turn(id: string, delta: number) {
      if (!Number.isFinite(delta) || !delta) return;
      turns.set(id, ((turns.get(id) ?? 0) + delta) % (Math.PI * 2));
      emit({ type: "turn", id, delta });
      revision++;
    },
    resetTurn(id: string) {
      if (turns.delete(id)) {
        emit({ type: "resetTurn", id });
        revision++;
      }
    },
    /** Mirror every layout mutation (for an OffscreenCanvas stage worker). */
    onCommand(listener: (cmd: StageLayoutCommand) => void) {
      if (placed)
        listener({
          type: "arrange",
          next: {
            ...(waiting ?? arrangement),
            ids: [...(waiting ?? arrangement).ids],
          },
        });
      if (lastAim) listener({ type: "aim", ...lastAim });
      for (const [id, delta] of turns) listener({ type: "turn", id, delta });
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    project: (p: StagePoint) => projectStage(p, view),
    /** Screen area of the character on a platform, for selection and dragging. */
    characterRect(spot: Pick<StageSpot, "x" | "z">): StageRect {
      const foot = projectStage(
        { x: spot.x, y: PLATFORM.height, z: spot.z },
        view,
      );
      const w = foot.unit * 0.86,
        h = foot.unit * CHARACTER_HEIGHT;
      return { x: foot.x - w / 2, y: foot.y - h, w, h };
    },
    /** Screen area of the plate on the platform's front face. */
    plateRect(spot: Pick<StageSpot, "x" | "z">): StageRect {
      const front = projectStage(
        {
          x: spot.x,
          y: PLATFORM.height / 2 - 0.01,
          z: spot.z + PLATFORM.radius * Math.cos(Math.PI / 8),
        },
        view,
      );
      const w = front.unit * 0.66,
        h = front.unit * 0.2;
      return { x: front.x - w / 2, y: front.y - h / 2, w, h };
    },
    frameRect(): StageRect {
      const at = projectStage(
        { x: CENTRE.x, y: FRAME.bottom, z: CENTRE.z },
        view,
      );
      const h = at.unit * (FRAME.top - FRAME.bottom),
        w = at.unit * FRAME.width;
      return { x: at.x - w / 2, y: at.y - h, w, h };
    },
  };
}
export type StageLayout = ReturnType<typeof createStageLayout>;

/** Plate areas the interface keeps clear of its panels. */
export const STAGE_SUBJECTS = {
  /** All four characters and their platforms. */
  crew: { x: 400, y: 246, w: 872, h: 560 },
  /** The centre character with its frame and platform. */
  one: { x: 690, y: 246, w: 292, h: 560 },
  /** Head and shoulders for face and hair editing. */
  head: { x: 736, y: 268, w: 200, h: 190 },
} as const satisfies Record<string, StageRect>;

/** How long the stage waits between two pictures while the game loads, by the
 * time between two turns of the page. A quick computer never waits. */
export const stagePauseMs = (turnMs: number) =>
  turnMs < 40 ? 0 : Math.min(400, turnMs * 4);
