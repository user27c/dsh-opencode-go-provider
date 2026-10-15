/**
 * Exhaustive `GenerateOptions` field audit for the OpenCode Go adapter.
 *
 * Every field of the current public `GenerateOptions` type is either supported
 * (mapped with observable wire semantics elsewhere in the adapter), folded away
 * by the host before dispatch (recognised here and left to the host, e.g.
 * `toolHistory`), or rejected here pre-network with a stable code; an unknown
 * key is refused loudly rather than silently ignored, so a future field
 * addition cannot pass unnoticed.
 */
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";
import { UNSUPPORTED_OPTION, llmError } from "./errors.ts";

/** Every field of the current public `GenerateOptions` type, audited. */
const SUPPORTED_OPTION_KEYS = [
  "provider",
  "model",
  "reasoningEffort",
  "messages",
  "system",
  "tools",
  // DSH 0.2.0-rc.2 addition: the host's session-folded tool history, used for
  // route projection before dispatch. It has no pi-ai wire field of its own —
  // the host already folds it into `messages`/`tools` (and, because this
  // adapter advertises no `toolUpdate` capability, the history is never even
  // consulted), so omission leaves "complete declarations without tool
  // updates". Recognise it; never refuse it.
  "toolHistory",
  "temperature",
  "maxTokens",
  "stop",
  "signal",
  "sessionId",
  "purpose",
] as const;

/** Reject any request option this adapter cannot express, before network. */
export function assertSupportedOptions(options: GenerateOptions): void {
  for (const key of Object.keys(options)) {
    if (!SUPPORTED_OPTION_KEYS.some((known) => known === key)) {
      throw llmError(`opencode-go does not support GenerateOptions.${key}`, UNSUPPORTED_OPTION);
    }
  }
  if (options.stop !== undefined) {
    throw llmError("opencode-go does not support GenerateOptions.stop", UNSUPPORTED_OPTION);
  }
  if (options.purpose !== undefined) {
    throw llmError(
      `opencode-go does not support GenerateOptions.purpose "${options.purpose}"`,
      UNSUPPORTED_OPTION,
    );
  }
}
