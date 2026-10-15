/**
 * Host-module compatibility for the DSH 0.2.0 upgrade.
 *
 * Three values this bundle consumes at module scope were renamed or removed on
 * the 0.2.0 host (`dsh-llm`: `CallId` → `ToolCallId`; `dsh-settings`:
 * `deepEqualJson` and `settingsNamespace` removed), so a named import would
 * fail at ESM link time before any of this bundle's code ran. `host-compat.ts`
 * probes the running host by name and keeps the rc.6 behaviour locally where
 * DSH removed the name. These tests pin both host shapes: the 0.2.0 shape (the
 * dropped names) and the rc.6 shape this repo still compiles against.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

/** The 0.2.0 settings surface: form policy only, with neither dropped name. */
const RENAMED_SETTINGS_HOST = {
  SettingsConflictError: class SettingsConflictError extends Error {},
  SettingsForms: class SettingsForms {},
  default: class SettingsForms {},
  redactSecrets: <T>(value: T): T => value,
};

afterEach(() => {
  vi.doUnmock("@deepseek-ai/dsh-llm");
  vi.doUnmock("@deepseek-ai/dsh-settings");
  vi.resetModules();
});

describe("host-compat on the DSH 0.2.0 host", () => {
  it("brands tool-call ids through the host's ToolCallId name", async () => {
    // Given: a host LLM module that dropped CallId and exposes ToolCallId.
    vi.resetModules();
    vi.doMock("@deepseek-ai/dsh-llm", async (importOriginal) => {
      const actual = await importOriginal<Record<string, unknown>>();
      const { CallId: _dropped, ...rest } = actual;
      return { ...rest, ToolCallId: (id: string) => id };
    });

    // When: the bundle resolves its tool-call id brander.
    const { CallId } = await import("../src/host-compat.ts");

    // Then: the host's ToolCallId is used.
    expect(CallId("call-1")).toBe("call-1");
  });

  it("keeps the rc.6 namespace validation when the host dropped the brander", async () => {
    // Given: a host settings module without settingsNamespace.
    vi.resetModules();
    vi.doMock("@deepseek-ai/dsh-settings", () => RENAMED_SETTINGS_HOST);

    // When: a namespace is branded locally.
    const { settingsNamespace } = await import("../src/host-compat.ts");

    // Then: the rc.6 contract holds — lowercase/digit/hyphen only.
    expect(settingsNamespace("opencode-go")).toBe("opencode-go");
    expect(() => settingsNamespace("OpenCode Go")).toThrow(TypeError);
  });

  it("keeps the rc.6 deep-equality relation when the host dropped the predicate", async () => {
    // Given: a host settings module without deepEqualJson.
    vi.resetModules();
    vi.doMock("@deepseek-ai/dsh-settings", () => RENAMED_SETTINGS_HOST);
    const { deepEqualJson } = await import("../src/host-compat.ts");

    // Then: structurally equal JSON compares equal and every divergence differs.
    expect(deepEqualJson({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(
      true,
    );
    expect(deepEqualJson(null, null)).toBe(true);
    expect(deepEqualJson("x", "x")).toBe(true);
    expect(deepEqualJson({ a: 1 }, { a: 2 })).toBe(false);
    expect(deepEqualJson({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(deepEqualJson([1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqualJson({ a: 1 }, null)).toBe(false);
  });

  it("delegates to the host brander and predicate when the host still exports them", async () => {
    // Given: the rc.6 settings surface this repo compiles against.
    vi.resetModules();
    const calls: string[] = [];
    vi.doMock("@deepseek-ai/dsh-settings", () => ({
      settingsNamespace: (value: string) => {
        calls.push(`ns:${value}`);
        return value;
      },
      deepEqualJson: (a: unknown, b: unknown) => {
        calls.push("deepEqualJson");
        return a === b;
      },
    }));

    // When: both are used.
    const { settingsNamespace, deepEqualJson } =
      await import("../src/host-compat.ts");
    expect(settingsNamespace("opencode-go")).toBe("opencode-go");
    expect(deepEqualJson(1, 1)).toBe(true);
    expect(deepEqualJson(1, 2)).toBe(false);

    // Then: the host implementations handled the calls, not the local fallbacks.
    expect(calls).toEqual(["ns:opencode-go", "deepEqualJson", "deepEqualJson"]);
  });
});
