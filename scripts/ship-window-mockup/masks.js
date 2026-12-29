// The outline of every part from its own triangles, for the camera of the picture.
window.__masks = (W, H) => {
  // Silhouette of each part from its own triangles, projected with the camera of the picture.
  const scene = window.__prefabScene,
    ship = scene.getTransformNodeByName("prefab-ship:fed.l.bastion-plan");
  scene.updateTransformMatrix(true);
  const vp = scene.getTransformMatrix().m,
    tris = new Map();
  const add = (id, mesh, first, count) => {
    const pos = mesh.getVerticesData("position"),
      idx = mesh.getIndices(),
      w = mesh.computeWorldMatrix(true).m;
    if (!pos || !idx) return;
    const list = tris.get(id) ?? [];
    tris.set(id, list);
    const R = window.__rects[id]?.rect,
      far = /rail|flak|^pd/.test(id) ? 6 : 1.2;
    const p = (i) => {
      const x = pos[i * 3],
        y = pos[i * 3 + 1],
        z = pos[i * 3 + 2];
      const a = x * w[0] + y * w[4] + z * w[8] + w[12],
        b = x * w[1] + y * w[5] + z * w[9] + w[13],
        c = x * w[2] + y * w[6] + z * w[10] + w[14];
      const q = a * vp[3] + b * vp[7] + c * vp[11] + vp[15];
      if (
        R &&
        (a < -R[3] - far ||
          a > -R[1] + far ||
          c < 20 - R[2] - far ||
          c > 20 - R[0] + far)
      )
        return null;
      return [
        (((a * vp[0] + b * vp[4] + c * vp[8] + vp[12]) / q + 1) / 2) * W,
        ((1 - (a * vp[1] + b * vp[5] + c * vp[9] + vp[13]) / q) / 2) * H,
        q,
      ];
    };
    for (let i = first; i < Math.min(idx.length, first + count); i += 3) {
      const t = [p(idx[i]), p(idx[i + 1]), p(idx[i + 2])];
      if (t.every(Boolean)) list.push(t);
    }
  };
  for (const mesh of ship.getChildMeshes(false)) {
    if (!mesh.isEnabled() || !mesh.getTotalVertices()) continue;
    const ranges =
      mesh.metadata?.authoredStudy?.placementRanges ??
      mesh.metadata?.placementRanges;
    const named = /(?:mount:|propulsion:|core:)([a-z0-9-]+)/.exec(mesh.name);
    const drive = mesh.metadata?.driveSource?.replace(/^mount-/, "");
    if (ranges?.length)
      for (const r of ranges) {
        const id = /^(?:mount|propulsion|core):(.+)$/.exec(r.object ?? "")?.[1];
        if (id) add(id, mesh, r.indexStart, r.indexCount);
      }
    else if (drive ?? named) add(drive ?? named[1], mesh, 0, Infinity);
  }
  const out = {};
  for (const [id, list] of tris) {
    let x0 = 1e9,
      y0 = 1e9,
      x1 = -1e9,
      y1 = -1e9;
    for (const t of list)
      for (const [x, y, q] of t)
        if (q > 0) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
    x0 = Math.max(-50, Math.floor(x0) - 2);
    y0 = Math.max(-50, Math.floor(y0) - 2);
    x1 = Math.min(W + 50, Math.ceil(x1) + 2);
    y1 = Math.min(H + 50, Math.ceil(y1) + 2);
    if (x1 <= x0 || y1 <= y0) continue;
    const cv = Object.assign(document.createElement("canvas"), {
        width: x1 - x0,
        height: y1 - y0,
      }),
      c = cv.getContext("2d");
    c.fillStyle = "#fff";
    c.strokeStyle = "#fff";
    c.lineWidth = 0.8;
    c.beginPath();
    for (const t of list) {
      if (t.some((v) => v[2] <= 0)) continue;
      let [a, b, d] = t;
      if ((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) < 0)
        [b, d] = [d, b];
      c.moveTo(a[0] - x0, a[1] - y0);
      c.lineTo(b[0] - x0, b[1] - y0);
      c.lineTo(d[0] - x0, d[1] - y0);
      c.closePath();
    }
    c.fill();
    c.stroke();
    out[id] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, n: list.length, cv };
  }
  return out;
};
window.__maskJson = (W, H) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(window.__masks(W, H)).map(([id, m]) => [
        id,
        {
          x: m.x,
          y: m.y,
          w: m.w,
          h: m.h,
          n: m.n,
          png: m.cv.toDataURL("image/png"),
        },
      ]),
    ),
  );
