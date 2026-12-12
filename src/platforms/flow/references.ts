import type {
  ActiveReferenceSelectionSession,
  FlowReferenceCandidateSelectedMessage,
  FlowReferencePickerCandidate,
} from "../../shared/schemas";
import { FLOW_REFERENCE_CANDIDATE_SELECTED_MESSAGE } from "../../shared/schemas";
import { BUILD_ID, PROTOCOL_VERSION } from "../../shared/buildInfo";

export const FLOW_REFERENCE_CONTEXT_MENU_ACK_MESSAGE =
  "AUTOMAT_FLOW_REFERENCE_CONTEXT_MENU_ACK" as const;
export const FLOW_REFERENCE_CONTEXT_MENU_PREFIX =
  "automat-flow-reference-session-";

export function flowReferenceContextMenuId(sessionId: string): string {
  return `${FLOW_REFERENCE_CONTEXT_MENU_PREFIX}${sessionId}`;
}

export function createFlowReferenceContextMenuProperties(
  session: ActiveReferenceSelectionSession,
) {
  return {
    id: flowReferenceContextMenuId(session.sessionId),
    title: `Use as reference for Shot ${session.shotId}`,
    contexts: ["image"] as ["image"],
    documentUrlPatterns: [
      "https://flow.google.com/project/*",
      "https://flow.google.com/u/*/project/*",
      "https://labs.google/fx/tools/flow/*",
    ],
  };
}

export const FLOW_REFERENCE_SELECTION_KEY =
  "__AUTOMAT_FLOW_REFERENCE_SELECTION_V1__";

/** Re-resolves only the accepted image identity inside the same Flow project-card scope. */
export function flowReferenceCaptureResolver(expected: {
  sourceUrl: string;
  providerAssetId?: string;
  cardTag: string;
  naturalWidth: number;
  naturalHeight: number;
}): Record<string, unknown> {
  if (
    (typeof window !== "undefined" && window.top && window.top !== window) ||
    !document.body
  )
    return { ok: false, code: "capture_wrong_frame" };
  const projects = Array.from(document.querySelectorAll("flow-project-page"));
  if (projects.length !== 1)
    return {
      ok: false,
      code: projects.length
        ? "capture_project_ambiguous"
        : "capture_project_missing",
    };
  const project = projects[0]!;
  const tag = (element: Element) => element.localName.toLowerCase();
  const excluded = (element: Element) =>
    element.closest(
      "flow-base-prompt-box, nav, header, [role='navigation'], [role='dialog'], dialog, [aria-modal='true'], [class*='avatar' i], [class*='profile' i], [class*='account' i]",
    ) !== null;
  const visible = (element: Element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      element.isConnected &&
      style.display !== "none" &&
      !["hidden", "collapse"].includes(style.visibility) &&
      rect.width > 0 &&
      rect.height > 0
    );
  };
  const eligible = (element: Element) => {
    if (!element.isConnected || !project.contains(element) || excluded(element))
      return false;
    const name = tag(element);
    return (
      name === "flow-image-tile" ||
      ["listitem", "gridcell"].includes(element.getAttribute("role") ?? "") ||
      element.hasAttribute("data-result") ||
      element.hasAttribute("data-result-card") ||
      (name.startsWith("flow-") && /result|tile|gallery|media/i.test(name))
    );
  };
  const nearestEligibleCard = (image: Element) => {
    let current: Element | null = image;
    while (current && current !== project) {
      if (eligible(current)) return current;
      current = current.parentElement;
    }
    return null;
  };
  const cards = Array.from(project.querySelectorAll("*")).filter(eligible);

  const parseAsbToken = (raw: string | undefined): string | undefined => {
    if (!raw || raw.length > 4096) return undefined;
    try {
      const url = new URL(raw);
      if (
        url.protocol !== "https:" ||
        !["flow.google.com", "labs.google"].includes(url.hostname) ||
        url.username ||
        url.password ||
        (url.port && url.port !== "443")
      )
        return undefined;
      let pathname = url.pathname;
      const acctMatch = /^\/u\/\d+(\/.*)$/.exec(pathname);
      if (acctMatch) pathname = acctMatch[1]!;
      if (!pathname.startsWith("/asb/")) return undefined;
      const rest = pathname.slice("/asb/".length);
      if (!rest || rest.includes("/")) return undefined;
      const eqIndex = rest.indexOf("=");
      const token = eqIndex === -1 ? rest : rest.slice(0, eqIndex);
      const suffix = eqIndex === -1 ? "" : rest.slice(eqIndex);
      if (!token || token.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(token))
        return undefined;
      if (suffix && !/^=s\d+(-rw)?$/.test(suffix)) return undefined;
      return token;
    } catch {
      return undefined;
    }
  };

  const parseMediaUuid = (raw: string | undefined): string | undefined => {
    if (!raw || raw.length > 4096) return undefined;
    try {
      const url = new URL(raw);
      if (
        url.protocol !== "https:" ||
        url.hostname !== "flow-content.google" ||
        url.username ||
        url.password ||
        (url.port && url.port !== "443")
      )
        return undefined;
      const match =
        /^\/image\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
          url.pathname,
        );
      return match?.[1]?.toLowerCase();
    } catch {
      return undefined;
    }
  };

  const stableSourceKey = (value: string) => {
    try {
      const url = new URL(value);
      url.search = "";
      url.hash = "";
      return url.href;
    } catch {
      return "";
    }
  };

  const isSameSource = (a: string, b: string): boolean => {
    const asbA = parseAsbToken(a);
    const asbB = parseAsbToken(b);
    if (asbA || asbB) {
      return Boolean(asbA && asbB && asbA === asbB);
    }
    const mediaA = parseMediaUuid(a);
    const mediaB = parseMediaUuid(b);
    if (mediaA || mediaB) {
      return Boolean(mediaA && mediaB && mediaA === mediaB);
    }
    const keyA = stableSourceKey(a);
    const keyB = stableSourceKey(b);
    return Boolean(keyA && keyA === keyB);
  };

  const expectedAsb = parseAsbToken(expected.sourceUrl);
  const expectedMedia = parseMediaUuid(expected.sourceUrl);
  const expectedIdentityKind: "asb" | "media" | "other" = expectedAsb
    ? "asb"
    : expectedMedia
      ? "media"
      : "other";

  let observedIdentityKind: "asb" | "media" | "other" | "missing" = "missing";
  let sameCanonicalAsbToken = false;
  let sameMediaUuid = false;
  let sourceNormalizedEquivalent = false;
  let sameCardTag = false;
  let candidateVisible = false;
  let dimensionsKnown = false;
  let dimensionsMatch = false;
  let visibleCardsWithSingleImage = 0;

  const matches: Array<Record<string, unknown>> = [];
  let ambiguous = false;

  for (const card of cards) {
    const images = Array.from(card.querySelectorAll("img")).filter(
      (image) => !excluded(image) && nearestEligibleCard(image) === card,
    );
    if (images.length !== 1) {
      if (
        images.some((image) =>
          isSameSource(image.currentSrc || image.src, expected.sourceUrl),
        )
      ) {
        ambiguous = true;
      }
      continue;
    }
    const image = images[0]!;
    const isImageVisible = visible(image);
    if (isImageVisible) {
      visibleCardsWithSingleImage += 1;
    }
    const sourceUrl = image.currentSrc || image.src;
    const providerAssetId =
      image.getAttribute("data-media-id")?.trim() ||
      card.getAttribute("data-media-id")?.trim() ||
      card.getAttribute("data-asset-id")?.trim() ||
      image.getAttribute("data-asset-id")?.trim() ||
      undefined;

    const candidate = {
      sourceUrl,
      ...(providerAssetId ? { providerAssetId } : {}),
      cardTag: tag(card),
      naturalWidth: image.naturalWidth || 0,
      naturalHeight: image.naturalHeight || 0,
    };

    const candAsb = parseAsbToken(sourceUrl);
    const candMedia = parseMediaUuid(sourceUrl);
    const candKind = candAsb ? "asb" : candMedia ? "media" : "other";

    const isSourceSame = isSameSource(candidate.sourceUrl, expected.sourceUrl);
    if (isSourceSame) {
      observedIdentityKind = candKind;
      sourceNormalizedEquivalent = true;
      if (expectedAsb && candAsb && expectedAsb === candAsb) {
        sameCanonicalAsbToken = true;
      }
      if (expectedMedia && candMedia && expectedMedia === candMedia) {
        sameMediaUuid = true;
      }
    }

    const contextMenuIdentity = expected.cardTag === "context-menu-image";
    const isSameAssetId =
      contextMenuIdentity ||
      (!expected.providerAssetId && !candidate.providerAssetId) ||
      (expected.providerAssetId !== undefined &&
        candidate.providerAssetId !== undefined &&
        expected.providerAssetId.toLowerCase() ===
          candidate.providerAssetId.toLowerCase());

    const isTagSame =
      contextMenuIdentity || candidate.cardTag === expected.cardTag;
    if (isTagSame && isSourceSame) {
      sameCardTag = true;
    }

    const dimsKnown =
      expected.naturalWidth > 0 &&
      expected.naturalHeight > 0 &&
      candidate.naturalWidth > 0 &&
      candidate.naturalHeight > 0;
    const isDimsSame =
      contextMenuIdentity ||
      !dimsKnown ||
      (candidate.naturalWidth === expected.naturalWidth &&
        candidate.naturalHeight === expected.naturalHeight);

    if (isSourceSame) {
      candidateVisible = isImageVisible;
      if (dimsKnown) {
        dimensionsKnown = true;
        dimensionsMatch =
          candidate.naturalWidth === expected.naturalWidth &&
          candidate.naturalHeight === expected.naturalHeight;
      }
    }

    if (
      isImageVisible &&
      isSourceSame &&
      isSameAssetId &&
      isTagSame &&
      isDimsSame
    ) {
      matches.push(candidate);
    }
  }

  const diagnostic = {
    expectedIdentityKind,
    observedIdentityKind,
    sameCanonicalAsbToken,
    sameMediaUuid,
    cardCount: cards.length,
    visibleCandidateCount: visibleCardsWithSingleImage,
    sameCardTag,
    dimensionsKnown,
    dimensionsMatch,
    sourceNormalizedEquivalent,
    candidateVisible,
  };

  if (ambiguous || matches.length > 1)
    return { ok: false, code: "capture_candidate_ambiguous", diagnostic };
  if (matches.length !== 1)
    return {
      ok: false,
      code: "capture_candidate_missing_or_changed",
      diagnostic,
    };
  return { ok: true, candidate: matches[0], diagnostic };
}

/** Reads exact observed image bytes in the verified Flow document for durable capture. */
export async function flowReferenceCaptureInPage(input: {
  action: "fetch" | "cancel";
  captureOperationId: string;
  sourceUrl?: string;
  expectedOrigin: string;
}): Promise<Record<string, unknown>> {
  const key = "__AUTOMAT_FLOW_REFERENCE_CAPTURE_V1__";
  const scope = globalThis as typeof globalThis & {
    [key]?: Map<
      string,
      { controller: AbortController; timedOut: boolean; cancelled: boolean }
    >;
  };
  const pending = (scope[key] ??= new Map());
  if (input.action === "cancel") {
    const active = pending.get(input.captureOperationId);
    if (!active) return { ok: false, code: "capture_not_active" };
    active.cancelled = true;
    active.controller.abort();
    return { ok: true, cancelled: true };
  }
  if (pending.size >= 2)
    return { ok: false, code: "capture_concurrency_limit" };
  if (
    location.origin !== input.expectedOrigin ||
    !input.sourceUrl ||
    input.sourceUrl.length > 4096
  )
    return { ok: false, code: "capture_wrong_origin" };
  let source: URL;
  try {
    source = new URL(input.sourceUrl);
  } catch {
    return { ok: false, code: "capture_source_invalid" };
  }
  if (
    source.protocol !== "https:" ||
    source.origin !== location.origin ||
    source.origin !== input.expectedOrigin
  )
    return { ok: false, code: "capture_wrong_origin" };
  const controller = new AbortController();
  const entry = { controller, timedOut: false, cancelled: false };
  pending.set(input.captureOperationId, entry);
  let rejectAbort!: (error: Error) => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  controller.signal.addEventListener(
    "abort",
    () => rejectAbort(new Error("capture_aborted")),
    { once: true },
  );
  const timer = setTimeout(() => {
    entry.timedOut = true;
    controller.abort();
  }, 20_000);
  try {
    const response = await Promise.race([
      fetch(source.href, {
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "follow",
        signal: controller.signal,
      }),
      aborted,
    ]);
    const redirectOriginValid = new URL(response.url).origin === location.origin;
    if (!redirectOriginValid)
      return { ok: false, code: "capture_redirect_origin", redirectOriginValid: false, httpStatus: response.status };
    if (!response.ok)
      return {
        ok: false,
        code: `capture_http_${response.status}`,
        httpStatus: response.status,
        redirectOriginValid: true,
      };
    const mimeType = (response.headers.get("content-type") ?? "")
      .split(";", 1)[0]!
      .trim()
      .toLowerCase();
    const supported = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/avif",
      "image/gif",
    ];
    if (!supported.includes(mimeType))
      return {
        ok: false,
        code: "capture_format_unsupported",
        mimeType,
        redirectOriginValid: true,
      };
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > 12 * 1024 * 1024) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, code: "capture_oversize" };
    }
    if (!response.body) return { ok: false, code: "capture_body_missing" };
    const reader = response.body.getReader();
    const chunks: ArrayBuffer[] = [];
    let size = 0;
    while (true) {
      const part = await Promise.race([reader.read(), aborted]);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 12 * 1024 * 1024) {
        await reader.cancel();
        return { ok: false, code: "capture_oversize" };
      }
      chunks.push(part.value.slice().buffer as ArrayBuffer);
    }
    if (size === 0) return { ok: false, code: "capture_empty" };
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(new Uint8Array(chunk), offset);
      offset += chunk.byteLength;
    }
    const signatureValid =
      mimeType === "image/jpeg"
        ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        : mimeType === "image/png"
          ? bytes[0] === 0x89 &&
            bytes[1] === 0x50 &&
            bytes[2] === 0x4e &&
            bytes[3] === 0x47
          : mimeType === "image/webp"
            ? String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
              String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
            : mimeType === "image/gif"
              ? ["GIF87a", "GIF89a"].includes(
                  String.fromCharCode(...bytes.subarray(0, 6)),
                )
              : mimeType === "image/avif"
                ? String.fromCharCode(...bytes.subarray(4, 12)).includes(
                    "ftyp",
                  ) &&
                  String.fromCharCode(...bytes.subarray(8, 16)).includes("avif")
                : false;
    if (!signatureValid)
      return { ok: false, code: "capture_signature_mismatch" };
    let bitmap: ImageBitmap;
    try {
      bitmap = await Promise.race([
        createImageBitmap(
          new Blob([bytes.buffer as ArrayBuffer], { type: mimeType }),
        ).then((decoded) => {
          if (entry.cancelled || entry.timedOut) decoded.close();
          return decoded;
        }),
        aborted,
      ]);
    } catch {
      return {
        ok: false,
        code: entry.cancelled
          ? "capture_cancelled"
          : entry.timedOut
            ? "capture_timeout"
            : "capture_decode_failed",
      };
    }
    try {
      if (
        !bitmap.width ||
        !bitmap.height ||
        bitmap.width * bitmap.height > 40_000_000
      )
        return { ok: false, code: "capture_pixel_limit" };
      let binary = "";
      for (let index = 0; index < bytes.length; index += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
      return {
        ok: true,
        captureOperationId: input.captureOperationId,
        mimeType,
        width: bitmap.width,
        height: bitmap.height,
        byteLength: bytes.length,
        data: btoa(binary),
        redirectOriginValid: true,
      };
    } finally {
      bitmap.close();
    }
  } catch {
    return {
      ok: false,
      code: entry.cancelled
        ? "capture_cancelled"
        : entry.timedOut
          ? "capture_timeout"
          : "capture_fetch_failed",
    };
  } finally {
    clearTimeout(timer);
    if (pending.get(input.captureOperationId) === entry)
      pending.delete(input.captureOperationId);
  }
}

export type FlowObservedCandidate = {
  url: string;
  sourceKind: "observed_detail_image" | "observed_gallery_tile" | "observed_srcset" | "observed_detail_link";
  width?: number;
  height?: number;
};

/** Opens the uniquely pinned gallery tile and returns only its observed detail-image URL.
 * The caller must close the detail view with flowRestoreGalleryAfterOriginalResolutionInPage. */
export async function flowResolveOriginalImageUrlInPage(input: {
  mediaId: string;
  galleryUrl: string;
}): Promise<{
  ok: boolean;
  opened: boolean;
  url?: string;
  href: string;
  code?: string;
  observedUrls?: string[];
  observedCandidates?: FlowObservedCandidate[];
}> {
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return element.isConnected && rect.width > 0 && rect.height > 0 &&
      style.display !== "none" && style.visibility !== "hidden";
  };
  const parseAsbToken = (raw: string | undefined): string | undefined => {
    if (!raw || raw.length > 4096) return undefined;
    try {
      const u = new URL(raw, location.href);
      if (
        u.protocol !== "https:" ||
        u.hostname !== "flow.google.com" ||
        u.username ||
        u.password ||
        (u.port && u.port !== "443")
      )
        return undefined;
      let pathname = u.pathname;
      const acctMatch = /^\/u\/\d+(\/.*)$/.exec(pathname);
      if (acctMatch) pathname = acctMatch[1]!;
      if (!pathname.startsWith("/asb/")) return undefined;
      const rest = pathname.slice("/asb/".length);
      if (!rest || rest.includes("/")) return undefined;
      const eq = rest.indexOf("=");
      const token = eq === -1 ? rest : rest.slice(0, eq);
      const suffix = eq === -1 ? "" : rest.slice(eq);
      if (!token || token.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(token))
        return undefined;
      if (suffix && !/^=s\d+(-rw)?$/.test(suffix)) return undefined;
      return token;
    } catch {
      return undefined;
    }
  };
  const isAsbUrl = (raw: string | undefined): boolean => {
    if (!raw) return false;
    try {
      const u = new URL(raw, location.href);
      let pathname = u.pathname;
      const acctMatch = /^\/u\/\d+(\/.*)$/.exec(pathname);
      if (acctMatch) pathname = acctMatch[1]!;
      return (
        u.protocol === "https:" &&
        u.hostname === "flow.google.com" &&
        /^\/asb(?:\/|$)/.test(pathname)
      );
    } catch {
      return false;
    }
  };

  const expectedAsbToken = parseAsbToken(input.galleryUrl);
  if (isAsbUrl(input.galleryUrl) && !expectedAsbToken) {
    return { ok: false, opened: false, href: location.href, code: "reference_asb_token_missing" };
  }

  const imageUrl = (element: HTMLImageElement) => element.currentSrc || element.src || "";
  const isLh3Detail = (raw: string): boolean => {
    try {
      return new URL(raw, location.href).hostname === "lh3.googleusercontent.com";
    } catch {
      return false;
    }
  };
  type DetailIdentity =
    | "accepted"
    | "wrong_media_id"
    | "wrong_asb_token"
    | "asb_token_missing"
    | "unclassified";
  const classifyDetail = (raw: string): DetailIdentity => {
    let u: URL;
    try {
      u = new URL(raw, location.href);
    } catch {
      return "unclassified";
    }
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      (u.port && u.port !== "443")
    )
      return "unclassified";
    if (u.hostname === "lh3.googleusercontent.com") return "accepted";
    if (u.hostname === "flow-content.google") {
      const id = /^\/image\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(u.pathname)?.[1];
      if (!id) return "unclassified";
      return id.toLowerCase() === input.mediaId.toLowerCase() ? "accepted" : "wrong_media_id";
    }
    if (u.hostname === "flow.google.com" && isAsbUrl(raw)) {
      const detailToken = parseAsbToken(raw);
      if (!detailToken) return "asb_token_missing";
      return expectedAsbToken && detailToken === expectedAsbToken ? "accepted" : "wrong_asb_token";
    }
    return "unclassified";
  };

  const parseProjectRoute = (rawHref: string): {
    valid: boolean;
    isFlowHost: boolean;
    origin: string;
    account: string;
    projectId?: string;
    editId?: string;
  } => {
    try {
      const parsed = new URL(rawHref);
      const isFlowHost = parsed.hostname === "flow.google.com";
      if (isFlowHost) {
        if (
          parsed.protocol !== "https:" ||
          parsed.username ||
          parsed.password ||
          (parsed.port && parsed.port !== "443")
        ) {
          return { valid: false, isFlowHost, origin: parsed.origin, account: "" };
        }
      }
      const match =
        /^\/(?:u\/([0-9]+)\/)?project\/([A-Za-z0-9_-]+)(?:\/edit\/([A-Za-z0-9_-]+))?\/?$/.exec(
          parsed.pathname,
        );
      if (isFlowHost && !match) {
        return { valid: false, isFlowHost, origin: parsed.origin, account: "" };
      }
      return {
        valid: true,
        isFlowHost,
        origin: parsed.origin,
        account: match?.[1] ?? "",
        projectId: match?.[2],
        editId: match?.[3],
      };
    } catch {
      return { valid: false, isFlowHost: false, origin: "", account: "" };
    }
  };
  const initialRoute = parseProjectRoute(location.href);
  if (initialRoute.isFlowHost && !initialRoute.valid) {
    return { ok: false, opened: false, href: location.href, code: "reference_detail_project_mismatch" };
  }
  const EDIT_EXCLUDED_ANCESTORS =
    'flow-image-tile, flow-video-tile, flow-gallery, flow-grid-tile-container, flow-navigation-rail-thumbnail, flow-base-prompt-box, flow-rich-text-editor, flow-ingredient-bar, flow-image-ingredient-chip, flow-video-ingredient-chip, flow-character-ingredient-chip, .frame-trigger, [role="listbox"], [role="option"], [role="menu"], [role="toolbar"], header, nav, [role="navigation"], [role="banner"]';
  const isDecorativeEditAsset = (rawUrl: string): boolean => {
    if (!rawUrl) return true;
    try {
      const parsed = new URL(rawUrl, location.href);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "blob:") {
        return true;
      }
      if (parsed.hostname === "fonts.googleapis.com" || /(?:^|\.)gstatic\.com$/i.test(parsed.hostname)) {
        return true;
      }
      if (/\.svg$/i.test(parsed.pathname)) return true;
      return false;
    } catch {
      return true;
    }
  };
  const editRouteDetailCandidate = (attemptNumber: number): { image?: HTMLImageElement; ambiguous?: boolean; waitingForHero?: boolean } => {
    const candidates = [...document.querySelectorAll<HTMLImageElement>("img")].filter((candidate) => {
      if (!visible(candidate) || candidate.closest(EDIT_EXCLUDED_ANCESTORS)) return false;
      const url = imageUrl(candidate);
      return Boolean(url) && !isDecorativeEditAsset(url) && !isLh3Detail(url);
    });
    if (!candidates.length) return {};
    const accepted: HTMLImageElement[] = [];
    const mismatched: HTMLImageElement[] = [];
    const unclassified: HTMLImageElement[] = [];
    for (const candidate of candidates) {
      const url = imageUrl(candidate);
      const id = classifyDetail(url);
      if (id === "accepted") accepted.push(candidate);
      else if (id === "wrong_media_id" || id === "wrong_asb_token" || id === "asb_token_missing") {
        mismatched.push(candidate);
      } else {
        unclassified.push(candidate);
      }
    }
    if (accepted.length > 0 && mismatched.length > 0) {
      return { ambiguous: true };
    }
    const sortByHeroResolution = (list: HTMLImageElement[]) =>
      [...list].sort((left, right) => {
        const leftLoaded = left.complete && left.naturalWidth > 0 && left.naturalHeight > 0 ? 1 : 0;
        const rightLoaded = right.complete && right.naturalWidth > 0 && right.naturalHeight > 0 ? 1 : 0;
        if (rightLoaded !== leftLoaded) return rightLoaded - leftLoaded;
        const naturalDiff = right.naturalWidth * right.naturalHeight - left.naturalWidth * left.naturalHeight;
        if (naturalDiff !== 0) return naturalDiff;
        const lr = left.getBoundingClientRect();
        const rr = right.getBoundingClientRect();
        return rr.width * rr.height - lr.width * lr.height;
      });
    if (accepted.length > 0) {
      const sorted = sortByHeroResolution(accepted);
      const best = sorted[0]!;
      const bestArea = best.getBoundingClientRect().width * best.getBoundingClientRect().height;
      const bestLoaded = best.complete && best.naturalWidth > 0 && best.naturalHeight > 0;
      if (bestLoaded && attemptNumber < 40) {
        const largerIncomplete = accepted.some((candidate) => {
          if (candidate === best) return false;
          if (candidate.complete && candidate.naturalWidth > 0 && candidate.naturalHeight > 0) return false;
          const r = candidate.getBoundingClientRect();
          return r.width * r.height >= bestArea * 4;
        });
        if (largerIncomplete) {
          return { waitingForHero: true };
        }
      }
      return { image: best };
    }
    if (mismatched.length > 0) {
      return { image: sortByHeroResolution(mismatched)[0] };
    }
    if (unclassified.length > 0) {
      return { image: sortByHeroResolution(unclassified)[0] };
    }
    return {};
  };
  let observedWrongMediaId = false;
  const altDetailImages = () => [...document.querySelectorAll<HTMLImageElement>('img[alt="Read-only image view"]')].filter(visible);
  const overlayRoots = () => [...document.querySelectorAll<HTMLElement>(
    '[role="dialog"], dialog, [aria-modal="true"], [class*="overlay" i], [class*="modal" i], [class*="viewer" i], [class*="lightbox" i]',
  )].filter(visible);
  /**
   * Flow's detail viewer can change or localize its alt text. When it does,
   * fall back to the largest visible image inside a visible overlay whose URL
   * proves the pinned identity (exact /asb token or exact content UUID). Host,
   * UUID, and token equality are unchanged, and plain lh3 URLs are not used
   * here because they carry no identity to verify against.
   */
  const structuralDetailImage = (roots: HTMLElement[]): HTMLImageElement | undefined => {
    if (!roots.length) return undefined;
    return roots
      .flatMap((root) => [...root.querySelectorAll<HTMLImageElement>("img")])
      .filter((candidate) =>
        visible(candidate) &&
        !candidate.closest("flow-image-tile") &&
        !candidate.closest("flow-base-prompt-box") &&
        !candidate.closest('[role="listbox"]') &&
        !isLh3Detail(imageUrl(candidate)) &&
        classifyDetail(imageUrl(candidate)) === "accepted",
      )
      .sort(
        (left, right) =>
          right.naturalWidth * right.naturalHeight - left.naturalWidth * left.naturalHeight,
      )[0];
  };

  if (altDetailImages().length || initialRoute.editId) {
    return { ok: false, opened: false, href: location.href, code: "reference_detail_already_open" };
  }
  const matches = [...document.querySelectorAll<HTMLImageElement>("flow-image-tile img[data-media-id]")]
    .filter((image) => image.dataset.mediaId === input.mediaId && visible(image));
  if (matches.length !== 1) return { ok: false, opened: false, href: location.href, code: matches.length ? "candidate_ambiguous" : "candidate_missing" };
  const image = matches[0]!;
  const tileImageSrc = image.currentSrc || image.src;
  if (expectedAsbToken) {
    const tileToken = parseAsbToken(tileImageSrc);
    if (tileToken !== expectedAsbToken)
      return { ok: false, opened: false, href: location.href, code: "candidate_changed" };
  } else {
    if (tileImageSrc !== input.galleryUrl)
      return { ok: false, opened: false, href: location.href, code: "candidate_changed" };
  }
  const tile = image.closest<HTMLElement>("flow-image-tile");
  if (!tile || !visible(tile)) return { ok: false, opened: false, href: location.href, code: "candidate_missing" };

  // Most specific activation target first: the tile's own image/button, then
  // the host. A dispatched click bubbles to a handler bound on either one.
  const activationTargets: HTMLElement[] = [];
  const nested = tile.querySelector<HTMLElement>('button, [role="button"], img');
  if (nested && nested !== tile) activationTargets.push(nested);
  activationTargets.push(tile);
  const activate = (target: HTMLElement) => {
    if (typeof target.scrollIntoView === "function")
      target.scrollIntoView({ block: "center", inline: "center" });
    for (const type of ["pointerdown", "pointerup"]) {
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }),
      );
    }
    target.click();
  };

  let observedWrongAsbToken = false;
  let lastPinnedTileCount = 0;
  let overlayObserved = false;
  let sawAcceptedIncomplete = false;
  let sawUnclassified = false;
  let activationIndex = 0;
  let nextActivationAt = 0;
  // 240 x 50 ms bounds the wait for the overlay and its full-size image. Every
  // definitive identity answer still exits on its first matching tick.
  for (let attempt = 0; attempt < 240; attempt++) {
    const liveTiles = [...document.querySelectorAll<HTMLImageElement>("flow-image-tile img[data-media-id]")]
      .filter((candidate) => candidate.isConnected && candidate.dataset.mediaId === input.mediaId && visible(candidate));
    lastPinnedTileCount = liveTiles.length;
    if (liveTiles.length > 1) {
      return { ok: false, opened: true, href: location.href, code: "candidate_ambiguous" };
    }
    if (liveTiles.length === 1) {
      const pinnedImg = liveTiles[0]!;
      if (expectedAsbToken) {
        const liveToken = parseAsbToken(imageUrl(pinnedImg));
        if (liveToken !== expectedAsbToken) {
          return { ok: false, opened: true, href: location.href, code: "candidate_changed" };
        }
      }
    }

    const currentRoute = parseProjectRoute(location.href);
    if (
      !currentRoute.valid ||
      (initialRoute.isFlowHost &&
        (currentRoute.origin !== initialRoute.origin ||
          currentRoute.account !== initialRoute.account ||
          currentRoute.projectId !== initialRoute.projectId)) ||
      (!initialRoute.isFlowHost &&
        initialRoute.projectId !== undefined &&
        (currentRoute.account !== initialRoute.account ||
          currentRoute.projectId !== initialRoute.projectId))
    ) {
      return {
        ok: false,
        opened: overlayObserved,
        href: location.href,
        code: "reference_detail_project_mismatch",
      };
    }
    const onEditRoute = Boolean(currentRoute.editId);
    if (activationIndex > 0 && onEditRoute) overlayObserved = true;

    // Overlay roots only count after an activation attempt, so an unrelated
    // dialog already on the page cannot suppress the tile click.
    const roots = activationIndex > 0 ? overlayRoots() : [];
    if (roots.length) overlayObserved = true;
    const altImages = altDetailImages();
    if (altImages.length > 1) return { ok: false, opened: true, href: location.href, code: "reference_detail_ambiguous" };
    if (altImages.length) overlayObserved = true;

    let railConflict = false;
    let selectedRailImg: HTMLImageElement | undefined;
    if (activationIndex > 0 && onEditRoute) {
      const selectedRailButtons = [
        ...document.querySelectorAll<HTMLButtonElement>(
          'flow-navigation-rail-thumbnail button[aria-current="true"]',
        ),
      ].filter(visible);
      if (selectedRailButtons.length > 1) {
        return { ok: false, opened: true, href: location.href, code: "reference_detail_ambiguous" };
      }
      const selectedRailButton = selectedRailButtons[0];
      if (selectedRailButton) {
        const railImages = [...selectedRailButton.querySelectorAll<HTMLImageElement>("img")].filter(visible);
        if (railImages.length > 1) {
          return { ok: false, opened: true, href: location.href, code: "reference_detail_ambiguous" };
        }
        const railImg = railImages[0];
        if (railImg) {
          selectedRailImg = railImg;
          const railIdentity = classifyDetail(imageUrl(railImg));
          if (railIdentity === "wrong_media_id") {
            observedWrongMediaId = true;
            railConflict = true;
          } else if (expectedAsbToken && railIdentity === "wrong_asb_token") {
            observedWrongAsbToken = true;
            railConflict = true;
          } else if (expectedAsbToken && railIdentity === "asb_token_missing") {
            railConflict = true;
          }
        }
      }
    }

    const editResolution =
      activationIndex > 0 && onEditRoute ? editRouteDetailCandidate(attempt) : {};
    if (editResolution.ambiguous) {
      return { ok: false, opened: true, href: location.href, code: "reference_detail_ambiguous" };
    }
    if (editResolution.waitingForHero) {
      sawAcceptedIncomplete = true;
    }
    const heroCandidate =
      altImages[0] ?? structuralDetailImage(roots) ?? editResolution.image;
    const hasEditCanvas =
      activationIndex > 0 &&
      onEditRoute &&
      [...document.querySelectorAll<HTMLCanvasElement>("canvas")].some((canvas) => {
        if (!visible(canvas) || canvas.closest(EDIT_EXCLUDED_ANCESTORS)) return false;
        const rect = canvas.getBoundingClientRect();
        return (
          (rect.width >= 120 && rect.height >= 120) ||
          (canvas.width >= 120 && canvas.height >= 120)
        );
      });
    const canUseSelectedRailFallback =
      activationIndex > 0 &&
      onEditRoute &&
      !railConflict &&
      !heroCandidate &&
      !editResolution.ambiguous &&
      !editResolution.waitingForHero &&
      !sawUnclassified &&
      Boolean(selectedRailImg) &&
      !isLh3Detail(imageUrl(selectedRailImg!)) &&
      (Boolean(hasEditCanvas) || attempt >= 8);
    const current = railConflict
      ? undefined
      : (heroCandidate ?? (canUseSelectedRailFallback ? selectedRailImg : undefined));

    if (current) {
      overlayObserved = true;
      const url = imageUrl(current);
      const identity = classifyDetail(url);
      if (identity === "asb_token_missing")
        return { ok: false, opened: true, href: location.href, code: "reference_asb_token_missing" };
      if (identity === "wrong_media_id")
        return { ok: false, opened: true, href: location.href, code: "reference_media_id_mismatch" };
      if (identity === "wrong_asb_token") observedWrongAsbToken = true;
      if (identity === "unclassified") sawUnclassified = true;
      if (
        identity === "accepted" &&
        (liveTiles.length === 0 || liveTiles.length === 1) &&
        current.complete &&
        current.naturalWidth > 0 &&
        current.naturalHeight > 0
      ) {
        const foundUrls: string[] = [];
        const foundCandidates: FlowObservedCandidate[] = [];
        const addCandidate = (
          raw: string | null | undefined,
          sourceKind: FlowObservedCandidate["sourceKind"],
          width?: number,
          height?: number,
        ) => {
          if (!raw) return;
          const clean = raw.trim();
          if (clean && !foundUrls.includes(clean)) {
            if (classifyDetail(clean) === "accepted") {
              foundUrls.push(clean);
              foundCandidates.push({
                url: clean,
                sourceKind,
                ...(width && width > 0 ? { width } : {}),
                ...(height && height > 0 ? { height } : {}),
              });
            }
          }
        };
        const parseSrcset = (
          srcset: string | null | undefined,
          sourceKind: FlowObservedCandidate["sourceKind"] = "observed_srcset",
        ) => {
          if (!srcset) return;
          for (const part of srcset.split(",")) {
            const u = part.trim().split(/\s+/, 1)[0];
            if (u) addCandidate(u, sourceKind);
          }
        };
        addCandidate(url, "observed_detail_image", current.naturalWidth, current.naturalHeight);
        addCandidate(current.currentSrc, "observed_detail_image", current.naturalWidth, current.naturalHeight);
        addCandidate(current.src, "observed_detail_image", current.naturalWidth, current.naturalHeight);
        parseSrcset(current.srcset);
        for (const sibling of current.parentElement?.querySelectorAll<HTMLSourceElement>("source") ?? []) {
          parseSrcset(sibling.srcset);
        }
        const overlayAncestor = current.closest("dialog, [role='dialog'], [aria-modal='true'], [class*='overlay' i], [class*='viewer' i], [class*='lightbox' i]");
        if (overlayAncestor) {
          for (const img of overlayAncestor.querySelectorAll<HTMLImageElement>("img")) {
            addCandidate(img.currentSrc, "observed_detail_image", img.naturalWidth, img.naturalHeight);
            addCandidate(img.src, "observed_detail_image", img.naturalWidth, img.naturalHeight);
            parseSrcset(img.srcset);
          }
          for (const source of overlayAncestor.querySelectorAll<HTMLSourceElement>("source")) {
            parseSrcset(source.srcset);
          }
          for (const a of overlayAncestor.querySelectorAll<HTMLAnchorElement>("a[href]")) {
            addCandidate(a.href, "observed_detail_link");
          }
        }
        if (tile) {
          for (const img of tile.querySelectorAll<HTMLImageElement>("img")) {
            addCandidate(img.currentSrc, "observed_gallery_tile", img.naturalWidth, img.naturalHeight);
            addCandidate(img.src, "observed_gallery_tile", img.naturalWidth, img.naturalHeight);
          }
        }
        return {
          ok: true,
          opened: true,
          url,
          href: location.href,
          observedUrls: foundUrls,
          observedCandidates: foundCandidates,
        };
      }
      if (identity === "accepted") sawAcceptedIncomplete = true;
    }

    if (!overlayObserved && activationIndex < activationTargets.length && attempt >= nextActivationAt) {
      activate(activationTargets[activationIndex++]!);
      nextActivationAt = attempt + 24;
    }
    if (!overlayObserved && activationIndex >= activationTargets.length && attempt >= nextActivationAt + 20) break;
    if (overlayObserved && attempt >= 160) break;

    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  if (!overlayObserved)
    return { ok: false, opened: false, href: location.href, code: lastPinnedTileCount > 1 ? "candidate_ambiguous" : "reference_detail_not_opened" };
  if (observedWrongMediaId)
    return { ok: false, opened: true, href: location.href, code: "reference_media_id_mismatch" };
  if (observedWrongAsbToken)
    return { ok: false, opened: true, href: location.href, code: "reference_asb_token_mismatch" };
  if (sawAcceptedIncomplete)
    return { ok: false, opened: true, href: location.href, code: "reference_detail_image_incomplete" };
  if (sawUnclassified)
    return { ok: false, opened: true, href: location.href, code: "reference_detail_url_unclassified" };
  return { ok: false, opened: true, href: location.href, code: lastPinnedTileCount > 1 ? "candidate_ambiguous" : "reference_original_unavailable" };
}

/** Closes only the detail overlay opened by the resolver and confirms the gallery tile is restored. */
export async function flowRestoreGalleryAfterOriginalResolutionInPage(input: {
  mediaId: string;
  projectId?: string;
}): Promise<{ ok: boolean; href: string; code?: string }> {
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return element.isConnected && rect.width > 0 && rect.height > 0 &&
      style.display !== "none" && style.visibility !== "hidden";
  };
  const parseProjectRoute = (rawHref: string) => {
    try {
      const parsed = new URL(rawHref);
      const isFlowHost = parsed.hostname === "flow.google.com";
      if (isFlowHost) {
        if (
          parsed.protocol !== "https:" ||
          parsed.username ||
          parsed.password ||
          (parsed.port && parsed.port !== "443")
        ) {
          return { valid: false, isFlowHost, origin: parsed.origin, account: "", pathname: parsed.pathname };
        }
      }
      const match =
        /^\/(?:u\/([0-9]+)\/)?project\/([A-Za-z0-9_-]+)(?:\/edit\/([A-Za-z0-9_-]+))?\/?$/.exec(
          parsed.pathname,
        );
      if (isFlowHost && !match) {
        return { valid: false, isFlowHost, origin: parsed.origin, account: "", pathname: parsed.pathname };
      }
      return {
        valid: true,
        isFlowHost,
        origin: parsed.origin,
        account: match?.[1] ?? "",
        projectId: match?.[2],
        editId: match?.[3],
        pathname: parsed.pathname,
      };
    } catch {
      return { valid: false, isFlowHost: false, origin: "", account: "", pathname: "" };
    }
  };
  const initialRoute = parseProjectRoute(location.href);
  const expectedProjectId = input.projectId ?? initialRoute.projectId;
  const routeMismatch = (route: ReturnType<typeof parseProjectRoute>): boolean => {
    if (!route.valid) return true;
    if (route.isFlowHost && expectedProjectId && route.projectId !== expectedProjectId) return true;
    if (initialRoute.isFlowHost) {
      return (
        route.origin !== initialRoute.origin ||
        route.account !== initialRoute.account ||
        (expectedProjectId !== undefined && route.projectId !== expectedProjectId)
      );
    }
    return Boolean(
      initialRoute.projectId !== undefined &&
      expectedProjectId !== undefined &&
      (route.projectId !== expectedProjectId || route.account !== initialRoute.account),
    );
  };
  const isOnEditRoute = (route: ReturnType<typeof parseProjectRoute>): boolean =>
    Boolean(route.editId) || /^\/(?:u\/[0-9]+\/)?edit(?:\/|$)/i.test(route.pathname);

  const EXCLUDED_CONTROLS =
    'flow-image-tile, flow-video-tile, flow-gallery, flow-grid-tile-container, flow-navigation-rail-thumbnail, flow-base-prompt-box, flow-rich-text-editor, flow-ingredient-bar, flow-image-ingredient-chip, flow-video-ingredient-chip, flow-character-ingredient-chip, .frame-trigger, [role="listbox"], [role="option"], [role="menu"], [role="menuitem"]';
  const UNSAFE_LABEL_RE =
    /\b(?:delete|remove|trash|discard|share|download|export|upscale|edit|animate|generate|create|retry|regenerate|favorite|like|heart|history|hide|show|settings|submit|add|paste|prompt)\b/i;

  const nonIconText = (root: Element): string => {
    let out = "";
    for (const node of root.childNodes) {
      if (node.nodeType === 3) out += node.textContent ?? "";
      else if (node.nodeType === 1) {
        const el = node as Element;
        if (
          el.localName === "mat-icon" ||
          el.localName === "svg" ||
          el.getAttribute("aria-hidden") === "true"
        ) {
          continue;
        }
        out += ` ${nonIconText(el)}`;
      }
    }
    return out.trim().replace(/\s+/g, " ").toLowerCase();
  };
  const iconText = (root: Element): string =>
    [...root.querySelectorAll("mat-icon")]
      .map((icon) => (icon.textContent ?? "").trim().replace(/\s+/g, " ").toLowerCase())
      .filter(Boolean)
      .join(" ");
  const controlCandidates = () =>
    [...document.querySelectorAll<HTMLElement>('button, [role="button"]')].filter((btn) => {
      if (!visible(btn)) return false;
      if ((btn as HTMLButtonElement).disabled || btn.hasAttribute("disabled") || btn.getAttribute("aria-disabled") === "true") {
        return false;
      }
      return !btn.closest(EXCLUDED_CONTROLS);
    });
  const CAROUSEL_NAV_RE = /\b(?:media|carousel|slide)\b/i;
  const findSafeDoneButton = (): HTMLElement | undefined => {
    const matches = controlCandidates().filter((btn) => {
      const aria = (btn.getAttribute("aria-label") ?? "").trim().replace(/\s+/g, " ").toLowerCase();
      const label = nonIconText(btn);
      const raw = (btn.textContent ?? "").trim().replace(/\s+/g, " ").toLowerCase();
      if (UNSAFE_LABEL_RE.test(aria) || UNSAFE_LABEL_RE.test(label) || UNSAFE_LABEL_RE.test(raw)) {
        return false;
      }
      return aria === "done" || aria === "done editing" || label === "done";
    });
    return matches.length === 1 ? matches[0] : undefined;
  };
  const findSafeBackButton = (): HTMLElement | undefined => {
    const matches = controlCandidates().filter((btn) => {
      const aria = (btn.getAttribute("aria-label") ?? "").trim().replace(/\s+/g, " ").toLowerCase();
      const label = nonIconText(btn);
      const icons = iconText(btn);
      const raw = (btn.textContent ?? "").trim().replace(/\s+/g, " ").toLowerCase();
      if (
        UNSAFE_LABEL_RE.test(aria) ||
        UNSAFE_LABEL_RE.test(label) ||
        UNSAFE_LABEL_RE.test(raw) ||
        CAROUSEL_NAV_RE.test(aria) ||
        CAROUSEL_NAV_RE.test(label) ||
        CAROUSEL_NAV_RE.test(raw)
      ) {
        return false;
      }
      if (
        /^(?:back|go back|back button(?: to go)? to previous page|back to (?:project|gallery|previous page)|return to (?:project|gallery|previous page)|navigate back|close detail|close)$/.test(
          aria,
        )
      ) {
        return !label || label === aria || /^(?:back|close)$/.test(label);
      }
      if (!label && /^(?:arrow_back|keyboard_backspace|arrow_back_ios|arrow_back_ios_new)$/.test(icons)) {
        return !aria || /^(?:back|go back|return|navigate back|previous page)\b/.test(aria);
      }
      return false;
    });
    return matches.length === 1 ? matches[0] : undefined;
  };

  if (routeMismatch(initialRoute)) {
    return { ok: false, href: location.href, code: "reference_gallery_restore_project_mismatch" };
  }

  const dispatchEscape = (target: EventTarget) => target.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }),
  );
  dispatchEscape(document);
  dispatchEscape(window);

  let triedBack = false;
  let triedDone = false;
  let triedHistoryBack = false;
  let nextNavAt = 4;
  let firstOffEditAttempt: number | undefined;

  for (let attempt = 0; attempt < 80; attempt++) {
    const route = parseProjectRoute(location.href);
    if (routeMismatch(route)) {
      return { ok: false, href: location.href, code: "reference_gallery_restore_project_mismatch" };
    }
    const onEdit = isOnEditRoute(route);
    if (onEdit) {
      firstOffEditAttempt = undefined;
    } else if (firstOffEditAttempt === undefined) {
      firstOffEditAttempt = attempt;
    }

    const details = [...document.querySelectorAll<HTMLImageElement>('img[alt="Read-only image view"]')].filter(visible);
    const tiles = [...document.querySelectorAll<HTMLImageElement>("flow-image-tile img[data-media-id]")]
      .filter((image) => image.dataset.mediaId === input.mediaId && visible(image));

    if (!onEdit && !details.length) {
      if (tiles.length === 1) return { ok: true, href: location.href };
      if (tiles.length > 1) return { ok: false, href: location.href, code: "reference_gallery_restore_ambiguous" };
      const viewport = document.querySelector<HTMLElement>("cdk-virtual-scroll-viewport");
      const anyRenderedTiles = [...document.querySelectorAll<HTMLImageElement>("flow-image-tile img[data-media-id]")].filter(visible);
      if (
        viewport &&
        visible(viewport) &&
        anyRenderedTiles.length > 0 &&
        firstOffEditAttempt !== undefined &&
        attempt - firstOffEditAttempt >= 6
      ) {
        return { ok: true, href: location.href };
      }
    }
    if (details.length > 1) {
      return { ok: false, href: location.href, code: "reference_gallery_restore_ambiguous" };
    }

    if (onEdit && !triedBack && attempt >= nextNavAt) {
      triedBack = true;
      const backButton = findSafeBackButton();
      if (backButton) {
        backButton.click();
        nextNavAt = attempt + 10;
      }
    }
    if (onEdit && triedBack && !triedDone && attempt >= nextNavAt) {
      triedDone = true;
      const doneButton = findSafeDoneButton();
      if (doneButton) {
        doneButton.click();
        nextNavAt = attempt + 10;
      }
    }
    if (onEdit && triedDone && !triedHistoryBack && attempt >= nextNavAt) {
      triedHistoryBack = true;
      if (typeof history !== "undefined" && typeof history.back === "function") {
        history.back();
        nextNavAt = attempt + 12;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { ok: false, href: location.href, code: "reference_gallery_restore_failed" };
}

/** Fetches and downsizes one already-resolved candidate in its verified Flow document. */
export async function flowReferencePreviewInPage(input: {
  action: "fetch" | "cancel";
  sessionId: string;
  candidateId: string;
  previewId: string;
  sourceUrl?: string;
  expectedOrigin: string;
}): Promise<Record<string, unknown>> {
  const key = "__AUTOMAT_FLOW_REFERENCE_PREVIEW_V1__";
  const scope = globalThis as typeof globalThis & {
    [key]?: Map<
      string,
      {
        sessionId: string;
        candidateId: string;
        controller: AbortController;
        cancelled?: boolean;
        timedOut?: boolean;
      }
    >;
  };
  const pending = (scope[key] ??= new Map());
  const existing = pending.get(input.previewId);
  if (input.action === "cancel") {
    if (
      existing?.sessionId === input.sessionId &&
      existing.candidateId === input.candidateId
    ) {
      existing.cancelled = true;
      existing.controller.abort();
      return {
        ok: false,
        code: "preview_cancelled",
        sessionId: input.sessionId,
        candidateId: input.candidateId,
        previewId: input.previewId,
      };
    }
    return {
      ok: false,
      code: "preview_not_active",
      sessionId: input.sessionId,
      candidateId: input.candidateId,
      previewId: input.previewId,
    };
  }
  if (pending.size >= 2)
    return { ok: false, code: "preview_concurrency_limit" };
  if (
    location.origin !== input.expectedOrigin ||
    !input.sourceUrl ||
    input.sourceUrl.length > 4096
  ) {
    return { ok: false, code: "preview_wrong_origin" };
  }
  let source: URL;
  try {
    source = new URL(input.sourceUrl);
  } catch {
    return { ok: false, code: "preview_source_invalid" };
  }
  if (
    source.protocol !== "https:" ||
    source.origin !== location.origin ||
    source.origin !== input.expectedOrigin
  ) {
    return { ok: false, code: "preview_wrong_origin" };
  }
  const controller = new AbortController();
  const record: {
    sessionId: string;
    candidateId: string;
    controller: AbortController;
    timedOut: boolean;
    cancelled: boolean;
  } = {
    sessionId: input.sessionId,
    candidateId: input.candidateId,
    controller,
    timedOut: false,
    cancelled: false,
  };
  pending.set(input.previewId, record);
  let rejectAbort!: (error: Error) => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  controller.signal.addEventListener(
    "abort",
    () => rejectAbort(new Error("preview_aborted")),
    { once: true },
  );
  const timer = setTimeout(() => {
    record.timedOut = true;
    controller.abort();
  }, 8000);
  try {
    const response = await Promise.race([
      fetch(source.href, {
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "follow",
        signal: controller.signal,
      }),
      aborted,
    ]);
    if (!response.ok)
      return { ok: false, code: `preview_http_${response.status}` };
    let finalUrl: URL;
    try {
      finalUrl = new URL(response.url);
    } catch {
      return { ok: false, code: "preview_source_invalid" };
    }
    if (finalUrl.origin !== location.origin)
      return { ok: false, code: "preview_redirect_origin" };
    const type = (response.headers.get("content-type") ?? "")
      .split(";", 1)[0]!
      .trim()
      .toLowerCase();
    if (
      ![
        "image/webp",
        "image/png",
        "image/jpeg",
        "image/avif",
        "image/gif",
      ].includes(type)
    )
      return { ok: false, code: "preview_content_type_unsupported" };
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > 8 * 1024 * 1024) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, code: "preview_input_too_large" };
    }
    if (!response.body) return { ok: false, code: "preview_fetch_failed" };
    const reader = response.body.getReader();
    const chunks: ArrayBuffer[] = [];
    let size = 0;
    while (true) {
      const part = await Promise.race([reader.read(), aborted]);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 8 * 1024 * 1024) {
        await reader.cancel();
        return { ok: false, code: "preview_input_too_large" };
      }
      chunks.push(part.value.slice().buffer as ArrayBuffer);
    }
    const blob = new Blob(chunks, { type });
    let bitmap: ImageBitmap;
    try {
      bitmap = await Promise.race([
        createImageBitmap(blob).then((decoded) => {
          if (record.timedOut || record.cancelled) decoded.close();
          return decoded;
        }),
        aborted,
      ]);
    } catch {
      return {
        ok: false,
        code: record.cancelled
          ? "preview_cancelled"
          : record.timedOut
            ? "preview_timeout"
            : "preview_decode_failed",
      };
    }
    try {
      if (
        !bitmap.width ||
        !bitmap.height ||
        bitmap.width * bitmap.height > 16_000_000
      )
        return { ok: false, code: "preview_pixel_limit" };
      const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      if (!context) return { ok: false, code: "preview_encoding_failed" };
      context.drawImage(bitmap, 0, 0, width, height);
      const preview = await Promise.race([
        canvas.convertToBlob({ type: "image/webp", quality: 0.72 }),
        aborted,
      ]);
      if (preview.size > 96 * 1024)
        return { ok: false, code: "preview_output_too_large" };
      const bytes = new Uint8Array(
        await Promise.race([preview.arrayBuffer(), aborted]),
      );
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000)
        binary += String.fromCharCode(
          ...bytes.subarray(offset, offset + 0x8000),
        );
      return {
        ok: true,
        sessionId: input.sessionId,
        candidateId: input.candidateId,
        previewId: input.previewId,
        mimeType: "image/webp",
        width,
        height,
        byteLength: bytes.length,
        data: btoa(binary),
      };
    } finally {
      bitmap.close();
    }
  } catch {
    return {
      ok: false,
      code: record.cancelled
        ? "preview_cancelled"
        : record.timedOut
          ? "preview_timeout"
          : "preview_fetch_failed",
    };
  } finally {
    clearTimeout(timer);
    if (pending.get(input.previewId) === record)
      pending.delete(input.previewId);
  }
}

export function createFlowReferenceSelectionInjection(
  session: ActiveReferenceSelectionSession,
  command: "start" | "cancel",
) {
  return {
    target: {
      tabId: session.tabId,
      documentIds: [session.documentId],
    },
    world: "ISOLATED" as const,
    func: flowReferenceSelectionProducer,
    args: [
      session,
      command,
      BUILD_ID,
      PROTOCOL_VERSION,
      FLOW_REFERENCE_CONTEXT_MENU_ACK_MESSAGE,
    ] as [
      ActiveReferenceSelectionSession,
      typeof command,
      string,
      number,
      typeof FLOW_REFERENCE_CONTEXT_MENU_ACK_MESSAGE,
    ],
  };
}

export function createFlowReferenceCaptureResolverInjection(input: {
  tabId: number;
  documentId: string;
  expected: Parameters<typeof flowReferenceCaptureResolver>[0];
}) {
  return {
    target: { tabId: input.tabId, documentIds: [input.documentId] },
    world: "ISOLATED" as const,
    func: flowReferenceCaptureResolver,
    args: [input.expected] as [
      Parameters<typeof flowReferenceCaptureResolver>[0],
    ],
  };
}

/**
 * Self-contained isolated content-script function injected into the target Flow document.
 * Does not acquire any debugger lease. Uses capturing click and keyboard affordances.
 */
export async function flowReferenceSelectionProducer(
  session: ActiveReferenceSelectionSession,
  command: "start" | "cancel",
  buildId = session.sessionId,
  protocolVersion = 1,
  contextMenuAckType = "AUTOMAT_FLOW_REFERENCE_CONTEXT_MENU_ACK",
): Promise<{ status: string; reason?: string }> {
  const stateKey = "__AUTOMAT_FLOW_REFERENCE_SELECTION_V1__";
  const globalScope = globalThis as typeof globalThis & {
    chrome?: {
      runtime?: {
        sendMessage?: (message: unknown) => Promise<unknown>;
        onMessage?: {
          addListener: (
            listener: (
              message: unknown,
              sender: unknown,
              sendResponse: (response: unknown) => void,
            ) => void,
          ) => void;
          removeListener: (
            listener: (
              message: unknown,
              sender: unknown,
              sendResponse: (response: unknown) => void,
            ) => void,
          ) => void;
        };
      };
    };
    [stateKey]?: {
      session: ActiveReferenceSelectionSession;
      cleanup: () => void;
      cancelled?: boolean;
    };
  };

  const runtime = globalScope.chrome?.runtime;

  // Cleanup helper
  const existing = globalScope[stateKey];
  if (existing) {
    try {
      existing.cleanup();
    } catch {
      // ignore cleanup errors
    }
    delete globalScope[stateKey];
  }

  if (command === "cancel") {
    return { status: "cancelled" };
  }

  if (!runtime?.sendMessage) {
    return { status: "refused", reason: "runtime_unavailable" };
  }

  if (window.top !== window || !document || !document.body) {
    return { status: "refused", reason: "not_top_frame" };
  }

  // 1. Identify Flow Project Boundary
  const projects = Array.from(
    document.querySelectorAll("flow-project-page"),
  ) as HTMLElement[];
  if (projects.length === 0) {
    return { status: "refused", reason: "project_missing" };
  }
  if (projects.length > 1) {
    return { status: "refused", reason: "project_ambiguous" };
  }
  const project = projects[0]!;

  const tag = (element: Element) => element.localName.toLowerCase();

  const isVisible = (element: Element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      element.isConnected &&
      style.display !== "none" &&
      !["hidden", "collapse"].includes(style.visibility) &&
      rect.width > 0 &&
      rect.height > 0
    );
  };

  const isExcluded = (element: Element): boolean => {
    // Exclude composer, nav, dialogs, account/avatars
    const excludedAncestors = element.closest(
      "flow-base-prompt-box, nav, header, [role='navigation'], [role='dialog'], dialog, [aria-modal='true'], [class*='avatar' i], [class*='profile' i], [class*='account' i]",
    );
    return excludedAncestors !== null;
  };

  const isEligibleCard = (element: Element): boolean => {
    if (!element.isConnected || !project.contains(element)) return false;
    if (isExcluded(element)) return false;

    const t = tag(element);
    if (t === "flow-image-tile") return true;

    // Semantic card attributes
    const role = element.getAttribute("role");
    if (role === "listitem" || role === "gridcell") return true;
    if (
      element.hasAttribute("data-result") ||
      element.hasAttribute("data-result-card")
    ) {
      return true;
    }

    if (t.startsWith("flow-") && /result|tile|gallery|media/i.test(t)) {
      return true;
    }

    return false;
  };

  const findEligibleCard = (start: Element | null): HTMLElement | null => {
    let curr: Element | null = start;
    while (curr && curr !== project && curr !== document.body) {
      if (isEligibleCard(curr)) {
        return curr as HTMLElement;
      }
      curr = curr.parentElement;
    }
    return null;
  };

  const composedElements = (event: Event): Element[] => {
    const path =
      typeof event.composedPath === "function" ? event.composedPath() : [];
    return path.filter((entry): entry is Element => entry instanceof Element);
  };

  const findEligibleCardFromPath = (
    elements: Element[],
    target: Element | null,
  ): HTMLElement | null => {
    for (const element of elements) {
      if (element === project || element === document.body) break;
      if (banner.contains(element)) return null;
      if (isEligibleCard(element)) return element as HTMLElement;
    }
    return elements.length === 0 ? findEligibleCard(target) : null;
  };

  const isKnownNativeAction = (
    elements: Element[],
    card: HTMLElement,
  ): boolean => {
    const nativeActionName =
      /(?:favorite|favourite|like|heart|menu|more options|more actions|download|share|delete|remove)/i;
    for (const element of elements) {
      if (element.hasAttribute("data-af-reference-select")) return false;
      const isControl =
        ["button", "a", "input"].includes(tag(element)) ||
        element.getAttribute("role") === "button";
      if (!isControl) continue;
      const name = [
        element.getAttribute("aria-label"),
        element.getAttribute("title"),
        element.textContent,
      ]
        .filter(Boolean)
        .join(" ");
      if (nativeActionName.test(name)) return true;
      if (element === card) break;
    }
    return false;
  };

  const resolveImageForCard = (
    elements: Element[],
    card: HTMLElement,
  ):
    | { image: HTMLImageElement; reason?: never }
    | {
        image?: never;
        reason: "image_missing_or_ambiguous" | "image_not_visible";
      } => {
    const cardIndex = elements.indexOf(card);
    const pathImages = elements
      .slice(0, Math.max(0, cardIndex))
      .filter(
        (element): element is HTMLImageElement =>
          tag(element) === "img" && !isExcluded(element),
      );
    if (pathImages.length > 1) {
      return { reason: "image_missing_or_ambiguous" };
    }
    if (pathImages.length === 1) {
      const image = pathImages[0]!;
      return isVisible(image) ? { image } : { reason: "image_not_visible" };
    }

    const ownedImages = Array.from(card.querySelectorAll("img")).filter(
      (img) => !isExcluded(img) && findEligibleCard(img) === card,
    );
    const visibleImages = ownedImages.filter(isVisible);
    if (visibleImages.length === 1) return { image: visibleImages[0]! };
    if (visibleImages.length > 1 || ownedImages.length === 0) {
      return { reason: "image_missing_or_ambiguous" };
    }
    return { reason: "image_not_visible" };
  };

  // 2. Create and inject accessible selection banner
  const bannerId = "automat-faceless-selection-banner";
  const oldBanner = document.getElementById(bannerId);
  if (oldBanner) oldBanner.remove();

  const banner = document.createElement("div");
  banner.id = bannerId;
  banner.setAttribute("role", "region");
  banner.setAttribute("aria-label", "Automat Faceless Reference Selection");
  banner.setAttribute("data-af-selection-ui", "true");

  Object.assign(banner.style, {
    position: "fixed",
    top: "16px",
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: "2147483640",
    backgroundColor: "#161b22",
    color: "#f0f6fc",
    border: "1px solid #30363d",
    borderRadius: "10px",
    padding: "10px 16px",
    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.45)",
    display: "flex",
    alignItems: "center",
    gap: "14px",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "13px",
    pointerEvents: "auto",
  });

  const bannerText = document.createElement("div");
  bannerText.style.display = "flex";
  bannerText.style.flexDirection = "column";
  bannerText.style.gap = "2px";

  const bannerTitle = document.createElement("strong");
  bannerTitle.textContent = `Selecting reference for Shot ${session.shotId}`;
  bannerTitle.style.color = "#58a6ff";

  const bannerSubtext = document.createElement("span");
  bannerSubtext.textContent =
    "Click a gallery image or press Enter on 'Select for Shot'. Native viewer is suppressed for selected card.";
  bannerSubtext.style.color = "#8b949e";
  bannerSubtext.style.fontSize = "11px";

  const bannerStatus = document.createElement("span");
  bannerStatus.setAttribute("role", "status");
  bannerStatus.setAttribute("aria-live", "polite");
  bannerStatus.setAttribute("aria-atomic", "true");
  bannerStatus.style.color = "#f0f6fc";
  bannerStatus.style.fontSize = "12px";

  const diagnosticStatus = document.createElement("span");
  diagnosticStatus.setAttribute("data-af-diagnostic", "true");
  diagnosticStatus.style.color = "#8b949e";
  diagnosticStatus.style.fontSize = "10px";

  bannerText.appendChild(bannerTitle);
  bannerText.appendChild(bannerSubtext);
  bannerText.appendChild(bannerStatus);
  bannerText.appendChild(diagnosticStatus);
  banner.appendChild(bannerText);

  const bannerCancelBtn = document.createElement("button");
  bannerCancelBtn.type = "button";
  bannerCancelBtn.textContent = "Cancel selection";
  bannerCancelBtn.setAttribute("data-af-selection-ui", "true");
  Object.assign(bannerCancelBtn.style, {
    backgroundColor: "#21262d",
    color: "#c9d1d9",
    border: "1px solid #30363d",
    borderRadius: "6px",
    padding: "5px 12px",
    fontSize: "12px",
    fontWeight: "600",
    cursor: "pointer",
    outline: "none",
  });
  bannerCancelBtn.addEventListener("mouseenter", () => {
    bannerCancelBtn.style.backgroundColor = "#30363d";
  });
  bannerCancelBtn.addEventListener("mouseleave", () => {
    bannerCancelBtn.style.backgroundColor = "#21262d";
  });
  banner.appendChild(bannerCancelBtn);

  document.body.appendChild(banner);

  // 3. Inject keyboard affordances into eligible gallery cards
  const injectedButtons = new Set<HTMLElement>();

  const attachCardAffordance = (card: HTMLElement) => {
    if (card.querySelector("[data-af-reference-select]")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("data-af-reference-select", "true");
    btn.setAttribute("data-af-selection-ui", "true");
    btn.setAttribute("aria-label", `Select for Shot ${session.shotId}`);
    btn.textContent = `Select for Shot ${session.shotId}`;

    Object.assign(btn.style, {
      display: "inline-block",
      position: "relative",
      margin: "4px",
      padding: "4px 8px",
      fontSize: "11px",
      fontWeight: "bold",
      color: "#ffffff",
      backgroundColor: "#1f6feb",
      border: "1px solid rgba(255, 255, 255, 0.2)",
      borderRadius: "4px",
      cursor: "pointer",
      zIndex: "100",
    });

    card.appendChild(btn);
    injectedButtons.add(btn);
  };

  const refreshAffordances = () => {
    const tiles = project.querySelectorAll(
      "flow-image-tile, [role='listitem'], [role='gridcell']",
    );
    for (const tile of tiles) {
      if (isEligibleCard(tile)) {
        attachCardAffordance(tile as HTMLElement);
      }
    }
  };

  refreshAffordances();

  // 4. Batch MutationObserver for dynamically loaded tiles
  let observerAnimationFrame: number | null = null;
  const observer = new MutationObserver((mutations) => {
    const hasNewExternalNodes = mutations.some((mutation) =>
      Array.from(mutation.addedNodes).some(
        (node) =>
          node instanceof HTMLElement &&
          !node.hasAttribute("data-af-selection-ui") &&
          !node.querySelector("[data-af-selection-ui]"),
      ),
    );
    if (!hasNewExternalNodes) return;

    if (observerAnimationFrame !== null)
      cancelAnimationFrame(observerAnimationFrame);
    observerAnimationFrame = requestAnimationFrame(() => {
      observerAnimationFrame = null;
      refreshAffordances();
    });
  });

  observer.observe(project, {
    childList: true,
    subtree: true,
  });

  let submissionPending = false;
  let interactionActive = true;
  let clickReached = false;
  let cardResolved = false;
  let submissionStage = "not attempted";
  const countEligibleCards = () => {
    const cards = Array.from(project.querySelectorAll("*")).filter(
      isEligibleCard,
    );
    return cards.filter((card) =>
      Array.from(card.querySelectorAll("img")).some(
        (img) => isVisible(img) && findEligibleCard(img) === card,
      ),
    ).length;
  };
  const updateDiagnostics = () => {
    diagnosticStatus.textContent = `Diagnostics: build ${buildId}; session ${session.sessionId}; eligible cards ${countEligibleCards()}; click listener ${clickReached ? "reached" : "not reached"}; card ${cardResolved ? "resolved" : "not resolved"}; submission ${submissionStage}.`;
  };
  const setDiagnosticReason = (reason: string) => {
    submissionStage = reason.slice(0, 64);
    updateDiagnostics();
  };
  updateDiagnostics();
  if (countEligibleCards() === 0) {
    bannerStatus.textContent =
      "No eligible gallery cards were detected. Keep this Shot selected and retry after the gallery is visible.";
  }

  const isCurrentSession = () =>
    interactionActive &&
    !globalScope[stateKey]?.cancelled &&
    globalScope[stateKey]?.session.sessionId === session.sessionId;

  const candidateTokens = new Map<string, FlowReferencePickerCandidate>();
  const collectPickerCandidates = () => {
    const discovered: Array<Omit<FlowReferencePickerCandidate, "candidateId">> =
      [];
    let ambiguousCount = 0;
    let unsupportedCount = 0;
    const cards = Array.from(project.querySelectorAll("*")).filter(
      isEligibleCard,
    );
    for (const card of cards) {
      const ownedImages = Array.from(card.querySelectorAll("img")).filter(
        (img) => !isExcluded(img) && findEligibleCard(img) === card,
      );
      if (ownedImages.length !== 1) {
        if (ownedImages.length > 1) ambiguousCount += 1;
        continue;
      }
      const img = ownedImages[0]!;
      if (!isVisible(img)) continue;
      const sourceUrl = img.currentSrc || img.src;
      let source: URL;
      try {
        source = new URL(sourceUrl);
      } catch {
        unsupportedCount += 1;
        continue;
      }
      if (source.protocol !== "https:" || sourceUrl.length > 4096) {
        unsupportedCount += 1;
        continue;
      }
      const providerAssetId =
        img.getAttribute("data-media-id")?.trim() ||
        card.getAttribute("data-media-id")?.trim() ||
        card.getAttribute("data-asset-id")?.trim() ||
        img.getAttribute("data-asset-id")?.trim() ||
        undefined;
      discovered.push({
        sourceUrl,
        naturalWidth: img.naturalWidth || 0,
        naturalHeight: img.naturalHeight || 0,
        displayWidth: Math.round(img.clientWidth || 0),
        displayHeight: Math.round(img.clientHeight || 0),
        ...(providerAssetId ? { providerAssetId } : {}),
        cardTag: tag(card),
        selectedAt: Date.now(),
      });
    }

    const identityKey = (
      candidate: Omit<FlowReferencePickerCandidate, "candidateId">,
    ) =>
      JSON.stringify([candidate.sourceUrl, candidate.providerAssetId ?? null]);
    const signature = (
      candidate: Omit<FlowReferencePickerCandidate, "candidateId">,
    ) =>
      JSON.stringify([
        candidate.sourceUrl,
        candidate.providerAssetId ?? null,
        candidate.cardTag,
        candidate.naturalWidth,
        candidate.naturalHeight,
      ]);
    const counts = new Map<string, number>();
    for (const candidate of discovered) {
      const key = identityKey(candidate);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const ambiguousIdentities = new Set(
      Array.from(counts.entries())
        .filter(([, count]) => count > 1)
        .map(([key]) => key),
    );
    const unique = discovered.filter(
      (candidate) => counts.get(identityKey(candidate)) === 1,
    );
    ambiguousCount += discovered.length - unique.length;
    return {
      // Bound message size and per-document token storage. DOM order is display
      // order only; opaque tokens and the observed source establish identity.
      candidates: unique.slice(0, 300).map((candidate) => ({
        ...candidate,
        candidateId: crypto.randomUUID(),
      })),
      ambiguousCount,
      unsupportedCount,
      signature,
      ambiguousIdentities,
      identityKey,
    };
  };

  const onRuntimeMessage = (
    message: unknown,
    _sender: unknown,
    sendResponse: (response: unknown) => void,
  ) => {
    if (
      message !== null &&
      typeof message === "object" &&
      "type" in message &&
      message.type === "AUTOMAT_FLOW_REFERENCE_PICKER_REQUEST" &&
      "buildId" in message &&
      message.buildId === buildId &&
      "sessionId" in message &&
      message.sessionId === session.sessionId &&
      "action" in message &&
      isCurrentSession()
    ) {
      if (message.action === "list") {
        candidateTokens.clear();
        const result = collectPickerCandidates();
        for (const candidate of result.candidates) {
          candidateTokens.set(candidate.candidateId, candidate);
        }
        sendResponse({
          ok: true,
          buildId,
          sessionId: session.sessionId,
          candidates: result.candidates,
          ambiguousCount: result.ambiguousCount,
          unsupportedCount: result.unsupportedCount,
        });
      } else if (
        message.action === "resolve" &&
        "candidateId" in message &&
        typeof message.candidateId === "string"
      ) {
        const observed = candidateTokens.get(message.candidateId);
        if (!observed) {
          sendResponse({
            ok: false,
            code: "candidate_missing_or_changed",
            buildId,
            sessionId: session.sessionId,
          });
          return;
        }
        const fresh = collectPickerCandidates();
        const observedSignature = fresh.signature(observed);
        const observedIdentity = fresh.identityKey(observed);
        const matches = fresh.candidates.filter(
          (candidate) => fresh.signature(candidate) === observedSignature,
        );
        if (matches.length !== 1) {
          sendResponse({
            ok: false,
            code:
              matches.length > 1 ||
              fresh.ambiguousIdentities.has(observedIdentity)
                ? "candidate_ambiguous"
                : "candidate_missing_or_changed",
            buildId,
            sessionId: session.sessionId,
          });
          return;
        }
        sendResponse({
          ok: true,
          buildId,
          sessionId: session.sessionId,
          candidate: { ...matches[0]!, candidateId: message.candidateId },
        });
      }
    }
  };

  const stopInteraction = () => {
    if (!interactionActive) return;
    interactionActive = false;
    window.removeEventListener("click", onSelectionClick, { capture: true });
    window.removeEventListener("keydown", onKeyDown, { capture: true });
    runtime?.onMessage?.removeListener(onRuntimeMessage);
    runtime?.onMessage?.removeListener(onRuntimeAcknowledgement as never);
    observer.disconnect();
    if (observerAnimationFrame !== null) {
      cancelAnimationFrame(observerAnimationFrame);
    }
    for (const btn of injectedButtons) btn.remove();
    injectedButtons.clear();
  };

  const cleanup = () => {
    stopInteraction();
    banner.remove();
    if (globalScope[stateKey]?.session.sessionId === session.sessionId) {
      delete globalScope[stateKey];
    }
  };

  const setFailure = (message: string, stage: string) => {
    submissionPending = false;
    submissionStage = stage;
    bannerStatus.textContent = message.slice(0, 180);
    bannerStatus.style.color = "#ffb4a9";
    updateDiagnostics();
  };

  const hasValidResponseEnvelope = (
    response: unknown,
    requestId: string,
  ): response is Record<string, unknown> =>
    response !== null &&
    typeof response === "object" &&
    "protocolVersion" in response &&
    response.protocolVersion === protocolVersion &&
    "buildId" in response &&
    response.buildId === buildId &&
    "requestId" in response &&
    response.requestId === requestId;

  const reconcileUncertainDelivery = async (
    candidate: FlowReferenceCandidateSelectedMessage["candidate"],
  ) => {
    try {
      const response = (await runtime.sendMessage({
        protocolVersion,
        buildId,
        requestId: `ref-state-${session.sessionId}`,
        type: "flow.reference.getState",
        payload: { workspaceId: session.workspaceId },
      })) as {
        ok?: boolean;
        data?: {
          activeSession?: ActiveReferenceSelectionSession | null;
          candidates?: Record<
            string,
            FlowReferenceCandidateSelectedMessage["candidate"]
          >;
        };
      } | null;
      const stateData =
        hasValidResponseEnvelope(response, `ref-state-${session.sessionId}`) &&
        response.ok === true &&
        "data" in response &&
        response.data !== null &&
        typeof response.data === "object"
          ? (response.data as {
              activeSession?: ActiveReferenceSelectionSession | null;
              candidates?: Record<
                string,
                FlowReferenceCandidateSelectedMessage["candidate"]
              >;
            })
          : undefined;
      if (
        stateData?.candidates?.[session.shotId]?.selectedAt ===
        candidate.selectedAt
      ) {
        return "accepted" as const;
      }
      if (stateData?.activeSession?.sessionId === session.sessionId) {
        return "still_active" as const;
      }
    } catch {
      // An unreadable state remains uncertain; it must never imply success.
    }
    return "unknown" as const;
  };

  const showAccepted = () => {
    submissionPending = false;
    submissionStage = "worker accepted";
    bannerStatus.textContent = `✓ Candidate selected for Shot ${session.shotId}. Return to References.`;
    bannerStatus.style.color = "#7ee787";
    bannerCancelBtn.remove();
    updateDiagnostics();
    stopInteraction();
    setTimeout(() => {
      if (globalScope[stateKey]?.session.sessionId === session.sessionId) {
        cleanup();
      }
    }, 2500);
  };

  const onRuntimeAcknowledgement = (message: unknown) => {
    if (
      message !== null &&
      typeof message === "object" &&
      "type" in message &&
      message.type === contextMenuAckType &&
      "sessionId" in message &&
      message.sessionId === session.sessionId &&
      "shotId" in message &&
      message.shotId === session.shotId &&
      isCurrentSession()
    ) {
      showAccepted();
    }
  };

  const submitCandidate = async (
    message: FlowReferenceCandidateSelectedMessage,
  ) => {
    submissionPending = true;
    bannerStatus.textContent = `Selecting candidate for Shot ${session.shotId}…`;
    bannerStatus.style.color = "#58a6ff";
    submissionStage = "submitting";
    updateDiagnostics();

    let response: unknown;
    try {
      response = await runtime.sendMessage(message);
    } catch {
      response = undefined;
    }
    if (!isCurrentSession()) return;

    if (
      hasValidResponseEnvelope(response, "flow-reference-candidate") &&
      response.ok === true &&
      "data" in response &&
      response.data !== null &&
      typeof response.data === "object" &&
      "accepted" in response.data &&
      response.data.accepted === true
    ) {
      showAccepted();
      return;
    }

    if (
      hasValidResponseEnvelope(response, "flow-reference-candidate") &&
      response.ok === false
    ) {
      const error = "error" in response ? response.error : undefined;
      const code =
        error !== null && typeof error === "object" && "code" in error
          ? String(error.code).slice(0, 64)
          : "candidate_rejected";
      setFailure(
        `Candidate was not accepted (${code}). Try this Shot again or choose another image.`,
        "worker rejected",
      );
      return;
    }

    submissionStage = "delivery uncertain; reconciling";
    updateDiagnostics();
    const reconciled = await reconcileUncertainDelivery(message.candidate);
    if (!isCurrentSession()) return;
    if (reconciled === "accepted") {
      showAccepted();
    } else if (reconciled === "still_active") {
      setFailure(
        "The worker has not recorded this candidate. Retry the same Shot or choose another image.",
        "state confirms not recorded",
      );
    } else {
      setFailure(
        "Delivery is uncertain and session state could not confirm acceptance. Reopen References to reconcile before retrying.",
        "state reconciliation uncertain",
      );
      submissionPending = true;
    }
  };

  const performSelection = (card: HTMLElement, img: HTMLImageElement) => {
    if (submissionPending) {
      setDiagnosticReason("selection_already_pending");
      return;
    }
    if (!isCurrentSession()) {
      setDiagnosticReason("session_inactive");
      return;
    }
    if (!isVisible(img)) {
      setDiagnosticReason("image_not_visible");
      return;
    }

    const sourceUrl = img.currentSrc || img.src;
    let source: URL;
    try {
      source = new URL(sourceUrl);
    } catch {
      setFailure(
        "The selected image source is unavailable. Choose another image in this Shot.",
        "source_unavailable_or_unsupported",
      );
      return;
    }
    if (source.protocol !== "https:") {
      setFailure(
        "This image source type is unsupported. Choose another image in this Shot.",
        "source_unavailable_or_unsupported",
      );
      return;
    }

    const genuineId =
      img.getAttribute("data-media-id")?.trim() ||
      card.getAttribute("data-asset-id")?.trim() ||
      img.getAttribute("data-asset-id")?.trim() ||
      undefined;
    const message: FlowReferenceCandidateSelectedMessage = {
      type: FLOW_REFERENCE_CANDIDATE_SELECTED_MESSAGE,
      protocolVersion,
      buildId,
      sessionId: session.sessionId,
      workspaceId: session.workspaceId,
      batchId: session.batchId,
      shotId: session.shotId,
      candidate: {
        sourceUrl,
        naturalWidth: img.naturalWidth || 0,
        naturalHeight: img.naturalHeight || 0,
        displayWidth: Math.round(img.clientWidth || 0),
        displayHeight: Math.round(img.clientHeight || 0),
        ...(genuineId ? { providerAssetId: genuineId } : {}),
        cardTag: tag(card),
        selectedAt: Date.now(),
      },
    };
    void submitCandidate(message);
  };

  // 5. Capturing Click Interceptor
  const onSelectionClick = (event: MouseEvent) => {
    clickReached = true;
    updateDiagnostics();
    const pathElements = composedElements(event);
    const target =
      event.target instanceof Element
        ? event.target
        : (pathElements[0] ?? null);
    if (!target) {
      setDiagnosticReason("click_target_missing");
      return;
    }

    // Banner cancel button
    if (target === bannerCancelBtn || bannerCancelBtn.contains(target)) {
      setDiagnosticReason("selection_cancelled");
      event.preventDefault();
      event.stopPropagation();
      cleanup();
      void runtime
        .sendMessage({
          type: "AUTOMAT_FLOW_REFERENCE_SESSION_CANCELLED",
          sessionId: session.sessionId,
          shotId: session.shotId,
        })
        .catch(() => undefined);
      return;
    }

    // Click inside banner: ignore
    if (banner.contains(target)) {
      setDiagnosticReason("banner_interaction_ignored");
      return;
    }

    if (submissionPending) {
      setDiagnosticReason("selection_already_pending");
      const pendingCard = findEligibleCardFromPath(pathElements, target);
      if (pendingCard) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
      return;
    }

    // Keyboard affordance button clicked
    const selectionAffordance =
      pathElements.some((element) =>
        element.hasAttribute("data-af-reference-select"),
      ) || target.hasAttribute("data-af-reference-select");
    if (selectionAffordance) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const card = findEligibleCardFromPath(pathElements, target);
      cardResolved = card !== null;
      updateDiagnostics();
      if (!card) {
        setDiagnosticReason("card_unresolved");
        return;
      }
      if (isKnownNativeAction(pathElements, card)) {
        setDiagnosticReason("native_action_ignored");
        return;
      }
      const resolved = resolveImageForCard(pathElements, card);
      if (!resolved.image) {
        setDiagnosticReason(resolved.reason);
        return;
      }
      performSelection(card, resolved.image);
      return;
    }

    // Click on or inside an eligible card
    const card = findEligibleCardFromPath(pathElements, target);
    cardResolved = card !== null;
    updateDiagnostics();
    if (!card) {
      setDiagnosticReason("card_unresolved");
      return;
    }
    if (isKnownNativeAction(pathElements, card)) {
      setDiagnosticReason("native_action_ignored");
      return;
    }
    const resolved = resolveImageForCard(pathElements, card);
    if (!resolved.image) {
      setDiagnosticReason(resolved.reason);
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    performSelection(card, resolved.image);

    // Outside eligible cards: normal Flow interactions preserved
  };

  // 6. Keyboard listener
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      cleanup();
      void runtime
        .sendMessage({
          type: "AUTOMAT_FLOW_REFERENCE_SESSION_CANCELLED",
          sessionId: session.sessionId,
          shotId: session.shotId,
        })
        .catch(() => undefined);
    }
  };

  // Run before document capture so window-level stopPropagation cannot hide the click.
  window.addEventListener("click", onSelectionClick, { capture: true });
  window.addEventListener("keydown", onKeyDown, { capture: true });
  runtime.onMessage?.addListener(onRuntimeMessage);
  runtime.onMessage?.addListener(onRuntimeAcknowledgement as never);

  globalScope[stateKey] = {
    session,
    cleanup,
  };

  return { status: "active" };
}
