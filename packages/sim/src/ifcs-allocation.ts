/** One workspace per prepared actuator layout. Only the physical columns are constant.
 * No array from a solve escapes into its result. */
export function prepareSimplex(columns: readonly number[][]) {
  const n = columns.length;
  const totalCols = n + 3;
  const vx = new Float64Array(totalCols);
  const vy = new Float64Array(totalCols);
  const vz = new Float64Array(totalCols);
  for (let i = 0; i < n; i++) {
    const col = columns[i];
    vx[i] = col[0];
    vy[i] = col[1];
    vz[i] = col[2];
  }
  return {
    n,
    totalCols,
    vx,
    vy,
    vz,
    values: new Float64Array(totalCols),
    upper: new Float64Array(totalCols),
    objective: new Float64Array(totalCols),
    // Scratch 3x6 augmented matrix for the 3x3 Gauss-Jordan inverse.
    aug: new Float64Array(18),
    inv: new Float64Array(9),
    change: new Float64Array(3),
  };
}

/** Small-row bounded simplex. Wrench feasibility has strict priority over cost:
 * no finite penalty is allowed to buy force error. Variables are throttles;
 * the three artificial axes are removed from the feasible set before cost work. */
export function minimumNewtonAllocation(
  workspace: ReturnType<typeof prepareSimplex>,
  target: number[],
  costs: number[],
  passBudget = 80,
) {
  const {
    n,
    totalCols,
    vx,
    vy,
    vz,
    values,
    upper,
    objective,
    aug,
    inv,
    change,
  } = workspace;
  // Start from zero each time, including after an infeasible request or exhausted budget.
  values.fill(0);
  objective.fill(0);
  vx[n] = target[0] < 0 ? -1 : 1;
  vy[n + 1] = target[1] < 0 ? -1 : 1;
  vz[n + 2] = target[2] < 0 ? -1 : 1;

  values[n] = Math.abs(target[0]);
  values[n + 1] = Math.abs(target[1]);
  values[n + 2] = Math.abs(target[2]);

  upper.fill(1, 0, n);
  upper[n] = Infinity;
  upper[n + 1] = Infinity;
  upper[n + 2] = Infinity;

  const basis = [n, n + 1, n + 2];
  let pivots = 0,
    converged = true;
  const maximumPivots = passBudget * Math.max(1, n);

  function computeInverse() {
    const b0 = basis[0],
      b1 = basis[1],
      b2 = basis[2];
    const a00 = vx[b0],
      a01 = vx[b1],
      a02 = vx[b2];
    const a10 = vy[b0],
      a11 = vy[b1],
      a12 = vy[b2];
    const a20 = vz[b0],
      a21 = vz[b1],
      a22 = vz[b2];
    const c00 = a11 * a22 - a12 * a21;
    const c01 = a12 * a20 - a10 * a22;
    const c02 = a10 * a21 - a11 * a20;
    const det = a00 * c00 + a01 * c01 + a02 * c02;
    if (Math.abs(det) >= 1e-11) {
      const invDet = 1 / det;
      inv[0] = c00 * invDet;
      inv[1] = (a02 * a21 - a01 * a22) * invDet;
      inv[2] = (a01 * a12 - a02 * a11) * invDet;
      inv[3] = c01 * invDet;
      inv[4] = (a00 * a22 - a02 * a20) * invDet;
      inv[5] = (a02 * a10 - a00 * a12) * invDet;
      inv[6] = c02 * invDet;
      inv[7] = (a01 * a20 - a00 * a21) * invDet;
      inv[8] = (a00 * a11 - a01 * a10) * invDet;
      return;
    }
    aug[0] = a00;
    aug[1] = a01;
    aug[2] = a02;
    aug[3] = 1;
    aug[4] = 0;
    aug[5] = 0;
    aug[6] = a10;
    aug[7] = a11;
    aug[8] = a12;
    aug[9] = 0;
    aug[10] = 1;
    aug[11] = 0;
    aug[12] = a20;
    aug[13] = a21;
    aug[14] = a22;
    aug[15] = 0;
    aug[16] = 0;
    aug[17] = 1;
    for (let k = 0; k < 3; k++) {
      let best = k;
      let bestAbs = Math.abs(aug[k * 6 + k]);
      for (let r = k + 1; r < 3; r++) {
        const v = Math.abs(aug[r * 6 + k]);
        if (v > bestAbs) {
          best = r;
          bestAbs = v;
        }
      }
      if (best !== k) {
        const kr = k * 6,
          br = best * 6;
        for (let c = 0; c < 6; c++) {
          const tmp = aug[kr + c];
          aug[kr + c] = aug[br + c];
          aug[br + c] = tmp;
        }
      }
      const kr = k * 6;
      const pivot = aug[kr + k];
      if (Math.abs(pivot) < 1e-13)
        throw new Error("Singular flight allocation basis");
      for (let c = 0; c < 6; c++) aug[kr + c] /= pivot;
      for (let r = 0; r < 3; r++) {
        if (r === k) continue;
        const rr = r * 6;
        const scale = aug[rr + k];
        for (let c = 0; c < 6; c++) aug[rr + c] -= scale * aug[kr + c];
      }
    }
    inv[0] = aug[3];
    inv[1] = aug[4];
    inv[2] = aug[5];
    inv[3] = aug[9];
    inv[4] = aug[10];
    inv[5] = aug[11];
    inv[6] = aug[15];
    inv[7] = aug[16];
    inv[8] = aug[17];
  }

  function optimize() {
    while (pivots < maximumPivots) {
      computeInverse();
      const b0 = basis[0],
        b1 = basis[1],
        b2 = basis[2];
      const o0 = objective[b0],
        o1 = objective[b1],
        o2 = objective[b2];
      const d0 = o0 * inv[0] + o1 * inv[3] + o2 * inv[6];
      const d1 = o0 * inv[1] + o1 * inv[4] + o2 * inv[7];
      const d2 = o0 * inv[2] + o1 * inv[5] + o2 * inv[8];
      let entering = -1,
        direction = 0;
      // Bland's physical-column order prevents degeneracy cycling; IDs never enter here.
      for (let j = 0; j < totalCols; j++) {
        if (j === b0 || j === b1 || j === b2 || upper[j] === 0) continue;
        const reduced = objective[j] - (vx[j] * d0 + vy[j] * d1 + vz[j] * d2);
        const d = values[j] < upper[j] - 1e-10 ? 1 : -1;
        if (reduced * d < -1e-10) {
          entering = j;
          direction = d;
          break;
        }
      }
      if (entering < 0) return true;
      const ex = vx[entering],
        ey = vy[entering],
        ez = vz[entering];
      change[0] = -direction * (inv[0] * ex + inv[1] * ey + inv[2] * ez);
      change[1] = -direction * (inv[3] * ex + inv[4] * ey + inv[5] * ez);
      change[2] = -direction * (inv[6] * ex + inv[7] * ey + inv[8] * ez);
      let step =
          direction > 0 ? upper[entering] - values[entering] : values[entering],
        leaving = -1;
      for (let r = 0; r < 3; r++) {
        const d = change[r];
        if (Math.abs(d) < 1e-12) continue;
        const br = basis[r];
        const limit = Math.max(
          0,
          d > 0 ? (upper[br] - values[br]) / d : -values[br] / d,
        );
        if (!Number.isFinite(limit)) continue;
        const ratioTolerance =
          16 *
          Number.EPSILON *
          Math.max(Math.abs(limit), Number.isFinite(step) ? Math.abs(step) : 0);
        if (
          limit < step - ratioTolerance ||
          (Math.abs(limit - step) <= ratioTolerance &&
            (leaving < 0 || br < basis[leaving]))
        ) {
          step = limit;
          leaving = r;
        }
      }
      if (!Number.isFinite(step))
        throw new Error("Unbounded flight allocation");
      for (let r = 0; r < 3; r++) {
        const br = basis[r];
        const next = values[br] + step * change[r];
        values[br] = next <= 0 ? 0 : next >= upper[br] ? upper[br] : next;
      }
      const nextEnter = values[entering] + step * direction;
      values[entering] =
        nextEnter <= 0
          ? 0
          : nextEnter >= upper[entering]
            ? upper[entering]
            : nextEnter;
      if (leaving >= 0) basis[leaving] = entering;
      pivots++;
    }
    return false;
  }

  objective[n] = 1;
  objective[n + 1] = 1;
  objective[n + 2] = 1;
  converged = optimize();
  const feasibilityTolerance = Math.max(
    Number.MIN_VALUE,
    1e-12 *
      Math.max(Math.abs(target[0]), Math.abs(target[1]), Math.abs(target[2])),
  );
  const feasible =
    values[n] < feasibilityTolerance &&
    values[n + 1] < feasibilityTolerance &&
    values[n + 2] < feasibilityTolerance;
  if (feasible && converged) {
    for (let j = n; j < n + 3; j++) {
      values[j] = 0;
      upper[j] = 0;
    }
    for (let i = 0; i < n; i++) objective[i] = costs[i];
    objective[n] = 0;
    objective[n + 1] = 0;
    objective[n + 2] = 0;
    converged = optimize();
  }
  const optimalFace: number[] = [];
  if (feasible && converged) {
    computeInverse();
    const o0 = objective[basis[0]],
      o1 = objective[basis[1]],
      o2 = objective[basis[2]];
    const d0 = o0 * inv[0] + o1 * inv[3] + o2 * inv[6];
    const d1 = o0 * inv[1] + o1 * inv[4] + o2 * inv[7];
    const d2 = o0 * inv[2] + o1 * inv[5] + o2 * inv[8];
    for (let i = 0; i < n; i++) {
      if (Math.abs(costs[i] - (vx[i] * d0 + vy[i] * d1 + vz[i] * d2)) < 1e-9)
        optimalFace.push(i);
    }
  } else {
    for (let i = 0; i < n; i++) optimalFace.push(i);
  }
  const outValues = new Array<number>(n);
  for (let i = 0; i < n; i++) outValues[i] = values[i];
  return {
    values: outValues,
    optimalFace,
    feasible,
    converged,
    passes: Math.ceil(pivots / Math.max(1, n)),
    pivots,
  };
}

/** At most one entry per actuator can be on the optimal face. Every pass overwrites
 * its active prefix, even when the previous request had a larger face. */
export function prepareBalance(n: number) {
  return {
    c0: new Float64Array(n),
    c1: new Float64Array(n),
    c2: new Float64Array(n),
    c3: new Float64Array(n),
    curZ: new Float64Array(n),
    curV: new Float64Array(n),
    curG: new Float64Array(4),
    nextZ: new Float64Array(n),
    nextV: new Float64Array(n),
    nextG: new Float64Array(4),
    mat: new Float64Array(20),
  };
}

/** Dual Newton solution of min 1/2 ||throttle||² on the fixed optimum face.
 * All four equalities (three wrench axes AND actual newtons) are constraints,
 * never objective penalties. An unfinished solve retains the feasible input. */
export function balanceMinimumEffort(
  columns: readonly number[][],
  costs: number[],
  input: number[],
  passBudget: number,
  optimalFace: number[],
  workspace: ReturnType<typeof prepareBalance>,
) {
  const m = optimalFace.length;
  const { c0, c1, c2, c3, mat } = workspace;
  let t0 = 0,
    t1 = 0,
    t2 = 0,
    t3 = 0;
  for (let i = 0; i < m; i++) {
    const idx = optimalFace[i];
    const col = columns[idx];
    const v0 = col[0],
      v1 = col[1],
      v2 = col[2],
      v3 = costs[idx];
    c0[i] = v0;
    c1[i] = v1;
    c2[i] = v2;
    c3[i] = v3;
    const x = input[idx];
    t0 += v0 * x;
    t1 += v1 * x;
    t2 += v2 * x;
    t3 += v3 * x;
  }
  const restore = (values: Float64Array) => {
    const result = input.slice();
    for (let i = 0; i < m; i++) {
      const v = values[i];
      result[optimalFace[i]] = v > 1 - 1e-13 ? 1 : v;
    }
    return result;
  };
  const tolerance = Math.max(
    Number.MIN_VALUE,
    1e-14 *
      Math.min(
        1,
        Math.max(Math.abs(t0), Math.abs(t1), Math.abs(t2), Math.abs(t3)),
      ),
  );
  let d0 = 0,
    d1 = 0,
    d2 = 0,
    d3 = 0;
  let { curZ, curV, curG, nextZ, nextV, nextG } = workspace;

  const evaluateInto = (
    p0: number,
    p1: number,
    p2: number,
    p3: number,
    zOut: Float64Array,
    vOut: Float64Array,
    gOut: Float64Array,
  ) => {
    let g0 = -t0,
      g1 = -t1,
      g2 = -t2,
      g3 = -t3;
    let obj = -(t0 * p0 + t1 * p1 + t2 * p2 + t3 * p3);
    for (let i = 0; i < m; i++) {
      const z = c0[i] * p0 + c1[i] * p1 + c2[i] * p2 + c3[i] * p3;
      zOut[i] = z;
      const v = z <= 0 ? 0 : z >= 1 ? 1 : z;
      vOut[i] = v;
      g0 += c0[i] * v;
      g1 += c1[i] * v;
      g2 += c2[i] * v;
      g3 += c3[i] * v;
      if (z > 0) obj += z < 1 ? z * z * 0.5 : z - 0.5;
    }
    gOut[0] = g0;
    gOut[1] = g1;
    gOut[2] = g2;
    gOut[3] = g3;
    return obj;
  };

  let curObj = evaluateInto(d0, d1, d2, d3, curZ, curV, curG);
  for (let pass = 0; pass < passBudget; pass++) {
    const maxGrad = Math.max(
      Math.abs(curG[0]),
      Math.abs(curG[1]),
      Math.abs(curG[2]),
      Math.abs(curG[3]),
    );
    if (maxGrad < tolerance)
      return { values: restore(curV), passes: pass, converged: true };

    let h00 = 1e-12,
      h01 = 0,
      h02 = 0,
      h03 = 0,
      h11 = 1e-12,
      h12 = 0,
      h13 = 0,
      h22 = 1e-12,
      h23 = 0,
      h33 = 1e-12;
    for (let i = 0; i < m; i++) {
      const zi = curZ[i];
      if (zi >= -1e-12 && zi <= 1 + 1e-12) {
        const a0 = c0[i],
          a1 = c1[i],
          a2 = c2[i],
          a3 = c3[i];
        h00 += a0 * a0;
        h01 += a0 * a1;
        h02 += a0 * a2;
        h03 += a0 * a3;
        h11 += a1 * a1;
        h12 += a1 * a2;
        h13 += a1 * a3;
        h22 += a2 * a2;
        h23 += a2 * a3;
        h33 += a3 * a3;
      }
    }
    mat[0] = h00;
    mat[1] = h01;
    mat[2] = h02;
    mat[3] = h03;
    mat[4] = -curG[0];
    mat[5] = h01;
    mat[6] = h11;
    mat[7] = h12;
    mat[8] = h13;
    mat[9] = -curG[1];
    mat[10] = h02;
    mat[11] = h12;
    mat[12] = h22;
    mat[13] = h23;
    mat[14] = -curG[2];
    mat[15] = h03;
    mat[16] = h13;
    mat[17] = h23;
    mat[18] = h33;
    mat[19] = -curG[3];

    for (let k = 0; k < 4; k++) {
      let best = k;
      let bestAbs = Math.abs(mat[k * 5 + k]);
      for (let r = k + 1; r < 4; r++) {
        const v = Math.abs(mat[r * 5 + k]);
        if (v > bestAbs) {
          best = r;
          bestAbs = v;
        }
      }
      if (best !== k) {
        const kr = k * 5,
          br = best * 5;
        for (let c = 0; c < 5; c++) {
          const tmp = mat[kr + c];
          mat[kr + c] = mat[br + c];
          mat[br + c] = tmp;
        }
      }
      const kr = k * 5;
      const divisor = mat[kr + k];
      for (let c = k; c < 5; c++) mat[kr + c] /= divisor;
      for (let r = 0; r < 4; r++) {
        if (r === k) continue;
        const rr = r * 5;
        const multiplier = mat[rr + k];
        for (let c = k; c < 5; c++) mat[rr + c] -= multiplier * mat[kr + c];
      }
    }
    const dir0 = mat[4],
      dir1 = mat[9],
      dir2 = mat[14],
      dir3 = mat[19];
    const slope =
      dir0 * curG[0] + dir1 * curG[1] + dir2 * curG[2] + dir3 * curG[3];
    let accepted = false;
    for (let step = 1, backtrack = 0; backtrack < 48; backtrack++, step /= 2) {
      const p0 = d0 + dir0 * step,
        p1 = d1 + dir1 * step,
        p2 = d2 + dir2 * step,
        p3 = d3 + dir3 * step;
      const nextObj = evaluateInto(p0, p1, p2, p3, nextZ, nextV, nextG);
      if (nextObj <= curObj + 1e-4 * step * slope + 1e-14) {
        d0 = p0;
        d1 = p1;
        d2 = p2;
        d3 = p3;
        curObj = nextObj;
        const tmpZ = curZ;
        curZ = nextZ;
        nextZ = tmpZ;
        const tmpV = curV;
        curV = nextV;
        nextV = tmpV;
        const tmpG = curG;
        curG = nextG;
        nextG = tmpG;
        accepted = true;
        break;
      }
    }
    if (!accepted) return { values: input, passes: pass + 1, converged: false };
  }
  return Math.max(
    Math.abs(curG[0]),
    Math.abs(curG[1]),
    Math.abs(curG[2]),
    Math.abs(curG[3]),
  ) < tolerance
    ? { values: restore(curV), passes: passBudget, converged: true }
    : { values: input, passes: passBudget, converged: false };
}
