/**
 * Host-module compatibility for the DSH 0.2.0 upgrade.
 *
 * Three module-level bindings this bundle compiles against were renamed or
 * removed between the rc.6 host it was built for and DSH 0.2.0:
 *
 * - `@deepseek-ai/dsh-llm` — `CallId` → `ToolCallId` (same `Branded<'…'>`
 *   identity brander, new name).
 * - `@deepseek-ai/dsh-settings` — `deepEqualJson` removed.
 * - `@deepseek-ai/dsh-settings` — `settingsNamespace` removed.
 *
 * All three are consumed as values, so a named import fails at ESM link time —
 * before any of this bundle's code runs — on a host that dropped the name. Each
 * binding is therefore read from a namespace import and the running host is
 * probed by name; where DSH removed the name, the rc.6 behaviour is kept by the
 * local implementation below, copied from the rc.6 module so the relation stays
 * identical to the Service Definition's own.
 */
import * as dshLlm from "@deepseek-ai/dsh-llm";
import * as dshSettings from "@deepseek-ai/dsh-settings";
import type { CallId as CallIdBrand } from "@deepseek-ai/dsh-llm";
import type { SettingsNamespace } from "@deepseek-ai/dsh-settings";

/**
 * Read one optional binding from a host module namespace.
 * @param namespace - host module read as a namespace (`import * as`).
 * @param name - export name the host may or may not own.
 * @returns the binding, or undefined when the host does not own that name.
 */
function hostBinding<T>(namespace: object, name: string): T | undefined {
  try {
    return (namespace as Record<string, unknown>)[name] as T | undefined;
  } catch {
    // A strict host namespace rejects reads of names it does not own; that is
    // exactly the "the host dropped this name" case this module handles.
    return undefined;
  }
}

/** The host's tool-call id brander under whichever name it ships. */
const hostCallId =
  hostBinding<(id: string) => CallIdBrand>(dshLlm, "ToolCallId") ??
  hostBinding<(id: string) => CallIdBrand>(dshLlm, "CallId");

if (typeof hostCallId !== "function") {
  throw new Error(
    "opencode-go-provider: the host @deepseek-ai/dsh-llm exports neither ToolCallId (0.2.0+) nor CallId (0.1.x)",
  );
}

/** The host's settings-namespace brander, absent on hosts that dropped it. */
const hostSettingsNamespace = hostBinding<(value: string) => SettingsNamespace>(
  dshSettings,
  "settingsNamespace",
);

/** The host's JSON change-detection predicate, absent on hosts that dropped it. */
const hostDeepEqualJson = hostBinding<(a: unknown, b: unknown) => boolean>(
  dshSettings,
  "deepEqualJson",
);

/** The rc.6 settings-namespace spelling, kept for hosts that dropped the brander. */
const NAMESPACE_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * Brand a tool-call id with the running host's own brander.
 * @param id - raw tool-call id.
 * @returns the host-branded id.
 */
export const CallId: (id: string) => CallIdBrand = hostCallId;

/**
 * Validate a settings namespace, delegating to the host's own brander when the
 * running host still exports one.
 * @param value - raw namespace spelling.
 * @returns the branded namespace.
 * @throws When the spelling does not match the namespace pattern.
 */
export function settingsNamespace(value: string): SettingsNamespace {
  if (hostSettingsNamespace !== undefined) return hostSettingsNamespace(value);
  if (!NAMESPACE_PATTERN.test(value)) {
    throw new TypeError(
      `settings namespace "${value}" must match ${String(NAMESPACE_PATTERN)}`,
    );
  }
  return value as SettingsNamespace;
}

/**
 * Deep equality over JSON-compatible data — the settings service's own
 * change-detection predicate. Delegates to the running host when it still
 * exports one, and otherwise uses the identical rc.6 relation.
 * @param a - one JSON-compatible value.
 * @param b - the other JSON-compatible value.
 * @returns whether the two values are structurally equal.
 */
export function deepEqualJson(a: unknown, b: unknown): boolean {
  if (hostDeepEqualJson !== undefined) return hostDeepEqualJson(a, b);
  return localDeepEqualJson(a, b);
}

/**
 * The rc.6 deep-equality relation, kept for hosts that no longer export it.
 * @param a - one JSON-compatible value.
 * @param b - the other JSON-compatible value.
 * @returns whether the two values are structurally equal.
 */
function localDeepEqualJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null
  )
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    return a.every((entry, index) => localDeepEqualJson(entry, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every(
    (key) => key in right && localDeepEqualJson(left[key], right[key]),
  );
}
