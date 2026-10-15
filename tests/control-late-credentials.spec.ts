/**
 * Late-mounted credentials service (DSH 0.2.0 host composition).
 *
 * The control seam must observe the credentials service the Host actually
 * mounts, whenever it mounts: `mountControl` snapshotted `ctx.get("credentials")`
 * once at mount time, so a Host that composed the service after this row froze
 * `status.configured` at `false` for the whole process — while `resolveApiKey`,
 * which re-resolves per call, handed the very same process a usable key and the
 * catalog refreshed successfully. These tests pin the per-call policy the seam
 * documents: a service appearing after the mount is observed, and a still-absent
 * service keeps reporting unconfigured and refusing writes.
 */
import {
  CredentialProvider,
  credentialRef,
} from "@deepseek-ai/dsh-credentials";
import type {
  CredentialInfo,
  CredentialRef,
  ResolvedCredential,
} from "@deepseek-ai/dsh-credentials";
import { describe, expect, it } from "vitest";
import { boot, requireControl } from "./helpers/context-harness.ts";
import type { SyncFetch } from "../src/sync.ts";

const REF = credentialRef("OPENCODE_GO_API_KEY");
const FAKE_KEY = "sk-late-mounted-fake-key-0123456789";

/** Credentials service double reporting the `file` source the local provider reports. */
class LateCredentials extends CredentialProvider {
  private readonly store = new Map<string, string>();

  resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined> {
    const value = this.store.get(ref);
    return Promise.resolve(
      value === undefined ? undefined : { value, source: "file" },
    );
  }

  describe(ref: CredentialRef): Promise<CredentialInfo> {
    return Promise.resolve(
      this.store.has(ref)
        ? { configured: true, source: "file", writable: true }
        : { configured: false, writable: true },
    );
  }

  set(ref: CredentialRef, value: string): Promise<void> {
    this.store.set(ref, value);
    return Promise.resolve();
  }

  unset(ref: CredentialRef): Promise<void> {
    this.store.delete(ref);
    return Promise.resolve();
  }
}

describe("credentials mounted after the provider row", () => {
  it("status follows a credentials service that appears later", async () => {
    // Given: a fetch that never settles, so no refresh outcome can mask the
    // credential facts, and a row mounted with no credentials service at all.
    const hanging: SyncFetch = () => new Promise(() => undefined);
    const services = await boot({ withCredentials: false, fetch: hanging });
    const control = requireControl(services.ctx);
    try {
      const before = await control.status();
      expect(before.configured).toBe(false);
      expect(before.configuredSource).toBeUndefined();

      // When: the Host mounts the credentials service afterwards and stores the key.
      const credentials = new LateCredentials(services.ctx);
      await credentials.set(REF, FAKE_KEY);

      // Then: the seam reports what the per-operation policy already resolves.
      const after = await control.status();
      expect(after.configured).toBe(true);
      expect(after.configuredSource).toBe("file");
    } finally {
      await services.fiber.dispose();
    }
  });

  it("keeps reporting unconfigured and refuses writes while no service is mounted", async () => {
    // Given: a row mounted with no credentials service at all.
    const hanging: SyncFetch = () => new Promise(() => undefined);
    const services = await boot({ withCredentials: false, fetch: hanging });
    const control = requireControl(services.ctx);
    try {
      // Then: nothing resolves, nothing is written, and status stays unconfigured.
      expect((await control.status()).configured).toBe(false);
      expect((await control.connect(FAKE_KEY)).kind).toBe("store-failed");
      expect((await control.disconnect()).kind).toBe("store-failed");
      expect((await control.status()).configured).toBe(false);
    } finally {
      await services.fiber.dispose();
    }
  });
});
