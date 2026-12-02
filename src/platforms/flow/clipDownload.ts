import { z } from "zod";

export const FlowClipAssetIdentitySchema = z
  .object({
    status: z.literal("identity"),
    assetId: z.string().uuid(),
  })
  .strict();

export const FlowClipRouteIdentitySchema = z
  .object({
    status: z.literal("route_only"),
    clipId: z.string().uuid(),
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
    assetId: z.string().uuid(),
    x: z.number().finite().nonnegative(),
    y: z.number().finite().nonnegative(),
  })
  .strict();

/** Runs in the verified document. Only opening the native menu mutates the page. */
export async function prepareFlowClipDownloadInPage(
  projectId: string,
  clipId: string,
  expectedAssetId: string | null = null,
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
    | { kind: "identity"; assetId: string }
    | {
        kind: "route_only";
        clipId: string;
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

  /**
   * Separates the detail route clip ID, the selected rail thumbnail preview URL,
   * The thumbnail is never treated as the clip's video/media asset ID.
   */
  const selectedAsset = (): SelectedDetailIdentity => {
    const buttons = [
      ...document.querySelectorAll(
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
      if (isSupportedAssetHost || isSupportedAsbPreview)
        return {
          kind: "route_only",
          clipId: normalizedRouteClipId,
          preview: {
            protocol: "https:",
            pathType: isAsbPreviewPath
              ? "asb"
              : /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(imageUrl.pathname)
                ? "uuid_path"
                : "other",
            loaded: image.complete && image.naturalWidth > 0 && image.naturalHeight > 0,
            width: Math.max(0, Math.round(image.naturalWidth)),
            height: Math.max(0, Math.round(image.naturalHeight)),
          },
        };
      return { kind: "blocked", reason: "flow_clip_selected_asset_source_invalid" };
    } catch {
      return { kind: "blocked", reason: "flow_clip_selected_asset_source_invalid" };
    }
  };
  if (!routeMatches()) return blocked("flow_clip_detail_route_mismatch");
  const selected = selectedAsset();
  if (selected.kind === "blocked")
    return blocked(
      identityOnly
        ? selected.reason
        : "flow_clip_selected_asset_unavailable",
    );
  if (selected.kind === "route_only") {
    if (!identityOnly)
      return blocked("flow_clip_selected_asset_identity_unverified");
    if (expectedAssetId)
      return blocked("flow_clip_selected_asset_identity_unverified");
    return {
      status: "route_only",
      clipId: selected.clipId,
      preview: selected.preview,
    };
  }
  const assetId = selected.assetId;
  if (expectedAssetId && assetId !== expectedAssetId)
    return blocked("flow_clip_selected_asset_changed");

  if (identityOnly) return { status: "identity", assetId };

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
    if (current.kind !== "identity" || current.assetId !== assetId)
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
    return { status: "ready", assetId, x, y };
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
