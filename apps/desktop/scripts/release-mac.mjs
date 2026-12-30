#!/usr/bin/env node
// Local macOS release wrapper around scripts/package.mjs.
// Uses a macOS Keychain notarytool profile (default: "multica-notary") and the
// active `gh` CLI token so maintainers can publish notarized releases with one
// command instead of passing plaintext credentials on every release.

import { execFileSync, spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveVersion,
  hasMacNotarizeCredentials,
  stripLeadingSeparator,
} from "./package.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(here, "..");
const packageScript = resolve(here, "package.mjs");

export const DEFAULT_KEYCHAIN_PROFILE = "multica-notary";

const ARCH_FLAGS = new Set(["--arm64", "--x64", "--universal"]);
const MAC_FLAGS = new Set(["--mac", "--macos", "-m"]);

export function isStableSemver(version) {
  return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version);
}

export function buildReleasePackageArgs(rawArgv) {
  const cleaned = stripLeadingSeparator(rawArgv);
  let allowPrerelease = false;
  const passthrough = [];

  for (const token of cleaned) {
    if (token === "--allow-prerelease") {
      allowPrerelease = true;
      continue;
    }
    passthrough.push(token);
  }

  const hasMacFlag = passthrough.some((token) => MAC_FLAGS.has(token));
  const hasArchFlag = passthrough.some((token) => ARCH_FLAGS.has(token));
  const hasPublishFlag = passthrough.some(
    (token) => token === "--publish" || token.startsWith("--publish="),
  );

  const packageArgs = [];
  if (!hasMacFlag) packageArgs.push("--mac");
  if (!hasArchFlag) packageArgs.push("--arm64");
  packageArgs.push(...passthrough);
  if (!hasPublishFlag) packageArgs.push("--publish", "always");

  return { allowPrerelease, packageArgs };
}

function readGhAuthToken() {
  try {
    return execFileSync("gh", ["auth", "token"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return "";
  }
}

export function resolveReleaseEnv(
  env = process.env,
  { resolveGhToken = readGhAuthToken } = {},
) {
  const nextEnv = { ...env };

  if (!hasMacNotarizeCredentials(nextEnv)) {
    nextEnv.APPLE_KEYCHAIN_PROFILE = DEFAULT_KEYCHAIN_PROFILE;
  }

  if (!nextEnv.GH_TOKEN && !nextEnv.GITHUB_TOKEN) {
    const token = resolveGhToken();
    if (!token) {
      throw new Error(
        "[release-mac] GH_TOKEN is not set and `gh auth token` returned empty. " +
          "Run `gh auth login` first or export GH_TOKEN.",
      );
    }
    nextEnv.GH_TOKEN = token;
    nextEnv.GITHUB_TOKEN = token;
  }

  if (!nextEnv.EP_GH_IGNORE_TIME) {
    nextEnv.EP_GH_IGNORE_TIME = "true";
  }

  return nextEnv;
}

function verifyKeychainProfile(profile) {
  const probe = spawnSync(
    "xcrun",
    ["notarytool", "history", "--keychain-profile", profile],
    { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
  if (probe.status === 0) return;

  const output = `${probe.stdout ?? ""}\n${probe.stderr ?? ""}`;
  if (/keychain|credential|password item/i.test(output)) {
    console.error(
      `[release-mac] Keychain notarytool profile "${profile}" was not found.\n` +
        "Store it once in your macOS Keychain, then re-run:\n\n" +
        `  xcrun notarytool store-credentials "${profile}" \\\n` +
        '    --apple-id "YOUR_APPLE_ID" \\\n' +
        '    --team-id "RCGCA8B6C7" \\\n' +
        '    --password "YOUR_APP_SPECIFIC_PASSWORD"\n',
    );
    process.exit(1);
  }
}

function main() {
  if (process.platform !== "darwin") {
    console.error("[release-mac] macOS release packaging must run on macOS.");
    process.exit(1);
  }

  const { allowPrerelease, packageArgs } = buildReleasePackageArgs(
    process.argv.slice(2),
  );

  const version = deriveVersion();
  if (!allowPrerelease && !isStableSemver(version)) {
    console.error(
      `[release-mac] Refusing to publish non-release version "${version ?? "(unknown)"}".\n` +
        "Tag a clean commit (e.g. `git tag -a v0.19.2 -m \"Release v0.19.2\" && git push origin c-main v0.19.2`) " +
        "so electron-updater can detect the update, or pass --allow-prerelease to override.",
    );
    process.exit(1);
  }

  let releaseEnv;
  try {
    releaseEnv = resolveReleaseEnv(process.env);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  if (
    releaseEnv.APPLE_KEYCHAIN_PROFILE &&
    !releaseEnv.APPLE_TEAM_ID &&
    !releaseEnv.APPLE_API_KEY
  ) {
    console.log(
      `[release-mac] using Keychain notarytool profile → ${releaseEnv.APPLE_KEYCHAIN_PROFILE}`,
    );
    verifyKeychainProfile(releaseEnv.APPLE_KEYCHAIN_PROFILE);
  }

  console.log(
    `[release-mac] packaging v${version} → node scripts/package.mjs ${packageArgs.join(" ")}`,
  );

  const result = spawnSync(process.execPath, [packageScript, ...packageArgs], {
    stdio: "inherit",
    cwd: desktopRoot,
    env: releaseEnv,
  });

  if (result.error) {
    console.error(
      "[release-mac] failed to run package.mjs:",
      result.error.message,
    );
    process.exit(1);
  }
  process.exit(result.status ?? 0);
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main();
}
