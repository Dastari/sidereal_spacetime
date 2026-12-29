// Each lane reads its URL key before first use, just as in a normal game page.
// Enable several to test them together. No switches = a baseline reproducibility pair.
export const switches = [
  "wgsl",
  "clusters",
  "graph",
  "earlySky",
  "fullIceCopy",
  "chunks",
  "roomAhead",
  "gaitTracks",
  "structureWorker",
  "steadyCrew",
  "crewBounds",
  "next",
] as const;
export const scenes = ["A", "B", "C", "D"] as const;
export type View = (typeof scenes)[number];

export function plan(query: URLSearchParams) {
  const selection = query.get("scene")?.toUpperCase() ?? "A";
  const backend =
    query
      .get("backend")
      ?.toLowerCase()
      .replace(/^webgl2$/, "webgl") ?? "webgl";
  const quality = query.get("quality")?.toLowerCase() ?? "high";
  const views = scenes.filter(
    (view) => selection === "ALL" || selection === view,
  );
  const backends = ["webgl", "webgpu"].filter(
    (key) => backend === "both" || key === backend,
  );
  if (
    !views.length ||
    !backends.length ||
    !["high", "medium", "low"].includes(quality)
  )
    throw Error(
      "Use scene=A/B/C/D/all, backend=webgl/webgpu/both and quality=high/medium/low",
    );
  for (const key of switches)
    if (query.has(key) && !["0", "1"].includes(query.get(key)!))
      throw Error(key + " must be 0 or 1");
  return backends.flatMap((backend) =>
    views.flatMap((scene) =>
      [false, true].map((candidate) => {
        const params = new URLSearchParams({
          scene,
          backend,
          quality,
          sample: "1",
        });
        for (const key of switches) {
          // Leave both arms on the game's default unless comparing shader languages.
          if (key === "wgsl" && !query.has(key)) continue;
          params.set(key, candidate && query.get(key) === "1" ? "1" : "0");
        }
        // Ship glow clipping is on by default. Compare against the full blur and merge.
        if (candidate && query.get("glowClip") === "0")
          params.set("glowClip", "0");
        if (query.get("aa") === "fxaa") params.set("aa", "fxaa");
        if (scene === "D" && query.get("authored") === "1")
          params.set("authored", "1");
        if (scene === "B" && query.get("people") === "40")
          params.set("people", "40");
        return params;
      }),
    ),
  );
}
