/**
 * Loader-boundary extraction for the DSH web client bundles (test-only).
 *
 * The DSH web client packages ship as ModuleLoader bundles: the file is a
 * side-effect script whose only statement calls `window.__ModuleLoader__.load`
 * and DISCARDS the return — the loader's return value IS the module's
 * exports, and only the browser host's loader contract can read it. This
 * helper installs that contract (the `require` map serves the real ESM
 * modules) and extracts the typed classes from the loader return.
 *
 * The two `as` assertions at the bottom are the ONLY casts in the Task 7
 * test surface and they sit at a genuine trust boundary: the same handoff the
 * DSH web host performs when it consumes a bundle's `module.exports`. Each is
 * preceded by a runtime membership/function guard, so a malformed bundle
 * fails the test instead of producing an untyped value.
 */
import type { LocaleRuntime } from "@deepseek-ai/dsh-client-locale/client";
import type { SlotRegistry } from "@deepseek-ai/dsh-client-runtime/client";
import { isRecord } from "../../src/guards.ts";

declare global {
  interface Window {
    __ModuleLoader__?: {
      load(options: {
        id: string;
        factory: (require: (specifier: string) => unknown) => unknown;
      }): unknown;
    };
  }
}

const loaded = new Map<string, unknown>();

/**
 * Inert stand-in for the primitives kit's exports.
 *
 * The real `@deepseek-ai/dsh-client-ui-primitives` bundle cannot be loaded in
 * this repo: its package.json declares no dependencies even though
 * `lib/index.js` imports clsx, simple-icons, katex and friends, so nothing
 * resolves them here. The host's locale bundle requires the kit only to draw
 * an icon inside its language row, which this suite never mounts, so a lazy
 * component stub satisfies the bundle contract without dragging a whole
 * browser UI tree into jsdom.
 */
function createPrimitivesStub(): Record<string, unknown> {
  const components = new Map<string, () => null>();
  return new Proxy({} as Record<string, unknown>, {
    get: (_target, key) => {
      if (typeof key !== "string") return undefined;
      const existing = components.get(key);
      if (existing !== undefined) return existing;
      const inert = () => null;
      components.set(key, inert);
      return inert;
    },
  });
}

/** The `require` contract each bundle's factory consumes. */
async function installLoader(): Promise<void> {
  const cordis = await import("@deepseek-ai/cordis");
  const uiSlots = await import("@deepseek-ai/dsh-client-ui-slots");
  const react = await import("react");
  const jsxRuntime = await import("react/jsx-runtime");
  const clientStore = await import("@deepseek-ai/dsh-client-store");
  const primitives = createPrimitivesStub();
  let runtimeExports: unknown;
  window.__ModuleLoader__ = {
    load: ({ id, factory }) => {
      const cached = loaded.get(id);
      if (cached !== undefined) return cached;
      const exports = factory((specifier) => {
        switch (specifier) {
          case "@deepseek-ai/cordis":
            return cordis;
          case "@deepseek-ai/dsh-client-ui-slots":
            return uiSlots;
          case "react":
            return react;
          case "react/jsx-runtime":
            return jsxRuntime;
          // The host's locale bundle pulls in the client store (a plain ESM
          // package whose zustand/immer engine resolves here) and the
          // primitives kit, which is served as an inert stub because the real
          // bundle is not loadable in this repo (see createPrimitivesStub).
          case "@deepseek-ai/dsh-client-store":
            return clientStore;
          case "@deepseek-ai/dsh-client-ui-primitives":
            return primitives;
          case "@deepseek-ai/dsh-client-runtime/client": {
            if (runtimeExports === undefined) {
              throw new Error("test loader: runtime bundle not loaded yet");
            }
            return runtimeExports;
          }
          default:
            throw new Error(`test loader: unprovided module ${specifier}`);
        }
      });
      loaded.set(id, exports);
      return exports;
    },
  };
  await import("@deepseek-ai/dsh-client-runtime/client");
  runtimeExports = loaded.get("@deepseek-ai/dsh-client-runtime");
  await import("@deepseek-ai/dsh-client-locale/client");
}

/** A named member of a loaded bundle, verified to be a function. */
function bundleMember(id: string, name: string): unknown {
  const record = loaded.get(id);
  if (isRecord(record) && typeof record[name] === "function") {
    return record[name];
  }
  throw new Error(`test loader: ${id} does not export a function ${name}`);
}

export interface LoadedClientModules {
  readonly SlotRegistry: typeof SlotRegistry;
  readonly LocaleRuntime: typeof LocaleRuntime;
}

/** Install the loader and load the real bundles; returns their typed classes. */
export async function loadClientModules(): Promise<LoadedClientModules> {
  await installLoader();
  return {
    SlotRegistry: bundleMember(
      "@deepseek-ai/dsh-client-runtime",
      "SlotRegistry",
    ) as typeof SlotRegistry,
    LocaleRuntime: bundleMember(
      "@deepseek-ai/dsh-client-locale",
      "LocaleRuntime",
    ) as typeof LocaleRuntime,
  };
}
