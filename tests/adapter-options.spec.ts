/**
 * Task 5 remediation: GenerateOptions field contract (red-first).
 *
 * Every field of the current public `GenerateOptions` type is either mapped
 * with observable wire semantics or rejected pre-network with a stable code.
 * `purpose` has no documented pi-ai public field with exact semantics, so it
 * is rejected explicitly rather than silently ignored.
 */
import { describe, expect, it } from "vitest";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";
import { ReasoningEffortId } from "@deepseek-ai/dsh-llm";
import { UNSUPPORTED_OPTION } from "../src/errors.ts";
import { requestsPath, sseHeaders, startMock } from "./helpers/mock-server.ts";
import { completionsTextStream, USAGE } from "./helpers/sse-payloads.ts";
import {
  FIXTURE_MODELS,
  WIRE_NDJSON_PATH,
  collect,
  catalogModelFor,
  makeAdapter,
  optionsFor,
  terminalCode,
  userMessage,
} from "./helpers/adapter-fixtures.ts";

describe("GenerateOptions.purpose", () => {
  it.each(["compaction", "session-title"] as const)(
    "rejects purpose %s with UNSUPPORTED_OPTION before network",
    async (purpose) => {
      const mock = await startMock(WIRE_NDJSON_PATH, () => undefined);
      try {
        const adapter = makeAdapter(() => [catalogModelFor("openai-completions", mock.baseUrl)], { timeoutMs: 250 });
        const collected = await collect(
          adapter.stream({
            ...optionsFor(FIXTURE_MODELS["openai-completions"], {
              purpose,
              messages: [userMessage("hi")],
            }),
          }),
        );
        expect(terminalCode(collected)).toBe(UNSUPPORTED_OPTION);
        expect(mock.requests).toHaveLength(0);
      } finally {
        await mock.close();
      }
    },
  );
});

describe("supported GenerateOptions fields reach the wire", () => {
  it("maps system, temperature, maxTokens and a supported reasoningEffort into the completions request", async () => {
    const bodies: string[] = [];
    const mock = await startMock(WIRE_NDJSON_PATH, async (request, response, context) => {
      context.setProtocol("openai-completions");
      bodies.push(await context.body());
      if (requestsPath(request.url, "openai-completions")) {
        sseHeaders(response);
        response.write(completionsTextStream(USAGE.completions));
        response.end();
        return;
      }
      response.statusCode = 404;
      response.end("wrong path");
    });
    try {
      const adapter = makeAdapter(() => [catalogModelFor("openai-completions", mock.baseUrl)]);
      const collected = await collect(
        adapter.stream({
          ...optionsFor(FIXTURE_MODELS["openai-completions"], {
            system: "You are the wire-probe assistant.",
            temperature: 0.5,
            maxTokens: 128,
            reasoningEffort: ReasoningEffortId("medium"),
            messages: [userMessage("hi")],
          }),
        }),
      );
      expect(terminalCode(collected)).toBeUndefined();
      expect(bodies).toHaveLength(1);
      const body = bodies[0] ?? "";
      expect(body).toContain("You are the wire-probe assistant.");
      expect(body).toContain('"temperature":0.5');
      expect(body).toContain('"max_completion_tokens":128');
      expect(body).toContain('"reasoning_effort":"medium"');
    } finally {
      await mock.close();
    }
  });
});

/**
 * A DSH 0.2.0-rc.2 `GenerateOptions` addition the pinned rc.6 dev dependency
 * does not declare yet: the host's session-folded tool history used for route
 * projection. The loop-built request always carries it, so the adapter must
 * recognise it instead of refusing the whole request.
 */
function withToolHistory(options: GenerateOptions) {
  return {
    ...options,
    toolHistory: {
      tools: [] as readonly never[],
      updates: [] as readonly {
        readonly messageId: string;
        readonly additions: readonly never[];
      }[],
    },
  };
}

describe("GenerateOptions.toolHistory", () => {
  it("accepts the host's route-projection history instead of rejecting the request", async () => {
    const bodies: string[] = [];
    const mock = await startMock(
      WIRE_NDJSON_PATH,
      async (request, response, context) => {
        context.setProtocol("openai-completions");
        bodies.push(await context.body());
        if (requestsPath(request.url, "openai-completions")) {
          sseHeaders(response);
          response.write(completionsTextStream(USAGE.completions));
          response.end();
          return;
        }
        response.statusCode = 404;
        response.end("wrong path");
      },
    );
    try {
      const adapter = makeAdapter(() => [
        catalogModelFor("openai-completions", mock.baseUrl),
      ]);
      const collected = await collect(
        adapter.stream(
          withToolHistory(
            optionsFor(FIXTURE_MODELS["openai-completions"], {
              messages: [userMessage("hi")],
            }),
          ),
        ),
      );
      // Accepted, not refused: the request reaches the wire and completes.
      expect(terminalCode(collected)).toBeUndefined();
      expect(mock.requests).toHaveLength(1);
      expect(bodies).toHaveLength(1);
      // The history is a host-side projection input; it adds no wire field.
      expect(bodies[0] ?? "").not.toContain("toolHistory");
    } finally {
      await mock.close();
    }
  });
});


/**
 * pi-ai 0.87.1 requires the OpenCode gateways to be told the conversation: the
 * `x-opencode-session` header, derived from `GenerateOptions.sessionId`, is
 * what makes the Go gateway route the request. pi-ai ships
 * `withOpenCodeSessionHeader` for exactly this; a provider that bypasses its
 * `opencodeGoProvider` factory (this adapter builds its own catalog-backed
 * provider) must apply it itself or every request answers 400 MissingSessionID.
 */
const SESSION_ID = "sess-t11-header-probe" as NonNullable<GenerateOptions["sessionId"]>;

describe("OpenCode per-conversation routing header", () => {
  it("sends x-opencode-session from options.sessionId", async () => {
    const seen: (string | undefined)[] = [];
    const mock = await startMock(WIRE_NDJSON_PATH, async (request, response, context) => {
      context.setProtocol("openai-completions");
      const raw = request.headers["x-opencode-session"];
      seen.push(Array.isArray(raw) ? raw[0] : raw);
      if (requestsPath(request.url, "openai-completions")) {
        sseHeaders(response);
        response.write(completionsTextStream(USAGE.completions));
        response.end();
        return;
      }
      response.statusCode = 404;
      response.end("wrong path");
    });
    try {
      const adapter = makeAdapter(() => [catalogModelFor("openai-completions", mock.baseUrl)]);
      const collected = await collect(
        adapter.stream({
          ...optionsFor(FIXTURE_MODELS["openai-completions"], {
            sessionId: SESSION_ID,
            messages: [userMessage("hi")],
          }),
        }),
      );
      expect(terminalCode(collected)).toBeUndefined();
      expect(seen).toEqual([SESSION_ID]);
    } finally {
      await mock.close();
    }
  });
});
