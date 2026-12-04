import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  getEncryptionKeyHex,
  getMetaGraphApiVersion,
  getMissingInstagramOAuthEnv,
  isDemoHostname,
  requireEnv,
} from "../lib/env";

beforeEach(() => {
  vi.unstubAllEnvs();
});

describe("environment helpers", () => {
  it("requires missing variables", () => {
    expect(() => requireEnv("MISSING_TEST_ENV")).toThrow(
      "MISSING_TEST_ENV environment variable is required"
    );
  });

  it("validates the encryption key format", () => {
    vi.stubEnv("ENCRYPTION_KEY", "not-hex");
    expect(() => getEncryptionKeyHex()).toThrow(
      "ENCRYPTION_KEY must be a 32-byte hex string"
    );
  });

  it("defaults Meta Graph API version in one place", () => {
    expect(getMetaGraphApiVersion()).toBe("v25.0");
    vi.stubEnv("META_GRAPH_API_VERSION", "v26.0");
    expect(getMetaGraphApiVersion()).toBe("v26.0");
  });

  it("asks for the variables of the login new connections will use", () => {
    vi.stubEnv("ENCRYPTION_KEY", "a".repeat(64));
    vi.stubEnv("NEXTAUTH_SECRET", "secret");
    vi.stubEnv("INSTAGRAM_APP_ID", "ig");
    vi.stubEnv("INSTAGRAM_APP_SECRET", "ig-secret");
    vi.stubEnv("META_APP_ID", "");
    vi.stubEnv("FACEBOOK_APP_SECRET", "");
    vi.stubEnv("META_LOGIN_CONFIG_ID", "");
    expect(getMissingInstagramOAuthEnv()).toEqual([]);

    vi.stubEnv("META_LOGIN_CONFIG_ID", "config");
    expect(getMissingInstagramOAuthEnv()).toEqual([
      "META_APP_ID",
      "FACEBOOK_APP_SECRET",
    ]);
  });
});

describe("demo hosts", () => {
  it("matches the public demo domains", () => {
    expect(isDemoHostname("openreply.diwen.dev")).toBe(true);
    expect(isDemoHostname("openreply.dev")).toBe(true);
    expect(isDemoHostname("www.openreply.dev")).toBe(true);
    expect(isDemoHostname("OpenReply.dev")).toBe(true);
  });

  it("never matches a self-hosted domain", () => {
    expect(isDemoHostname("localhost")).toBe(false);
    expect(isDemoHostname("replies.example.com")).toBe(false);
    expect(isDemoHostname("notopenreply.dev")).toBe(false);
    expect(isDemoHostname("openreply.dev.example.com")).toBe(false);
  });
});
