import {
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  FURNISHING_DEFAULT,
  furnishingMountKind,
  readFurnishingOverrides,
  type FurnishingOverride,
} from "@sidereal/content/wayfarer-furnishings";
import { WAYFARER_GAMEPLAY_OBJECTS } from "@sidereal/content/wayfarer-authored-gameplay";
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import {
  crateDragPlanner,
  planFurnishingEdit,
} from "@sidereal/sim/ship-furnishings";
import {
  dragSamples,
  crateTurn,
  crateDropPreview,
  floorPreviewIssue,
  furnishingPlanePoint,
  wallDragPose,
  type FurnishingRay,
} from "./furnishing-drag";
import {
  furnishingRequest,
  type FurnishingRequest,
} from "./furnishing-command";
import type { ObjectPlacementState } from "@sidereal/canvas-ui";
export interface FurnishingPlacementView {
  previewFurnishing(
    id: string,
    pose: FurnishingOverride,
    valid?: boolean,
  ): boolean;
  clearFurnishingPreview(): void;
  pickFurnishingPreview(x: number, y: number): boolean;
  furnishingRay(x: number, y: number): FurnishingRay | undefined;
}
interface Props {
  actor?: { localX: number; localY: number };
  onRejected: (message: string) => void;
  instance: {
    id: string;
    documentJson: string;
    furnishingsJson?: string;
    furnishingRevision?: bigint;
  };
  placementId: string;
  drag?: { press: PointerEvent; current: PointerEvent };
  canvas: HTMLCanvasElement | null;
  renderer: FurnishingPlacementView | undefined;
  submit: (request: FurnishingRequest) => Promise<unknown>;
  close: () => void;
  cancelRef: RefObject<(() => void) | undefined>;
  actionRef: RefObject<((action: string) => void) | undefined>;
  onState: (state: ObjectPlacementState) => void;
}
/** Pointer samples are transient presentation; only an intentional drop sends a revisioned intent. */
export function FurnishingPlacement({
  instance,
  placementId,
  drag: initialDrag,
  actor,
  onRejected,
  canvas,
  renderer,
  submit,
  close,
  cancelRef,
  actionRef,
  onState,
}: Props) {
  const id = placementId.slice("prefab:socket:".length);

  const wall = furnishingMountKind(id) === "wall";
  const overrides = useMemo(
    () => readFurnishingOverrides(instance.furnishingsJson),
    [instance.furnishingsJson],
  );
  const accepted = overrides[id] ?? FURNISHING_DEFAULT;
  const binding = useMemo(() => {
    const p = JSON.parse(instance.documentJson).prefab;
    return {
      doc: readShipPrefab(p.document),
      catalog: prefabComponentCatalogFor(p.catalog),
    };
  }, [instance.documentJson]);
  const source = useMemo(
    () =>
      WAYFARER_GAMEPLAY_OBJECTS.find((o) => o.object === id) ??
      prefabShipObjects(binding.doc, binding.catalog).find(
        (o) => o.kind === "furniture" && o.sourceId === id,
      )!,
    [binding, id],
  );
  const crate = !("object" in source) || id.startsWith("Cargo_crate_");
  const planCrate = useMemo(
    () =>
      crate
        ? crateDragPlanner(binding.doc, binding.catalog, overrides)
        : undefined,
    [crate, binding, overrides],
  );
  const frame = useMemo(
    () => prefabWalkFrame(binding.doc, binding.catalog, overrides),
    [binding, overrides],
  );
  const dropIssue = useMemo(
    () =>
      crate
        ? crateDropPreview(binding.doc, binding.catalog, overrides, frame, id)
        : undefined,
    [binding, crate, overrides, frame, id],
  );
  const [pose, setPose] = useState<FurnishingOverride>(() => ({ ...accepted }));
  const [pending, setPending] = useState(false),
    [issue, setIssue] = useState(""),
    [error, setError] = useState("");
  const current = useRef({ pose, pending, issue, error });
  if (!initialDrag) current.current = { pose, pending, issue, error };
  const latest = useRef({
    canvas,
    instance,
    placementId,
    id,
    source,
    wall,
    overrides,
    accepted,
    binding,
    planCrate,
    dropIssue,
    actor,
    frame,
    renderer,
    submit,
    close,
  });
  latest.current = {
    canvas,
    instance,
    placementId,
    id,
    source,
    wall,
    overrides,
    accepted,
    binding,
    planCrate,
    dropIssue,
    actor,
    frame,
    renderer,
    submit,
    close,
  };
  const direct = useRef(initialDrag);
  const previous = useRef<FurnishingRequest | undefined>(undefined);
  const draftBase = useRef(instance);
  const mounted = useRef(true);
  const sessionGeneration = useRef(0);
  useEffect(() => {
    mounted.current = true;
    sessionGeneration.current++;
    return () => {
      mounted.current = false;
      sessionGeneration.current++;
    };
  }, [placementId, instance.id]);
  const grab = useRef<
    | {
        pointer: number;
        offset: [number, number];
        moved: boolean;
        start: [number, number];
      }
    | undefined
  >(undefined);
  const release = () => {
    const pointer = grab.current?.pointer;
    grab.current = undefined;
    const element = latest.current.canvas;
    if (pointer !== undefined && element?.hasPointerCapture(pointer))
      element.releasePointerCapture(pointer);
  };
  const preview = (next: FurnishingOverride, message = "") => {
    current.current.pose = next;
    current.current.issue = message;
    if (!initialDrag) {
      setPose(next);
      setIssue(message);
    }
    latest.current.renderer?.previewFurnishing(
      latest.current.id,
      next,
      !message,
    );
  };
  const apply = async (retry = false) => {
    if (
      current.current.pending ||
      (!retry && (current.current.issue || current.current.error))
    )
      return;
    const request =
      retry && previous.current
        ? previous.current
        : furnishingRequest(
            draftBase.current,
            latest.current.placementId,
            "move",
            current.current.pose,
          );
    const generation = sessionGeneration.current;
    previous.current = request;
    current.current.pending = true;
    setPending(true);
    setError("");
    try {
      await latest.current.submit(request);
      if (mounted.current && sessionGeneration.current === generation) {
        latest.current.close();
      }
    } catch (e) {
      if (mounted.current && sessionGeneration.current === generation) {
        const message = String(e);
        if (initialDrag) {
          latest.current.close();
          onRejected(message);
          return;
        }
        current.current.error = message;
        setError(message);
      }
    } finally {
      if (mounted.current && sessionGeneration.current === generation) {
        current.current.pending = false;
        setPending(false);
      }
    }
  };
  const reset = () => {
    release();
    if (latest.current.accepted.deleted) {
      latest.current.close();
      return;
    }
    previous.current = undefined;
    draftBase.current = latest.current.instance;
    current.current.error = "";
    setError("");
    preview({ ...latest.current.accepted });
  };
  // Only validate new snapped poses. Keep transient drag samples off the
  // app state path and reuse the accepted collision frame until drop.
  const previewCrate = (next: FurnishingOverride) => {
    const state = latest.current;
    preview(next, state.dropIssue!(next, state.actor));
  };
  const rotate = (direction: number) => {
    const old = current.current.pose;
    const yaw = Math.atan2(
      Math.sin(old.yaw + (direction * Math.PI) / (crate ? 2 : 12)),
      Math.cos(old.yaw + (direction * Math.PI) / (crate ? 2 : 12)),
    );
    let next = { ...old, yaw };
    if (crate) {
      const state = latest.current;
      try {
        next = state.planCrate!({
          sourceObjectId: id,
          action: "move",
          dx: old.dx,
          dy: old.dy,
          yaw,
          snap: old.snap,
        })[id];
      } catch {
        preview(next, "Leave room to rotate this crate.");
        return;
      }
    }
    if (crate) return previewCrate(next);
    preview(
      next,
      !("object" in latest.current.source)
        ? ""
        : floorPreviewIssue(
            latest.current.source,
            next,
            latest.current.frame,
            latest.current.binding.doc,
          ),
    );
  };
  useEffect(() => {
    const cancel = () => {
      if (!current.current.pending) latest.current.close();
    };
    cancelRef.current = cancel;
    return () => {
      if (cancelRef.current === cancel) cancelRef.current = undefined;
    };
  }, [cancelRef]);
  useLayoutEffect(() => {
    if (!canvas) return;
    const activeInstance = latest.current.instance;
    const activeOverrides = latest.current.overrides;
    const activeAccepted = latest.current.accepted;
    if (!current.current.pending && !previous.current) {
      if (activeOverrides[id]?.deleted) {
        latest.current.close();
        return;
      }
      if (
        draftBase.current.furnishingRevision !==
        activeInstance.furnishingRevision
      ) {
        release();
        if (initialDrag) return latest.current.close();
        draftBase.current = activeInstance;
        current.current.pose = { ...activeAccepted };
        current.current.issue = "";
        setPose({ ...activeAccepted });
        setIssue("");
      }
    }
    const view = renderer;
    if (!view) return;
    if (
      !view.previewFurnishing(id, current.current.pose, !current.current.issue)
    ) {
      current.current.issue =
        "This object is no longer available. Cancel and select its current placement.";
      setIssue(current.current.issue);
      return;
    }
    const down = (e: PointerEvent) => {
      if (
        e.button !== 0 ||
        current.current.pending ||
        current.current.error ||
        (e !== initialDrag?.press &&
          !view.pickFurnishingPreview(e.clientX, e.clientY))
      )
        return;
      const activeSource = latest.current.source;
      const point = furnishingPlanePoint(
        view.furnishingRay(e.clientX, e.clientY),
        (activeSource.min[2] + activeSource.max[2]) / 2 +
          (latest.current.accepted.lift ?? 0),
      );
      if (!point) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      canvas.focus({ preventScroll: true });
      const p = current.current.pose;
      grab.current = {
        pointer: e.pointerId,
        offset: [
          point[0] - (activeSource.min[0] + activeSource.max[0]) / 2 - p.dx,
          point[1] - (activeSource.min[1] + activeSource.max[1]) / 2 - p.dy,
        ],
        moved: false,
        start: [e.clientX, e.clientY],
      };
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const drag = grab.current;
      if (!drag || drag.pointer !== e.pointerId) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (
        Math.hypot(e.clientX - drag.start[0], e.clientY - drag.start[1]) < 3 &&
        !drag.moved
      )
        return;
      drag.moved = true;
      samples.move(e.clientX, e.clientY);
    };
    const samples = dragSamples((x, y) => {
      const drag = grab.current;
      if (!drag) return;
      const ray = view.furnishingRay(x, y),
        old = current.current.pose;
      const activeSource = latest.current.source;
      const activeBinding = latest.current.binding;
      const activeFrame = latest.current.frame;
      let next: FurnishingOverride | undefined;
      if (wall) next = wallDragPose(activeBinding.doc, id, ray, old.snap);
      else {
        const point = furnishingPlanePoint(
          ray,
          (activeSource.min[2] + activeSource.max[2]) / 2 +
            (latest.current.accepted.lift ?? 0),
        );
        if (point) {
          try {
            const edit = {
              sourceObjectId: id,
              action: "move",
              dx:
                point[0] -
                drag.offset[0] -
                (activeSource.min[0] + activeSource.max[0]) / 2,
              dy:
                point[1] -
                drag.offset[1] -
                (activeSource.min[1] + activeSource.max[1]) / 2,
              yaw: old.yaw,
              snap: old.snap,
            };
            if (crate) {
              next = latest.current.planCrate!(edit)[id];
              if (
                next.dx === old.dx &&
                next.dy === old.dy &&
                next.lift === old.lift &&
                !current.current.issue
              )
                return;
              return previewCrate(next);
            }
            next = planFurnishingEdit(activeBinding.doc, {}, edit)[id];
          } catch (e) {
            if (crate) return preview(old, String(e));
          }
        }
      }
      if (!next) {
        preview(
          old,
          wall
            ? "Drag onto a wall with enough room for this object."
            : "Keep the object inside the ship.",
        );
        return;
      }
      preview(
        next,
        wall || crate || !("object" in activeSource)
          ? ""
          : floorPreviewIssue(
              activeSource,
              next,
              activeFrame,
              activeBinding.doc,
            ),
      );
    });
    const up = (e: PointerEvent) => {
      if (grab.current?.pointer !== e.pointerId) return;
      samples.flush();
      const moved = grab.current.moved;
      release();
      e.preventDefault();
      e.stopImmediatePropagation();
      if (moved) {
        if (initialDrag && current.current.issue) latest.current.close();
        else void apply();
      }
    };
    const cancel = () => {
      samples.cancel();
      if (!grab.current) return;
      release();
      if (!current.current.pending && !previous.current)
        initialDrag
          ? latest.current.close()
          : preview({ ...latest.current.accepted });
    };
    const blur = () => {
      samples.cancel();
      release();
      if (!current.current.pending && !previous.current)
        initialDrag
          ? latest.current.close()
          : preview({ ...latest.current.accepted });
    };
    const key = (e: KeyboardEvent) => {
      const turn = crateTurn(e.code);
      if (turn || e.code === "KeyR") samples.flush();
      if (crate && grab.current && turn) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat && !current.current.pending && !current.current.error)
          rotate(turn);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!current.current.pending) latest.current.close();
      }
      if (
        e.code === "KeyR" &&
        !wall &&
        !e.repeat &&
        !current.current.pending &&
        !current.current.error
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        rotate(e.shiftKey ? -1 : 1);
      }
    };
    if (
      direct.current &&
      initialDrag &&
      draftBase.current.furnishingRevision === instance.furnishingRevision &&
      initialDrag.current.buttons & 1
    ) {
      direct.current = undefined;
      down(initialDrag.press);
      move(initialDrag.current);
    }
    canvas.addEventListener("pointerdown", down, true);
    canvas.addEventListener("pointermove", move, true);
    canvas.addEventListener("pointerup", up, true);
    canvas.addEventListener("pointercancel", cancel);
    canvas.addEventListener("lostpointercapture", cancel);
    window.addEventListener("blur", blur);
    window.addEventListener("keydown", key, true);
    return () => {
      samples.cancel();
      release();
      view.clearFurnishingPreview();
      canvas.removeEventListener("pointerdown", down, true);
      canvas.removeEventListener("pointermove", move, true);
      canvas.removeEventListener("pointerup", up, true);
      canvas.removeEventListener("pointercancel", cancel);
      canvas.removeEventListener("lostpointercapture", cancel);
      window.removeEventListener("blur", blur);
      window.removeEventListener("keydown", key, true);
    };
  }, [
    canvas,
    renderer,
    placementId,
    instance.id,
    instance.documentJson,
    instance.furnishingsJson,
    instance.furnishingRevision,
  ]);
  useEffect(() => {
    if (!initialDrag)
      onState({ pending, snap: pose.snap, wall, issue, error, crate });
  }, [pending, pose.snap, wall, issue, error, onState, crate, initialDrag]);
  useEffect(() => {
    const action = (actionId: string) => {
      if (current.current.pending) return;
      if (actionId === "placement-cancel") latest.current.close();
      else if (actionId === "placement-retry") void apply(true);
      else if (actionId === "placement-reset") reset();
      else if (!current.current.error) {
        if (actionId === "placement-place") void apply();
        else if (actionId === "placement-snap")
          preview(
            { ...current.current.pose, snap: !current.current.pose.snap },
            current.current.issue,
          );
        else if (!latest.current.wall && actionId === "placement-left")
          rotate(-1);
        else if (!latest.current.wall && actionId === "placement-right")
          rotate(1);
      }
    };
    actionRef.current = action;
    return () => {
      if (actionRef.current === action) actionRef.current = undefined;
    };
  }, [actionRef]);
  return null;
}
