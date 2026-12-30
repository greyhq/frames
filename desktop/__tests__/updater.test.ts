import { describe, expect, test } from "bun:test";
import {
  checkGithubRelease,
  compareVersions,
  parseSha256Sums,
  selectReleaseAsset,
} from "../lib/updater.mjs";

describe("desktop updater", () => {
  test("compareVersions compares semver cleanly", () => {
    expect(compareVersions("0.2.0", "0.1.0")).toBe(1);
    expect(compareVersions("v0.2.0", "0.1.9")).toBe(1);
    expect(compareVersions("1.0.0", "0.9.9")).toBe(1);
    expect(compareVersions("0.1.0", "v0.1.0")).toBe(0);
    expect(compareVersions("0.1.0", "0.2.0")).toBe(-1);
  });

  test("selectReleaseAsset picks matching macOS arch zip", () => {
    const assets = [
      {
        name: "Frames-0.2.0-darwin-x64.zip",
        browser_download_url: "https://example.com/x64.zip",
      },
      {
        name: "Frames-0.2.0-darwin-arm64.zip",
        browser_download_url: "https://example.com/arm64.zip",
      },
      {
        name: "SHA256SUMS.txt",
        browser_download_url: "https://example.com/SHA256SUMS.txt",
      },
    ];

    expect(selectReleaseAsset(assets, "arm64")?.name).toBe(
      "Frames-0.2.0-darwin-arm64.zip",
    );
    expect(selectReleaseAsset(assets, "x64")?.name).toBe(
      "Frames-0.2.0-darwin-x64.zip",
    );
  });

  test("parseSha256Sums extracts hex digests by basename", () => {
    const digest = "a".repeat(64);
    const parsed = parseSha256Sums(
      `${digest}  dist/Frames-0.2.0-darwin-arm64.zip\n`,
    );
    expect(parsed.get("Frames-0.2.0-darwin-arm64.zip")).toBe(digest);
  });

  test("checkGithubRelease reports available update with checksums url", async () => {
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          tag_name: "v0.2.0",
          html_url: "https://github.com/acme/frames/releases/tag/v0.2.0",
          body: "Bug fixes",
          assets: [
            {
              name: "Frames-0.2.0-darwin-arm64.zip",
              browser_download_url: "https://example.com/Frames-0.2.0-darwin-arm64.zip",
            },
            {
              name: "SHA256SUMS.txt",
              browser_download_url: "https://example.com/SHA256SUMS.txt",
            },
          ],
        }),
        { status: 200 },
      );

    const result = await checkGithubRelease({
      repo: "acme/frames",
      currentVersion: "0.1.0",
      arch: "arm64",
      fetchImpl: mockFetch as typeof fetch,
    });

    expect(result.status).toBe("available");
    expect(result.latestVersion).toBe("0.2.0");
    expect(result.assetName).toBe("Frames-0.2.0-darwin-arm64.zip");
    expect(result.checksumsUrl).toBe("https://example.com/SHA256SUMS.txt");
  });

  test("checkGithubRelease reports up-to-date when on latest version", async () => {
    const mockFetch = async () =>
      new Response(JSON.stringify({ tag_name: "v0.1.0", assets: [] }), {
        status: 200,
      });

    const result = await checkGithubRelease({
      repo: "acme/frames",
      currentVersion: "0.1.0",
      fetchImpl: mockFetch as typeof fetch,
    });
    expect(result.status).toBe("up-to-date");
  });
});
