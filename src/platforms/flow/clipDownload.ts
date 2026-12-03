import { z } from "zod";

export const FlowClipAssetIdentitySchema = z
  .object({
    status: z.literal("identity"),
    assetId: z.string().uuid(),
  })
  .strict();

export const FlowClipSourceVideoIdentitySchema = z
  .object({
    status: z.literal("source_video_identity"),
    sourceVideoId: z.string().uuid(),
    identitySource: z.literal("detail_video_src"),
    video: z
      .object({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        duration: z.number().finite().positive(),
      })
      .strict(),
    preview: z
      .object({
        protocol: z.literal("https:"),
        pathType: z.enum(["asb", "uuid_path", "other"]),
        loaded: z.boolean(),
        width: z.number().int().nonnegative(),
        height: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export const FlowClipRouteIdentitySchema = z
  .object({
    status: z.literal("route_only"),
    clipId: z.string().uuid(),
    playerState: z
      .enum(["absent", "source_missing", "metadata_loading"])
      .optional(),
    preview: z
      .object({
        protocol: z.literal("https:"),
        pathType: z.enum(["asb", "uuid_path", "other"]),
        loaded: z.boolean(),
        width: z.number().int().nonnegative(),
        height: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export const FlowClipDownloadPointSchema = z
  .object({
    status: z.literal("ready"),
    sourceVideoId: z.string().uuid(),
    x: z.number().finite().nonnegative(),
    y: z.number().finite().nonnegative(),
  })
  .strict();

/** Runs in the verified document. Only opening the native menu mutates the page. */
export async function prepareFlowClipDownloadInPage(
  projectId: string,
  clipId: string,
  expectedSourceVideoId: string | null = null,
  _openMenu = false,
  identityOnly = false,
): Promise<unknown> {
  const blocked = (reason: string) => ({ status: "blocked", reason });
  const routeMatches = () => {
    const url = new URL(location.href);
    const route = /^\/(?:u\/\d+\/)?project\/([^/]+)\/edit\/([^/]+)\/?$/.exec(
      url.pathname,
    );
    return (
      url.origin === "https://flow.google.com" &&
      !url.username &&
      !url.password &&
      route?.[1] === projectId &&
      route[2]?.toLowerCase() === clipId.toLowerCase()
    );
  };
  const visible = (element: Element) => {
    if (
      !element.isConnected ||
      element.closest('[hidden],[aria-hidden="true"]')
    )
      return false;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden"
    );
  };
  type SelectedDetailIdentity =
    | {
        kind: "source_video";
        sourceVideoId: string;
        sourceUrl: string;
        selectedButton: HTMLButtonElement;
        thumbnail: HTMLImageElement;
        videoElement: HTMLVideoElement;
        identity: {
          status: "source_video_identity";
          sourceVideoId: string;
          identitySource: "detail_video_src";
          video: { width: number; height: number; duration: number };
          preview: {
            protocol: "https:";
            pathType: "asb" | "uuid_path" | "other";
            loaded: boolean;
            width: number;
            height: number;
          };
        };
      }
    | {
        kind: "route_only";
        clipId: string;
        playerState: "absent" | "source_missing" | "metadata_loading";
        selectedButton: HTMLButtonElement;
        thumbnail: HTMLImageElement;
        videoElement?: HTMLVideoElement;
        sourceUrl?: string;
        preview: {
          protocol: "https:";
          pathType: "asb" | "uuid_path" | "other";
          loaded: boolean;
          width: number;
          height: number;
        };
      }
    | { kind: "blocked"; reason: string };

  const normalizedRouteClipId = clipId.toLowerCase();

  /** The rail image is preview evidence; source identity comes from the player. */
  const selectedAsset = (): SelectedDetailIdentity => {
    const buttons = [
      ...document.querySelectorAll<HTMLButtonElement>(
        'flow-navigation-rail-thumbnail button[aria-current="true"]',
      ),
    ].filter(visible);
    if (!buttons.length)
      return { kind: "blocked", reason: "flow_clip_selected_rail_missing" };
    if (buttons.length !== 1)
      return { kind: "blocked", reason: "flow_clip_selected_rail_ambiguous" };
    const selectedButton = buttons[0]!;
    const images = [...selectedButton.querySelectorAll<HTMLImageElement>("img")];
    if (!images.length)
      return { kind: "blocked", reason: "flow_clip_selected_thumbnail_missing" };
    if (images.length !== 1)
      return { kind: "blocked", reason: "flow_clip_selected_thumbnail_ambiguous" };
    const image = images[0]!;
    const imageStyle = getComputedStyle(image);
    if (
      !image.isConnected ||
      image.closest('[hidden],[aria-hidden="true"]') ||
      imageStyle.display === "none" ||
      imageStyle.visibility === "hidden" ||
      imageStyle.visibility === "collapse"
    )
      return { kind: "blocked", reason: "flow_clip_selected_thumbnail_hidden" };
    const rawCurrentSrc = image.currentSrc?.trim() ?? "";
    const rawAttrSrc = image.getAttribute("src")?.trim() ?? "";
    const rawAttrSrcset = image.getAttribute("srcset")?.trim() ?? "";
    const rawSource = rawCurrentSrc || (rawAttrSrc ? image.src : "");
    if (!rawSource)
      return {
        kind: "blocked",
        reason:
          rawAttrSrcset || image.complete === false
            ? "flow_clip_selected_thumbnail_source_loading"
            : "flow_clip_selected_thumbnail_source_missing",
      };
    try {
      const imageUrl = new URL(rawSource);
      if (imageUrl.username || imageUrl.password)
        return { kind: "blocked", reason: "flow_clip_selected_asset_source_invalid" };
      if (imageUrl.protocol !== "https:")
        return {
          kind: "blocked",
          reason: "flow_clip_selected_asset_scheme_unsupported",
        };
      const hasSupportedPort = !imageUrl.port || imageUrl.port === "443";
      const isSupportedAssetHost =
        ["storage.googleapis.com", "flow-content.google"].includes(
          imageUrl.hostname,
        ) && hasSupportedPort;
      const isAsbPreviewPath = /^\/(?:u\/\d+\/)?asb\/[A-Za-z0-9_-]{1,2048}(?:=s\d+(?:-rw)?)?$/.test(
        imageUrl.pathname,
      );
      // Existing Flow ASB identity helpers support only flow.google.com. The
      // thumbnail remains preview evidence; an unknown hostname is not enough
      // to expand the accepted source set.
      const isSupportedAsbPreview =
        imageUrl.hostname === "flow.google.com" &&
        hasSupportedPort &&
        isAsbPreviewPath;
      if (!isSupportedAssetHost && !isSupportedAsbPreview)
        return {
          kind: "blocked",
          reason: "flow_clip_selected_asset_host_unsupported",
        };
      const preview = {
        protocol: "https:" as const,
        pathType: isAsbPreviewPath
          ? "asb" as const
          : /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(imageUrl.pathname)
            ? "uuid_path" as const
            : "other" as const,
        loaded: image.complete && image.naturalWidth > 0 && image.naturalHeight > 0,
        width: Math.max(0, Math.round(image.naturalWidth)),
        height: Math.max(0, Math.round(image.naturalHeight)),
      };
      const routeOnly = (
        playerState: "absent" | "source_missing" | "metadata_loading",
        videoElement?: HTMLVideoElement,
        sourceUrl?: string,
      ) => ({
        kind: "route_only" as const,
        clipId: normalizedRouteClipId,
        playerState,
        selectedButton,
        thumbnail: image,
        ...(videoElement ? { videoElement } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        preview,
      });
      const excludedVideoOwners =
        "flow-video-tile, flow-grid-tile-container[role='group'], flow-gallery, flow-image-tile, flow-base-prompt-box, flow-rich-text-editor, flow-video-ingredient-chip, flow-image-ingredient-chip, flow-character-ingredient-chip, [role='listitem'], [role='gridcell'], [contenteditable='true'], [role='textbox']";
      const players = [
        ...document.querySelectorAll<HTMLVideoElement>("video"),
      ].filter(
        (video) => visible(video) && !video.closest(excludedVideoOwners),
      );
      if (players.length > 1)
        return {
          kind: "blocked",
          reason: "flow_clip_detail_video_ambiguous",
        };
      const video = players[0];
      if (!video) return routeOnly("absent");
      const sourceChildren = [
        ...new Set(
          [...video.querySelectorAll<HTMLSourceElement>("source")]
            .map((element) => element.getAttribute("src")?.trim() ?? "")
            .filter(Boolean),
        ),
      ];
      const rawVideoSource =
        video.currentSrc?.trim() ||
        video.getAttribute("src")?.trim() ||
        (sourceChildren.length === 1 ? sourceChildren[0]! : "");
      if (!rawVideoSource) return routeOnly("source_missing", video);
      let videoUrl: URL;
      try {
        videoUrl = new URL(rawVideoSource);
      } catch {
        return {
          kind: "blocked",
          reason: "flow_clip_detail_video_source_invalid",
        };
      }
      if (videoUrl.username || videoUrl.password)
        return {
          kind: "blocked",
          reason: "flow_clip_detail_video_source_invalid",
        };
      if (videoUrl.protocol !== "https:")
        return {
          kind: "blocked",
          reason: "flow_clip_detail_video_scheme_unsupported",
        };
      if (
        !["flow-content.google", "storage.googleapis.com"].includes(
          videoUrl.hostname,
        ) ||
        (videoUrl.port && videoUrl.port !== "443")
      )
        return {
          kind: "blocked",
          reason: "flow_clip_detail_video_host_unsupported",
        };
      const sourceIds = [
        ...new Set(
          videoUrl.pathname
            .match(
              /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
            )
            ?.map((id) => id.toLowerCase()) ?? [],
        ),
      ];
      if (!sourceIds.length)
        return {
          kind: "blocked",
          reason: "flow_clip_detail_video_source_id_missing",
        };
      if (sourceIds.length !== 1)
        return {
          kind: "blocked",
          reason: "flow_clip_detail_video_source_id_ambiguous",
        };
      const duration = video.duration;
      if (
        video.readyState < 1 ||
        video.videoWidth <= 0 ||
        video.videoHeight <= 0 ||
        !Number.isFinite(duration) ||
        duration <= 0
      )
        return routeOnly("metadata_loading", video, rawVideoSource);
      const sourceVideoId = sourceIds[0]!;
      return {
        kind: "source_video",
        sourceVideoId,
        sourceUrl: rawVideoSource,
        selectedButton,
        thumbnail: image,
        videoElement: video,
        identity: {
          status: "source_video_identity",
          sourceVideoId,
          identitySource: "detail_video_src",
          video: {
            width: Math.round(video.videoWidth),
            height: Math.round(video.videoHeight),
            duration,
          },
          preview,
        },
      };
    } catch {
      return { kind: "blocked", reason: "flow_clip_selected_asset_source_invalid" };
    }
  };
  if (!routeMatches()) return blocked("flow_clip_detail_route_mismatch");
  const startingRoute = location.href;
  const selected = selectedAsset();
  if (selected.kind === "blocked")
    return blocked(
      identityOnly
        ? selected.reason
        : "flow_clip_selected_asset_unavailable",
    );
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  if (location.href !== startingRoute || !routeMatches())
    return blocked("flow_clip_detail_route_changed");
  const confirmed = selectedAsset();
  if (confirmed.kind === "blocked") return blocked(confirmed.reason);
  if (
    selected.kind !== confirmed.kind ||
    selected.selectedButton !== confirmed.selectedButton ||
    selected.thumbnail !== confirmed.thumbnail ||
    selected.videoElement !== confirmed.videoElement ||
    selected.sourceUrl !== confirmed.sourceUrl ||
    (selected.kind === "source_video" &&
      (confirmed.kind !== "source_video" ||
        selected.sourceVideoId !== confirmed.sourceVideoId))
  )
    return blocked("flow_clip_detail_video_changed");
  if (selected.kind === "route_only") {
    if (!identityOnly)
      return blocked("flow_clip_selected_asset_identity_unverified");
    if (expectedSourceVideoId)
      return blocked("flow_clip_selected_asset_identity_unverified");
    return {
      status: "route_only",
      clipId: selected.clipId,
      playerState: selected.playerState,
      preview: selected.preview,
    };
  }
  // This is the source-media UUID observed on the detail player. It is not
  // the detail route clip ID or evidence about the downloaded output.
  const sourceVideoId = selected.sourceVideoId;
  if (expectedSourceVideoId && sourceVideoId !== expectedSourceVideoId)
    return blocked("flow_clip_selected_asset_changed");

  if (identityOnly) return selected.identity;

  const controls = [
    ...document.querySelectorAll<HTMLButtonElement>(
      'button[aria-label="Download media"]',
    ),
  ].filter(visible);
  if (controls.length !== 1 || controls[0]!.disabled)
    return blocked("flow_clip_download_control_unavailable");
  const trigger = controls[0]!;
  if (_openMenu && trigger.getAttribute("aria-expanded") !== "true")
    trigger.click();

  const findPoint = () => {
    if (!routeMatches())
      return blocked("flow_clip_selected_asset_changed");
    const current = selectedAsset();
    if (
      current.kind !== "source_video" ||
      current.sourceVideoId !== sourceVideoId
    )
      return blocked("flow_clip_selected_asset_changed");
    if (
      !trigger.isConnected ||
      trigger.getAttribute("aria-expanded") !== "true"
    )
      return undefined;
    const ids = (trigger.getAttribute("aria-controls") ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (ids.length !== 1) return undefined;
    const menus = [...document.querySelectorAll('[role="menu"][id]')].filter(
      (element) => element.id === ids[0] && visible(element),
    );
    if (menus.length !== 1) return undefined;
    const options = [
      ...menus[0]!.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ].filter(
      (element) =>
        element.textContent?.replace(/\s+/g, " ").trim().toLowerCase() ===
        "1080p upscaled",
    );
    if (options.length !== 1) return undefined;
    const option = options[0]!;
    if (
      !visible(option) ||
      option.matches(":disabled") ||
      option.getAttribute("aria-disabled") === "true"
    )
      return blocked("flow_clip_1080p_unavailable");
    const rect = option.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (
      x < 0 ||
      y < 0 ||
      x >= innerWidth ||
      y >= innerHeight ||
      !hit ||
      !option.contains(hit)
    )
      return blocked("flow_clip_quality_obscured");
    return { status: "ready", sourceVideoId, x, y };
  };
  const ready = findPoint();
  if (ready || !_openMenu)
    return ready ?? blocked("flow_detail_download_menu_not_ready");
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const point = findPoint();
      if (point) {
        observer.disconnect();
        clearTimeout(timeout);
        resolve(point);
      }
    });
    const timeout = setTimeout(() => {
      observer.disconnect();
      resolve(blocked("flow_detail_download_menu_not_ready"));
    }, 2000);
    observer.observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true,
    });
  });
}
