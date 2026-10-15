/**
 * pi-ai compatibility projection (2026-10-14 adaptive-thinking fix).
 *
 * The Go gateway serves Anthropic Messages routes over the adaptive-thinking
 * transport: `thinking.type: "enabled"` (budget based) is rejected with
 * `invalid_request_error` for claude-haiku-5-5, qwen3.8-flash and qwen3.8-max,
 * while `thinking.type: "adaptive"` plus `output_config.effort` is accepted.
 * pi-ai's `compat.forceAdaptiveThinking` is the flag that selects that
 * encoding, so every anthropic-messages catalog entry must project it while the
 * openai-compatible transports stay untouched.
 */
import { describe, expect, it } from "vitest";
import { isRecord } from "../src/guards.ts";
import { toPiModel } from "../src/provider.ts";
import { catalogModelFor } from "./helpers/adapter-fixtures.ts";

/**
 * The projected `compat.forceAdaptiveThinking` flag, or undefined when the
 * model carries no compat block. Read structurally: the projected `compat`
 * member depends on which protocol the entry names.
 */
function adaptiveFlag(model: unknown): unknown {
  if (!isRecord(model))
    throw new Error("test setup: projected model is not an object");
  if (!isRecord(model.compat)) return undefined;
  return model.compat.forceAdaptiveThinking;
}

describe("toPiModel compat projection", () => {
  it("forces adaptive thinking for an anthropic-messages catalog entry", () => {
    // Given: a shipped anthropic-messages entry (the protocol qwen/claude use).
    const model = catalogModelFor(
      "anthropic-messages",
      "https://opencode.ai/zen/go",
      "minimax-m2.5",
    );
    // When: it is projected into the pi-ai model vocabulary.
    // Then: the adaptive-thinking compatibility flag is set.
    expect(adaptiveFlag(toPiModel(model))).toBe(true);
  });

  it("carries exactly the adaptive-thinking flag in the compat block", () => {
    // Then: the flag is the whole compat block for this protocol.
    const model = catalogModelFor(
      "anthropic-messages",
      "https://opencode.ai/zen/go",
      "minimax-m3",
    );
    expect(toPiModel(model).compat).toEqual({ forceAdaptiveThinking: true });
  });

  it("leaves the openai-compatible transports without compat flags", () => {
    // Given: entries on both openai-compatible protocols.
    const completions = catalogModelFor(
      "openai-completions",
      "https://opencode.ai/zen/go/v1",
    );
    const responses = catalogModelFor(
      "openai-responses",
      "https://opencode.ai/zen/go/v1",
    );
    // Then: neither carries the Anthropic-only flag.
    expect(adaptiveFlag(toPiModel(completions))).toBeUndefined();
    expect(adaptiveFlag(toPiModel(responses))).toBeUndefined();
  });
});
