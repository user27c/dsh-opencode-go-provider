/**
 * Construction of the pi-ai `Provider` that backs the `opencode-go` route.
 *
 * The wire protocol is selected per model strictly from the catalog entry's
 * `api` field: `createProvider` dispatches on `model.api` through the protocol
 * table, so a model reaches exactly the transport its catalog metadata names —
 * no id prefixes, no provider-name heuristics, no endpoint probing.
 *
 * Every protocol is wrapped with pi-ai's `withOpenCodeSessionHeader`: the
 * OpenCode gateways require the per-conversation `x-opencode-session` header
 * (without it they answer 400 MissingSessionID), and this adapter builds its
 * own catalog-backed provider instead of using pi-ai's `opencodeGoProvider`
 * factory, so the wrapper is applied here.
 *
 * Credentials never enter this module's storage. The harness resolves the
 * route's key through its own seam and hands it over as a per-request stream
 * option, which pi-ai treats as the highest-priority auth override.
 */
import { createProvider, type Provider } from "@earendil-works/pi-ai";
import type { ApiKeyAuth, Model } from "@earendil-works/pi-ai";
import type { ProviderStreams } from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { withOpenCodeSessionHeader } from "@earendil-works/pi-ai/providers/opencode-headers";
import { DISPLAY_NAME, PROVIDER_ROUTE } from "./contract.ts";
import { UNSUPPORTED_PROTOCOL, llmError } from "./errors.ts";
import type { CatalogModel, ModalityLiteral, Protocol } from "./types.ts";

/** The one protocol table: catalog `api` values to pi-ai API implementations. */
const PROTOCOLS: Readonly<Record<Protocol, ProviderStreams>> = {
  "openai-completions": withOpenCodeSessionHeader(openAICompletionsApi()),
  "openai-responses": withOpenCodeSessionHeader(openAIResponsesApi()),
  "anthropic-messages": withOpenCodeSessionHeader(anthropicMessagesApi()),
};

/** Zero rates for a catalog entry that carries no cost metadata. */
const NO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } as const;

/** Narrow catalog modalities to the pi-ai vocabulary, text as the floor. */
function toPiInput(
  input: readonly ModalityLiteral[] | undefined,
): ("text" | "image")[] {
  const narrowed = (input ?? []).filter(
    (modality): modality is "text" | "image" =>
      modality === "text" || modality === "image",
  );
  return narrowed.length === 0 ? ["text"] : [...narrowed];
}

/** Map catalog pricing into the pi-ai cost shape (tiers translate threshold → inputTokensAbove). */
function toPiCost(cost: CatalogModel["cost"]): Model<Protocol>["cost"] {
  if (cost === undefined) return { ...NO_COST };
  return {
    input: cost.input,
    output: cost.output,
    cacheRead: cost.cacheRead ?? 0,
    cacheWrite: cost.cacheWrite ?? 0,
    ...(cost.tiers === undefined
      ? {}
      : {
          tiers: cost.tiers.map((tier) => ({
            input: tier.input,
            output: tier.output,
            cacheRead: tier.cacheRead ?? 0,
            cacheWrite: tier.cacheWrite ?? 0,
            inputTokensAbove: tier.threshold,
          })),
        }),
  };
}

/** Synthesize pi-ai thinkingLevelMap from catalog reasoningOptions. */
function toThinkingLevelMap(
  model: CatalogModel,
): Model<Protocol>["thinkingLevelMap"] | undefined {
  if (!model.reasoning) return undefined;
  const effort = model.reasoningOptions?.find((opt) => opt.kind === "effort");
  if (effort !== undefined && effort.values.length > 0) {
    const allowed = new Set(effort.values);
    const map: Record<string, string | null> = {};
    for (const lvl of [
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ] as const) {
      map[lvl] = allowed.has(lvl) ? lvl : null;
    }
    return map as Model<Protocol>["thinkingLevelMap"];
  }
  // toggle-only reasoning (no effort values): hide all effort levels
  return {
    minimal: null,
    low: null,
    medium: null,
    high: null,
    xhigh: null,
    max: null,
  } as Model<Protocol>["thinkingLevelMap"];
}

/**
 * pi-ai compatibility flags for one catalog entry's wire protocol.
 *
 * The Go gateway serves Anthropic Messages routes over the adaptive-thinking
 * transport: `thinking.type: "enabled"` (budget based) is rejected with
 * `invalid_request_error` ("... is not supported for this model. Use
 * `thinking.type.adaptive` and `output_config.effort` ...") while
 * `thinking.type: "adaptive"` plus `output_config.effort` is accepted.
 * Verified against the live gateway with an `x-opencode-session` header:
 * claude-haiku-5-5, qwen3.8-flash and qwen3.8-max hard-fail on "enabled";
 * minimax-m2.7, minimax-m3 and qwen3.7-plus accept both encodings. Forcing
 * adaptive for every Anthropic Messages route therefore keeps the budget-based
 * models working while making the adaptive-only ones reachable again.
 */
function toPiCompat(model: CatalogModel): Model<Protocol>["compat"] {
  if (model.protocol !== "anthropic-messages") return undefined;
  return { forceAdaptiveThinking: true };
}

/** Project one embedded catalog entry into the pi-ai model vocabulary. */
export function toPiModel(model: CatalogModel): Model<Protocol> {
  const thinkingLevelMap = toThinkingLevelMap(model);
  const compat = toPiCompat(model);
  return {
    id: model.id,
    name: model.name,
    api: model.protocol,
    provider: PROVIDER_ROUTE,
    baseUrl: model.baseUrl,
    reasoning: model.reasoning,
    ...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
    ...(compat === undefined ? {} : { compat }),
    input: toPiInput(model.input),
    cost: toPiCost(model.cost),
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
  };
}

/**
 * Api-key auth for a route the harness authenticates itself. pi-ai calls this
 * after the adapter has already resolved the route's credential, so the key
 * arrives in the per-request credential, never in provider storage.
 */
function harnessApiKeyAuth(name: string): ApiKeyAuth {
  return {
    name,
    resolve: ({ credential }) =>
      Promise.resolve({
        auth: credential?.key === undefined ? {} : { apiKey: credential.key },
        source: name,
      }),
  };
}

/**
 * Build the single-route pi-ai provider from the embedded catalog. Protocol
 * dispatch is entirely per-model `api`, so the catalog metadata is the sole
 * transport selector; a catalog entry naming a protocol this bundle cannot
 * serve fails at build time with a stable typed code.
 * @param models - the embedded catalog entries.
 * @returns the provider to register in the adapter's `Models` collection.
 */
export function buildProvider(models: readonly CatalogModel[]): Provider {
  for (const model of models) {
    if (PROTOCOLS[model.protocol] === undefined) {
      throw llmError(
        `opencode-go catalog entry "${model.id}" names protocol "${model.protocol}", which this bundle cannot serve`,
        UNSUPPORTED_PROTOCOL,
      );
    }
  }
  return createProvider({
    id: PROVIDER_ROUTE,
    name: DISPLAY_NAME,
    auth: { apiKey: harnessApiKeyAuth(DISPLAY_NAME) },
    models: models.map(toPiModel),
    api: PROTOCOLS,
  });
}
