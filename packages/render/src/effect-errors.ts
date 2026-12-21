import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Effect, IShaderPath } from "@babylonjs/core/Materials/effect";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";

export type EffectErrorLanguage = "wgsl" | "glsl" | "unknown";
export type EffectErrorStage = "vertex" | "fragment" | "compute" | "unknown";

export interface EffectErrorRecord {
  name: string;
  shaderLanguage: EffectErrorLanguage;
  stage: EffectErrorStage;
  wgsl: boolean;
  message: string;
  line?: number;
  column?: number;
  count: number;
  firstAtMs: number;
  lastAtMs: number;
}

export interface EffectErrorSnapshot {
  total: number;
  unique: number;
  wgslTotal: number;
  dropped: number;
  recent: EffectErrorRecord[];
}

export interface EffectErrorTrackerOptions {
  /** Maximum distinct deduplicated errors retained in memory. Defaults to 32. */
  maxEntries?: number;
  /** Clock source in milliseconds for deterministic tests. Defaults to performance.now(). */
  now?: () => number;
}

export interface EffectErrorTracker {
  snapshot(): EffectErrorSnapshot;
  clear(): void;
  dispose(): void;
}

export const DEFAULT_MAX_EFFECT_ERRORS = 32;
const MAX_ALLOWED_EFFECT_ERRORS = 128;
const MAX_NAME_LENGTH = 80;
const MAX_MESSAGE_LENGTH = 240;

const sceneTrackers = new WeakMap<Scene, EffectErrorTracker>();

function clampMaxEntries(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    return DEFAULT_MAX_EFFECT_ERRORS;
  return Math.max(1, Math.min(MAX_ALLOWED_EFFECT_ERRORS, Math.floor(value)));
}

function stripControlChars(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 10 || code === 9 || (code >= 32 && code !== 127))
      out += input[i];
  }
  return out;
}

/**
 * Redacts URLs, credentials, UUIDs, filesystem paths, emails, stack frames and
 * inline shader source lines before storing or exporting an error message.
 */
export function redactEffectText(
  raw: string,
  maxLength = MAX_MESSAGE_LENGTH,
): string {
  if (!raw) return "";
  let text = stripControlChars(raw.replace(/\r\n?/g, "\n"));
  // Never emit shader source lines echoed by Babylon's CollectShaderModuleCompilationErrors
  // or Effect._getShaderCodeAndErrorLine.
  text = text.replace(
    /Offending line \[(\d+)\] in (vertex|fragment|compute) code:[^\n]*/gi,
    "Offending line [$1] in $2 code",
  );
  // Drop JS stack frames and "Caused by:" wrappers while keeping diagnostic lines.
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !/^at\s+\S+/i.test(line) &&
        !/^caused by:\s*$/i.test(line),
    );
  const joined = lines.length > 0 ? lines.join(" | ") : text.trim();
  let redacted = joined
    // Credentials / JWTs / bearer tokens before generic URL stripping.
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "[redacted-token]")
    .replace(
      /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]+)?\b/g,
      "[redacted-jwt]",
    )
    .replace(
      /\b(token|secret|password|passwd|api[_-]?key|authorization|cookie|session|credential|access[_-]?key|private[_-]?key)\s*[:=]\s*["']?[^\s,;)"']+["']?/gi,
      "$1=[redacted]",
    )
    // URLs (including query strings & fragments), blob/data/file/bundler URIs.
    .replace(
      /\b(?:https?|wss?|file|blob|data|webpack|vite):\/\/[^\s)"'<>]+/gi,
      "[redacted-url]",
    )
    .replace(/\b(?:blob|data):[^\s)"'<>]+/gi, "[redacted-url]")
    // Query strings/fragments attached to relative paths.
    .replace(/(\/[A-Za-z0-9._/-]+)\?[^\s)"'<>]+/g, "$1?[redacted-query]")
    // Emails.
    .replace(
      /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
      "[redacted-email]",
    )
    // UUIDs (account, character, ship, session identifiers).
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      "[redacted-id]",
    )
    // Windows and Unix absolute filesystem paths.
    .replace(/\b[A-Za-z]:\\[^\s:)"'<>]+/g, "[redacted-path]")
    .replace(
      /(?:^|[\s("'])\/(?:root|home|Users|var|tmp|opt|srv|etc|app|workspace|mnt|private)\/[^\s:)"'<>]*/g,
      (match) => `${match.startsWith("/") ? "" : match[0]}[redacted-path]`,
    )
    // Collapse whitespace.
    .replace(/\s+/g, " ")
    .trim();

  if (redacted.length > maxLength) {
    redacted = redacted.slice(0, Math.max(1, maxLength - 1)).trimEnd() + "…";
  }
  return redacted;
}

/**
 * Extracts a safe, bounded symbolic name from an Effect's `name` (`string | IShaderPath`).
 * Never reads or echoes raw inline `vertexSource` / `fragmentSource` code.
 */
export function redactEffectName(name: IShaderPath | string | unknown): string {
  if (typeof name === "string") {
    // Inline source accidentally passed as a string: never echo multi-line shader code.
    if (name.includes("\n")) return "inline";
    const safe = redactEffectText(name, MAX_NAME_LENGTH);
    return safe || "unknown";
  }
  if (name && typeof name === "object") {
    const path = name as IShaderPath;
    if (typeof path.spectorName === "string" && path.spectorName.trim()) {
      return redactEffectText(path.spectorName, MAX_NAME_LENGTH) || "inline";
    }
    const vertex =
      typeof path.vertex === "string" && !path.vertex.includes("\n")
        ? path.vertex
        : typeof path.vertexElement === "string"
          ? path.vertexElement
          : undefined;
    const fragment =
      typeof path.fragment === "string" && !path.fragment.includes("\n")
        ? path.fragment
        : typeof path.fragmentElement === "string"
          ? path.fragmentElement
          : undefined;
    if (vertex || fragment) {
      const combined =
        vertex && fragment && vertex !== fragment
          ? `${vertex}/${fragment}`
          : (vertex ?? fragment)!;
      return redactEffectText(combined, MAX_NAME_LENGTH) || "unknown";
    }
    if (
      typeof path.vertexSource === "string" ||
      typeof path.fragmentSource === "string"
    ) {
      return "inline";
    }
  }
  return "unknown";
}

function classifyShaderLanguage(
  effect: Partial<Effect> | undefined,
  rawError: string,
): EffectErrorLanguage {
  const lang =
    effect?.shaderLanguage ??
    (effect as { _shaderLanguage?: number } | undefined)?._shaderLanguage;
  if (lang === ShaderLanguage.WGSL) return "wgsl";
  if (lang === ShaderLanguage.GLSL) return "glsl";
  if (/\b(?:wgsl|twgsl|tint)\b/i.test(rawError)) return "wgsl";
  return "unknown";
}

function parseStageAndLocation(
  rawError: string,
  isWebGPU: boolean,
): {
  stage: EffectErrorStage;
  line?: number;
  column?: number;
  hasWgslLineCol: boolean;
} {
  // Babylon WebGPU CollectShaderModuleCompilationErrors:
  //   VERTEX SHADER ERROR: <lineNum>:<linePos>: <message>
  // Babylon WebGL:
  //   VERTEX SHADER ERROR: 0:<lineNum>: <message>
  const header =
    /\b(VERTEX|FRAGMENT|COMPUTE)\s+SHADER\s+ERROR:\s*(\d+):(\d+):/i.exec(
      rawError,
    );
  if (header) {
    const stage = header[1]!.toLowerCase() as EffectErrorStage;
    const first = Number(header[2]);
    const second = Number(header[3]);
    if (first === 0 && !isWebGPU) {
      return {
        stage,
        line: Number.isFinite(second) && second > 0 ? second : undefined,
        hasWgslLineCol: false,
      };
    }
    if (isWebGPU && first > 0) {
      return {
        stage,
        line: first,
        column: Number.isFinite(second) ? second : undefined,
        hasWgslLineCol: true,
      };
    }
    return {
      stage,
      line: first > 0 ? first : second > 0 ? second : undefined,
      column: first > 0 ? second : undefined,
      hasWgslLineCol: false,
    };
  }
  const simpleHeader = /\b(VERTEX|FRAGMENT|COMPUTE)\s+SHADER\s+ERROR:/i.exec(
    rawError,
  );
  if (simpleHeader) {
    return {
      stage: simpleHeader[1]!.toLowerCase() as EffectErrorStage,
      hasWgslLineCol: false,
    };
  }
  const offending =
    /Offending line \[(\d+)\] in (vertex|fragment|compute) code/i.exec(
      rawError,
    );
  if (offending) {
    const line = Number(offending[1]);
    return {
      stage: offending[2]!.toLowerCase() as EffectErrorStage,
      line: Number.isFinite(line) && line > 0 ? line : undefined,
      hasWgslLineCol: false,
    };
  }
  if (/\bfragment\b/i.test(rawError))
    return { stage: "fragment", hasWgslLineCol: false };
  if (/\bvertex\b/i.test(rawError))
    return { stage: "vertex", hasWgslLineCol: false };
  if (/\bcompute\b/i.test(rawError))
    return { stage: "compute", hasWgslLineCol: false };
  return { stage: "unknown", hasWgslLineCol: false };
}

function isWgslError(
  language: EffectErrorLanguage,
  isWebGPU: boolean,
  hasWgslLineCol: boolean,
  rawError: string,
): boolean {
  if (language === "wgsl") return true;
  if (!isWebGPU) return false;
  if (hasWgslLineCol) return true;
  return /\b(?:wgsl|twgsl|tint|shadermodule|renderpipeline)\b/i.test(rawError);
}

/** Whitelist-only defensive copy for diagnostics export (`sidereal.render-profile.v1`). */
export function sanitizeEffectErrorSnapshot(
  snapshot: EffectErrorSnapshot | undefined,
): EffectErrorSnapshot | undefined {
  if (!snapshot || typeof snapshot !== "object") return undefined;
  const recent: EffectErrorRecord[] = Array.isArray(snapshot.recent)
    ? snapshot.recent.slice(0, MAX_ALLOWED_EFFECT_ERRORS).map((entry) => {
        const clean: EffectErrorRecord = {
          name: redactEffectName(entry.name),
          shaderLanguage:
            entry.shaderLanguage === "wgsl" || entry.shaderLanguage === "glsl"
              ? entry.shaderLanguage
              : "unknown",
          stage:
            entry.stage === "vertex" ||
            entry.stage === "fragment" ||
            entry.stage === "compute"
              ? entry.stage
              : "unknown",
          wgsl: !!entry.wgsl,
          message: redactEffectText(
            typeof entry.message === "string" ? entry.message : "",
          ),
          count:
            typeof entry.count === "number" && Number.isFinite(entry.count)
              ? Math.max(1, Math.floor(entry.count))
              : 1,
          firstAtMs:
            typeof entry.firstAtMs === "number" &&
            Number.isFinite(entry.firstAtMs)
              ? Math.round(entry.firstAtMs * 100) / 100
              : 0,
          lastAtMs:
            typeof entry.lastAtMs === "number" &&
            Number.isFinite(entry.lastAtMs)
              ? Math.round(entry.lastAtMs * 100) / 100
              : 0,
        };
        if (typeof entry.line === "number" && Number.isFinite(entry.line))
          clean.line = Math.floor(entry.line);
        if (typeof entry.column === "number" && Number.isFinite(entry.column))
          clean.column = Math.floor(entry.column);
        return clean;
      })
    : [];
  return {
    total:
      typeof snapshot.total === "number" && Number.isFinite(snapshot.total)
        ? Math.max(0, Math.floor(snapshot.total))
        : 0,
    unique:
      typeof snapshot.unique === "number" && Number.isFinite(snapshot.unique)
        ? Math.max(0, Math.floor(snapshot.unique))
        : 0,
    wgslTotal:
      typeof snapshot.wgslTotal === "number" &&
      Number.isFinite(snapshot.wgslTotal)
        ? Math.max(0, Math.floor(snapshot.wgslTotal))
        : 0,
    dropped:
      typeof snapshot.dropped === "number" && Number.isFinite(snapshot.dropped)
        ? Math.max(0, Math.floor(snapshot.dropped))
        : 0,
    recent,
  };
}

/**
 * Observes Babylon 9.40 `engine.onEffectErrorObservable` (including WebGPU WGSL
 * shader module compilation errors routed through `Effect._processCompilationErrors`)
 * without suppressing existing `effect.onError`, `effect.onErrorObservable`, or
 * other `engine.onEffectErrorObservable` handlers.
 */
export function createEffectErrorTracker(
  scene: Scene,
  options: EffectErrorTrackerOptions = {},
): EffectErrorTracker {
  const engine: AbstractEngine = scene.getEngine();
  const maxEntries = clampMaxEntries(options.maxEntries);
  const now = options.now ?? (() => performance.now());

  const entries = new Map<string, EffectErrorRecord>();
  let total = 0;
  let unique = 0;
  let wgslTotal = 0;
  let dropped = 0;
  let disposed = false;

  const record = (effect: Partial<Effect> | undefined, errors: unknown) => {
    if (disposed) return;
    try {
      const rawError =
        typeof errors === "string"
          ? errors
          : errors instanceof Error
            ? errors.message || String(errors)
            : String(errors ?? "");
      const name = redactEffectName(effect?.name);
      const shaderLanguage = classifyShaderLanguage(effect, rawError);
      const isWebGPU = !!engine.isWebGPU;
      const { stage, line, column, hasWgslLineCol } = parseStageAndLocation(
        rawError,
        isWebGPU,
      );
      const wgsl = isWgslError(
        shaderLanguage,
        isWebGPU,
        hasWgslLineCol,
        rawError,
      );
      const message =
        redactEffectText(rawError, MAX_MESSAGE_LENGTH) ||
        "Effect compilation failed";
      const key = `${name}\0${shaderLanguage}\0${stage}\0${wgsl ? 1 : 0}\0${line ?? ""}\0${column ?? ""}\0${message}`;
      const atMs = Math.round(now() * 100) / 100;

      total++;
      if (wgsl) wgslTotal++;

      const existing = entries.get(key);
      if (existing) {
        existing.count++;
        existing.lastAtMs = atMs;
        // Refresh recency so recurring hot errors are not evicted by one-off noise.
        entries.delete(key);
        entries.set(key, existing);
        return;
      }

      unique++;
      if (entries.size >= maxEntries) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey !== undefined) {
          entries.delete(oldestKey);
          dropped++;
        }
      }
      const next: EffectErrorRecord = {
        name,
        shaderLanguage,
        stage,
        wgsl,
        message,
        count: 1,
        firstAtMs: atMs,
        lastAtMs: atMs,
      };
      if (line !== undefined) next.line = line;
      if (column !== undefined) next.column = column;
      entries.set(key, next);
    } catch {
      // Diagnostics must never throw into Babylon's observable chain or suppress sibling observers.
    }
  };

  let errorObserver: Observer<{ effect: Effect; errors: string }> | null = null;
  let disposeObserver: Observer<Scene> | null = null;

  if (!scene.isDisposed && engine.onEffectErrorObservable) {
    errorObserver = engine.onEffectErrorObservable.add((event) => {
      record(event?.effect, event?.errors);
    });
    disposeObserver = scene.onDisposeObservable.addOnce(() => {
      tracker.dispose();
    });
  }

  const tracker: EffectErrorTracker = {
    snapshot(): EffectErrorSnapshot {
      return {
        total,
        unique,
        wgslTotal,
        dropped,
        recent: Array.from(entries.values(), (entry) => ({ ...entry })),
      };
    },
    clear() {
      entries.clear();
      total = 0;
      unique = 0;
      wgslTotal = 0;
      dropped = 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (errorObserver) {
        engine.onEffectErrorObservable?.remove(errorObserver);
        errorObserver = null;
      }
      if (disposeObserver) {
        scene.onDisposeObservable.remove(disposeObserver);
        disposeObserver = null;
      }
      if (sceneTrackers.get(scene) === tracker) {
        sceneTrackers.delete(scene);
      }
    },
  };

  if (!scene.isDisposed && !sceneTrackers.has(scene)) {
    sceneTrackers.set(scene, tracker);
  }
  return tracker;
}

export function getSceneEffectErrorTracker(
  scene: Scene,
): EffectErrorTracker | undefined {
  return sceneTrackers.get(scene);
}
