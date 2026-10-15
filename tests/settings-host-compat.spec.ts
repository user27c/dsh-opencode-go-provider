/**
 * Host compatibility for the settings seam (DSH 0.2.0 upgrade).
 *
 * DSH 0.2.0 replaced the rc.6 versioned-section API (`settings.register` /
 * `settings.get`) with form policy (`settings.configure`). This bundle must
 * therefore probe the mounted service's runtime capability instead of trusting
 * the compiled-against type: a service that cannot serve a versioned section is
 * treated exactly like an absent one (the already-validated composition entry
 * stays authoritative), so the mount never rejects and the injected handler
 * never fails inside the host's containment.
 */
import { Context } from "@deepseek-ai/cordis";
import { LlmRuntime } from "@deepseek-ai/dsh-llm";
import type { SettingsProvider } from "@deepseek-ai/dsh-settings";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bootServices, mountPlugin } from "./helpers/context-harness.ts";
import { failClosedFetch } from "./helpers/fake-network.ts";

/**
 * The DSH 0.2.0 host settings service: form policy only. It deliberately owns
 * no `register`/`get`, which is exactly the shape `SettingsForms` has on that
 * host while the rc.6 types this repo compiles against still declare both.
 */
interface FormsOnlySettings {
  configure(): () => void;
}

function formsOnlySettings(): FormsOnlySettings {
  return { configure: () => () => {} };
}

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(
    homes.splice(0).map((home) => rm(home, { recursive: true, force: true })),
  );
});

interface HostBoot {
  readonly ctx: Context;
  readonly llm: LlmRuntime;
  /** Errors the host contained and reported through the Cordis logger. */
  readonly contained: readonly string[];
}

/**
 * Boot the host seams the plugin needs with a settings service that only knows
 * `configure`, optionally mounting that service after the plugin (the inject
 * path) instead of before it (the synchronous mount path).
 */
async function bootFormsOnlyHost(options: {
  readonly settingsAfterMount: boolean;
}): Promise<HostBoot> {
  const home = mkdtempSync(
    join(tmpdir(), "dsh-opencode-go-provider-forms-host-"),
  );
  homes.push(home);
  const services = await bootServices({
    withSettings: false,
    fetch: failClosedFetch(),
    home,
  });
  const { ctx, llm } = services;
  const contained: string[] = [];
  ctx.logger.error = (...args: unknown[]) => {
    contained.push(args.map((arg) => String(arg)).join(" "));
  };
  const forms = formsOnlySettings();
  // The host type this repo compiles against (rc.6 `SettingsProvider`) no
  // longer describes what DSH 0.2.0 mounts; providing the real shape is the
  // same trust boundary the host crosses at load time.
  const provideSettings = (): void => {
    ctx.provide("settings", forms as unknown as SettingsProvider);
  };
  if (!options.settingsAfterMount) provideSettings();
  const fiber = mountPlugin(ctx);
  await fiber;
  if (options.settingsAfterMount) {
    provideSettings();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { ctx, llm, contained };
}

describe("settings service without the versioned-section API", () => {
  it("mounts against a forms-only settings service and keeps the entry authoritative", async () => {
    // Given: the DSH 0.2.0 settings service is already mounted.
    // When: the plugin mounts.
    const { llm } = await bootFormsOnlyHost({ settingsAfterMount: false });
    // Then: the route/directory topology exists from the validated entry.
    expect(llm.listProviders()).toEqual([
      { id: "opencode-go", name: "OpenCode Go" },
    ]);
  });

  it("never fails the injected handler when the forms-only service arrives later", async () => {
    // Given: the plugin mounted with no settings service at all.
    // When: a forms-only settings service appears afterwards.
    const { contained, llm } = await bootFormsOnlyHost({
      settingsAfterMount: true,
    });
    // Then: the host contained no failure from the injected handler and the
    // route topology is untouched.
    expect(contained).toEqual([]);
    expect(llm.listProviders()).toEqual([
      { id: "opencode-go", name: "OpenCode Go" },
    ]);
  });
});
