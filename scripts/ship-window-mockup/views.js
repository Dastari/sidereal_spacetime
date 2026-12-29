// Runs in the open page. Straight from above, 52 m across 2400 px, the same place for roof and inside.
window.__view = (kind, a = {}) => {
  const scene = window.__prefabScene,
    ship = scene.getTransformNodeByName("prefab-ship:fed.l.bastion-plan"),
    camera = scene.activeCamera;
  document.getElementById("hud").style.display = "none";
  if (window.__obs) scene.onBeforeRenderObservable.remove(window.__obs);
  const parts = new Set(ship.getChildMeshes(false));
  window.__hidden ??= new Set();
  for (const m of window.__hidden) m.isVisible = true;
  window.__hidden.clear();
  window.__obs = scene.onBeforeRenderObservable.add(() => {
    if (a.only) {
      for (const m of scene.meshes)
        if (!parts.has(m) && m.isVisible) {
          m.isVisible = false;
          window.__hidden.add(m);
        }
      for (const l of scene.layers ?? []) l.isEnabled = false;
      scene.fogMode = 0;
      const s = window.__shade ?? 0;
      scene.autoClear = true;
      scene.clearColor.set(s, s, s, 1);
    } else for (const l of scene.layers ?? []) l.isEnabled = true;
    camera.minZ = 0.1;
    camera.maxZ = 4000;
    if (kind === "top") {
      const t = camera.target.clone();
      t.set(0, 1.5, 3.8);
      camera.target = t;
      camera.alpha = 0;
      camera.beta = 0.001;
      camera.radius = 80;
      camera.mode = 1;
      camera.orthoLeft = -26;
      camera.orthoRight = 26;
      camera.orthoTop = 13;
      camera.orthoBottom = -13;
    } else {
      camera.mode = 0;
      const t = camera.target.clone();
      t.set(...a.at);
      camera.target = t;
      camera.alpha = a.cam[0];
      camera.beta = a.cam[1];
      camera.radius = a.cam[2];
      if (a.fov) camera.fov = a.fov;
      camera.targetScreenOffset.set(a.off?.[0] ?? 0, a.off?.[1] ?? 0);
    }
  });
};
window.__wait = (ms) => new Promise((r) => setTimeout(r, ms));
window.__size = (w, h) => {
  const c = document.getElementById("view");
  c.style.width = w + "px";
  c.style.height = h + "px";
  window.__prefabScene.getEngine().setSize(w, h);
};
// Drawing stands still between two pictures.
window.__draw = (on) => {
  const e = window.__prefabScene.getEngine();
  if (on) {
    for (const f of window.__loops ?? []) e.runRenderLoop(f);
    window.__loops = undefined;
  } else if (!window.__loops) {
    window.__loops = [...e.activeRenderLoops];
    e.stopRenderLoop();
  }
};
