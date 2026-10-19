/**
 * Curated model patches (Plan Task: publish live ids models.dev cannot describe).
 *
 * `patches.json` carries fully derived catalog entries keyed by id, each with
 * the evidence that justifies it. These specs pin the boundary parser, the
 * canonical round-trip and the reconcile behaviour: a curated id on the live
 * list is published instead of quarantined, an uncurated one still quarantines.
 */
import { describe, expect, it } from "vitest";
import { renderPatchesFile } from "../src/catalog.ts";
import { reconcile } from "../src/reconcile.ts";
import { parsePatchesFile } from "../src/state-file.ts";
import { makeModel, makeProvider } from "./helpers/catalog-fixtures.ts";

const NOW = new Date("2026-10-19T00:00:00.000Z");

const EVIDENCE = "live 2026-10-19; chat/completions probe returned HTTP 200";
const MODEL = {
  id: "glm-5.1",
  name: "GLM-5.1",
  family: "glm",
  protocol: "openai-completions",
  provider: "opencode-go",
  baseUrl: "https://opencode.ai/inference/go/openai/v1",
  input: ["text"],
  contextWindow: 1_000_000,
  maxTokens: 131_072,
  reasoning: true,
  reasoningOptions: [{ kind: "effort", values: ["high", "max"] }],
  interleaved: { field: "reasoning_content" },
};

function patchesJson(
  modelsById: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    baseUrlByProtocol: {},
    modelsById: {
      "glm-5.1": { model: MODEL, evidence: EVIDENCE },
      ...modelsById,
    },
  };
}

describe("patches.modelsById", () => {
  it("parses a curated entry and keeps its evidence", () => {
    const patches = parsePatchesFile(patchesJson());
    const entry = patches.modelsById.get("glm-5.1");
    expect(entry?.model.name).toBe("GLM-5.1");
    expect(entry?.model.contextWindow).toBe(1_000_000);
    expect(entry?.evidence).toBe(EVIDENCE);
  });

  it("defaults to an empty map when the key is absent", () => {
    expect(parsePatchesFile({}).modelsById.size).toBe(0);
  });

  it("refuses a non-object modelsById", () => {
    expect(() => parsePatchesFile(patchesJson())).not.toThrow();
    expect(() => parsePatchesFile({ modelsById: [] })).toThrow(
      "modelsById must be an object when present",
    );
  });

  it("refuses an unsafe or mismatched key", () => {
    expect(() =>
      parsePatchesFile({
        modelsById: { "Bad Id": { model: MODEL, evidence: EVIDENCE } },
      }),
    ).toThrow("is not a safe canonical model id");
    expect(() =>
      parsePatchesFile({
        modelsById: { "glm-5.2": { model: MODEL, evidence: EVIDENCE } },
      }),
    ).toThrow('curated model "glm-5.2" must declare its own id');
  });

  it("refuses a missing model or an empty evidence string", () => {
    expect(() =>
      parsePatchesFile({ modelsById: { "glm-5.1": { evidence: EVIDENCE } } }),
    ).toThrow("must carry a valid model and a nonempty evidence string");
    expect(() =>
      parsePatchesFile({
        modelsById: { "glm-5.1": { model: MODEL, evidence: "" } },
      }),
    ).toThrow("must carry a valid model and a nonempty evidence string");
  });

  it("renders canonical bytes that parse back to the same patches", () => {
    const patches = parsePatchesFile(patchesJson());
    const text = renderPatchesFile(patches);
    expect(text.endsWith("\n")).toBe(true);
    expect(parsePatchesFile(JSON.parse(text))).toEqual(patches);
  });

  it("publishes a curated live id instead of quarantining it", () => {
    const provider = makeProvider({ alpha: makeModel("alpha") });
    const result = reconcile({
      provider,
      liveIds: ["alpha", "glm-5.1", "zeta"],
      patches: parsePatchesFile(patchesJson()),
      previous: { models: [], quarantine: [], deprecated: [] },
      now: NOW,
    });
    expect(result.catalog.map((model) => model.id)).toEqual([
      "alpha",
      "glm-5.1",
    ]);
    expect(result.quarantine.map((record) => record.id)).toEqual(["zeta"]);
    expect(result.quarantine[0]?.reasonCode).toBe("NO_MODELS_DEV_METADATA");
  });
});
