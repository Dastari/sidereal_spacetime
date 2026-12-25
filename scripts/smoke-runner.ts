/**
 * Shared step runner, group selector, and server-tick wait helper for `scripts/smoke.ts`
 * and its submodules (#970).
 */
export const SMOKE_GROUP_NAMES = [
  "ships",
  "inventory",
  "combat",
  "station",
  "yard",
] as const;

export type SmokeGroupName = (typeof SMOKE_GROUP_NAMES)[number];

export interface SmokeStepRecord {
  group: SmokeGroupName;
  name: string;
  status: "pass" | "fail" | "skip";
  durationMs: number;
  error?: string;
}

export function isSmokeGroupName(value: string): value is SmokeGroupName {
  return (SMOKE_GROUP_NAMES as readonly string[]).includes(value);
}

/**
 * Parse `--group <name[,name...]>` / `--group=<name[,name...]>` flags from argv.
 * Defaults to all groups in canonical order when omitted or `all`.
 */
export function parseSmokeGroups(argv: readonly string[]): SmokeGroupName[] {
  const raw: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--group" || arg === "--groups") {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        throw new Error(`${arg} requires a group name or comma-separated list`);
      }
      raw.push(next);
      i++;
    } else if (arg.startsWith("--group=")) {
      raw.push(arg.slice("--group=".length));
    } else if (arg.startsWith("--groups=")) {
      raw.push(arg.slice("--groups=".length));
    }
  }
  if (!raw.length) return [...SMOKE_GROUP_NAMES];
  const selected: SmokeGroupName[] = [];
  const seen = new Set<SmokeGroupName>();
  for (const spec of raw) {
    for (const part of spec
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)) {
      if (part === "all") {
        for (const name of SMOKE_GROUP_NAMES) {
          if (!seen.has(name)) {
            seen.add(name);
            selected.push(name);
          }
        }
        continue;
      }
      if (!isSmokeGroupName(part)) {
        throw new Error(
          `Unknown smoke group "${part}". Valid groups: ${SMOKE_GROUP_NAMES.join(", ")}, all`,
        );
      }
      if (!seen.has(part)) {
        seen.add(part);
        selected.push(part);
      }
    }
  }
  if (!selected.length) {
    throw new Error(
      `No smoke groups selected. Valid groups: ${SMOKE_GROUP_NAMES.join(", ")}, all`,
    );
  }
  return selected;
}

export interface WaitForServerTicksOptions {
  done: () => boolean;
  message: string;
  readTick: () => bigint | undefined;
  /** Maximum server world steps (e.g. 600n = 30 simulated seconds at 20 Hz). */
  maxTicks: bigint;
  /** Fail if the server tick fails to advance at all for this many wall ms (default 60s). */
  stallMs?: number;
  /** Hard wall-clock ceiling so a hung process cannot wait forever (default 300s). */
  maxWallMs?: number;
  pollMs?: number;
  onPoll?: () => void;
  diagnostics?: () => string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Wait until `done()` holds, measuring the budget in server simulation ticks rather than
 * wall-clock milliseconds so overloaded machines get the same simulated time budget.
 */
export async function waitForServerTicks(
  options: WaitForServerTicksOptions,
): Promise<{ elapsedTicks: bigint; elapsedWallMs: number }> {
  const {
    done,
    message,
    readTick,
    maxTicks,
    stallMs = 60_000,
    maxWallMs = 300_000,
    pollMs = 25,
    onPoll,
    diagnostics,
    now = () => Date.now(),
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = options;
  const startedAt = now();
  let startTick: bigint | undefined;
  let lastTick: bigint | undefined;
  let lastProgressAt = startedAt;

  while (true) {
    onPoll?.();
    const tick = readTick();
    const currentNow = now();
    if (tick !== undefined) {
      if (startTick === undefined) {
        startTick = tick;
        lastTick = tick;
        lastProgressAt = currentNow;
      } else if (lastTick === undefined || tick > lastTick) {
        lastTick = tick;
        lastProgressAt = currentNow;
      }
    }
    const elapsedTicks =
      startTick !== undefined && lastTick !== undefined
        ? lastTick - startTick
        : 0n;
    const elapsedWallMs = currentNow - startedAt;
    if (done()) return { elapsedTicks, elapsedWallMs };

    const stalled = currentNow - lastProgressAt >= stallMs;
    const ticksExceeded = startTick !== undefined && elapsedTicks >= maxTicks;
    const wallExceeded = elapsedWallMs >= maxWallMs;
    if (ticksExceeded || stalled || wallExceeded) {
      const reason = ticksExceeded
        ? `ticks=${elapsedTicks}/${maxTicks}`
        : stalled
          ? `server-tick-stalled=${currentNow - lastProgressAt}ms`
          : `wall=${elapsedWallMs}ms/${maxWallMs}ms`;
      const extra = diagnostics ? `; ${diagnostics()}` : "";
      throw new Error(
        `Timeout: ${message} (${reason}, elapsedTicks=${elapsedTicks}, wall=${elapsedWallMs}ms${extra})`,
      );
    }
    await sleep(pollMs);
  }
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

export function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

/**
 * Tracks smoke step start/end timings and collects faults without aborting independent steps.
 */
export class SmokeStepRunner {
  readonly records: SmokeStepRecord[] = [];
  private readonly log: (line: string) => void;
  private readonly now: () => number;

  constructor(options?: { log?: (line: string) => void; now?: () => number }) {
    this.log = options?.log ?? ((line) => console.log(line));
    this.now = options?.now ?? (() => Date.now());
  }

  async step<T>(
    group: SmokeGroupName,
    name: string,
    fn: () => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
    this.log(`[smoke:${group}] START ${name}`);
    const startedAt = this.now();
    try {
      const value = await fn();
      const durationMs = this.now() - startedAt;
      this.records.push({ group, name, status: "pass", durationMs });
      this.log(`[smoke:${group}] PASS ${name} (${formatSeconds(durationMs)})`);
      return { ok: true, value };
    } catch (error) {
      const durationMs = this.now() - startedAt;
      const message = formatErrorMessage(error);
      this.records.push({
        group,
        name,
        status: "fail",
        durationMs,
        error: message,
      });
      this.log(
        `[smoke:${group}] FAIL ${name} (${formatSeconds(durationMs)}): ${message}`,
      );
      return { ok: false, error };
    }
  }

  skip(group: SmokeGroupName, name: string, reason: string): void {
    this.records.push({
      group,
      name,
      status: "skip",
      durationMs: 0,
      error: reason,
    });
    this.log(`[smoke:${group}] SKIP ${name}: ${reason}`);
  }

  faults(): SmokeStepRecord[] {
    return this.records.filter((r) => r.status === "fail");
  }

  formatReport(): string {
    const passed = this.records.filter((r) => r.status === "pass").length;
    const failed = this.faults();
    const skipped = this.records.filter((r) => r.status === "skip").length;
    const totalMs = this.records.reduce((sum, r) => sum + r.durationMs, 0);
    const lines = [
      `Smoke summary: ${passed} passed, ${failed.length} failed, ${skipped} skipped (${formatSeconds(totalMs)})`,
    ];
    if (failed.length) {
      lines.push("Faults:");
      for (const f of failed) {
        lines.push(
          `  - [${f.group}] ${f.name} (${formatSeconds(f.durationMs)}): ${f.error ?? "unknown error"}`,
        );
      }
    }
    return lines.join("\n");
  }
}
