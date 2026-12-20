/** Offline deterministic Node CPU microbenchmark for ship contacts. No service or database writes. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { prefabById } from "../packages/content/src/prefabs";
import { defaultPrefabComponentCatalog } from "../packages/content/src/ship-prefab-catalog";
import {
  contactOutline,
  stepContacts,
  type RigidBody,
} from "../packages/sim/src/collision";
import { prefabEvaModel } from "../packages/sim/src/eva";
import { wrapFlightHeading } from "../packages/sim/src/flight-angle";

interface BaselineStepResult {
  bodies: RigidBody[];
  impacts: number;
  exhausted: boolean;
}
type StepFunction = (
  input: readonly RigidBody[],
  dt: number,
  restitution?: number,
) => BaselineStepResult;

const baselineRevision = "26d9586c";
const source = execFileSync(
  "git",
  ["show", `${baselineRevision}:packages/sim/src/collision.ts`],
  { encoding: "utf8" },
);
const directory = resolve(".runtime/ship-contact-benchmark");
mkdirSync(directory, { recursive: true });
const file = resolve(directory, "baseline.ts");
writeFileSync(file, source);
const baseline = (await import(pathToFileURL(file).href))
  .stepContacts as StepFunction;

const catalog = defaultPrefabComponentCatalog();
const wrenPrefab = prefabById("fed.s.wren");
assert.ok(wrenPrefab, "Expected fed.s.wren prefab in content catalog");
const wrenOutline = contactOutline(prefabEvaModel(wrenPrefab, catalog));
assert.ok(wrenOutline, "Expected authored contact outline for fed.s.wren");

const body = (
  id: string,
  x: number,
  y = 0,
  extra: Partial<RigidBody> = {},
): RigidBody => ({
  id,
  x,
  y,
  vx: 0,
  vy: 0,
  heading: 0,
  omega: 0,
  massKg: 20000,
  inertia: 1200000,
  radius: 5.4,
  halfLength: 7.125,
  longitudinalOffset: 1.125,
  ...extra,
});

const wrenBody = (
  id: string,
  x: number,
  y = 0,
  extra: Partial<RigidBody> = {},
): RigidBody => ({
  id,
  x,
  y,
  vx: 0,
  vy: 0,
  heading: 0,
  omega: 0,
  massKg: 20000,
  inertia: 1200000,
  radius: 5.5,
  halfLength: 0.5,
  outline: wrenOutline,
  ...extra,
});

const dt = 1 / 60;
const WARMUP_STEPS = 30;
const TIMING_ROUNDS = 5;
const STEPS_PER_ROUND = 100;

const wrappedAngleDelta = (a: number, b: number) =>
  Math.abs(wrapFlightHeading(a - b));

function assertCanonicalHeading(heading: number, context: string) {
  assert.ok(
    Number.isFinite(heading),
    `${context}: expected finite heading, got ${heading}`,
  );
  assert.ok(
    heading > -Math.PI && heading <= Math.PI,
    `${context}: expected canonical heading in (-pi, pi], got ${heading}`,
  );
}

function linearMomentum(bodies: readonly RigidBody[]) {
  let px = 0,
    py = 0,
    scale = 0;
  for (const b of bodies) {
    px += b.massKg * b.vx;
    py += b.massKg * b.vy;
    scale += b.massKg * Math.hypot(b.vx, b.vy);
  }
  return { px, py, scale };
}

function kineticEnergy(bodies: readonly RigidBody[]) {
  let total = 0;
  for (const b of bodies)
    total +=
      0.5 * (b.massKg * (b.vx ** 2 + b.vy ** 2) + b.inertia * b.omega ** 2);
  return total;
}

function verifyPhysicalInvariants(
  input: readonly RigidBody[],
  result: ReturnType<typeof stepContacts>,
  label: string,
  options: { checkOrderInvariance: boolean },
) {
  for (const b of result.bodies) {
    assert.ok(
      [b.x, b.y, b.vx, b.vy, b.heading, b.omega].every(Number.isFinite),
      `${label}/${b.id}: non-finite state`,
    );
    assertCanonicalHeading(b.heading, `${label}/${b.id}`);
  }
  const beforeP = linearMomentum(input);
  const afterP = linearMomentum(result.bodies);
  const momentumTol = 1e-6 * Math.max(1, beforeP.scale);
  assert.ok(
    Math.abs(afterP.px - beforeP.px) <= momentumTol,
    `${label}: linear momentum X drift ${afterP.px - beforeP.px}`,
  );
  assert.ok(
    Math.abs(afterP.py - beforeP.py) <= momentumTol,
    `${label}: linear momentum Y drift ${afterP.py - beforeP.py}`,
  );
  const beforeKe = kineticEnergy(input);
  const afterKe = kineticEnergy(result.bodies);
  const keTol = 1e-6 * Math.max(1, beforeKe);
  assert.ok(
    afterKe <= beforeKe + keTol,
    `${label}: kinetic energy increased from ${beforeKe} to ${afterKe}`,
  );
  if (options.checkOrderInvariance) {
    const reversed = stepContacts([...input].reverse(), dt);
    assert.deepEqual(
      reversed.bodies,
      result.bodies,
      `${label}: order-invariance body mismatch`,
    );
    assert.equal(
      reversed.impacts,
      result.impacts,
      `${label}: order-invariance impacts mismatch`,
    );
    assert.equal(
      reversed.exhausted,
      result.exhausted,
      `${label}: order-invariance exhausted mismatch`,
    );
    assert.deepEqual(
      reversed.work,
      result.work,
      `${label}: order-invariance work mismatch`,
    );
  }
  return {
    canonicalHeadingsValid: true,
    momentumConserved: true,
    kineticEnergyNonIncreasing: true,
    energyDissipated: afterKe < beforeKe - 1e-6,
    orderInvariant: options.checkOrderInvariance,
  };
}

interface BaselineComparisonTolerances {
  requireExactNonHeading: boolean;
  maxPositionDeltaM: number;
  maxVelocityDeltaMps: number;
  maxOmegaDeltaRadPerS: number;
  maxHeadingDeltaRad: number;
}

function verifyAgainstBaseline(
  next: ReturnType<typeof stepContacts>,
  previous: BaselineStepResult,
  label: string,
  tolerances: BaselineComparisonTolerances,
) {
  assert.equal(
    next.impacts,
    previous.impacts,
    `${label}: impact count mismatch vs ${baselineRevision}`,
  );
  assert.equal(
    next.exhausted,
    previous.exhausted,
    `${label}: exhausted mismatch vs ${baselineRevision}`,
  );
  assert.equal(
    next.bodies.length,
    previous.bodies.length,
    `${label}: body count mismatch`,
  );

  let exactNonHeadingMatch = true;
  let exactAllFieldsMatch = true;
  let normalizedHeadings = 0;
  let maxPositionDeltaM = 0;
  let maxVelocityDeltaMps = 0;
  let maxOmegaDeltaRadPerS = 0;
  let maxHeadingDeltaRad = 0;
  let maxTrigDelta = 0;

  for (let i = 0; i < next.bodies.length; i++) {
    const actual = next.bodies[i]!;
    const expected = previous.bodies[i]!;
    const bodyLabel = `${label}/${actual.id}`;
    assert.equal(actual.id, expected.id, `${bodyLabel}: id mismatch`);
    assert.equal(actual.massKg, expected.massKg, `${bodyLabel}: mass mismatch`);
    assert.equal(
      actual.inertia,
      expected.inertia,
      `${bodyLabel}: inertia mismatch`,
    );
    assert.equal(
      actual.radius,
      expected.radius,
      `${bodyLabel}: radius mismatch`,
    );
    assert.equal(
      actual.halfLength,
      expected.halfLength,
      `${bodyLabel}: halfLength mismatch`,
    );
    assert.equal(
      actual.longitudinalOffset,
      expected.longitudinalOffset,
      `${bodyLabel}: longitudinalOffset mismatch`,
    );
    assert.equal(
      actual.lateralOffset,
      expected.lateralOffset,
      `${bodyLabel}: lateralOffset mismatch`,
    );
    assert.equal(
      actual.authoredMidpointX,
      expected.authoredMidpointX,
      `${bodyLabel}: authoredMidpointX mismatch`,
    );
    assert.equal(
      actual.authoredMidpointY,
      expected.authoredMidpointY,
      `${bodyLabel}: authoredMidpointY mismatch`,
    );

    assertCanonicalHeading(actual.heading, bodyLabel);
    const headingDelta = wrappedAngleDelta(actual.heading, expected.heading);
    const trigDelta = Math.max(
      Math.abs(Math.sin(actual.heading) - Math.sin(expected.heading)),
      Math.abs(Math.cos(actual.heading) - Math.cos(expected.heading)),
    );
    const posDelta = Math.hypot(actual.x - expected.x, actual.y - expected.y);
    const velDelta = Math.hypot(
      actual.vx - expected.vx,
      actual.vy - expected.vy,
    );
    const omegaDelta = Math.abs(actual.omega - expected.omega);

    if (actual.heading !== expected.heading) normalizedHeadings++;
    if (
      actual.x !== expected.x ||
      actual.y !== expected.y ||
      actual.vx !== expected.vx ||
      actual.vy !== expected.vy ||
      actual.omega !== expected.omega
    )
      exactNonHeadingMatch = false;
    if (!exactNonHeadingMatch || actual.heading !== expected.heading)
      exactAllFieldsMatch = false;

    maxPositionDeltaM = Math.max(maxPositionDeltaM, posDelta);
    maxVelocityDeltaMps = Math.max(maxVelocityDeltaMps, velDelta);
    maxOmegaDeltaRadPerS = Math.max(maxOmegaDeltaRadPerS, omegaDelta);
    maxHeadingDeltaRad = Math.max(maxHeadingDeltaRad, headingDelta);
    maxTrigDelta = Math.max(maxTrigDelta, trigDelta);

    if (tolerances.requireExactNonHeading) {
      assert.equal(actual.x, expected.x, `${bodyLabel}: x mismatch`);
      assert.equal(actual.y, expected.y, `${bodyLabel}: y mismatch`);
      assert.equal(actual.vx, expected.vx, `${bodyLabel}: vx mismatch`);
      assert.equal(actual.vy, expected.vy, `${bodyLabel}: vy mismatch`);
      assert.equal(
        actual.omega,
        expected.omega,
        `${bodyLabel}: omega mismatch`,
      );
      assert.equal(
        actual.heading,
        wrapFlightHeading(expected.heading),
        `${bodyLabel}: normalized heading mismatch`,
      );
    } else {
      assert.ok(
        posDelta <= tolerances.maxPositionDeltaM,
        `${bodyLabel}: position delta ${posDelta} > ${tolerances.maxPositionDeltaM}`,
      );
      assert.ok(
        velDelta <= tolerances.maxVelocityDeltaMps,
        `${bodyLabel}: velocity delta ${velDelta} > ${tolerances.maxVelocityDeltaMps}`,
      );
      assert.ok(
        omegaDelta <= tolerances.maxOmegaDeltaRadPerS,
        `${bodyLabel}: omega delta ${omegaDelta} > ${tolerances.maxOmegaDeltaRadPerS}`,
      );
    }
    assert.ok(
      headingDelta <= tolerances.maxHeadingDeltaRad,
      `${bodyLabel}: equivalent heading delta ${headingDelta} > ${tolerances.maxHeadingDeltaRad}`,
    );
    assert.ok(
      trigDelta <= tolerances.maxHeadingDeltaRad,
      `${bodyLabel}: sin/cos delta ${trigDelta} > ${tolerances.maxHeadingDeltaRad}`,
    );
  }

  return {
    exactNonHeadingMatch,
    exactAllFieldsMatch,
    normalizedHeadings,
    maxPositionDeltaM,
    maxVelocityDeltaMps,
    maxOmegaDeltaRadPerS,
    maxHeadingDeltaRad,
    maxTrigDelta,
  };
}

function measure(run: StepFunction, bodies: readonly RigidBody[]) {
  for (let i = 0; i < WARMUP_STEPS; i++) run(bodies, dt);
  const samples: number[] = [];
  for (let round = 0; round < TIMING_ROUNDS; round++) {
    const start = performance.now();
    for (let i = 0; i < STEPS_PER_ROUND; i++) run(bodies, dt);
    samples.push((performance.now() - start) / STEPS_PER_ROUND);
  }
  samples.sort((a, b) => a - b);
  return {
    medianMs: samples[Math.floor(samples.length / 2)]!,
    minMs: samples[0]!,
    maxMs: samples[samples.length - 1]!,
  };
}

const capsuleScenarios = [
  {
    name: "16 separated ships",
    bodies: Array.from({ length: 16 }, (_, i) =>
      body(String(i).padStart(2, "0"), i * 100, 0, { vx: 5, heading: i * 0.3 }),
    ),
    verifyOutcome: (next: ReturnType<typeof stepContacts>) => {
      assert.equal(next.impacts, 0);
      assert.equal(next.exhausted, false);
      assert.equal(next.work.narrowphasePairs, 0);
      // Explicitly verify Body 11 (3.3 rad -> canonical negative angle in (-pi, pi]).
      assert.equal(next.bodies[11]!.heading, wrapFlightHeading(11 * 0.3));
    },
  },
  {
    name: "64 separated ships",
    bodies: Array.from({ length: 64 }, (_, i) =>
      body(String(i).padStart(2, "0"), i * 100, 0, { vx: 5, heading: i * 0.3 }),
    ),
    verifyOutcome: (next: ReturnType<typeof stepContacts>) => {
      assert.equal(next.impacts, 0);
      assert.equal(next.exhausted, false);
      assert.equal(next.work.narrowphasePairs, 0);
    },
  },
  {
    name: "64 ships in eight spaced rows",
    bodies: Array.from({ length: 64 }, (_, i) =>
      body(String(i).padStart(2, "0"), (i % 8) * 100, Math.floor(i / 8) * 100, {
        vx: 5,
        heading: i * 0.3,
      }),
    ),
    verifyOutcome: (next: ReturnType<typeof stepContacts>) => {
      assert.equal(next.impacts, 0);
      assert.equal(next.exhausted, false);
      assert.equal(next.work.narrowphasePairs, 0);
    },
  },
  {
    name: "one fast contact among 64 ships",
    bodies: [
      body("00", -20, 0, { vx: 2000 }),
      body("01", 0),
      ...Array.from({ length: 62 }, (_, i) =>
        body(String(i + 2).padStart(2, "0"), 100 + i * 100),
      ),
    ],
    verifyOutcome: (next: ReturnType<typeof stepContacts>) => {
      assert.equal(next.impacts, 1);
      assert.ok(next.work.narrowphasePairs < next.work.exhaustivePairs);
      const [striker, target] = next.bodies;
      assert.ok(
        striker!.x < target!.x - 2 * 5.4 + 1e-3,
        "Fast ship tunneled through target capsule",
      );
      assert.ok(target!.vx > 0 && striker!.vx < 2000);
      assert.ok(
        striker!.omega > 0 && target!.omega < 0,
        "Expected counter-rotating off-axis torque from forward longitudinalOffset",
      );
    },
  },
];

const capsuleResults = capsuleScenarios.map(
  ({ name, bodies, verifyOutcome }) => {
    const inputSnapshot = bodies.map((b) => ({ ...b }));
    const previous = baseline(bodies, dt);
    const next = stepContacts(bodies, dt);
    assert.deepEqual(
      bodies,
      inputSnapshot,
      `${name}: stepContacts mutated input bodies`,
    );
    const invariants = verifyPhysicalInvariants(bodies, next, name, {
      checkOrderInvariance: true,
    });
    const comparison = verifyAgainstBaseline(next, previous, name, {
      requireExactNonHeading: true,
      maxPositionDeltaM: 0,
      maxVelocityDeltaMps: 0,
      maxOmegaDeltaRadPerS: 0,
      maxHeadingDeltaRad: 1e-12,
    });
    verifyOutcome(next);
    const baselineTiming = measure(baseline, bodies);
    const currentTiming = measure(stepContacts, bodies);
    return {
      name,
      bodies: bodies.length,
      impacts: next.impacts,
      exhausted: next.exhausted,
      baselineMs: baselineTiming,
      currentMs: currentTiming,
      speedupFactor: Number(
        (baselineTiming.medianMs / currentTiming.medianMs).toFixed(2),
      ),
      work: next.work,
      verification: {
        ...invariants,
        ...comparison,
      },
    };
  },
);

function runDifferentialSuite(canonicalizeInputs: boolean) {
  const label = canonicalizeInputs
    ? "differential-canonical-headings"
    : "differential-unwrapped-headings";
  let compared = 0;
  let withImpacts = 0;
  let baselineExhausted = 0;
  let bitExactCases = 0;
  let exactNonHeadingCases = 0;
  let normalizedHeadingBodies = 0;
  let maxPositionDeltaM = 0;
  let maxVelocityDeltaMps = 0;
  let maxOmegaDeltaRadPerS = 0;
  let maxHeadingDeltaRad = 0;
  let maxTrigDelta = 0;

  // Deterministic variations in rotated capsule contacts with distant third bodies.
  for (let i = 0; i < 256; i++) {
    const headingA = canonicalizeInputs
      ? wrapFlightHeading(i * 0.127)
      : i * 0.127;
    const headingB = canonicalizeInputs
      ? wrapFlightHeading(i * 0.193)
      : i * 0.193;
    const input = [
      body("a", -12 + (i % 5) * 0.1, 0, {
        vx: 100 + (i % 11) * 60,
        heading: headingA,
        omega: ((i % 7) - 3) * 0.4,
      }),
      body("b", 0, ((i % 9) - 4) * 0.7, { heading: headingB }),
      body("c", 500, 200),
    ];
    const a = baseline(input, dt);
    const b = stepContacts(input, dt);
    assert.equal(
      b.exhausted,
      a.exhausted,
      `${label}[${i}]: exhausted mismatch vs ${baselineRevision}`,
    );
    if (a.exhausted) {
      baselineExhausted++;
      continue;
    }
    verifyPhysicalInvariants(input, b, `${label}[${i}]`, {
      checkOrderInvariance: false,
    });
    const cmp = verifyAgainstBaseline(b, a, `${label}[${i}]`, {
      requireExactNonHeading: false,
      maxPositionDeltaM: 1e-11,
      maxVelocityDeltaMps: 1e-10,
      maxOmegaDeltaRadPerS: 1e-11,
      maxHeadingDeltaRad: 1e-12,
    });
    if (canonicalizeInputs && cmp.normalizedHeadings === 0) {
      assert.equal(
        cmp.exactAllFieldsMatch,
        true,
        `${label}[${i}]: canonical non-wrapping case must match baseline bit-for-bit`,
      );
    }
    compared++;
    if (b.impacts > 0) withImpacts++;
    if (cmp.exactAllFieldsMatch) bitExactCases++;
    if (cmp.exactNonHeadingMatch) exactNonHeadingCases++;
    normalizedHeadingBodies += cmp.normalizedHeadings;
    maxPositionDeltaM = Math.max(maxPositionDeltaM, cmp.maxPositionDeltaM);
    maxVelocityDeltaMps = Math.max(
      maxVelocityDeltaMps,
      cmp.maxVelocityDeltaMps,
    );
    maxOmegaDeltaRadPerS = Math.max(
      maxOmegaDeltaRadPerS,
      cmp.maxOmegaDeltaRadPerS,
    );
    maxHeadingDeltaRad = Math.max(maxHeadingDeltaRad, cmp.maxHeadingDeltaRad);
    maxTrigDelta = Math.max(maxTrigDelta, cmp.maxTrigDelta);
  }

  assert.ok(compared > 0, `${label}: expected non-exhausted cases`);
  assert.equal(
    withImpacts,
    compared,
    `${label}: expected all compared differential cases to verify real contacts`,
  );
  if (canonicalizeInputs) {
    assert.ok(
      bitExactCases > 0,
      `${label}: expected bit-exact canonical cases`,
    );
  }
  return {
    totalCases: 256,
    comparedCases: compared,
    casesWithRealImpacts: withImpacts,
    baselineExhaustedCases: baselineExhausted,
    bitExactCases,
    exactNonHeadingCases,
    seamOrWrapAdjustedCases: compared - bitExactCases,
    normalizedHeadingBodies,
    maxPositionDeltaM,
    maxVelocityDeltaMps,
    maxOmegaDeltaRadPerS,
    maxHeadingDeltaRad,
    maxTrigDelta,
  };
}

const differentialUnwrapped = runDifferentialSuite(false);
const differentialCanonical = runDifferentialSuite(true);

// Current-only authored hull outline scenarios: 26d9586c predates contactOutline/outlineImpact.
const hullOutlineScenarios = [
  {
    name: "64 separated Wren hull outlines",
    bodies: Array.from({ length: 64 }, (_, i) =>
      wrenBody(
        String(i).padStart(2, "0"),
        (i % 8) * 100,
        Math.floor(i / 8) * 100,
        {
          vx: 5,
          heading: wrapFlightHeading(i * 0.3),
        },
      ),
    ),
    verifyOutcome: (
      _input: readonly RigidBody[],
      next: ReturnType<typeof stepContacts>,
    ) => {
      assert.equal(next.impacts, 0);
      assert.equal(next.exhausted, false);
      assert.equal(next.work.narrowphasePairs, 0);
      return {};
    },
  },
  {
    name: "one fast Wren hull contact among 64 ships",
    bodies: [
      wrenBody("00", 0, 0),
      wrenBody("01", 0, 30, { heading: Math.PI, vy: -2000 }),
      ...Array.from({ length: 62 }, (_, i) =>
        wrenBody(String(i + 2).padStart(2, "0"), 100 + i * 100, 0, {
          heading: wrapFlightHeading(i * 0.3),
        }),
      ),
    ],
    verifyOutcome: (
      _input: readonly RigidBody[],
      next: ReturnType<typeof stepContacts>,
    ) => {
      assert.equal(next.impacts, 1);
      assert.equal(next.exhausted, false);
      assert.ok(next.work.narrowphasePairs < next.work.exhaustivePairs);
      const [a, b] = next.bodies;
      assert.ok(
        b!.y - a!.y > 12.125,
        `Fast Wren hulls tunneled: separation ${b!.y - a!.y}`,
      );
      assert.ok(a!.vy < 0 && b!.vy > -2000);
      return {};
    },
  },
  {
    name: "Wren wingtip contact among 64 ships (diverges from capsule baseline)",
    bodies: [
      wrenBody("00", 0, 0),
      {
        id: "01",
        x: 6,
        y: -4,
        vx: -25,
        vy: 0,
        heading: 0,
        omega: 0,
        massKg: 1000,
        inertia: 1000,
        radius: 0.2,
        halfLength: 0,
      },
      ...Array.from({ length: 62 }, (_, i) =>
        wrenBody(String(i + 2).padStart(2, "0"), 100 + i * 100, 0, {
          heading: wrapFlightHeading(i * 0.3),
        }),
      ),
    ],
    verifyOutcome: (
      input: readonly RigidBody[],
      next: ReturnType<typeof stepContacts>,
    ) => {
      assert.equal(next.impacts, 1);
      assert.equal(next.exhausted, false);
      assert.ok(
        next.bodies[0]!.omega < 0,
        "Expected off-axis wingtip torque on Wren",
      );
      const capsuleOnly = input.map((b) => ({ ...b, outline: undefined }));
      const legacyCapsuleResult = baseline(capsuleOnly, dt);
      const currentCapsuleResult = stepContacts(capsuleOnly, dt);
      assert.equal(
        legacyCapsuleResult.impacts,
        0,
        "Expected legacy capsule baseline to miss Wren wingtip",
      );
      assert.equal(
        currentCapsuleResult.impacts,
        0,
        "Expected capsule-only fallback to miss Wren wingtip",
      );
      return {
        capsuleFallbackImpacts: currentCapsuleResult.impacts,
        historicalBaselineImpacts: legacyCapsuleResult.impacts,
        hullOutlineCaughtWingtip: true,
      };
    },
  },
];

const hullOutlineResults = hullOutlineScenarios.map(
  ({ name, bodies, verifyOutcome }) => {
    const inputSnapshot = bodies.map((b) => ({ ...b }));
    const next = stepContacts(bodies, dt);
    assert.deepEqual(
      bodies,
      inputSnapshot,
      `${name}: stepContacts mutated input bodies`,
    );
    const invariants = verifyPhysicalInvariants(bodies, next, name, {
      checkOrderInvariance: true,
    });
    const extraVerification = verifyOutcome(bodies, next);
    const currentTiming = measure(stepContacts, bodies);
    return {
      name,
      bodies: bodies.length,
      impacts: next.impacts,
      exhausted: next.exhausted,
      currentMs: currentTiming,
      work: next.work,
      verification: {
        ...invariants,
        ...extraVerification,
      },
    };
  },
);

const evidence = {
  baselineRevision,
  baselineSourceSha256: createHash("sha256").update(source).digest("hex"),
  runtime: process.version,
  dt,
  measurementScope: {
    kind: "offline-node-cpu-microbenchmark",
    note: "Isolated Node.js CPU microtimings for stepContacts() only; NOT browser FPS, SpacetimeDB reducer/transaction time, network replication, or full server load.",
    warmupSteps: WARMUP_STEPS,
    rounds: TIMING_ROUNDS,
    stepsPerRound: STEPS_PER_ROUND,
  },
  baselineDifferences: {
    headingNormalization:
      "Current stepContacts() normalizes headings to canonical (-pi, pi] via wrapFlightHeading(); historical baseline 26d9586c left headings unwrapped.",
    hullOutlineContacts:
      "Current stepContacts() supports authored hull contact outlines (contactOutline/outlineImpact); historical baseline 26d9586c only resolved capsules and circles.",
    broadphase:
      "Current stepContacts() prunes pairs via conservative swept bounds; historical baseline 26d9586c scanned all O(n^2) pairs exhaustively.",
  },
  shipProxies: {
    capsuleComparison:
      "one forward-offset capsule per ship (baseline-compatible proxy); native interior meshes never participate",
    hullOutlineCurrent:
      "authored fed.s.wren EVA hull outline (contactOutline, 3 convex parts + 1/16 m skin); native interior meshes never participate",
  },
  capsuleBaselineComparison: {
    description:
      "Direct Node CPU microtiming and outcome comparison vs historical 26d9586c on capsule-only bodies; headings verified canonical in (-pi, pi] and angle-equivalent modulo 2*pi.",
    results: capsuleResults,
  },
  capsuleDifferentialVerification: {
    unwrappedInputHeadings: differentialUnwrapped,
    canonicalInputHeadings: differentialCanonical,
  },
  currentHullOutlineBenchmark: {
    description:
      "Current-only Node CPU microtimings and collision verification for authored hull outlines (not supported by historical baseline 26d9586c).",
    results: hullOutlineResults,
  },
};

writeFileSync(
  resolve(directory, "evidence.json"),
  JSON.stringify(evidence, null, 2) + "\n",
);
console.log(JSON.stringify(evidence, null, 2));
