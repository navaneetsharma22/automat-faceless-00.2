import { FFmpeg } from "@ffmpeg/ffmpeg";
import type { CutSegment } from "./cutPlanner";

const INPUT_MOUNT = "/clip-cutter-input";
const OUTPUT_DIRECTORY = "/clip-cutter-output";
const INPUT_NAME = `${INPUT_MOUNT}/source.mp4`;

export type ClipEncoder = {
  encode: (segment: CutSegment) => Promise<Blob>;
  dispose: () => Promise<void>;
  terminate: () => void;
};

function packagedAsset(path: string): string {
  if (typeof chrome === "undefined" || !chrome.runtime?.getURL) {
    throw new Error("Packaged FFmpeg assets are available only in the extension.");
  }
  return chrome.runtime.getURL(path);
}

function ffmpegTime(seconds: number): string {
  return Math.max(0, seconds).toFixed(6);
}

export async function createClipEncoder(file: File): Promise<ClipEncoder> {
  const ffmpeg = new FFmpeg();
  let terminated = false;
  try {
    await ffmpeg.load({
      coreURL: `${packagedAsset("assets/vids-clip-cutter/ffmpeg-core.js")}?build=${encodeURIComponent(__AUTOMAT_BUILD_ID__)}`,
      wasmURL: packagedAsset("assets/vids-clip-cutter/ffmpeg-core.wasm"),
    });
    await ffmpeg.createDir(INPUT_MOUNT);
    await ffmpeg.mount(
      "WORKERFS" as Parameters<FFmpeg["mount"]>[0],
      {
        files: [
          new File([file], "source.mp4", {
            type: file.type || "video/mp4",
            lastModified: file.lastModified,
          }),
        ],
      },
      INPUT_MOUNT,
    );
    await ffmpeg.createDir(OUTPUT_DIRECTORY);
  } catch (error) {
    ffmpeg.terminate();
    throw error;
  }

  return {
    async encode(segment) {
      if (terminated) throw new Error("The cutter was cancelled.");
      const outputPath = `${OUTPUT_DIRECTORY}/${segment.fileName}`;
      const result = await ffmpeg.exec([
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        ffmpegTime(segment.startSeconds),
        "-i",
        INPUT_NAME,
        "-t",
        ffmpegTime(segment.durationSeconds),
        "-map",
        "0:v:0",
        "-map",
        "0:a?",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "22",
        "-fps_mode",
        "passthrough",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        outputPath,
      ]);
      if (terminated) throw new Error("The cutter was cancelled.");
      if (result !== 0) {
        throw new Error(
          "FFmpeg could not decode or encode this clip. Check that the MP4 is valid and uses a supported codec.",
        );
      }
      try {
        const data = await ffmpeg.readFile(outputPath);
        if (typeof data === "string") {
          throw new Error("FFmpeg returned an invalid clip result.");
        }
        const blobBytes = new Uint8Array(new ArrayBuffer(data.byteLength));
        blobBytes.set(data);
        return new Blob([blobBytes.buffer], { type: "video/mp4" });
      } finally {
        if (!terminated) await ffmpeg.deleteFile(outputPath).catch(() => false);
      }
    },
    async dispose() {
      if (terminated) return;
      terminated = true;
      try {
        await ffmpeg.unmount(INPUT_MOUNT);
      } catch {
        // The worker may already be ending after an encoding error.
      }
      ffmpeg.terminate();
    },
    terminate() {
      if (terminated) return;
      terminated = true;
      ffmpeg.terminate();
    },
  };
}
