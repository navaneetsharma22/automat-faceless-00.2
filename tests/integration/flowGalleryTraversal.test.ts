import { JSDOM } from "jsdom";
import { webcrypto } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createFlowDownloadDiagnosticManager } from "../../src/background/flowDownloadDiagnostic";
import { inspectCurrentFlowClipInPage } from "../../src/platforms/flow/clipImport";
import { prepareFlowClipDownloadInPage } from "../../src/platforms/flow/clipDownload";
import { inspectFlowProjectVideosInPage } from "../../src/platforms/flow/projectVideos";
import { ExtensionRepositories } from "../../src/storage/repositories";
import { BUILD_ID, PROTOCOL_VERSION } from "../../src/shared/buildInfo";
import { createMemoryRepositoryDatabase } from "../unit/repositoryTestSupport";

const projectId = "project-test";
const allClips = [
  "c2989a6e-7cae-4cbf-84f2-51a44ddfd1fa",
  "bbc2bc82-eccc-4cbe-b3bd-2c8ee2fbd7fa",
  "d2f99702-57ad-4c5e-a5fc-49293d51b112",
  "e3f99702-57ad-4c5e-a5fc-49293d51b113",
  "f4f99702-57ad-4c5e-a5fc-49293d51b114",
];
const clips = allClips.slice(0, 3);
const allSelectedAssets = [
  "5e7f2082-a8e1-4dad-84d4-b40aef14a122",
  "115bb802-8cc2-4b70-8d4e-e58449125f00",
  "716cab29-f2d8-4f4b-8a77-f325b9c883bf",
  "816cab29-f2d8-4f4b-8a77-f325b9c883c0",
  "916cab29-f2d8-4f4b-8a77-f325b9c883c1",
];
const selectedAssets = allSelectedAssets.slice(0, 3);

function createTraversalHarness(options: {
  clipCount?: number;
  clipIds?: string[];
  selectedAssetIds?: string[];
  viewportCardCount?: number;
  scrollItemStride?: number;
  delayedGalleryRenderReads?: number;
  cardMediaPathForIndex?: (index: number, context: { restoreCount: number; snapshotReadCount: number }) => string;
  windowIndicesForState?: (context: { step: number; top: number; restoreCount: number; snapshotReadCount: number }) => number[];
  recycleOnceEveryRestores?: number;
  replaceDocumentOnRestore?: boolean;
  mutateAfterFirstRestore?: boolean;
  changeFinalInventory?: boolean;
  ambiguousOwners?: boolean;
  reorderAfterRestore?: boolean;
  flowOrigin?: boolean;
  missingMedia?: boolean;
  sharedPlaceholder?: boolean;
  queryOnlyCollision?: boolean;
  connectionFailuresBeforeReady?: number;
  connectionNeverReady?: boolean;
  connectionFailsAfterIdentity?: boolean;
  galleryConnectionFailuresBeforeReady?: number;
  galleryConnectionNeverReady?: boolean;
  galleryConnectionWrongProject?: boolean;
  missingScrollContainer?: boolean;
  missingScrollContainerWithCards?: boolean;
  nonOverflowingTwoClips?: boolean;
  busyAfterRestoreSnapshots?: number;
  useRealDetailReader?: boolean;
  detailThumbnailUrlForIndex?: (index: number) => string;
  detailVideoUrlForIndex?: (index: number) => string;
  detailVideoReadyAfterReads?: number;
  detailImageNaturalDimensions?: { width: number; height: number };
  detailUrlOverride?: (clipUrl: string) => string;
  recycleOwnerBeforeOpenOnce?: boolean;
  alwaysRecycleOwnerBeforeOpenAfterCount?: number;
  removeCandidateAfterImportedCount?: number;
  cardTitle?: string;
  scrollDoesNotMove?: boolean;
  offscreenCardIndex?: number;
  obscureAfterScroll?: boolean;
  duplicateAfterScroll?: boolean;
  viewportSize?: { width: number; height: number };
  composerObstruction?: {
    obscuredIndex: number;
    persistent?: boolean;
    recycleOwnerOnReposition?: boolean;
    ambiguousOnReposition?: boolean;
  };
} = {}) {
  const resolvedClipIds = options.clipIds ?? allClips;
  const resolvedAssetIds = options.selectedAssetIds ?? allSelectedAssets;
  const activeClipCount = options.clipCount ?? (options.clipIds ? options.clipIds.length : 3);
  const scrollStride = options.scrollItemStride ?? 5;
  const replaceDocumentOnRestore = options.replaceDocumentOnRestore ?? true;
  let now = 100;
  let documentId = "gallery-doc-1";
  let galleryDocumentVersion = 1;
  let restoreCount = 0;
  let recycleTriggeredCount = 0;
  let detachedOwnerClicks = 0;
  let totalOpenCalls = 0;
  let snapshotReadCount = 0;
  let maxMountedCardCount = 0;
  const recycledForRestores = new Set<number>();
  const windowReadCounts = new Map<string, number>();
  let removedForStop = false;
  let tabUrl = `https://flow.google.com/project/${projectId}`;
  const mediaOverrides = new Map<number, string>();
  const scrollIntoViewIndices: number[] = [];
  const scrolledIntoViewIndices = new Set<number>();
  const obscuredIndices = new Set<number>();
  let dom = makeGalleryDom();
  const database = createMemoryRepositoryDatabase();
  const repositories = new ExtensionRepositories(database, () => now);
  const pageReads: string[] = [];
  const openResults: unknown[] = [];
  const clickRoutes: string[] = [];
  const detailIdentityReads: string[] = [];
  let detailMenuClicks = 0;
  let detailRevalidationAttempts = 0;
  let galleryRevalidationAttempts = 0;
  let remainingBusySnapshotsAfterRestore = 0;
  let pageReader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined;
  let cachedDetailDom: {
    url: string;
    dom: JSDOM;
    metadataReader: () => Promise<unknown>;
    assetReader: (...args: unknown[]) => Promise<unknown>;
  } | undefined;

  function makeGalleryDom() {
    const page = new JSDOM(`<!doctype html><body>
      <nav aria-label="Project navigation">
        <button>All media</button><button>Images</button>
        <button class="mdc-list-item--activated"><span>videocam</span><span>Videos</span></button>
      </nav>
      <flow-project-page class="cdk-virtual-scrollable page-container" style="overflow-y:auto">
        <flow-gallery></flow-gallery>
      </flow-project-page>
      ${options.composerObstruction ? '<flow-base-prompt-box><textarea placeholder="Generate video"></textarea></flow-base-prompt-box>' : ""}
    </body>`, { url: `https://flow.google.com/project/${projectId}`, runScripts: "outside-only" });
    Object.defineProperty(page.window, "crypto", { configurable: true, value: webcrypto });
    if (options.viewportSize) {
      Object.defineProperties(page.window, {
        innerWidth: { configurable: true, value: options.viewportSize.width },
        innerHeight: { configurable: true, value: options.viewportSize.height },
      });
      Object.defineProperties(page.window.document.documentElement, {
        clientWidth: { configurable: true, value: options.viewportSize.width },
        clientHeight: { configurable: true, value: options.viewportSize.height },
      });
    }
    const composerDescendant = page.window.document.querySelector("flow-base-prompt-box textarea");
    const composerRect = { x: 313, y: 839, width: 660, height: 56, top: 839, right: 973, bottom: 895, left: 313, toJSON: () => ({}) };
    const docRepositionedIndices = new Set<number>();
    const project = page.window.document.querySelector("flow-project-page")!;
    Object.defineProperties(project, {
      clientHeight: { configurable: true, value: options.nonOverflowingTwoClips ? 800 : 500 },
      scrollHeight: {
        configurable: true,
        value: options.missingScrollContainer
          ? 500
          : options.nonOverflowingTwoClips
            ? 800
            : options.viewportCardCount !== undefined
              ? Math.max(0, Math.ceil(Math.max(0, activeClipCount - options.viewportCardCount) / scrollStride)) * 375 + 500
              : Math.max(1400, (activeClipCount - 1) * 375 + 500),
      },
    });
    if (options.scrollDoesNotMove)
      Object.defineProperty(project, "scrollTop", {
        configurable: true,
        get: () => 0,
        set: () => undefined,
      });
    const gallery = page.window.document.querySelector("flow-gallery")!;
    let lastRenderedTop = -1;
    let forceGalleryRerender = true;
    const renderWindow = (top: number, countSnapshotRead = false) => {
      const windowKey = `${galleryDocumentVersion}:${Math.floor(Math.max(0, top))}`;
      const priorWindowReads = windowReadCounts.get(windowKey) ?? 0;
      const currentWindowReads = countSnapshotRead ? priorWindowReads + 1 : priorWindowReads;
      if (countSnapshotRead) windowReadCounts.set(windowKey, currentWindowReads);
      const delayedPending =
        options.delayedGalleryRenderReads !== undefined &&
        priorWindowReads < options.delayedGalleryRenderReads;
      if (!forceGalleryRerender && top === lastRenderedTop && options.delayedGalleryRenderReads === undefined)
        return [...gallery.querySelectorAll("flow-grid-tile-container")];
      forceGalleryRerender = false;
      lastRenderedTop = top;
      const step = Math.floor(Math.max(0, top) / 375);
      const indices = options.windowIndicesForState
        ? options.windowIndicesForState({ step, top, restoreCount, snapshotReadCount })
        : options.nonOverflowingTwoClips
          ? [0, 1]
          : options.viewportCardCount !== undefined
            ? (() => {
                const first = Math.min(Math.max(0, activeClipCount - options.viewportCardCount), step * scrollStride);
                const count = Math.min(options.viewportCardCount, activeClipCount - first);
                return Array.from({ length: count }, (_, offset) => first + offset);
              })()
            : (() => {
                const first = Math.min(activeClipCount - 1, step);
                return first < activeClipCount - 1 ? [first, first + 1] : [first];
              })();
      if (options.duplicateAfterScroll && options.offscreenCardIndex !== undefined &&
        scrolledIntoViewIndices.has(options.offscreenCardIndex))
        indices.push(options.offscreenCardIndex);
      if (
        options.composerObstruction?.ambiguousOnReposition &&
        docRepositionedIndices.has(options.composerObstruction.obscuredIndex)
      )
        indices.push(options.composerObstruction.obscuredIndex);
      if (options.reorderAfterRestore && restoreCount > 0) indices.reverse();
      const filteredIndices = removedForStop ? indices.filter((index) => index < 3) : indices;
      const host = options.flowOrigin ? "flow.google.com" : "flow-content.google";
      gallery.innerHTML = filteredIndices.map((index) => {
        const defaultPath = options.cardMediaPathForIndex
          ? options.cardMediaPathForIndex(index, { restoreCount, snapshotReadCount })
          : options.sharedPlaceholder
            ? "media/placeholder"
            : options.queryOnlyCollision && index < 2
              ? "media/shared-render"
              : `video/render-${options.ambiguousOwners && index < 2 ? 0 : index}`;
        const query = options.queryOnlyCollision && index < 2
          ? `?signature=query-secret-${index}`
          : "";
        const media = options.missingMedia || delayedPending
          ? "<flow-video-tile></flow-video-tile>"
          : defaultPath.startsWith("asb/") || defaultPath.includes("/asb/")
            ? `<flow-video-tile><img src="https://${host}/${mediaOverrides.get(index) ?? defaultPath}${query}" alt="thumb" /></flow-video-tile>`
            : `<flow-video-tile><video src="https://${host}/${mediaOverrides.get(index) ?? defaultPath}${query}"></video></flow-video-tile>`;
        const cardTitle = options.cardTitle ?? "Same title";
        return `<flow-grid-tile-container role="group" aria-label="${cardTitle}" data-test-index="${index}">${media}</flow-grid-tile-container>`;
      }).join("");
      const owners = [...gallery.querySelectorAll("flow-grid-tile-container")];
      maxMountedCardCount = Math.max(maxMountedCardCount, owners.length);
      const firstIndexInDom = filteredIndices[0] ?? 0;
      for (let domPosition = 0; domPosition < owners.length; domPosition += 1) {
        const owner = owners[domPosition]!;
        const index = Number(owner.getAttribute("data-test-index"));
        const left = options.windowIndicesForState
          ? (domPosition % 3) * 240
          : (index % 3) * 240;
        const row = options.windowIndicesForState
          ? Math.floor(domPosition / 3)
          : Math.max(0, Math.floor((index - firstIndexInDom) / 3));
        const isComposerCard = options.composerObstruction?.obscuredIndex === index;
        Object.defineProperty(owner, "getBoundingClientRect", { value: () => {
          if (isComposerCard) {
            const cleared =
              !options.composerObstruction?.persistent &&
              docRepositionedIndices.has(index);
            const cardTop = cleared ? 402 : 752;
            return {
              x: 248,
              y: cardTop,
              width: 503,
              height: 283,
              top: cardTop,
              right: 751,
              bottom: cardTop + 283,
              left: 248,
              toJSON: () => ({}),
            };
          }
          const offscreen = index === options.offscreenCardIndex && !scrolledIntoViewIndices.has(index);
          const rectTop = offscreen ? 900 : 100 + row * 140;
          return { x: left, y: rectTop, width: 200, height: 120, top: rectTop, right: left + 200, bottom: rectTop + 120, left, toJSON: () => ({}) };
        } });
        Object.defineProperty(owner, "scrollIntoView", { value: () => {
          scrollIntoViewIndices.push(index);
          scrolledIntoViewIndices.add(index);
          docRepositionedIndices.add(index);
          if (isComposerCard && !options.composerObstruction?.persistent)
            project.scrollTop = Math.min(project.scrollHeight - project.clientHeight, project.scrollTop + 350);
          if (options.obscureAfterScroll) obscuredIndices.add(index);
          const recycleOnComposerReposition =
            isComposerCard && options.composerObstruction?.recycleOwnerOnReposition;
          const shouldReRender =
            Boolean(recycleOnComposerReposition) ||
            Boolean(options.composerObstruction?.ambiguousOnReposition) ||
            Boolean(options.duplicateAfterScroll) ||
            options.offscreenCardIndex !== undefined;
          if (recycleOnComposerReposition) {
            recycleTriggeredCount += 1;
            owner.addEventListener("click", () => {
              if (!owner.isConnected) detachedOwnerClicks += 1;
            });
          }
          if (shouldReRender) {
            forceGalleryRerender = true;
            renderWindow(project.scrollTop);
          }
        } });
        owner.addEventListener("click", () => {
          if (!owner.isConnected) {
            detachedOwnerClicks += 1;
            return;
          }
          const clipId = resolvedClipIds[Number(owner.getAttribute("data-test-index"))]!;
          tabUrl = `https://flow.google.com/project/${projectId}/edit/${clipId}`;
          clickRoutes.push(tabUrl);
        });
      }
      return owners;
    };
    Object.assign(page.window, {
      __renderGalleryWindow: renderWindow,
      __invalidateGalleryWindow: () => { forceGalleryRerender = true; },
    });
    const blocker = page.window.document.createElement("div");
    blocker.id = "gallery-click-blocker";
    page.window.document.body.append(blocker);
    renderWindow(0);
    Object.defineProperty(page.window.document, "elementFromPoint", {
      value: (x: number, y: number) => {
        if (
          composerDescendant &&
          x >= composerRect.left &&
          x <= composerRect.right &&
          y >= composerRect.top &&
          y <= composerRect.bottom
        )
          return composerDescendant;
        const owner = [...page.window.document.querySelectorAll("flow-grid-tile-container")].find((candidate) => {
          const rect = candidate.getBoundingClientRect();
          return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
        });
        return owner && obscuredIndices.has(Number(owner.getAttribute("data-test-index")))
          ? blocker
          : owner;
      },
    });
    vi.spyOn(page.window.HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      { x: 0, y: 0, width: 200, height: 120, top: 0, right: 200, bottom: 120, left: 0, toJSON: () => ({}) },
    );
    return page;
  }

  return {
    async setup() {
      await database.selectedTargets.put({
        provider: "Flow", tabId: 7,
        canonicalTarget: `https://flow.google.com/project/${projectId}`,
        verification: "verified", connectionState: "verified",
        verificationBinding: {
          provider: "Flow", tabId: 7,
          canonicalTarget: `https://flow.google.com/project/${projectId}`,
          projectId, frameId: 0, documentId, documentToken: "gallery-token",
          extensionBuildId: BUILD_ID, extensionProtocolVersion: PROTOCOL_VERSION,
          connectorBuildId: BUILD_ID, connectorProtocolVersion: 1,
          capability: "read-only-connection-v1", verifiedAt: now,
        },
        updatedAt: now,
      });
      const manager = createFlowDownloadDiagnosticManager({
        extensionId: "extension-test", repositories,
        permissions: { contains: async () => true },
        tabs: {
          get: async (id) => ({ id, title: "Flow project", url: tabUrl, status: "complete" }),
          update: async (_id, details) => {
            tabUrl = details.url!;
            restoreCount += 1;
            galleryDocumentVersion += 1;
            documentId = `gallery-doc-${galleryDocumentVersion}`;
            if (replaceDocumentOnRestore) {
              dom.window.close();
              dom = makeGalleryDom();
              pageReader = undefined;
            }
            if (options.reorderAfterRestore) {
              const gallery = dom.window.document.querySelector("flow-gallery")!;
              [...gallery.children].reverse().forEach((owner) => gallery.append(owner));
            }
            if (options.mutateAfterFirstRestore && restoreCount === 1) {
              mediaOverrides.set(1, "replaced-card");
            }
            const target = await database.selectedTargets.get("Flow");
            if (target?.verificationBinding) {
              if (!options.galleryConnectionFailuresBeforeReady && !options.galleryConnectionNeverReady)
                await database.selectedTargets.put({
                  ...target,
                  verificationBinding: { ...target.verificationBinding, documentId, documentToken: "gallery-token-restored" },
                });
            }
            return { id: 7, url: tabUrl };
          },
        },
        revalidateFlowConnection: async () => {
          if (/\/edit\//.test(tabUrl)) {
            detailRevalidationAttempts += 1;
            if (options.connectionNeverReady || detailRevalidationAttempts <= (options.connectionFailuresBeforeReady ?? 0))
              return {
                ok: false,
                state: "temporarily-unreachable",
                failureStage: "handshake",
                reason: "connector_not_ready",
              };
            if (options.connectionFailsAfterIdentity && detailRevalidationAttempts % 2 === 0)
              return {
                ok: false,
                state: "temporarily-unreachable",
                failureStage: "handshake_validation",
                reason: "connector_revalidation_lost",
              };
            documentId = "detail-document";
            const target = await database.selectedTargets.get("Flow");
            if (target?.verificationBinding)
              await database.selectedTargets.put({ ...target, verificationBinding: { ...target.verificationBinding, documentId, documentToken: "detail-token" } });
          } else if (restoreCount > 0) {
            galleryRevalidationAttempts += 1;
            if (options.galleryConnectionWrongProject) {
              tabUrl = "https://flow.google.com/project/wrong-project";
              return { ok: false, state: "verified", failureStage: "target_validation", reason: "project_mismatch" };
            }
            if (options.galleryConnectionNeverReady || galleryRevalidationAttempts <= (options.galleryConnectionFailuresBeforeReady ?? 0))
              return { ok: false, state: "temporarily-unreachable", failureStage: "handshake", reason: "connector_not_ready" };
            const target = await database.selectedTargets.get("Flow");
            if (target?.verificationBinding)
              await database.selectedTargets.put({ ...target, verificationBinding: { ...target.verificationBinding, documentId, documentToken: "gallery-token-restored" } });
          }
          return { ok: true, state: "verified" };
        },
        scripting: {
          executeScript: async ({ func, args = [], target }) => {
            const boundDocument = target?.documentIds?.[0] ?? documentId;
            if (func === inspectFlowProjectVideosInPage) {
              if (boundDocument !== documentId) return [{ documentId: boundDocument, result: undefined }];
              pageReader ??= dom.window.eval(`(${inspectFlowProjectVideosInPage.toString()})`) as typeof pageReader;
              const input = args[0] as Record<string, unknown>;
              pageReads.push(String(input.action));
              if (input.action === "snapshot") {
                snapshotReadCount += 1;
                const render = (dom.window as unknown as { __renderGalleryWindow: (top: number, countRead?: boolean) => Element[] }).__renderGalleryWindow;
                render(dom.window.document.querySelector("flow-project-page")!.scrollTop, true);
              }
              if (input.action === "open") {
                openResults.push({ input, boundDocument });
                totalOpenCalls += 1;
                if (
                  options.removeCandidateAfterImportedCount !== undefined &&
                  restoreCount >= options.removeCandidateAfterImportedCount &&
                  !removedForStop
                ) {
                  removedForStop = true;
                  (dom.window as unknown as { __invalidateGalleryWindow: () => void }).__invalidateGalleryWindow();
                  (dom.window as unknown as { __renderGalleryWindow: (top: number) => Element[] }).__renderGalleryWindow(
                    dom.window.document.querySelector("flow-project-page")!.scrollTop,
                  );
                }
                const periodicRecycle =
                  options.recycleOnceEveryRestores !== undefined &&
                  restoreCount > 0 &&
                  restoreCount % options.recycleOnceEveryRestores === 0 &&
                  !recycledForRestores.has(restoreCount);
                if (periodicRecycle) recycledForRestores.add(restoreCount);
                const shouldRecycle =
                  periodicRecycle ||
                  (options.recycleOwnerBeforeOpenOnce && totalOpenCalls === 2) ||
                  (options.alwaysRecycleOwnerBeforeOpenAfterCount !== undefined &&
                    restoreCount >= options.alwaysRecycleOwnerBeforeOpenAfterCount);
                if (shouldRecycle) {
                  recycleTriggeredCount += 1;
                  const gallery = dom.window.document.querySelector("flow-gallery");
                  if (gallery) {
                    const currentScrollTop = dom.window.document.querySelector("flow-project-page")?.scrollTop ?? 0;
                    (dom.window as unknown as { __invalidateGalleryWindow: () => void }).__invalidateGalleryWindow();
                    (dom.window as unknown as { __renderGalleryWindow: (top: number) => Element[] }).__renderGalleryWindow(currentScrollTop);
                  }
                }
              }
              try {
                let result = await pageReader!(input);
                if (result && typeof result === "object" && "scroll" in result) {
                  const pageResult = result as { scroll: Record<string, unknown> };
                  if (options.missingScrollContainer && input.action === "snapshot")
                    result = { ...pageResult, cards: [], scroll: { ...pageResult.scroll, containerFound: false, atBottom: false } };
                  else if (options.missingScrollContainerWithCards && input.action === "snapshot")
                    result = { ...pageResult, scroll: { ...pageResult.scroll, containerFound: false, atBottom: false } };
                  else if (options.scrollDoesNotMove && input.action === "scroll")
                    result = { ...pageResult, scroll: { ...pageResult.scroll, moved: false } };
                  else if (options.scrollDoesNotMove && input.action === "snapshot")
                    result = { ...pageResult, cards: [] };
                  else if (input.action === "snapshot" && remainingBusySnapshotsAfterRestore > 0) {
                    remainingBusySnapshotsAfterRestore -= 1;
                    result = { ...pageResult, cards: [], scroll: { ...pageResult.scroll, busy: true } };
                  }
                }
                if (input.action === "restore") {
                  if (options.busyAfterRestoreSnapshots)
                    remainingBusySnapshotsAfterRestore = options.busyAfterRestoreSnapshots;
                  (dom.window as unknown as { __invalidateGalleryWindow: () => void }).__invalidateGalleryWindow();
                }
                if (input.action === "open") openResults.push(result);
                return [{ documentId: boundDocument, result }];
              } catch (error) {
                if (input.action === "open") openResults.push(String(error));
                throw error;
              }
            }
            const clipIndex = resolvedClipIds.findIndex((clip) => tabUrl.endsWith(clip));
            if (options.useRealDetailReader && (func === inspectCurrentFlowClipInPage || func === prepareFlowClipDownloadInPage)) {
              if (!cachedDetailDom || cachedDetailDom.url !== tabUrl) {
                cachedDetailDom?.dom.window.close();
                const title = options.cardTitle ?? "Same title";
                const thumbUrl = options.detailThumbnailUrlForIndex
                  ? options.detailThumbnailUrlForIndex(clipIndex)
                  : `https://storage.googleapis.com/flow-content.google/video/${resolvedAssetIds[clipIndex]}_upsampled?Signature=detail-secret-${clipIndex}`;
                const detailPageUrl = options.detailUrlOverride
                  ? options.detailUrlOverride(tabUrl)
                  : tabUrl;
                const detailDom = new JSDOM(
                  `<!doctype html><html><head><title>${title} | Google Flow</title></head><body>
                    <h1>${title}</h1>
                    <flow-navigation-rail-thumbnail>
                      <button aria-current="true"><img src="${thumbUrl}"></button>
                    </flow-navigation-rail-thumbnail>
                    ${options.detailVideoUrlForIndex ? `<video src="${options.detailVideoUrlForIndex(clipIndex)}"></video>` : ""}
                    <button aria-label="Download media" aria-expanded="false"></button>
                    <div role="menu" hidden><button role="menuitem">1080p Upscaled</button></div>
                  </body></html>`,
                  { url: detailPageUrl, runScripts: "outside-only" },
                );
                Object.defineProperty(detailDom.window, "crypto", { configurable: true, value: webcrypto });
                if (options.detailImageNaturalDimensions) {
                  const detailImg = detailDom.window.document.querySelector("img");
                  if (detailImg) {
                    Object.defineProperties(detailImg, {
                      complete: { configurable: true, value: true },
                      naturalWidth: { configurable: true, value: options.detailImageNaturalDimensions.width },
                      naturalHeight: { configurable: true, value: options.detailImageNaturalDimensions.height },
                    });
                  }
                }
                const detailVideo = detailDom.window.document.querySelector("video");
                let detailAssetReadsForClip = 0;
                if (detailVideo) {
                  const readyAfter = options.detailVideoReadyAfterReads ?? 0;
                  Object.defineProperties(detailVideo, {
                    readyState: { configurable: true, get: () => (detailAssetReadsForClip >= readyAfter ? 1 : 0) },
                    videoWidth: { configurable: true, get: () => (detailAssetReadsForClip >= readyAfter ? 1280 : 0) },
                    videoHeight: { configurable: true, get: () => (detailAssetReadsForClip >= readyAfter ? 720 : 0) },
                    duration: { configurable: true, get: () => (detailAssetReadsForClip >= readyAfter ? 8.042667 : Number.NaN) },
                  });
                }
                detailDom.window.HTMLElement.prototype.getBoundingClientRect = () =>
                  ({ x: 0, y: 0, width: 320, height: 180, top: 0, right: 320, bottom: 180, left: 0, toJSON: () => ({}) }) as DOMRect;
                detailDom.window.document
                  .querySelector('[aria-label="Download media"]')!
                  .addEventListener("click", () => { detailMenuClicks += 1; });
                detailDom.window.document
                  .querySelector('[role="menuitem"]')!
                  .addEventListener("click", () => { detailMenuClicks += 1; });
                const detailAssetFn = detailDom.window.eval(`(${prepareFlowClipDownloadInPage.toString()})`) as (...a: unknown[]) => Promise<unknown>;
                cachedDetailDom = {
                  url: tabUrl,
                  dom: detailDom,
                  metadataReader: detailDom.window.eval(`(${inspectCurrentFlowClipInPage.toString()})`) as () => Promise<unknown>,
                  assetReader: (async (...readerArgs: unknown[]) => {
                    detailAssetReadsForClip += 1;
                    return detailAssetFn(...readerArgs);
                  }) as (...readerArgs: unknown[]) => Promise<unknown>,
                };
              }
              if (func === inspectCurrentFlowClipInPage) {
                detailIdentityReads.push("metadata");
                return [{ documentId: boundDocument, result: await cachedDetailDom.metadataReader() }];
              }
              detailIdentityReads.push("selected_asset");
              return [{ documentId: boundDocument, result: await cachedDetailDom.assetReader(...args) }];
            }
            if (func === inspectCurrentFlowClipInPage) {
              detailIdentityReads.push("metadata");
              return [{ documentId: boundDocument, result: { projectId, clipId: resolvedClipIds[clipIndex], title: "Same title", thumbnail: { available: true, width: 320, height: 180 } } }];
            }
            if (func === prepareFlowClipDownloadInPage) {
              detailIdentityReads.push("selected_asset");
              return [{ documentId: boundDocument, result: { status: "identity", assetId: resolvedAssetIds[clipIndex] } }];
            }
            return [];
          },
        },
        debugger: { attach: vi.fn(), sendCommand: vi.fn(), detach: vi.fn(), onEvent: { addListener: vi.fn(), removeListener: vi.fn() }, onDetach: { addListener: vi.fn(), removeListener: vi.fn() } },
        downloads: { onCreated: { addListener: vi.fn(), removeListener: vi.fn() }, onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
        storage: { get: async () => ({}), set: async () => undefined, remove: async () => undefined },
        alarms: {} as never,
        wait: async () => {
          now += 1;
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        },
        now: () => now,
      });
      return {
        manager, repositories, pageReads, openResults, clickRoutes, detailIdentityReads, scrollIntoViewIndices,
        getDetailMenuClicks: () => detailMenuClicks,
        getRecycleTriggeredCount: () => recycleTriggeredCount,
        getDetachedOwnerClicks: () => detachedOwnerClicks,
        getMaxMountedCardCount: () => maxMountedCardCount,
        getDetailRevalidationAttempts: () => detailRevalidationAttempts,
        getGalleryRevalidationAttempts: () => galleryRevalidationAttempts,
        changeMedia(index: number, value: string) {
          mediaOverrides.set(index, value);
        },
      };
    },
    dispose() {
      cachedDetailDom?.dom.window.close();
      dom.window.close();
    },
  };
}

async function seedExistingFirstClip(repositories: ExtensionRepositories) {
  await repositories.upsertFlowClipImport({
    projectId,
    clipId: clips[0]!,
    detailUrl: `https://flow.google.com/project/${projectId}/edit/${clips[0]}`,
    title: "Same title",
    thumbnail: { available: true, width: 320, height: 180 },
    galleryImportMethod: "native_card_navigation",
    detailSelectedAssetId: selectedAssets[0]!,
  });
}

describe("Flow Gallery traversal production integration", () => {
  it("reports the initial inventory stop when the Gallery has no scroll container", async () => {
    const harness = createTraversalHarness({ missingScrollContainer: true, flowOrigin: true });
    const { manager, pageReads } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify({ progress, pageReads })).toMatchObject({
      status: "incomplete", discovered: 0, reason: "coverage_unproven", unresolved: 0,
      stopStage: "initial_inventory", stopReason: "scroll_container_missing",
      pendingCandidates: 0,
    });
    expect(progress.lastCompletedStage).toBeUndefined();
    expect(pageReads).not.toContain("open");
    harness.dispose();
  }, 15_000);

  it("distinguishes a scroll container that did not move from a missing container", async () => {
    const harness = createTraversalHarness({ scrollDoesNotMove: true, flowOrigin: true });
    const { manager, pageReads } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify({ progress, pageReads })).toMatchObject({
      status: "incomplete", discovered: 0, reason: "coverage_unproven", unresolved: 0,
      stopStage: "initial_inventory", stopReason: "scroll_did_not_move",
      pendingCandidates: 0,
    });
    expect(pageReads).toContain("scroll");
    expect(pageReads).not.toContain("open");
    harness.dispose();
  }, 15_000);

  it("runs serialized production page reads through three same-title cards, persists each detail identity, restores, and reimports without duplicate rows", async () => {
    const harness = createTraversalHarness({ reorderAfterRestore: true, flowOrigin: true });
    const { manager, repositories, pageReads, openResults, clickRoutes } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify({ progress, pageReads, openResults, clickRoutes })).toMatchObject({ status: "completed", discovered: 3, openAttempts: 3, imported: 3, alreadyPresent: 0, unresolved: 0, scanCompleteness: "complete" });
    expect(pageReads).toContain("restore");
    expect(pageReads.filter((action) => action === "open")).toHaveLength(3);
    const rows = await repositories.listFlowClipImports();
    expect(rows.map((row) => row.clipId)).toEqual(clips);
    expect(rows.map((row) => row.detailSelectedAssetId)).toEqual(selectedAssets);
    expect(new Set(rows.map((row) => row.id)).size).toBe(3);
    expect(rows.every((row) => row.galleryImportMethod === "native_card_navigation" && row.galleryAssetId === undefined && row.galleryIdentityEvidence === undefined)).toBe(true);

    await manager.startProjectVideoImport();
    progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "completed", discovered: 3, imported: 0, alreadyPresent: 3, unresolved: 0, scanCompleteness: "complete" });
    expect(await repositories.listFlowClipImports()).toHaveLength(3);
    harness.dispose();
  }, 15_000);

  it("scrolls an offscreen exact Gallery card into view, reacquires its new owner, and opens it once", async () => {
    const harness = createTraversalHarness({ offscreenCardIndex: 2, flowOrigin: true });
    const { manager, repositories, pageReads, clickRoutes, scrollIntoViewIndices } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "completed", discovered: 3, openAttempts: 3, imported: 3, alreadyPresent: 0, unresolved: 0, scanCompleteness: "complete" });
    expect(scrollIntoViewIndices).toEqual([2]);
    expect(pageReads.filter((action) => action === "open")).toHaveLength(3);
    expect(clickRoutes).toHaveLength(3);
    const rows = await repositories.listFlowClipImports();
    expect(rows.map((row) => row.clipId)).toEqual(clips);
    expect(rows.map((row) => row.detailSelectedAssetId)).toEqual(selectedAssets);
    harness.dispose();
  }, 15_000);

  it("reports an offscreen card that remains obscured without clicking it or losing partial counts", async () => {
    const harness = createTraversalHarness({ offscreenCardIndex: 2, obscureAfterScroll: true, flowOrigin: true });
    const { manager, repositories, clickRoutes, scrollIntoViewIndices } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "incomplete", discovered: 3, openAttempts: 3, imported: 2, alreadyPresent: 0, unresolved: 1, scanCompleteness: "incomplete" });
    expect(progress.unresolvedCards.at(-1)).toMatchObject({ reason: "native_card_obscured" });
    expect(progress.imported + progress.alreadyPresent + progress.unresolved).toBe(3);
    expect(progress.discovered - progress.imported - progress.alreadyPresent - progress.unresolved).toBe(0);
    expect(scrollIntoViewIndices).toEqual([2]);
    expect(clickRoutes).toHaveLength(2);
    expect(await repositories.listFlowClipImports()).toHaveLength(2);
    harness.dispose();
  }, 15_000);

  it("reports an ambiguous exact-card reacquisition after scrolling without clicking either owner", async () => {
    const harness = createTraversalHarness({ offscreenCardIndex: 2, duplicateAfterScroll: true, flowOrigin: true });
    const { manager, repositories, clickRoutes, scrollIntoViewIndices } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "incomplete", discovered: 3, openAttempts: 3, imported: 2, unresolved: 1, scanCompleteness: "incomplete" });
    expect(progress.unresolvedCards.at(-1)).toMatchObject({ reason: "native_card_reacquire_ambiguous" });
    expect(progress.imported + progress.alreadyPresent + progress.unresolved).toBe(3);
    expect(progress.discovered - progress.imported - progress.alreadyPresent - progress.unresolved).toBe(0);
    expect(scrollIntoViewIndices).toEqual([2]);
    expect(clickRoutes).toHaveLength(2);
    expect(await repositories.listFlowClipImports()).toHaveLength(2);
    harness.dispose();
  }, 15_000);

  it("retries detail connection failures until the same-project connector becomes ready", async () => {
    const harness = createTraversalHarness({ connectionFailuresBeforeReady: 2, flowOrigin: true });
    const { manager, repositories, pageReads, clickRoutes, detailIdentityReads, getDetailRevalidationAttempts } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "completed", discovered: 3, openAttempts: 3, imported: 3, alreadyPresent: 0, unresolved: 0, scanCompleteness: "complete" });
    expect(getDetailRevalidationAttempts()).toBeGreaterThan(2);
    expect(pageReads.filter((action) => action === "open")).toHaveLength(3);
    expect(clickRoutes).toHaveLength(3);
    expect(detailIdentityReads).toContain("metadata");
    const rows = await repositories.listFlowClipImports();
    expect(rows.map((row) => row.clipId)).toEqual(clips);
    expect(rows.map((row) => row.detailSelectedAssetId)).toEqual(selectedAssets);
    harness.dispose();
  }, 15_000);

  it("waits for the replacement same-project Gallery connector before looking up the next card", async () => {
    const harness = createTraversalHarness({ galleryConnectionFailuresBeforeReady: 2, flowOrigin: true });
    const { manager, repositories, pageReads, clickRoutes, getGalleryRevalidationAttempts } = await harness.setup();
    await seedExistingFirstClip(repositories);
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "completed", discovered: 3, openAttempts: 3, imported: 2, alreadyPresent: 1, unresolved: 0, scanCompleteness: "complete" });
    expect(getGalleryRevalidationAttempts()).toBeGreaterThan(2);
    expect(pageReads.filter((action) => action === "open")).toHaveLength(3);
    expect(clickRoutes).toHaveLength(3);
    expect((await repositories.listFlowClipImports()).map((row) => row.clipId)).toEqual(clips);
    harness.dispose();
  }, 15_000);

  it("keeps later cards pending and reports the last handshake when the Gallery connector times out", async () => {
    const harness = createTraversalHarness({ galleryConnectionNeverReady: true, flowOrigin: true });
    const { manager, repositories, pageReads } = await harness.setup();
    await seedExistingFirstClip(repositories);
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete", discovered: 2, imported: 0, alreadyPresent: 1,
      unresolved: 0, openAttempts: 1, reason: "gallery_restore_failed",
      connectionFailure: { state: "temporarily-unreachable", stage: "handshake", reason: "connector_not_ready" },
    });
    expect(progress.discovered - progress.imported - progress.alreadyPresent - progress.unresolved).toBe(1);
    expect(pageReads.filter((action) => action === "open")).toHaveLength(1);
    harness.dispose();
  }, 15_000);

  it("stops on a wrong-project Gallery return and reports the target validation failure", async () => {
    const harness = createTraversalHarness({ galleryConnectionWrongProject: true, flowOrigin: true });
    const { manager, repositories, pageReads } = await harness.setup();
    await seedExistingFirstClip(repositories);
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete", discovered: 2, imported: 0, alreadyPresent: 1,
      unresolved: 0, openAttempts: 1, reason: "navigation_changed",
      connectionFailure: { state: "verified", stage: "target_validation", reason: "project_mismatch" },
    });
    expect(progress.discovered - progress.imported - progress.alreadyPresent - progress.unresolved).toBe(1);
    expect(pageReads.filter((action) => action === "open")).toHaveLength(1);
    harness.dispose();
  }, 15_000);

  it("reports the last connection failure without claiming clip identity or miscounting partial progress", async () => {
    const harness = createTraversalHarness({ connectionNeverReady: true, flowOrigin: true });
    const { manager, repositories, pageReads, detailIdentityReads } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "incomplete", discovered: 2, openAttempts: 1, imported: 0, alreadyPresent: 0, unresolved: 1, scanCompleteness: "incomplete" });
    expect(progress.unresolvedCards[0]).toMatchObject({
      reason: "detail_connection_unavailable",
      connectionFailure: {
        phase: "before_identity_read",
        state: "temporarily-unreachable",
        stage: "handshake",
        reason: "connector_not_ready",
      },
    });
    expect(progress.imported + progress.alreadyPresent + progress.unresolved).toBe(1);
    expect(progress.discovered - progress.imported - progress.alreadyPresent - progress.unresolved).toBe(1);
    expect(pageReads.filter((action) => action === "open")).toHaveLength(1);
    expect(detailIdentityReads).toEqual([]);
    expect(await repositories.listFlowClipImports()).toHaveLength(0);
    harness.dispose();
  }, 15_000);

  it("distinguishes connection loss after the detail identity readers ran", async () => {
    const harness = createTraversalHarness({ connectionFailsAfterIdentity: true, flowOrigin: true });
    const { manager, detailIdentityReads } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "incomplete", openAttempts: 1, imported: 0, unresolved: 1 });
    expect(progress.unresolvedCards[0]?.connectionFailure).toMatchObject({
      phase: "after_identity_read",
      state: "temporarily-unreachable",
      stage: "handshake_validation",
      reason: "connector_revalidation_lost",
    });
    expect(detailIdentityReads).toContain("metadata");
    harness.dispose();
  }, 15_000);

  it("cancels after the first durable row and leaves later candidates unprocessed", async () => {
    const harness = createTraversalHarness({ replaceDocumentOnRestore: false });
    const { manager, repositories } = await harness.setup();
    const originalUpsert = repositories.upsertFlowClipImport.bind(repositories);
    let cancelled = false;
    repositories.upsertFlowClipImport = async (...args) => {
      const saved = await originalUpsert(...args);
      if (!cancelled) {
        cancelled = true;
        await manager.cancelProjectVideoImport();
      }
      return saved;
    };
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "cancelled", discovered: 2, openAttempts: 1, imported: 1, unresolved: 0, scanCompleteness: "incomplete" });
    expect(await repositories.listFlowClipImports()).toHaveLength(1);
    harness.dispose();
  });

  it("stops with retained partial progress when a pending card changes after restoration", async () => {
    const harness = createTraversalHarness({ mutateAfterFirstRestore: true, flowOrigin: true });
    const { manager, repositories } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete", discovered: 2, openAttempts: 1, imported: 1,
      unresolved: 0, scanCompleteness: "incomplete", stopStage: "next_candidate_lookup",
      pendingCandidates: 1,
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(1);
    harness.dispose();
  });

  it("does not claim coverage when the final Gallery has the same count but different candidate keys", async () => {
    const harness = createTraversalHarness({ flowOrigin: true });
    const { manager, repositories, changeMedia } = await harness.setup();
    const originalUpsert = repositories.upsertFlowClipImport.bind(repositories);
    repositories.upsertFlowClipImport = async (...args) => {
      const saved = await originalUpsert(...args);
      if ((await repositories.listFlowClipImports()).length === 3)
        changeMedia(2, "new-final-card");
      return saved;
    };
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete", discovered: 4, imported: 3, unresolved: 0,
      scanCompleteness: "incomplete", reason: "coverage_unproven",
      stopStage: "next_candidate_lookup", stopReason: "identity_deduplication_unavailable",
      pendingCandidates: 1, lastCompletedStage: "next_candidate_lookup",
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(3);
    harness.dispose();
  });

  it("counts indistinguishable owners separately and reports ambiguity without opening either", async () => {
    const harness = createTraversalHarness({ queryOnlyCollision: true, flowOrigin: true });
    const { manager, repositories, pageReads } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "incomplete", discovered: 2, imported: 0, unresolved: 2, scanCompleteness: "incomplete", reason: "ambiguous_identity" });
    expect(pageReads.filter((action) => action === "open")).toHaveLength(0);
    expect(JSON.stringify(progress)).not.toContain("query-secret");
    expect(await repositories.listFlowClipImports()).toHaveLength(0);
    harness.dispose();
  });

  it("opens the one-card owner in its current binding without requiring cross-navigation media evidence", async () => {
    const harness = createTraversalHarness({ replaceDocumentOnRestore: false, missingMedia: true });
    const { manager, pageReads, repositories } = await harness.setup();
    await manager.startProjectVideoImport({ singleCardCheck: true });
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    const openIndex = pageReads.indexOf("open");
    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "completed", scope: "one_card_check", discovered: 1, openAttempts: 1, imported: 1, unresolved: 0, reason: "one_card_check_complete" });
    expect(pageReads.slice(0, openIndex)).toEqual(["start", "start", "snapshot"]);
    expect(await repositories.listFlowClipImports()).toHaveLength(1);
    harness.dispose();
  });

  it("reports shared same-origin placeholder paths as unusable without opening owners", async () => {
    const harness = createTraversalHarness({ flowOrigin: true, sharedPlaceholder: true });
    const { manager, pageReads } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "incomplete", discovered: 2, unresolved: 2, reason: "identity_deduplication_unavailable" });
    expect(progress.unresolvedCards.map((card) => card.reason)).toEqual(["native_media_path_unusable", "native_media_path_unusable"]);
    expect(pageReads.filter((action) => action === "open")).toHaveLength(0);
    harness.dispose();
  });

  it("reports absent media separately when native owner bindings are available", async () => {
    const harness = createTraversalHarness({ flowOrigin: true, missingMedia: true });
    const { manager, pageReads } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "incomplete", discovered: 2, unresolved: 2 });
    expect(progress.unresolvedCards.every((card) => card.reason === "native_media_absent")).toBe(true);
    expect(pageReads.filter((action) => action === "open")).toHaveLength(0);
    harness.dispose();
  });

  it("imports and reimports two same-title clips in a non-overflowing Gallery and restores on a fresh document", async () => {
    const harness = createTraversalHarness({ nonOverflowingTwoClips: true, flowOrigin: true });
    const { manager, repositories, pageReads } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify({ progress, pageReads })).toMatchObject({
      status: "completed", discovered: 2, imported: 2, alreadyPresent: 0, unresolved: 0,
      openAttempts: 2, scanCompleteness: "complete", lastCompletedStage: "final_coverage_validation",
    });
    expect(pageReads).toContain("restore");
    const rows = await repositories.listFlowClipImports();
    expect(rows.map((row) => row.clipId)).toEqual(clips.slice(0, 2));
    expect(rows.map((row) => row.detailSelectedAssetId)).toEqual(selectedAssets.slice(0, 2));

    await manager.startProjectVideoImport();
    progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed", discovered: 2, imported: 0, alreadyPresent: 2, unresolved: 0,
      scanCompleteness: "complete",
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(2);
    harness.dispose();
  }, 15_000);

  it("waits for busy restored Gallery snapshots instead of failing reacquisition or final coverage", async () => {
    const harness = createTraversalHarness({ nonOverflowingTwoClips: true, busyAfterRestoreSnapshots: 2, flowOrigin: true });
    const { manager, repositories } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed", discovered: 2, imported: 2, alreadyPresent: 0, unresolved: 0,
      scanCompleteness: "complete", lastCompletedStage: "final_coverage_validation",
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(2);
    harness.dispose();
  }, 15_000);

  it("stops at initial_inventory without opening discovered cards when scroll container is missing", async () => {
    const harness = createTraversalHarness({ missingScrollContainerWithCards: true, flowOrigin: true });
    const { manager, pageReads, repositories } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete", discovered: 2, imported: 0, alreadyPresent: 0, unresolved: 0,
      reason: "coverage_unproven", stopStage: "initial_inventory", stopReason: "scroll_container_missing",
      pendingCandidates: 2,
    });
    expect(pageReads).not.toContain("open");
    expect(await repositories.listFlowClipImports()).toHaveLength(0);
    harness.dispose();
  }, 15_000);

  it("runs real serialized detail readers to import and reimport two same-title clips with zero menu actions", async () => {
    const harness = createTraversalHarness({
      nonOverflowingTwoClips: true,
      flowOrigin: true,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
    });
    const { manager, repositories, getDetailMenuClicks } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed", discovered: 2, imported: 2, alreadyPresent: 0, unresolved: 0,
      scanCompleteness: "complete", lastCompletedStage: "final_coverage_validation",
    });
    const rows = await repositories.listFlowClipImports();
    expect(rows.map((row) => [row.title, row.clipId, row.detailSelectedAssetId, row.detailIdentityEvidence])).toEqual([
      ["White serpent gliding in swamp", clips[0], undefined, "route_only_preview"],
      ["White serpent gliding in swamp", clips[1], undefined, "route_only_preview"],
    ]);
    expect(JSON.stringify(rows)).not.toContain("detail-secret");
    expect(getDetailMenuClicks()).toBe(0);

    await manager.startProjectVideoImport();
    progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed", discovered: 2, imported: 0, alreadyPresent: 2, unresolved: 0,
      scanCompleteness: "complete",
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(2);
    expect(getDetailMenuClicks()).toBe(0);
    harness.dispose();
  }, 15_000);

  it("imports same-title routes from selected detail video sources beside HTTPS ASB previews, then reimports without duplicates", async () => {
    const sourceVideoIds = [
      "407209b8-2f9d-4aaf-9fab-b8e1484194a9",
      "517209b8-2f9d-4aaf-9fab-b8e1484194aa",
    ];
    const harness = createTraversalHarness({
      nonOverflowingTwoClips: true,
      flowOrigin: true,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/opaque-preview-token-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${sourceVideoIds[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const { manager, repositories, getDetailMenuClicks } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed", discovered: 2, imported: 2, alreadyPresent: 0,
      unresolved: 0,
    });
    const importedRows = await repositories.listFlowClipImports();
    expect(importedRows.map((row) => [row.clipId, row.sourceVideoId, row.sourceVideoIdentitySource])).toEqual([
      [clips[0], sourceVideoIds[0], "detail_video_src"],
      [clips[1], sourceVideoIds[1], "detail_video_src"],
    ]);
    expect(importedRows.every((row) => row.detailSelectedAssetId === undefined && row.detailIdentityEvidence === undefined)).toBe(true);
    expect(getDetailMenuClicks()).toBe(0);

    await manager.startProjectVideoImport();
    progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({ status: "completed", imported: 0, alreadyPresent: 2, unresolved: 0 });
    expect(await repositories.listFlowClipImports()).toHaveLength(2);
    expect(getDetailMenuClicks()).toBe(0);
    harness.dispose();
  }, 15_000);

  it("refuses wrong-project detail identity when the selected item has a preview", async () => {
    const harness = createTraversalHarness({
      nonOverflowingTwoClips: true,
      flowOrigin: true,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      detailThumbnailUrlForIndex: () => "https://flow.google.com/asb/opaque-preview-token=s512",
      detailUrlOverride: () => `https://flow.google.com/project/other-project/edit/${clips[0]}`,
    });
    const { manager, repositories, getDetailMenuClicks } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete", discovered: 2, imported: 0, alreadyPresent: 0, unresolved: 1,
      stopStage: "next_candidate_lookup", stopReason: "detail_route_identity_mismatch",
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(0);
    expect(getDetailMenuClicks()).toBe(0);
    harness.dispose();
  }, 15_000);

  it.each([
    ["empty thumbnail source", "", "detail_selected_thumbnail_source_missing"],
  ] as const)("blocks safely with an accurate bounded reason when the real detail reader sees %s", async (_label, url, expectedReason) => {
    const harness = createTraversalHarness({
      nonOverflowingTwoClips: true,
      flowOrigin: true,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      detailThumbnailUrlForIndex: () => url,
    });
    const { manager, repositories, getDetailMenuClicks } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 1000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete", discovered: 2, imported: 0, alreadyPresent: 0, unresolved: 1,
      stopStage: "next_candidate_lookup", stopReason: expectedReason, pendingCandidates: 1,
    });
    expect(progress.unresolvedCards).toEqual([
      { title: "White serpent gliding in swamp", reason: expectedReason },
    ]);
    expect(await repositories.listFlowClipImports()).toHaveLength(0);
    expect(getDetailMenuClicks()).toBe(0);
    harness.dispose();
  }, 15_000);

  it("traverses more than three same-title clips across document replacement, card recycling, and delayed detail video readiness with duplicate-free reimport", async () => {
    const sourceVideoIds = [
      "407209b8-2f9d-4aaf-9fab-b8e1484194a9",
      "517209b8-2f9d-4aaf-9fab-b8e1484194aa",
      "617209b8-2f9d-4aaf-9fab-b8e1484194ab",
      "717209b8-2f9d-4aaf-9fab-b8e1484194ac",
      "817209b8-2f9d-4aaf-9fab-b8e1484194ad",
    ];
    const harness = createTraversalHarness({
      clipCount: 5,
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      reorderAfterRestore: true,
      recycleOwnerBeforeOpenOnce: true,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/opaque-preview-token-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${sourceVideoIds[index]}`,
      detailVideoReadyAfterReads: 4,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const { manager, repositories, getDetailMenuClicks, getRecycleTriggeredCount } = await harness.setup();
    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 2000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed",
      discovered: 5,
      imported: 5,
      alreadyPresent: 0,
      unresolved: 0,
      scanCompleteness: "complete",
    });
    expect(progress.routeOnlyCount).toBeUndefined();
    expect(getRecycleTriggeredCount()).toBeGreaterThanOrEqual(1);
    const rows = await repositories.listFlowClipImports();
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => [row.clipId, row.sourceVideoId, row.sourceVideoIdentitySource])).toEqual(
      allClips.map((clipId, index) => [clipId, sourceVideoIds[index], "detail_video_src"]),
    );
    expect(getDetailMenuClicks()).toBe(0);

    await manager.startProjectVideoImport();
    progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 2000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed",
      discovered: 5,
      imported: 0,
      alreadyPresent: 5,
      unresolved: 0,
      scanCompleteness: "complete",
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(5);
    expect(getDetailMenuClicks()).toBe(0);
    harness.dispose();
  }, 15_000);

  it("retains already-imported rows and pending work when stale owner recycling persists or candidate disappears after restore", async () => {
    const staleHarness = createTraversalHarness({
      clipCount: 5,
      flowOrigin: true,
      alwaysRecycleOwnerBeforeOpenAfterCount: 3,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/opaque-preview-token-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${allSelectedAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const staleSetup = await staleHarness.setup();
    await staleSetup.manager.startProjectVideoImport();
    let staleProgress = await staleSetup.manager.getProjectVideoImport();
    for (let index = 0; staleProgress.status === "scanning" && index < 2000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      staleProgress = await staleSetup.manager.getProjectVideoImport();
    }
    expect(staleProgress).toMatchObject({
      status: "incomplete",
      discovered: 4,
      imported: 3,
      alreadyPresent: 0,
      unresolved: 0,
      pendingCandidates: 1,
      stopStage: "next_candidate_lookup",
      stopReason: "native_binding_owner_detached",
      staleReason: "owner_detached_or_recycled",
    });
    expect(await staleSetup.repositories.listFlowClipImports()).toHaveLength(3);
    expect(staleSetup.getDetailMenuClicks()).toBe(0);
    staleHarness.dispose();

    const missingHarness = createTraversalHarness({
      clipCount: 5,
      flowOrigin: true,
      removeCandidateAfterImportedCount: 3,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/opaque-preview-token-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${allSelectedAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const missingSetup = await missingHarness.setup();
    await missingSetup.manager.startProjectVideoImport();
    let missingProgress = await missingSetup.manager.getProjectVideoImport();
    for (let index = 0; missingProgress.status === "scanning" && index < 2000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      missingProgress = await missingSetup.manager.getProjectVideoImport();
    }
    expect(missingProgress).toMatchObject({
      status: "incomplete",
      discovered: 4,
      imported: 3,
      alreadyPresent: 0,
      unresolved: 0,
      pendingCandidates: 1,
      stopStage: "next_candidate_lookup",
      stopReason: "native_card_reacquire_missing",
      staleReason: "candidate_not_reacquired",
    });
    expect(await missingSetup.repositories.listFlowClipImports()).toHaveLength(3);
    expect(missingSetup.getDetailMenuClicks()).toBe(0);
    missingHarness.dispose();
  }, 15_000);

  it("traverses 50 virtualized same-title clips with 8-card DOM windows, recycling, delayed hydration, ASB rotation, and duplicate-free reimport", async () => {
    const fiftyClips = Array.from(
      { length: 50 },
      (_, index) => `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    );
    const fiftyAssets = Array.from(
      { length: 50 },
      (_, index) => `11111111-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    );
    const harness = createTraversalHarness({
      clipCount: 50,
      clipIds: fiftyClips,
      selectedAssetIds: fiftyAssets,
      viewportCardCount: 8,
      scrollItemStride: 5,
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      delayedGalleryRenderReads: 1,
      recycleOnceEveryRestores: 7,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      cardMediaPathForIndex: (index, { restoreCount }) =>
        restoreCount % 2 === 0
          ? `u/0/asb/opaque-preview-${index}=s512`
          : `asb/opaque-preview-${index}=s1600-rw`,
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/detail-preview-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${fiftyAssets[index]}`,
      detailVideoReadyAfterReads: 1,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const {
      manager,
      repositories,
      clickRoutes,
      getDetailMenuClicks,
      getRecycleTriggeredCount,
      getMaxMountedCardCount,
    } = await harness.setup();

    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 20_000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed",
      discovered: 50,
      imported: 50,
      alreadyPresent: 0,
      unresolved: 0,
      pendingCandidates: 0,
      scanCompleteness: "complete",
    });
    expect(getMaxMountedCardCount()).toBeGreaterThanOrEqual(8);
    expect(getMaxMountedCardCount()).toBeLessThanOrEqual(10);
    expect(getRecycleTriggeredCount()).toBeGreaterThanOrEqual(5);
    expect(getDetailMenuClicks()).toBe(0);
    expect(new Set(clickRoutes).size).toBe(50);

    const rows = await repositories.listFlowClipImports();
    expect(rows).toHaveLength(50);
    expect(rows.map((row) => [row.clipId, row.sourceVideoId, row.sourceVideoIdentitySource])).toEqual(
      fiftyClips.map((clipId, index) => [clipId, fiftyAssets[index], "detail_video_src"]),
    );

    const clicksAfterFirstPass = clickRoutes.length;
    expect(clicksAfterFirstPass).toBe(50);
    await manager.startProjectVideoImport();
    progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 20_000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed",
      discovered: 50,
      imported: 0,
      alreadyPresent: 50,
      unresolved: 0,
      pendingCandidates: 0,
      scanCompleteness: "complete",
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(50);
    const pass2Clicks = clickRoutes.length - clicksAfterFirstPass;
    expect(pass2Clicks).toBe(50);
    expect(getDetailMenuClicks()).toBe(0);
    harness.dispose();
  }, 90_000);

  it("imports an unprocessed card reordered before the cursor during ASB rotation and refuses false complete coverage", async () => {
    const fourClips = allClips.slice(0, 4);
    const fourAssets = allSelectedAssets.slice(0, 4);
    const harness = createTraversalHarness({
      clipCount: 4,
      clipIds: fourClips,
      selectedAssetIds: fourAssets,
      viewportCardCount: 4,
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      windowIndicesForState: ({ restoreCount }) => (restoreCount >= 2 ? [2, 0, 1, 3] : [0, 1, 2, 3]),
      cardMediaPathForIndex: (index, { restoreCount }) =>
        `asb/opaque-preview-${index}-r${restoreCount >= 2 ? 1 : 0}=s512`,
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/detail-preview-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${fourAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const { manager, repositories, clickRoutes, getDetailMenuClicks } = await harness.setup();

    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete",
      scanCompleteness: "incomplete",
      reason: "coverage_unproven",
      stopStage: "final_coverage_validation",
      stopReason: "inventory_mismatch",
      imported: 4,
      alreadyPresent: 0,
      unresolved: 0,
    });
    expect(new Set(clickRoutes).size).toBe(4);
    expect(getDetailMenuClicks()).toBe(0);

    const rows = await repositories.listFlowClipImports();
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => [row.clipId, row.sourceVideoId, row.sourceVideoIdentitySource])).toEqual(
      fourClips.map((clipId, index) => [clipId, fourAssets[index], "detail_video_src"]),
    );

    const clicksBeforeReimport = clickRoutes.length;
    await manager.startProjectVideoImport();
    progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed",
      scanCompleteness: "complete",
      discovered: 4,
      imported: 0,
      alreadyPresent: 4,
      unresolved: 0,
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(4);
    expect(clickRoutes.length - clicksBeforeReimport).toBe(4);
    harness.dispose();
  }, 15_000);

  it("imports a new clip inserted before the cursor after restoration without skipping or duplicate rows", async () => {
    const fourClips = allClips.slice(0, 4);
    const fourAssets = allSelectedAssets.slice(0, 4);
    const harness = createTraversalHarness({
      clipCount: 4,
      clipIds: fourClips,
      selectedAssetIds: fourAssets,
      viewportCardCount: 4,
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      windowIndicesForState: ({ restoreCount }) => (restoreCount >= 2 ? [3, 0, 1, 2] : [0, 1, 2]),
      cardMediaPathForIndex: (index, { restoreCount }) =>
        `asb/opaque-preview-${index}-r${restoreCount >= 2 ? 1 : 0}=s512`,
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/detail-preview-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${fourAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const { manager, repositories, clickRoutes, getDetailMenuClicks } = await harness.setup();

    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete",
      scanCompleteness: "incomplete",
      reason: "coverage_unproven",
      stopStage: "final_coverage_validation",
      stopReason: "inventory_mismatch",
      imported: 4,
      alreadyPresent: 0,
      unresolved: 0,
    });
    expect(new Set(clickRoutes).size).toBe(4);
    expect(getDetailMenuClicks()).toBe(0);

    const rows = await repositories.listFlowClipImports();
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.clipId)).toEqual([fourClips[0], fourClips[1], fourClips[3], fourClips[2]]);

    await manager.startProjectVideoImport();
    progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed",
      scanCompleteness: "complete",
      discovered: 4,
      imported: 0,
      alreadyPresent: 4,
      unresolved: 0,
    });
    expect(await repositories.listFlowClipImports()).toHaveLength(4);
    harness.dispose();
  }, 15_000);

  it("refuses complete coverage when one clip is replaced by another at the same total count after ASB rotation", async () => {
    const fourClips = allClips.slice(0, 4);
    const fourAssets = allSelectedAssets.slice(0, 4);
    const harness = createTraversalHarness({
      clipCount: 3,
      clipIds: fourClips,
      selectedAssetIds: fourAssets,
      viewportCardCount: 2,
      scrollItemStride: 1,
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      windowIndicesForState: ({ step, restoreCount }) =>
        step === 0
          ? restoreCount >= 5
            ? [3, 1]
            : [0, 1]
          : [1, 2],
      cardMediaPathForIndex: (index, { restoreCount }) =>
        `asb/opaque-preview-${index}-r${restoreCount >= 2 ? 1 : 0}=s512`,
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/detail-preview-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${fourAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const { manager, repositories, clickRoutes, getDetailMenuClicks } = await harness.setup();

    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete",
      scanCompleteness: "incomplete",
      reason: "coverage_unproven",
      stopStage: "final_coverage_validation",
      stopReason: "inventory_mismatch",
      imported: 3,
      alreadyPresent: 0,
      unresolved: 0,
      pendingCandidates: 0,
    });
    expect(new Set(clickRoutes).size).toBe(3);
    expect(getDetailMenuClicks()).toBe(0);
    const rows = await repositories.listFlowClipImports();
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.clipId)).toEqual(fourClips.slice(0, 3));
    harness.dispose();
  }, 15_000);

  it("halts boundedly instead of reopening endlessly when ASB tokens mutate on every restore", async () => {
    const harness = createTraversalHarness({
      clipCount: 3,
      viewportCardCount: 3,
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      useRealDetailReader: true,
      cardTitle: "White serpent gliding in swamp",
      cardMediaPathForIndex: (index, { restoreCount }) =>
        `asb/opaque-preview-${index}-r${restoreCount}=s512`,
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/detail-preview-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${allSelectedAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const { manager, repositories, clickRoutes } = await harness.setup();

    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete",
      scanCompleteness: "incomplete",
      reason: "coverage_unproven",
      stopStage: "next_candidate_lookup",
      stopReason: "identity_deduplication_unavailable",
      imported: 1,
      unresolved: 0,
    });
    expect(progress.pendingCandidates).toBe(2);
    expect(clickRoutes.length).toBeLessThanOrEqual(12);
    expect(await repositories.listFlowClipImports()).toHaveLength(1);
    harness.dispose();
  }, 15_000);

  it("repositions a card clipped by the live SEC 02 flow-base-prompt-box geometry and completes duplicate-free reimport", async () => {
    const twoClips = allClips.slice(0, 2);
    const twoAssets = allSelectedAssets.slice(0, 2);
    const harness = createTraversalHarness({
      clipCount: 2,
      clipIds: twoClips,
      selectedAssetIds: twoAssets,
      viewportCardCount: 2,
      viewportSize: { width: 1302, height: 927 },
      composerObstruction: { obscuredIndex: 1 },
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      useRealDetailReader: true,
      cardTitle: "Open sea waves rolling",
      cardMediaPathForIndex: (index) => `asb/opaque-preview-${index}=s512`,
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/detail-preview-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${twoAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const {
      manager,
      repositories,
      clickRoutes,
      scrollIntoViewIndices,
      getDetailMenuClicks,
    } = await harness.setup();

    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed",
      scanCompleteness: "complete",
      discovered: 2,
      imported: 2,
      alreadyPresent: 0,
      unresolved: 0,
      pendingCandidates: 0,
    });
    expect(scrollIntoViewIndices).toEqual([1]);
    expect(clickRoutes).toEqual(
      twoClips.map((clipId) => `https://flow.google.com/project/${projectId}/edit/${clipId}`),
    );
    expect(getDetailMenuClicks()).toBe(0);

    const rows = await repositories.listFlowClipImports();
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => [row.clipId, row.sourceVideoId, row.sourceVideoIdentitySource])).toEqual(
      twoClips.map((clipId, index) => [clipId, twoAssets[index], "detail_video_src"]),
    );

    await manager.startProjectVideoImport();
    progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }
    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed",
      scanCompleteness: "complete",
      discovered: 2,
      imported: 0,
      alreadyPresent: 2,
      unresolved: 0,
    });
    expect(scrollIntoViewIndices).toEqual([1, 1]);
    expect(await repositories.listFlowClipImports()).toHaveLength(2);
    harness.dispose();
  }, 15_000);

  it("reacquires a fresh owner and token when composer repositioning recycles the DOM card without clicking the detached owner", async () => {
    const twoClips = allClips.slice(0, 2);
    const twoAssets = allSelectedAssets.slice(0, 2);
    const harness = createTraversalHarness({
      clipCount: 2,
      clipIds: twoClips,
      selectedAssetIds: twoAssets,
      viewportCardCount: 2,
      viewportSize: { width: 1302, height: 927 },
      composerObstruction: { obscuredIndex: 1, recycleOwnerOnReposition: true },
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      useRealDetailReader: true,
      cardTitle: "Open sea waves rolling",
      cardMediaPathForIndex: (index) => `asb/opaque-preview-${index}=s512`,
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/detail-preview-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${twoAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const {
      manager,
      repositories,
      clickRoutes,
      scrollIntoViewIndices,
      getRecycleTriggeredCount,
      getDetachedOwnerClicks,
      getDetailMenuClicks,
    } = await harness.setup();

    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "completed",
      scanCompleteness: "complete",
      discovered: 2,
      imported: 2,
      alreadyPresent: 0,
      unresolved: 0,
    });
    expect(scrollIntoViewIndices).toEqual([1]);
    expect(getRecycleTriggeredCount()).toBe(1);
    expect(getDetachedOwnerClicks()).toBe(0);
    expect(clickRoutes).toEqual(
      twoClips.map((clipId) => `https://flow.google.com/project/${projectId}/edit/${clipId}`),
    );
    expect(getDetailMenuClicks()).toBe(0);
    expect(await repositories.listFlowClipImports()).toHaveLength(2);
    harness.dispose();
  }, 15_000);

  it("refuses clicks and retains prior imports and pending evidence when composer obstruction persists after one bounded reposition", async () => {
    const threeClips = allClips.slice(0, 3);
    const threeAssets = allSelectedAssets.slice(0, 3);
    const harness = createTraversalHarness({
      clipCount: 3,
      clipIds: threeClips,
      selectedAssetIds: threeAssets,
      viewportCardCount: 3,
      viewportSize: { width: 1302, height: 927 },
      composerObstruction: { obscuredIndex: 1, persistent: true },
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      useRealDetailReader: true,
      cardTitle: "Open sea waves rolling",
      cardMediaPathForIndex: (index) => `asb/opaque-preview-${index}=s512`,
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/detail-preview-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${threeAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const {
      manager,
      repositories,
      clickRoutes,
      scrollIntoViewIndices,
      getDetailMenuClicks,
    } = await harness.setup();

    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete",
      scanCompleteness: "incomplete",
      reason: "coverage_unproven",
      stopStage: "next_candidate_lookup",
      stopReason: "native_card_obscured",
      discovered: 3,
      imported: 1,
      alreadyPresent: 0,
      unresolved: 1,
      pendingCandidates: 1,
    });
    expect(scrollIntoViewIndices).toEqual([1]);
    expect(clickRoutes).toEqual([
      `https://flow.google.com/project/${projectId}/edit/${threeClips[0]}`,
    ]);
    expect(getDetailMenuClicks()).toBe(0);
    const rows = await repositories.listFlowClipImports();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.clipId).toBe(threeClips[0]);
    harness.dispose();
  }, 15_000);

  it("refuses clicks cleanly when repositioning an obscured card produces ambiguous owners", async () => {
    const threeClips = allClips.slice(0, 3);
    const threeAssets = allSelectedAssets.slice(0, 3);
    const harness = createTraversalHarness({
      clipCount: 3,
      clipIds: threeClips,
      selectedAssetIds: threeAssets,
      viewportCardCount: 3,
      viewportSize: { width: 1302, height: 927 },
      composerObstruction: { obscuredIndex: 1, ambiguousOnReposition: true },
      flowOrigin: true,
      replaceDocumentOnRestore: true,
      useRealDetailReader: true,
      cardTitle: "Open sea waves rolling",
      cardMediaPathForIndex: (index) => `asb/opaque-preview-${index}=s512`,
      detailThumbnailUrlForIndex: (index) => `https://flow.google.com/asb/detail-preview-${index}=s512`,
      detailVideoUrlForIndex: (index) => `https://flow-content.google/video/${threeAssets[index]}`,
      detailImageNaturalDimensions: { width: 512, height: 288 },
    });
    const {
      manager,
      repositories,
      clickRoutes,
      scrollIntoViewIndices,
      getDetailMenuClicks,
    } = await harness.setup();

    await manager.startProjectVideoImport();
    let progress = await manager.getProjectVideoImport();
    for (let index = 0; progress.status === "scanning" && index < 5000; index += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      progress = await manager.getProjectVideoImport();
    }

    expect(progress, JSON.stringify(progress)).toMatchObject({
      status: "incomplete",
      scanCompleteness: "incomplete",
      reason: "coverage_unproven",
      stopStage: "next_candidate_lookup",
      stopReason: "native_traversal_ambiguous",
      discovered: 3,
      imported: 1,
      alreadyPresent: 0,
      unresolved: 1,
      pendingCandidates: 1,
    });
    expect(scrollIntoViewIndices).toEqual([1]);
    expect(clickRoutes).toEqual([
      `https://flow.google.com/project/${projectId}/edit/${threeClips[0]}`,
    ]);
    expect(getDetailMenuClicks()).toBe(0);
    expect(await repositories.listFlowClipImports()).toHaveLength(1);
    harness.dispose();
  }, 15_000);
});
