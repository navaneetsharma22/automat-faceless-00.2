import { test, expect, chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const thisDirectory = dirname(fileURLToPath(import.meta.url));
const extensionDirectory = fileURLToPath(new URL("../../dist/", import.meta.url));
const audioFixture = join(
  thisDirectory,
  "../fixtures/vids-clip-cutter/color-sections-audio.mp4",
);
const silentFixture = join(
  thisDirectory,
  "../fixtures/vids-clip-cutter/color-sections-silent.mp4",
);

function installedChromiumPath(): string {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) throw new Error("LOCALAPPDATA is required for the browser fixture.");
  const root = join(localAppData, "ms-playwright");
  const executable = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^chromium-\d+$/.test(entry.name))
    .map((entry) => join(root, entry.name, "chrome-win64", "chrome.exe"))
    .find((path) => existsSync(path));
  if (!executable) throw new Error("A local Playwright Chromium build is required.");
  return executable;
}

function inspectMedia(path: string) {
  const output = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-count_frames",
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      path,
    ],
    { encoding: "utf8" },
  );
  return JSON.parse(output) as {
    streams: Array<{
      codec_type: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      duration?: string;
      nb_read_frames?: string;
    }>;
    format: { duration?: string };
  };
}

function centerPixel(path: string): [number, number, number] {
  const frame = execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      "1",
      "-i",
      path,
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { encoding: "buffer" },
  );
  const offset = (90 * 320 + 160) * 3;
  return [frame[offset]!, frame[offset + 1]!, frame[offset + 2]!];
}

async function downloadThreeClips(
  page: import("@playwright/test").Page,
  directory: string,
) {
  const outputs: string[] = [];
  for (let index = 1; index <= 3; index += 1) {
    const fileName = `Clip_${String(index).padStart(3, "0")}.mp4`;
    const link = page.getByRole("link", { name: `Download ${fileName}` });
    await expect(link).toBeVisible({ timeout: 120_000 });
    const downloadPromise = page.waitForEvent("download");
    await link.click();
    const download = await downloadPromise;
    const output = join(directory, fileName);
    await download.saveAs(output);
    outputs.push(output);
    await page.getByRole("button", { name: "I saved this clip — continue" }).click();
  }
  await expect(page.getByText("Complete", { exact: true })).toBeVisible({
    timeout: 120_000,
  });
  return outputs;
}

test("packaged FFmpeg cutter runs offline on audio and silent 29.97 fps MP4s", async () => {
  test.setTimeout(180_000);
  const profileDirectory = await mkdtemp(join(tmpdir(), "automat-cutter-mv3-"));
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  try {
    context = await chromium.launchPersistentContext(profileDirectory, {
      executablePath: installedChromiumPath(),
      headless: true,
      args: [
        `--disable-extensions-except=${extensionDirectory}`,
        `--load-extension=${extensionDirectory}`,
        "--disable-background-networking",
      ],
    });
    const serviceWorker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const extensionId = new URL(serviceWorker.url()).host;
    const page = await context.newPage();
    const externalRequests: string[] = [];
    await context.route(/^https?:\/\//, async (route) => {
      externalRequests.push(route.request().url());
      await route.abort();
    });
    await page.goto(`chrome-extension://${extensionId}/index.html`);
    await page.getByRole("button", { name: /Vids Clip Cutter/ }).click();
    await expect(page.getByRole("heading", { name: "Choose video" })).toBeVisible();

    const input = page.getByLabel("Choose local MP4 video");
    await input.setInputFiles(audioFixture);
    await expect(page.getByLabel("Video metadata")).toBeVisible();
    await expect(page.getByLabel("Video metadata")).toContainText("320");
    await expect(page.getByLabel("Video metadata")).toContainText("180");
    await page.getByLabel("Cut mode").selectOption("custom");
    await page.getByLabel("Ordered durations in seconds").fill("2.002, 2.002");
    await expect(page.getByText(/3 planned clips/)).toBeVisible();
    await page.getByRole("button", { name: "Use per-clip downloads" }).click();
    await page.getByRole("button", { name: "Split & Save" }).click();
    const audioOutputs = await downloadThreeClips(page, profileDirectory);

    const audioStreams = audioOutputs.map((path) => inspectMedia(path).streams);
    expect(audioStreams.every((streams) => streams.some((stream) => stream.codec_type === "audio"))).toBe(true);
    for (const [index, path] of audioOutputs.entries()) {
      const video = audioStreams[index]!.find((stream) => stream.codec_type === "video");
      expect(video).toMatchObject({ width: 320, height: 180 });
      expect(video?.nb_read_frames).toBe("60");
      const [red, green, blue] = centerPixel(path);
      if (index === 0) expect(red).toBeGreaterThan(green * 2);
      if (index === 1) expect(green).toBeGreaterThan(red * 2);
      if (index === 2) expect(blue).toBeGreaterThan(red * 2);
    }
    const sourceRate = inspectMedia(audioFixture).streams.find((stream) => stream.codec_type === "video")?.avg_frame_rate;
    expect(sourceRate).toBe("30000/1001");

    await input.setInputFiles(silentFixture);
    await expect(page.getByLabel("Video metadata")).toBeVisible();
    await page.getByRole("button", { name: "Split & Save" }).click();
    const silentOutputs = await downloadThreeClips(page, profileDirectory);
    expect(
      silentOutputs.every((path) =>
        inspectMedia(path).streams.every((stream) => stream.codec_type !== "audio"),
      ),
    ).toBe(true);
    expect(externalRequests).toEqual([]);
  } finally {
    await context?.close();
    await rm(profileDirectory, { recursive: true, force: true });
  }
});
