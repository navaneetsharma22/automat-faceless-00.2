// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastHost } from "../../src/app/components/ToastHost";
import {
  chooseOutputFolder,
  createUniqueOutputFolder,
  saveClipToFolder,
  supportsFolderSaving,
} from "../../src/app/features/clip-cutter/localOutput";

const createClipEncoderMock = vi.fn();

vi.mock("../../src/app/features/clip-cutter/ffmpegEngine", () => ({
  createClipEncoder: (...args: unknown[]) => createClipEncoderMock(...args),
}));

import VidsClipCutter from "../../src/app/features/clip-cutter/VidsClipCutter";

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  __AUTOMAT_BUILD_ID__: "test-build",
});

type PickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
  }) => Promise<FileSystemDirectoryHandle>;
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let originalShowDirectoryPicker: PickerWindow["showDirectoryPicker"];
let originalCreateObjectUrl: typeof URL.createObjectURL | undefined;
let originalRevokeObjectUrl: typeof URL.revokeObjectURL | undefined;

beforeEach(() => {
  originalShowDirectoryPicker = (window as PickerWindow).showDirectoryPicker;
  originalCreateObjectUrl = URL.createObjectURL;
  originalRevokeObjectUrl = URL.revokeObjectURL;
  URL.createObjectURL = vi.fn(() => "blob:vids-clip-cutter-test");
  URL.revokeObjectURL = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  createClipEncoderMock.mockReset();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  if (originalShowDirectoryPicker === undefined) {
    delete (window as PickerWindow).showDirectoryPicker;
  } else {
    (window as PickerWindow).showDirectoryPicker = originalShowDirectoryPicker;
  }
  if (originalCreateObjectUrl) URL.createObjectURL = originalCreateObjectUrl;
  if (originalRevokeObjectUrl) URL.revokeObjectURL = originalRevokeObjectUrl;
});

function findButton(label: string | RegExp): HTMLButtonElement {
  const buttons = [...document.querySelectorAll("button")];
  const match = buttons.find((button) => {
    const text = button.textContent?.trim() ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!match) {
    throw new Error(`Expected button matching ${String(label)}; found: ${buttons.map((b) => b.textContent?.trim()).join(", ")}`);
  }
  return match;
}

async function flushMicrotasks(ticks = 6) {
  for (let index = 0; index < ticks; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function renderCutterWithMp4(durationSeconds = 4, fixedSecondsValue = "2") {
  await act(async () => {
    root!.render(createElement(ToastHost, null, createElement(VidsClipCutter)));
  });

  const fileInput = document.querySelector<HTMLInputElement>('input[aria-label="Choose local MP4 video"]');
  if (!fileInput) throw new Error("Missing MP4 file input");
  const mp4 = new File([new Uint8Array([0, 1, 2, 3])], "sample.mp4", { type: "video/mp4" });
  Object.defineProperty(fileInput, "files", { configurable: true, value: [mp4] });
  await act(async () => {
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });

  const video = document.querySelector("video");
  if (!video) throw new Error("Missing preview <video>");
  Object.defineProperties(video, {
    duration: { configurable: true, value: durationSeconds },
    videoWidth: { configurable: true, value: 320 },
    videoHeight: { configurable: true, value: 180 },
  });
  await act(async () => {
    video.dispatchEvent(new Event("loadedmetadata"));
  });

  const fixedInput = document.querySelector<HTMLInputElement>("#cutter-fixed-seconds");
  if (!fixedInput) throw new Error("Missing fixed seconds input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(fixedInput, fixedSecondsValue);
    fixedInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function makeMockDirectoryTree(options: {
  events?: string[];
  existingFiles?: Set<string>;
  permission?: PermissionState;
  failWriteOn?: string;
  failCloseOn?: string;
  failGetHandleError?: Error;
} = {}) {
  const existingFiles = options.existingFiles ?? new Set<string>();
  const createdFolders: string[] = [];
  const abortedFiles: string[] = [];
  const removedFiles: string[] = [];

  const outputDirectory = {
    async getFileHandle(name: string, fileOptions?: { create?: boolean }) {
      if (options.failGetHandleError) throw options.failGetHandleError;
      if (!fileOptions?.create) {
        if (existingFiles.has(name)) return {} as FileSystemFileHandle;
        throw new DOMException("Not found", "NotFoundError");
      }
      return {
        async createWritable() {
          return {
            async write() {
              options.events?.push(`write:${name}`);
              if (options.failWriteOn === name) {
                throw new Error(`Disk write failed for ${name}`);
              }
            },
            async close() {
              options.events?.push(`close:${name}`);
              if (options.failCloseOn === name) {
                throw new Error(`Stream close failed for ${name}`);
              }
              existingFiles.add(name);
            },
            async abort() {
              abortedFiles.push(name);
            },
          };
        },
      } as unknown as FileSystemFileHandle;
    },
    async removeEntry(name: string) {
      removedFiles.push(name);
    },
  } as unknown as FileSystemDirectoryHandle;

  const rootHandle = {
    async requestPermission() {
      return options.permission ?? "granted";
    },
    async getDirectoryHandle(name: string, dirOptions?: { create?: boolean }) {
      if (dirOptions?.create) {
        createdFolders.push(name);
        return outputDirectory;
      }
      throw new DOMException("Not found", "NotFoundError");
    },
  } as unknown as FileSystemDirectoryHandle;

  return { rootHandle, outputDirectory, createdFolders, abortedFiles, removedFiles };
}

describe("localOutput capability and mocked folder writes", () => {
  it("detects showDirectoryPicker capability accurately", () => {
    delete (window as PickerWindow).showDirectoryPicker;
    expect(supportsFolderSaving()).toBe(false);

    (window as PickerWindow).showDirectoryPicker = vi.fn();
    expect(supportsFolderSaving()).toBe(true);
  });

  it("invokes showDirectoryPicker with readwrite mode and rejects denied permission", async () => {
    const picker = vi.fn(async function (this: unknown) {
      expect(this).toBe(window);
      return makeMockDirectoryTree({ permission: "denied" }).rootHandle;
    });
    (window as PickerWindow).showDirectoryPicker = picker as PickerWindow["showDirectoryPicker"];

    await expect(chooseOutputFolder()).rejects.toThrow(
      "Write permission was not granted for the selected folder.",
    );
    expect(picker).toHaveBeenCalledWith({ mode: "readwrite" });
  });

  it("refuses to overwrite existing files and cleans up failed close streams", async () => {
    const existing = makeMockDirectoryTree({ existingFiles: new Set(["Clip_001.mp4"]) });
    await expect(
      saveClipToFolder(existing.outputDirectory, "Clip_001.mp4", new Blob(["x"])),
    ).rejects.toThrow("An output file with this name already exists.");

    const events: string[] = [];
    const closeFails = makeMockDirectoryTree({ events, failCloseOn: "Clip_002.mp4" });
    await expect(
      saveClipToFolder(closeFails.outputDirectory, "Clip_002.mp4", new Blob(["y"])),
    ).rejects.toThrow("Stream close failed for Clip_002.mp4");
    expect(events).toEqual(["write:Clip_002.mp4", "close:Clip_002.mp4"]);
    expect(closeFails.abortedFiles).toEqual(["Clip_002.mp4"]);
    expect(closeFails.removedFiles).toEqual(["Clip_002.mp4"]);

    const folder = await createUniqueOutputFolder(closeFails.rootHandle);
    expect(folder.name).toMatch(/^Vids-Clip-Cutter-/);
  });
});

describe("VidsClipCutter folder-save UI and flow", () => {
  it("renders Choose output folder disabled with an explanation when showDirectoryPicker is unavailable while preserving manual downloads", async () => {
    delete (window as PickerWindow).showDirectoryPicker;
    await renderCutterWithMp4();

    const folderButton = findButton("Choose output folder");
    expect(folderButton.disabled).toBe(true);
    const describedById = folderButton.getAttribute("aria-describedby");
    expect(describedById).toBe("cutter-folder-unavailable-reason");
    const reason = document.getElementById(describedById!);
    expect(reason?.textContent).toContain("showDirectoryPicker");
    expect(reason?.textContent).toContain("Use per-clip downloads");

    const manualButton = findButton("Use per-clip downloads");
    expect(manualButton.disabled).toBe(false);
    const splitButton = findButton("Split & Save");
    expect(splitButton.disabled).toBe(true);

    await act(async () => {
      manualButton.click();
    });
    expect(splitButton.disabled).toBe(false);
  });

  it("invokes the folder picker from a user click, ignores AbortError cancel, and surfaces denied permission", async () => {
    const { rootHandle } = makeMockDirectoryTree({ permission: "granted" });
    let mode: "abort" | "denied" | "not_allowed" | "grant" = "abort";
    const picker = vi.fn(async () => {
      if (mode === "abort") throw new DOMException("Cancelled", "AbortError");
      if (mode === "not_allowed") throw new DOMException("Denied", "NotAllowedError");
      if (mode === "denied") return makeMockDirectoryTree({ permission: "denied" }).rootHandle;
      return rootHandle;
    });
    (window as PickerWindow).showDirectoryPicker = picker as PickerWindow["showDirectoryPicker"];

    await renderCutterWithMp4();

    const folderButton = findButton("Choose output folder");
    expect(folderButton.disabled).toBe(false);

    // Cancel returns cleanly without error and leaves Split & Save disabled.
    await act(async () => {
      folderButton.click();
    });
    await flushMicrotasks();
    expect(picker).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(findButton("Split & Save").disabled).toBe(true);

    // Denied permission via requestPermission reports clear error.
    mode = "denied";
    await act(async () => {
      folderButton.click();
    });
    await flushMicrotasks();
    expect(document.body.textContent).toContain(
      "Write permission was not granted for the selected folder.",
    );
    expect(findButton("Split & Save").disabled).toBe(true);

    // NotAllowedError during folder pick also reports clear grant message.
    mode = "not_allowed";
    await act(async () => {
      folderButton.click();
    });
    await flushMicrotasks();
    expect(document.body.textContent).toContain(
      "Write permission was not granted for the selected folder.",
    );
    expect(findButton("Split & Save").disabled).toBe(true);

    // Granted permission creates unique folder and enables Split & Save.
    mode = "grant";
    await act(async () => {
      folderButton.click();
    });
    await flushMicrotasks();
    expect(findButton(/^Folder: Vids-Clip-Cutter-/)).toBeTruthy();
    expect(document.body.textContent).not.toContain(
      "Write permission was not granted for the selected folder.",
    );
    expect(findButton("Split & Save").disabled).toBe(false);
  });

  it("encodes and saves clips sequentially in folder mode, advancing only after stream close", async () => {
    const events: string[] = [];
    const { rootHandle } = makeMockDirectoryTree({ events, permission: "granted" });
    (window as PickerWindow).showDirectoryPicker = vi.fn(async () => rootHandle);

    let resolveSecondClose!: () => void;
    const secondCloseGate = new Promise<void>((resolve) => {
      resolveSecondClose = resolve;
    });
    const originalGetDirectoryHandle = rootHandle.getDirectoryHandle.bind(rootHandle);
    rootHandle.getDirectoryHandle = async (name, dirOptions) => {
      const folder = await originalGetDirectoryHandle(name, dirOptions);
      const originalGetFile = folder.getFileHandle.bind(folder);
      folder.getFileHandle = async (fileName, fileOptions) => {
        const handle = await originalGetFile(fileName, fileOptions);
        if (!fileOptions?.create || fileName !== "Clip_002.mp4") return handle;
        return {
          async createWritable() {
            const inner = await handle.createWritable();
            return {
              write: (data: FileSystemWriteChunkType) => inner.write(data),
              abort: () => inner.abort(),
              async close() {
                await secondCloseGate;
                await inner.close();
              },
            };
          },
        } as unknown as FileSystemFileHandle;
      };
      return folder;
    };

    createClipEncoderMock.mockResolvedValue({
      async encode(segment: { fileName: string }) {
        events.push(`encode:${segment.fileName}`);
        return new Blob(["encoded"], { type: "video/mp4" });
      },
      async dispose() {},
      terminate() {},
    });

    await renderCutterWithMp4(4, "2");
    await act(async () => {
      findButton("Choose output folder").click();
    });
    await flushMicrotasks();

    await act(async () => {
      findButton("Split & Save").click();
    });
    await flushMicrotasks(10);

    // Clip 1 closed and saved before Clip 2 finish; Clip 2 blocked at close() = still 1 of 2 saved.
    expect(events).toEqual([
      "encode:Clip_001.mp4",
      "write:Clip_001.mp4",
      "close:Clip_001.mp4",
      "encode:Clip_002.mp4",
      "write:Clip_002.mp4",
    ]);
    const progressBar = document.querySelector('[role="progressbar"]');
    expect(progressBar?.getAttribute("aria-valuenow")).toBe("50");

    await act(async () => {
      resolveSecondClose();
    });
    await flushMicrotasks(10);

    expect(events).toEqual([
      "encode:Clip_001.mp4",
      "write:Clip_001.mp4",
      "close:Clip_001.mp4",
      "encode:Clip_002.mp4",
      "write:Clip_002.mp4",
      "close:Clip_002.mp4",
    ]);
    expect(progressBar?.getAttribute("aria-valuenow")).toBe("100");
    expect(document.body.textContent).toContain("All 2 clips saved");
    expect(document.body.textContent).toContain("Saved clips (2)");
  });

  it("does not advance progress when a subsequent clip save fails on close or revoked permission", async () => {
    const events: string[] = [];
    const { rootHandle } = makeMockDirectoryTree({
      events,
      permission: "granted",
      failCloseOn: "Clip_002.mp4",
    });
    (window as PickerWindow).showDirectoryPicker = vi.fn(async () => rootHandle);
    createClipEncoderMock.mockResolvedValue({
      async encode(segment: { fileName: string }) {
        events.push(`encode:${segment.fileName}`);
        return new Blob(["encoded"], { type: "video/mp4" });
      },
      async dispose() {},
      terminate() {},
    });

    await renderCutterWithMp4(4, "2");
    await act(async () => {
      findButton("Choose output folder").click();
    });
    await flushMicrotasks();

    await act(async () => {
      findButton("Split & Save").click();
    });
    await flushMicrotasks(12);

    const progressBar = document.querySelector('[role="progressbar"]');
    expect(progressBar?.getAttribute("aria-valuenow")).toBe("50");
    expect(document.body.textContent).toContain(
      "1 of 2 clips saved · Could not save Clip_002.mp4: Stream close failed for Clip_002.mp4",
    );
    expect(document.body.textContent).toContain("Saved clips (1)");
    expect(document.body.textContent).not.toContain("All 2 clips saved");
  });
});
