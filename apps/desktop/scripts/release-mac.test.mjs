// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_KEYCHAIN_PROFILE,
  buildReleasePackageArgs,
  isStableSemver,
  resolveReleaseEnv,
} from "./release-mac.mjs";

describe("isStableSemver", () => {
  it("accepts clean X.Y.Z release versions", () => {
    expect(isStableSemver("0.19.1")).toBe(true);
    expect(isStableSemver("1.2.3")).toBe(true);
  });

  it("rejects dirty, git-describe distance, and empty versions", () => {
    expect(isStableSemver("0.19.1-3-g1234abcd")).toBe(false);
    expect(isStableSemver("0.19.1-dirty")).toBe(false);
    expect(isStableSemver("")).toBe(false);
    expect(isStableSemver(null)).toBe(false);
  });
});

describe("buildReleasePackageArgs", () => {
  it("defaults to macOS arm64 with --publish always", () => {
    expect(buildReleasePackageArgs([])).toEqual({
      allowPrerelease: false,
      packageArgs: ["--mac", "--arm64", "--publish", "always"],
    });
  });

  it("strips pnpm separator and preserves explicit arch and publish overrides", () => {
    expect(
      buildReleasePackageArgs(["--", "--x64", "--arm64", "--publish", "never"]),
    ).toEqual({
      allowPrerelease: false,
      packageArgs: ["--mac", "--x64", "--arm64", "--publish", "never"],
    });
  });

  it("consumes --allow-prerelease without forwarding it to electron-builder", () => {
    expect(buildReleasePackageArgs(["--", "--allow-prerelease"])).toEqual({
      allowPrerelease: true,
      packageArgs: ["--mac", "--arm64", "--publish", "always"],
    });
  });
});

describe("resolveReleaseEnv", () => {
  it("defaults to the multica-notary keychain profile and resolves GH_TOKEN via gh", () => {
    const resolveGhToken = vi.fn(() => "gho_test_token");
    const env = resolveReleaseEnv({}, { resolveGhToken });
    expect(env.APPLE_KEYCHAIN_PROFILE).toBe(DEFAULT_KEYCHAIN_PROFILE);
    expect(env.APPLE_TEAM_ID).toBeUndefined();
    expect(env.GH_TOKEN).toBe("gho_test_token");
    expect(env.GITHUB_TOKEN).toBe("gho_test_token");
    expect(env.EP_GH_IGNORE_TIME).toBe("true");
    expect(resolveGhToken).toHaveBeenCalledTimes(1);
  });

  it("preserves explicit APPLE_TEAM_ID credentials and existing GH_TOKEN", () => {
    const resolveGhToken = vi.fn(() => "unused");
    const env = resolveReleaseEnv(
      {
        APPLE_ID: "dev@example.com",
        APPLE_APP_SPECIFIC_PASSWORD: "xxxx",
        APPLE_TEAM_ID: "RCGCA8B6C7",
        GH_TOKEN: "existing_token",
      },
      { resolveGhToken },
    );
    expect(env.APPLE_KEYCHAIN_PROFILE).toBeUndefined();
    expect(env.APPLE_TEAM_ID).toBe("RCGCA8B6C7");
    expect(env.GH_TOKEN).toBe("existing_token");
    expect(resolveGhToken).not.toHaveBeenCalled();
  });

  it("throws when GH_TOKEN is missing and gh auth token returns empty", () => {
    expect(() =>
      resolveReleaseEnv({}, { resolveGhToken: () => "" }),
    ).toThrow(/GH_TOKEN/);
  });
});
