// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FlowClipSourceVideoIdentitySchema,
  prepareFlowClipDownloadInPage,
} from "../../src/platforms/flow/clipDownload";

const project = "000936e1-dc7a-4421-988b-d4c66a804aed";
const clip = "c2989a6e-7cae-4cbf-84f2-51a44ddfd1fa";
const asset = "d8d91f05-e14d-4e15-964f-104981510af6";
const otherClip = "bbc2bc82-eccc-4cbe-b3bd-2c8ee2fbd7fa";
const otherAsset = "5a796d9e-5c1a-414a-a961-ed77e35c78a3";
const sourceVideoId = "407209b8-2f9d-4aaf-9fab-b8e1484194a9";
const changedSourceVideoId = "117209b8-2f9d-4aaf-9fab-b8e1484194aa";

function page(videoSource = `https://flow-content.google/video/${sourceVideoId}`) {
  vi.stubGlobal(
    "location",
    new URL(`https://flow.google.com/project/${project}/edit/${clip}`),
  );
  document.body.innerHTML = `<flow-navigation-rail-thumbnail>
    <button aria-current="true" aria-label="make it"><img src="https://storage.googleapis.com/ai-sandbox-videofx/image/${asset}?Signature=private-token"></button>
    </flow-navigation-rail-thumbnail>
    <button aria-label="Download media" aria-expanded="false"></button>
    <div id="quality" role="menu" hidden><button role="menuitem">1080p Upscaled</button></div>
    <video src="${videoSource}"></video>`;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: 20,
    y: 20,
    width: 100,
    height: 40,
  } as DOMRect);
  const trigger = document.querySelector<HTMLButtonElement>(
    '[aria-label="Download media"]',
  )!;
  const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
  const option = menu.querySelector<HTMLButtonElement>("button")!;
  const video = document.querySelector<HTMLVideoElement>("video")!;
  Object.defineProperties(video, {
    readyState: { configurable: true, value: 1 },
    videoWidth: { configurable: true, value: 1280 },
    videoHeight: { configurable: true, value: 720 },
    duration: { configurable: true, value: 8.042667 },
  });
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => option,
  });
  const open = vi.fn(() => {
    trigger.setAttribute("aria-controls", "quality");
    trigger.setAttribute("aria-expanded", "true");
    menu.hidden = false;
  });
  trigger.addEventListener("click", open);
  return { trigger, menu, option, open };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Flow clip download preparation", () => {
  it("reads the source video UUID separately from a UUID-bearing thumbnail and does not open menus", async () => {
    const { option, open } = page();
    const select = vi.spyOn(option, "click");
    const result = await prepareFlowClipDownloadInPage(
      project,
      clip,
      undefined,
      false,
      true,
    );
    expect(result).toMatchObject({
      status: "source_video_identity",
      sourceVideoId,
      identitySource: "detail_video_src",
      video: { width: 1280, height: 720, duration: 8.042667 },
      preview: { pathType: "uuid_path" },
    });
    expect(FlowClipSourceVideoIdentitySchema.safeParse(result).success).toBe(true);
    expect(result).not.toHaveProperty("clipId", sourceVideoId);
    expect(open).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("private-token");
  });

  it("rejects another same-title row before opening the menu", async () => {
    const { open } = page();
    expect(
      await prepareFlowClipDownloadInPage(project, otherClip, undefined, true),
    ).toMatchObject({
      status: "blocked",
      reason: "flow_clip_detail_route_mismatch",
    });
    expect(open).not.toHaveBeenCalled();
  });

  it("supports the second real same-title mapping without a hardcoded production clip", async () => {
    page();
    vi.stubGlobal(
      "location",
      new URL(`https://flow.google.com/project/${project}/edit/${otherClip}`),
    );
    document.querySelector("img")!.src =
      `https://storage.googleapis.com/ai-sandbox-videofx/image/${otherAsset}`;
    expect(
      await prepareFlowClipDownloadInPage(project, otherClip, undefined, false, true),
    ).toMatchObject({ status: "source_video_identity", sourceVideoId, identitySource: "detail_video_src", preview: { pathType: "uuid_path" } });
  });

  it("reads a valid detail video source beside a loaded same-origin ASB preview without menu clicks", async () => {
    const { open } = page();
    const image = document.querySelector("img")!;
    image.src = "https://flow.google.com/asb/opaque-preview-token=s512";
    Object.defineProperties(image, {
      complete: { configurable: true, value: true },
      naturalWidth: { configurable: true, value: 512 },
      naturalHeight: { configurable: true, value: 288 },
    });

    const result = await prepareFlowClipDownloadInPage(
      project,
      clip,
      undefined,
      false,
      true,
    );
    expect(result).toMatchObject({
      status: "source_video_identity",
      sourceVideoId,
      identitySource: "detail_video_src",
      preview: { protocol: "https:", pathType: "asb", loaded: true, width: 512, height: 288 },
    });
    expect(FlowClipSourceVideoIdentitySchema.safeParse(result).success).toBe(true);
    expect(JSON.stringify(result)).not.toContain("opaque-preview-token");

    const blockedDownload = await prepareFlowClipDownloadInPage(
      project,
      clip,
      undefined,
      false,
      false,
    );
    expect(blockedDownload).toEqual({
      status: "blocked",
      reason: "flow_detail_download_menu_not_ready",
    });
    expect(open).not.toHaveBeenCalled();
  });

  it("compares expectedSourceVideoId to the video source, not the thumbnail UUID", async () => {
    page();
    expect(
      await prepareFlowClipDownloadInPage(project, clip, otherAsset, true, true),
    ).toMatchObject({ reason: "flow_clip_selected_asset_changed" });
    expect(
      await prepareFlowClipDownloadInPage(project, clip, asset, false, true),
    ).toMatchObject({ reason: "flow_clip_selected_asset_changed" });
    expect(
      await prepareFlowClipDownloadInPage(project, clip, sourceVideoId, false, true),
    ).toMatchObject({ status: "source_video_identity", sourceVideoId });
    document.body.append(
      document.querySelector("flow-navigation-rail-thumbnail")!.cloneNode(true),
    );
    expect(
      await prepareFlowClipDownloadInPage(project, clip, undefined, true, true),
    ).toMatchObject({ reason: "flow_clip_selected_rail_ambiguous" });
  });

  it("ignores hidden and known unrelated video elements, and rejects multiple main players", async () => {
    page();
    const mainVideo = document.querySelector("video")!;
    const hiddenVideo = mainVideo.cloneNode(true) as HTMLVideoElement;
    hiddenVideo.hidden = true;
    document.body.append(hiddenVideo);
    const galleryTile = document.createElement("flow-video-tile");
    galleryTile.append(mainVideo.cloneNode(true));
    document.body.append(galleryTile);
    expect(
      await prepareFlowClipDownloadInPage(project, clip, null, false, true),
    ).toMatchObject({ status: "source_video_identity", sourceVideoId });

    document.body.append(mainVideo.cloneNode(true));
    expect(
      await prepareFlowClipDownloadInPage(project, clip, null, false, true),
    ).toMatchObject({ status: "blocked", reason: "flow_clip_detail_video_ambiguous" });
  });

  it("keeps missing and loading player sources at route-only evidence and reads unique <source> children", async () => {
    page();
    const video = document.querySelector("video")!;
    video.removeAttribute("src");
    expect(
      await prepareFlowClipDownloadInPage(project, clip, null, false, true),
    ).toMatchObject({ status: "route_only", clipId: clip, playerState: "source_missing" });

    video.setAttribute("src", `https://flow-content.google/video/${sourceVideoId}`);
    Object.defineProperty(video, "readyState", { configurable: true, value: 0 });
    expect(
      await prepareFlowClipDownloadInPage(project, clip, null, false, true),
    ).toMatchObject({ status: "route_only", clipId: clip, playerState: "metadata_loading" });

    video.removeAttribute("src");
    const source = document.createElement("source");
    source.setAttribute("src", `https://flow-content.google/video/${sourceVideoId}`);
    video.append(source);
    Object.defineProperty(video, "readyState", { configurable: true, value: 1 });
    expect(
      await prepareFlowClipDownloadInPage(project, clip, null, false, true),
    ).toMatchObject({ status: "source_video_identity", sourceVideoId, identitySource: "detail_video_src" });

    video.remove();
    expect(
      await prepareFlowClipDownloadInPage(project, clip, null, false, true),
    ).toMatchObject({ status: "route_only", clipId: clip, playerState: "absent" });
  });

  it.each([
    ["unsupported host", `https://example.invalid/video/${sourceVideoId}`, "flow_clip_detail_video_host_unsupported"],
    ["multiple UUIDs", `https://flow-content.google/video/${sourceVideoId}/${changedSourceVideoId}`, "flow_clip_detail_video_source_id_ambiguous"],
    ["missing UUID", "https://flow-content.google/video/no-uuid", "flow_clip_detail_video_source_id_missing"],
  ])("refuses %s in the visible main player source", async (_label, source, reason) => {
    page(source);
    expect(
      await prepareFlowClipDownloadInPage(project, clip, null, false, true),
    ).toMatchObject({ status: "blocked", reason });
  });

  it("refuses source or route changes during the stable read", async () => {
    page();
    const video = document.querySelector("video")!;
    const originalSetTimeout = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 0) video.setAttribute("src", `https://flow-content.google/video/${changedSourceVideoId}`);
      return originalSetTimeout(callback, delay, ...args);
    }) as typeof setTimeout);
    expect(
      await prepareFlowClipDownloadInPage(project, clip, null, false, true),
    ).toMatchObject({ status: "blocked", reason: "flow_clip_detail_video_changed" });
    vi.unstubAllGlobals();

    page();
    const routeSetTimeout = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 0) vi.stubGlobal("location", new URL(`https://flow.google.com/project/${project}/edit/${otherClip}`));
      return routeSetTimeout(callback, delay, ...args);
    }) as typeof setTimeout);
    expect(
      await prepareFlowClipDownloadInPage(project, clip, null, false, true),
    ).toMatchObject({ status: "blocked", reason: "flow_clip_detail_route_changed" });
  });

  it("blocks download-menu preparation without an authoritative media asset ID", async () => {
    page();
    document.querySelector("video")!.remove();
    expect(
      await prepareFlowClipDownloadInPage(project, clip, undefined, true),
    ).toMatchObject({ reason: "flow_clip_selected_asset_identity_unverified" });
  });
});
