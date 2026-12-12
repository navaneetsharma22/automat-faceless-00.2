// @vitest-environment jsdom
// Offline DOM/resource fixtures shaped from user-supplied Flow observations.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachPinnedFlowVideoReference,
  flowVideoChipMediaIdFromImageUrl,
  resolveFlowPickerCandidate,
} from "../../src/platforms/flow/video";
import {
  flowResolveOriginalImageUrlInPage,
  flowRestoreGalleryAfterOriginalResolutionInPage,
} from "../../src/platforms/flow/references";
import { flowVideoAttachmentActionInPage, flowVideoGalleryCandidateInPage } from "../../src/background/handlers/flowVideoAttachment";
import type { PreparedVideoBatchItem } from "../../src/domain/batches/types";
import type { ReferenceAssignmentRecord } from "../../src/domain/media/references";

const MEDIA_ID = "asset-pinned";
const PINNED_URL = "https://flow.google.com/asb/pinned-opaque";
const DECOY_URL = "https://flow.google.com/asb/decoy-opaque";
const CHIP_URL =
  "https://flow-content.google/image/2f205c4a-8c9f-4a58-abc2-sample?sig=fixture";
let nextDocumentId = 1;

function install(html: string): Document {
  document.body.innerHTML = html;
  sizeElements(document);
  return document;
}

function sizeElements(doc: Document) {
  for (const element of doc.querySelectorAll<HTMLElement>("*")) {
    element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      width: 20,
      height: 20,
      top: 0,
      right: 20,
      bottom: 20,
      left: 0,
      toJSON: () => ({}),
    });
  }
}

function composer(mode = "Video", type = "Ingredients") {
  return `<flow-base-prompt-box><flow-rich-text-editor><div contenteditable="true" role="textbox" aria-multiline="true" aria-label="What do you want to create?"></div></flow-rich-text-editor><button aria-label="Add ingredients to the prompt box">Open picker</button><button aria-label="Settings trigger">Settings</button><button aria-label="Start generation">Generate</button></flow-base-prompt-box><button role="radio" aria-checked="true" aria-label="${mode}"></button><button role="radio" aria-checked="true" aria-label="${type}"></button><button role="radio" aria-checked="false" aria-label="Frames"></button>`;
}

function gallery(id = MEDIA_ID, url = PINNED_URL) {
  return `<flow-image-tile><img data-media-id="${id}" src="${url}"></flow-image-tile>`;
}

function picker(
  rows: Array<{ id: string; url: string; title?: string }>,
  initialPreview = DECOY_URL,
) {
  const rowMarkup = rows
    .map(
      (row) =>
        `<button role="option" class="asset-item" data-row-id="${row.id}"><span>${row.title ?? "same title"}</span><img class="asset-thumbnail-image" src="${row.url}"></button>`,
    )
    .join("");
  return `<section data-picker-detail-scope><div role="listbox" aria-label="Asset list">${rowMarkup}</div><aside><img class="detail-preview-image" alt="Preview of selected asset" src="${initialPreview}"><button>Add to prompt</button></aside></section>`;
}

function fixture() {
  const bytes = new Uint8Array([1, 2, 3]);
  const hash =
    "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81";
  const referenceId = "11111111-1111-4111-8111-111111111111";
  const pinned = {
    assignmentId: "workspace-1:batch-1:1",
    referenceId,
    captureOperationId: "22222222-2222-4222-8222-222222222222",
    workspaceId: "workspace-1",
    batchId: "batch-1",
    batchSourceHash: "a".repeat(64),
    shotId: "1",
    promptHash: "b".repeat(64),
    selectionVersion: "33333333-3333-4333-8333-333333333333",
    assignmentVersion: 1,
    flowProjectId: "project-1",
    tabId: 5,
    canonicalTarget: "flow:project-1",
    documentId: "document-1",
    providerAssetId: MEDIA_ID,
    observedSourceSha256: "c".repeat(64),
    sha256: hash,
    mimeType: "image/png",
    byteSize: bytes.length,
    width: 1,
    height: 1,
    capturedAt: 1,
    acquisitionProvenance: "verified_flow_document_same_origin_fetch",
    qualityProvenance: "observed_resource_original_bytes_no_upscale",
    bytes: new Blob([bytes]),
  } as ReferenceAssignmentRecord;
  const item = {
    reference: {
      referenceId,
      assignmentVersion: 1,
      sha256: hash,
      mimeType: "image/png",
      byteSize: 3,
      width: 1,
      height: 1,
    },
  } as PreparedVideoBatchItem;
  return { bytes, hash, pinned, item };
}

function makePorts(
  pinned: ReferenceAssignmentRecord,
  bytes: Uint8Array,
  overrides: Partial<Parameters<typeof attachPinnedFlowVideoReference>[2]> = {},
) {
  const documentId = `document-${nextDocumentId++}`;
  const targetPinned = { ...pinned, documentId } as ReferenceAssignmentRecord;
  return {
    target: {
      tabId: 5,
      projectId: "project-1",
      canonicalTarget: "flow:project-1",
      documentId,
    },
    revalidateBinding: vi.fn(async () => true),
    captureCandidate: vi.fn(async (url: string) =>
      url === PINNED_URL ? bytes : new Uint8Array([9]),
    ),
    loadPinnedReference: vi.fn(async (id: string) =>
      id === pinned.referenceId ? targetPinned : undefined,
    ),
    readChipMediaId: (chip: HTMLButtonElement) =>
      chip.dataset.testProviderAssetId,
    wait: async (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms)),
    maxWaitMs: 250,
    ...overrides,
  };
}

function setPreviewOnRowClick(doc: Document) {
  const preview = doc.querySelector<HTMLImageElement>(
    "img.detail-preview-image",
  )!;
  for (const row of doc.querySelectorAll<HTMLButtonElement>(
    "button[role=option].asset-item",
  )) {
    row.addEventListener("click", () => {
      preview.src = row.querySelector<HTMLImageElement>(
        "img.asset-thumbnail-image",
      )!.src;
    });
  }
}

function addChip(
  doc: Document,
  mediaId: string,
  { busy = false, ready = true, duplicate = false } = {},
) {
  const root = doc.querySelector("flow-base-prompt-box")!;
  const chip = doc.createElement("button");
  chip.setAttribute("aria-label", "Ingredient");
  chip.dataset.testProviderAssetId = mediaId;
  chip.innerHTML = `<img alt="Ingredient image" src="${CHIP_URL}">`;
  if (busy) chip.setAttribute("aria-busy", "true");
  else if (ready) chip.setAttribute("aria-busy", "false");
  root.append(chip);
  if (duplicate) root.append(chip.cloneNode(true));
  sizeElements(doc);
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Flow original reference source resolution (Section 9.B)", () => {
  it("/asb detail with the same token and a different size suffix returns ok", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "pinned_gallery_token_123";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const detailUrl = `https://flow.google.com/asb/${token}=s0`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = detailUrl;
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    const result = await flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    expect(result).toMatchObject({ ok: true, opened: true, url: detailUrl });
  });

  it("/asb detail with a different token returns reference_asb_token_mismatch", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "pinned_gallery_token_123";
    const differentToken = "other_token_999";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const detailUrl = `https://flow.google.com/asb/${differentToken}=s0`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = detailUrl;
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    const pending = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(result).toMatchObject({ ok: false, opened: true, code: "reference_asb_token_mismatch" });
  });

  it("/asb detail with no parseable token returns reference_asb_token_missing", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const invalidUrl = "https://flow.google.com/asb/invalid.token.webp";
    install(`<flow-image-tile><img data-media-id="${id}" src="${invalidUrl}"></flow-image-tile>`);
    const result = await flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl: invalidUrl });
    expect(result).toMatchObject({ ok: false, opened: false, code: "reference_asb_token_missing" });
  });

  it("zero visible pinned tiles while the detail is open still succeeds if the detail is unique", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "pinned_gallery_token_123";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const detailUrl = `https://flow.google.com/asb/${token}=s0`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      doc.querySelector("flow-image-tile")!.remove(); // hides gallery tile
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = detailUrl;
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    const result = await flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    expect(result).toMatchObject({ ok: true, opened: true, url: detailUrl });
  });

  it("two visible pinned tiles return candidate_ambiguous", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "pinned_gallery_token_123";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const detailUrl = `https://flow.google.com/asb/${token}=s0`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const dup = doc.createElement("flow-image-tile");
      dup.innerHTML = `<img data-media-id="${id}" src="${galleryUrl}">`;
      doc.body.append(dup);
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = detailUrl;
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    const result = await flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    expect(result).toMatchObject({ ok: false, opened: true, code: "candidate_ambiguous" });
  });

  it("legacy flow-content /image/<pinned-uuid> still succeeds", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = `https://flow-content.google/image/${id}?sig=gallery`;
    const detailUrl = `https://flow-content.google/image/${id}?sig=original`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = detailUrl;
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    const result = await flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    expect(result).toMatchObject({ ok: true, opened: true, url: detailUrl });
  });

  it("flow-content /image/<wrong-uuid> returns reference_media_id_mismatch", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const wrongId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const galleryUrl = `https://flow-content.google/image/${id}?sig=gallery`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = `https://flow-content.google/image/${wrongId}?sig=wrong`;
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    const result = await flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    expect(result).toMatchObject({ ok: false, opened: true, code: "reference_media_id_mismatch" });
  });

  it("lh3 still succeeds", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = `https://flow-content.google/image/${id}?sig=gallery`;
    const detailUrl = "https://lh3.googleusercontent.com/sample-lh3-url";
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = detailUrl;
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    const result = await flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    expect(result).toMatchObject({ ok: true, opened: true, url: detailUrl });
  });

  it("restores the gallery with Escape and refuses an ambiguous pinned tile", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="https://flow.google.com/asb/token_a"></flow-image-tile>`);
    const detail = doc.createElement("img");
    detail.alt = "Read-only image view";
    doc.body.append(detail);
    sizeElements(doc);
    const escape = (event: Event) => { if ((event as KeyboardEvent).key === "Escape") detail.remove(); };
    doc.addEventListener("keydown", escape);
    expect(await flowRestoreGalleryAfterOriginalResolutionInPage({ mediaId: id })).toMatchObject({ ok: true });
    doc.removeEventListener("keydown", escape);
    const duplicate = doc.createElement("flow-image-tile");
    duplicate.innerHTML = `<img data-media-id="${id}" src="https://flow.google.com/asb/token_b">`;
    doc.body.append(duplicate);
    sizeElements(doc);
    expect(await flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl: "https://flow.google.com/asb/token_a" })).toMatchObject({ ok: false, code: "candidate_ambiguous" });
  });

  it("opens the viewer when Flow binds the handler to a nested button instead of the tile host", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "nested_button_token";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const detailUrl = `https://flow.google.com/asb/${token}=s0`;
    const doc = install(`<flow-image-tile><button aria-label="Open"><img data-media-id="${id}" src="${galleryUrl}"></button></flow-image-tile>`);
    doc.querySelector("flow-image-tile button")!.addEventListener("click", () => {
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = detailUrl;
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    await expect(flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl })).resolves.toMatchObject({ ok: true, url: detailUrl });
  });

  it("finds the detail image structurally when the viewer alt text changes", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "localized_alt_token";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const detailUrl = `https://flow.google.com/asb/${token}=s0`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const dialog = doc.createElement("div");
      dialog.setAttribute("role", "dialog");
      const image = doc.createElement("img");
      image.alt = "Visualizzazione immagine in sola lettura";
      image.src = detailUrl;
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      dialog.append(image);
      doc.body.append(dialog);
      sizeElements(doc);
    });
    await expect(flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl })).resolves.toMatchObject({ ok: true, url: detailUrl });
  });

  it("never treats the gallery tile itself as the detail image", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "empty_viewer_token";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const dialog = doc.createElement("div");
      dialog.setAttribute("role", "dialog");
      doc.body.append(dialog);
      sizeElements(doc);
    });
    const pending = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(13_000);
    await expect(pending).resolves.toMatchObject({ ok: false });
    vi.useRealTimers();
  });

  it("reports an unclassified detail host instead of the opaque umbrella code", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "unclassified_host_token";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = "https://lh4.googleusercontent.com/unclassified-sample";
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1376 }, naturalHeight: { value: 768 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    const pending = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(13_000);
    await expect(pending).resolves.toMatchObject({ ok: false, opened: true, code: "reference_detail_url_unclassified" });
    vi.useRealTimers();
  });

  it("reports a detail image that never finishes loading", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "incomplete_image_token";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = `https://flow.google.com/asb/${token}=s0`;
      Object.defineProperties(image, { complete: { value: false }, naturalWidth: { value: 0 }, naturalHeight: { value: 0 } });
      doc.body.append(image);
      sizeElements(doc);
    });
    const pending = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(13_000);
    await expect(pending).resolves.toMatchObject({ ok: false, opened: true, code: "reference_detail_image_incomplete" });
    vi.useRealTimers();
  });

  it("waits for a delayed detail image to decode before returning its URL", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "delayed_image_token";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const detailUrl = `https://flow.google.com/asb/${token}=s0`;
    const doc = install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const image = doc.createElement("img");
      image.alt = "Read-only image view";
      image.src = detailUrl;
      let loaded = false;
      Object.defineProperties(image, {
        complete: { get: () => loaded },
        naturalWidth: { get: () => loaded ? 1344 : 0 },
        naturalHeight: { get: () => loaded ? 756 : 0 },
      });
      doc.body.append(image);
      sizeElements(doc);
      setTimeout(() => { loaded = true; }, 250);
    });
    const pending = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toMatchObject({ ok: true, url: detailUrl });
    vi.useRealTimers();
  });

  it("reports reference_detail_not_opened with opened=false when no overlay ever appears", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/silent_tile_token=s1600-rw";
    install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    const pending = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(6_000);
    await expect(pending).resolves.toMatchObject({ ok: false, opened: false, code: "reference_detail_not_opened" });
    vi.useRealTimers();
  });
});

describe("Flow /edit/ detail view resolution and gallery restoration", () => {
  afterEach(() => {
    window.history.replaceState({}, "", "/");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function installProjectGallery(id: string, galleryUrl: string, projectPath = "/project/project-98fde37f") {
    window.history.replaceState({}, "", projectPath);
    return install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
  }

  function renderNewEditLayout(doc: Document, options: {
    projectPath?: string;
    editId?: string;
    heroUrl: string;
    heroLoaded?: boolean;
    heroRect?: { width: number; height: number };
    selectedRailUrl?: string;
    otherRailUrls?: string[];
    promptPreviewUrl?: string;
    extraMainImgUrl?: string;
    includeDone?: boolean;
    includeBack?: boolean;
  }) {
    const projectPath = options.projectPath ?? "/project/project-98fde37f";
    const editId = options.editId ?? "a68a160d-4113-455e-b467-fc44877f797a";
    window.history.pushState({}, "", `${projectPath}/edit/${editId}`);
    doc.body.innerHTML = `
      <header>
        ${options.includeBack === false ? "" : '<button aria-label="Back"><mat-icon aria-hidden="true">arrow_back</mat-icon></button>'}
        <span>Aerial view</span>
        ${(options.otherRailUrls ?? []).map((url) => `<flow-navigation-rail-thumbnail><button aria-current="false"><img src="${url}"></button></flow-navigation-rail-thumbnail>`).join("")}
        ${options.selectedRailUrl ? `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="${options.selectedRailUrl}"></button></flow-navigation-rail-thumbnail>` : ""}
        <button aria-label="Hide history">Hide history</button>
        <button aria-label="Download">Download</button>
        <button aria-label="Share">Share</button>
        <button aria-label="Delete">Delete</button>
        ${options.includeDone === false ? "" : "<button>Done</button>"}
      </header>
      <main>
        <img data-hero-image src="${options.heroUrl}">
        ${options.extraMainImgUrl ? `<img data-extra-image src="${options.extraMainImgUrl}">` : ""}
        <div><button>Edit</button><button>Animate</button></div>
      </main>
      ${options.promptPreviewUrl ? `<section class="collapsed-prompt-widget"><img data-prompt-thumb src="${options.promptPreviewUrl}"><span>{"scene":"prompt"}</span></section>` : ""}
    `;
    sizeElements(doc);
    const hero = doc.querySelector<HTMLImageElement>("[data-hero-image]")!;
    const loaded = options.heroLoaded ?? true;
    Object.defineProperties(hero, {
      complete: { configurable: true, value: loaded },
      naturalWidth: { configurable: true, value: loaded ? 1376 : 0 },
      naturalHeight: { configurable: true, value: loaded ? 768 : 0 },
    });
    if (options.heroRect) {
      hero.getBoundingClientRect = () => ({
        x: 0,
        y: 0,
        width: options.heroRect!.width,
        height: options.heroRect!.height,
        top: 0,
        right: options.heroRect!.width,
        bottom: options.heroRect!.height,
        left: 0,
        toJSON: () => ({}),
      });
    }
    const promptImg = doc.querySelector<HTMLImageElement>("[data-prompt-thumb]");
    if (promptImg) {
      Object.defineProperties(promptImg, {
        complete: { configurable: true, value: true },
        naturalWidth: { configurable: true, value: 320 },
        naturalHeight: { configurable: true, value: 180 },
      });
    }
    for (const img of doc.querySelectorAll<HTMLImageElement>("flow-navigation-rail-thumbnail img, [data-extra-image]")) {
      Object.defineProperties(img, {
        complete: { configurable: true, value: true },
        naturalWidth: { configurable: true, value: 320 },
        naturalHeight: { configurable: true, value: 180 },
      });
    }
    return hero;
  }

  it("resolves the hero image in Flow's updated /edit/{id} layout without matching rail thumbnails or needing Read-only alt text", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "updated_ui_token_alpha";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const heroUrl = `https://flow.google.com/asb/${token}=s0`;
    const railUrl = `https://flow.google.com/asb/${token}=s320`;
    const doc = installProjectGallery(id, galleryUrl);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      renderNewEditLayout(doc, {
        heroUrl,
        heroRect: { width: 1000, height: 560 },
        selectedRailUrl: railUrl,
        otherRailUrls: [
          "https://flow.google.com/asb/other_shot_1=s320",
          "https://flow.google.com/asb/other_shot_2=s320",
        ],
        promptPreviewUrl: railUrl,
      });
    });

    const result = await flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    expect(result).toMatchObject({
      ok: true,
      opened: true,
      url: heroUrl,
      href: expect.stringMatching(/\/project\/project-98fde37f\/edit\/a68a160d-4113-455e-b467-fc44877f797a$/),
    });
  });

  it("waits briefly for a larger hero image decoding behind a smaller same-token prompt preview on /edit/", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "delayed_edit_hero_token";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const heroUrl = `https://flow.google.com/asb/${token}=s0`;
    const thumbUrl = `https://flow.google.com/asb/${token}=s320`;
    const doc = installProjectGallery(id, galleryUrl);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      const hero = renderNewEditLayout(doc, {
        heroUrl,
        heroLoaded: false,
        heroRect: { width: 960, height: 540 },
        selectedRailUrl: thumbUrl,
        promptPreviewUrl: thumbUrl,
      });
      let ready = false;
      Object.defineProperties(hero, {
        complete: { configurable: true, get: () => ready },
        naturalWidth: { configurable: true, get: () => (ready ? 1376 : 0) },
        naturalHeight: { configurable: true, get: () => (ready ? 768 : 0) },
      });
      setTimeout(() => { ready = true; }, 200);
    });

    const pending = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(400);
    await expect(pending).resolves.toMatchObject({ ok: true, opened: true, url: heroUrl });
  });

  it("fails closed on /edit/ for wrong ASB token, wrong flow-content UUID, unclassified CDN host, ambiguous detail, cross-project route, or already-open route", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "pinned_token_edit";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;

    // Already open on /edit/ before click
    installProjectGallery(id, galleryUrl, "/project/project-98fde37f/edit/e-existing");
    await expect(flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl })).resolves.toMatchObject({
      ok: false,
      opened: false,
      code: "reference_detail_already_open",
    });

    // Wrong ASB token in selected rail / hero
    const docWrongAsb = installProjectGallery(id, galleryUrl);
    docWrongAsb.querySelector("flow-image-tile")!.addEventListener("click", () => {
      renderNewEditLayout(docWrongAsb, {
        heroUrl: "https://flow.google.com/asb/wrong_token_999=s0",
        selectedRailUrl: "https://flow.google.com/asb/wrong_token_999=s320",
      });
    });
    const pendingWrongAsb = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(9_000);
    await expect(pendingWrongAsb).resolves.toMatchObject({
      ok: false,
      opened: true,
      code: "reference_asb_token_mismatch",
    });

    // Wrong flow-content UUID
    const docWrongUuid = installProjectGallery(id, `https://flow-content.google/image/${id}?sig=1`);
    docWrongUuid.querySelector("flow-image-tile")!.addEventListener("click", () => {
      renderNewEditLayout(docWrongUuid, {
        heroUrl: "https://flow-content.google/image/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?sig=wrong",
        selectedRailUrl: `https://flow.google.com/asb/${token}=s320`,
      });
    });
    const pendingWrongUuid = flowResolveOriginalImageUrlInPage({
      mediaId: id,
      galleryUrl: `https://flow-content.google/image/${id}?sig=1`,
    });
    await vi.advanceTimersByTimeAsync(500);
    await expect(pendingWrongUuid).resolves.toMatchObject({ ok: false, opened: true, code: "reference_media_id_mismatch" });

    // Unclassified CDN host
    const docUnclassified = installProjectGallery(id, galleryUrl);
    docUnclassified.querySelector("flow-image-tile")!.addEventListener("click", () => {
      renderNewEditLayout(docUnclassified, {
        heroUrl: "https://lh4.googleusercontent.com/unclassified-hero",
      });
    });
    const pendingUnclassified = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(9_000);
    await expect(pendingUnclassified).resolves.toMatchObject({
      ok: false,
      opened: true,
      code: "reference_detail_url_unclassified",
    });

    // Ambiguous accepted + wrong asset outside rail/tiles
    const docAmbiguous = installProjectGallery(id, galleryUrl);
    docAmbiguous.querySelector("flow-image-tile")!.addEventListener("click", () => {
      renderNewEditLayout(docAmbiguous, {
        heroUrl: `https://flow.google.com/asb/${token}=s0`,
        extraMainImgUrl: "https://flow.google.com/asb/foreign_token=s0",
      });
    });
    const pendingAmbiguous = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(500);
    await expect(pendingAmbiguous).resolves.toMatchObject({
      ok: false,
      opened: true,
      code: "reference_detail_ambiguous",
    });

    // Cross-project route navigation
    const docWrongProj = installProjectGallery(id, galleryUrl);
    docWrongProj.querySelector("flow-image-tile")!.addEventListener("click", () => {
      renderNewEditLayout(docWrongProj, {
        projectPath: "/project/other-project",
        heroUrl: `https://flow.google.com/asb/${token}=s0`,
      });
    });
    const pendingWrongProj = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(500);
    await expect(pendingWrongProj).resolves.toMatchObject({
      ok: false,
      code: "reference_detail_project_mismatch",
    });
  });

  it("allows flow-content hero image even when the navigation rail displays an /asb preview", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = `https://flow-content.google/image/${id}?sig=gallery`;
    const heroUrl = `https://flow-content.google/image/${id}?sig=hero`;
    const doc = installProjectGallery(id, galleryUrl);
    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      renderNewEditLayout(doc, {
        heroUrl,
        selectedRailUrl: "https://flow.google.com/asb/rail_preview_token=s320",
      });
    });
    await expect(flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl })).resolves.toMatchObject({
      ok: true,
      opened: true,
      url: heroUrl,
    });
  });

  it("restores the gallery root via Done or Back arrow, never clicking unsafe buttons and never false-passing while still on /edit/", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const projectPath = "/project/project-98fde37f";
    const galleryUrl = "https://flow.google.com/asb/restore_token=s1600-rw";

    // Case 1: Stuck on /edit/ with flow-image-tile still mounted in DOM must NOT false-pass
    window.history.replaceState({}, "", `${projectPath}/edit/edit-stuck`);
    install(`<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`);
    const historyBackSpy = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const pendingStuck = flowRestoreGalleryAfterOriginalResolutionInPage({ mediaId: id, projectId: "project-98fde37f" });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(pendingStuck).resolves.toMatchObject({
      ok: false,
      code: "reference_gallery_restore_failed",
    });
    historyBackSpy.mockRestore();

    // Case 2: Done button exits /edit/ back to /project/{id} without clicking unsafe toolbar actions
    window.history.replaceState({}, "", projectPath);
    window.history.pushState({}, "", `${projectPath}/edit/edit-done`);
    const docDone = install(`
      <header>
        <button>Delete</button>
        <button>Download</button>
        <button>Share</button>
        <button>Hide history</button>
        <button>Done</button>
      </header>
      <main><button>Edit</button><button>Animate</button></main>
    `);
    const unsafeClick = vi.fn();
    for (const label of ["Delete", "Download", "Share", "Hide history", "Edit", "Animate"]) {
      const btn = [...docDone.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
      btn.addEventListener("click", unsafeClick);
    }
    const doneBtn = [...docDone.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Done")!;
    doneBtn.addEventListener("click", () => {
      window.history.pushState({}, "", projectPath);
      docDone.body.innerHTML = `<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`;
      sizeElements(docDone);
    });
    const expectedOrigin = window.location.origin;
    const pendingDone = flowRestoreGalleryAfterOriginalResolutionInPage({ mediaId: id, projectId: "project-98fde37f" });
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pendingDone).resolves.toMatchObject({
      ok: true,
      href: `${expectedOrigin}${projectPath}`,
    });
    expect(unsafeClick).not.toHaveBeenCalled();

    // Case 3: Back-arrow button fallback when Done is absent
    window.history.replaceState({}, "", `${projectPath}/edit/edit-back`);
    const docBack = install(`<header><button aria-label="Back"><mat-icon aria-hidden="true">arrow_back</mat-icon></button></header>`);
    docBack.querySelector('button[aria-label="Back"]')!.addEventListener("click", () => {
      window.history.pushState({}, "", projectPath);
      docBack.body.innerHTML = `<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`;
      sizeElements(docBack);
    });
    const pendingBack = flowRestoreGalleryAfterOriginalResolutionInPage({ mediaId: id, projectId: "project-98fde37f" });
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pendingBack).resolves.toMatchObject({
      ok: true,
      href: `${expectedOrigin}${projectPath}`,
    });

    // Case 4: history.back() fallback when both Done and Back buttons are absent
    window.history.replaceState({}, "", `${projectPath}/edit/edit-hist`);
    const docHist = install(`<div>No header buttons</div>`);
    const backSpy = vi.spyOn(window.history, "back").mockImplementation(() => {
      window.history.replaceState({}, "", projectPath);
      docHist.body.innerHTML = `<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`;
      sizeElements(docHist);
    });
    const pendingHist = flowRestoreGalleryAfterOriginalResolutionInPage({ mediaId: id, projectId: "project-98fde37f" });
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(pendingHist).resolves.toMatchObject({
      ok: true,
      href: `${expectedOrigin}${projectPath}`,
    });
    expect(backSpy).toHaveBeenCalledTimes(1);

    // Case 5: Wrong project mismatch rejected immediately
    window.history.replaceState({}, "", "/project/other-project");
    await expect(
      flowRestoreGalleryAfterOriginalResolutionInPage({ mediaId: id, projectId: "project-98fde37f" }),
    ).resolves.toMatchObject({ ok: false, code: "reference_gallery_restore_project_mismatch" });
  });

  it("refuses gallery candidate search immediately on /edit/ without scrolling", async () => {
    window.history.replaceState({}, "", "/project/project-98fde37f/edit/a68a160d");
    const doc = install(
      `<cdk-virtual-scroll-viewport><flow-image-tile><img data-media-id="asset-1" src="https://flow.google.com/asb/t=s320"></flow-image-tile></cdk-virtual-scroll-viewport>`,
    );
    const viewport = doc.querySelector<HTMLElement>("cdk-virtual-scroll-viewport")!;
    Object.defineProperties(viewport, {
      clientHeight: { value: 500 },
      scrollHeight: { value: 2000 },
    });
    await expect(flowVideoGalleryCandidateInPage("asset-1")).resolves.toMatchObject({
      ok: false,
      reason: "gallery_root_required",
    });
  });

  it("resolves selected rail /asb image on live /edit/ canvas views with no standalone hero <img> and fails closed on mismatch or plain lh3 rail", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "canvas_edit_rail_token";
    const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const railUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const doc = installProjectGallery(id, galleryUrl);

    doc.querySelector("flow-image-tile")!.addEventListener("click", () => {
      window.history.pushState({}, "", "/project/project-98fde37f/edit/b2b13fca-3484-4024-ac14-a749af24bb89");
      doc.body.innerHTML = `
        <header>
          <button aria-label="Back button to go to previous page"><mat-icon>arrow_back</mat-icon></button>
          <button aria-label="Previous media"><mat-icon>arrow_left</mat-icon></button>
          <flow-navigation-rail-thumbnail><button aria-current="false"><img src="https://flow.google.com/asb/other_rail=s1600-rw"></button></flow-navigation-rail-thumbnail>
          <flow-navigation-rail-thumbnail><button aria-current="true"><img alt="Aerial view" src="${railUrl}"></button></flow-navigation-rail-thumbnail>
          <button aria-label="Next media"><mat-icon>arrow_right</mat-icon></button>
          <button aria-label="Done editing">Done</button>
        </header>
        <main>
          <div><canvas width="598" height="811"></canvas></div>
          <div><button>Edit</button><button>Animate</button></div>
        </main>
        <flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>
      `;
      sizeElements(doc);
      const canvas = doc.querySelector<HTMLCanvasElement>("canvas")!;
      canvas.getBoundingClientRect = () => ({
        x: 0,
        y: 0,
        width: 665,
        height: 902,
        top: 0,
        right: 665,
        bottom: 902,
        left: 0,
        toJSON: () => ({}),
      });
      for (const img of doc.querySelectorAll<HTMLImageElement>("img")) {
        Object.defineProperties(img, {
          complete: { configurable: true, value: true },
          naturalWidth: { configurable: true, value: 1376 },
          naturalHeight: { configurable: true, value: 768 },
        });
      }
    });

    const pending = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(200);
    await expect(pending).resolves.toMatchObject({
      ok: true,
      opened: true,
      url: railUrl,
      href: expect.stringMatching(/\/edit\/b2b13fca-3484-4024-ac14-a749af24bb89$/),
    });

    // Wrong ASB token in selected rail on canvas /edit/ view must still refuse
    const docWrongRail = installProjectGallery(id, galleryUrl);
    docWrongRail.querySelector("flow-image-tile")!.addEventListener("click", () => {
      window.history.pushState({}, "", "/project/project-98fde37f/edit/wrong-rail");
      docWrongRail.body.innerHTML = `
        <flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://flow.google.com/asb/foreign_rail_token=s1600-rw"></button></flow-navigation-rail-thumbnail>
        <main><canvas width="598" height="811"></canvas></main>
      `;
      sizeElements(docWrongRail);
      const canvas = docWrongRail.querySelector<HTMLCanvasElement>("canvas")!;
      canvas.getBoundingClientRect = () => ({
        x: 0, y: 0, width: 665, height: 902, top: 0, right: 665, bottom: 902, left: 0, toJSON: () => ({}),
      });
    });
    const pendingWrong = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(9_000);
    await expect(pendingWrong).resolves.toMatchObject({
      ok: false,
      opened: true,
      code: "reference_asb_token_mismatch",
    });

    // Untokenized lh3 rail thumbnail on canvas /edit/ must NOT be promoted without identity
    const docLh3Rail = installProjectGallery(id, galleryUrl);
    docLh3Rail.querySelector("flow-image-tile")!.addEventListener("click", () => {
      window.history.pushState({}, "", "/project/project-98fde37f/edit/lh3-rail");
      docLh3Rail.body.innerHTML = `
        <flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://lh3.googleusercontent.com/unverified-rail"></button></flow-navigation-rail-thumbnail>
        <main><canvas width="598" height="811"></canvas></main>
      `;
      sizeElements(docLh3Rail);
      const canvas = docLh3Rail.querySelector<HTMLCanvasElement>("canvas")!;
      canvas.getBoundingClientRect = () => ({
        x: 0, y: 0, width: 665, height: 902, top: 0, right: 665, bottom: 902, left: 0, toJSON: () => ({}),
      });
    });
    const pendingLh3 = flowResolveOriginalImageUrlInPage({ mediaId: id, galleryUrl });
    await vi.advanceTimersByTimeAsync(9_000);
    await expect(pendingLh3).resolves.toMatchObject({
      ok: false,
      opened: true,
      code: "reference_original_unavailable",
    });
  });

  it("restores gallery using Flow's live Back button label ('Back button to go to previous page') and never clicks Previous/Next media carousel arrows", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const projectPath = "/project/project-98fde37f";
    const galleryUrl = "https://flow.google.com/asb/restore_live_label=s1600-rw";
    window.history.replaceState({}, "", `${projectPath}/edit/b2b13fca-3484-4024-ac14-a749af24bb89`);

    const doc = install(`
      <header>
        <button aria-label="Back button to go to previous page"><mat-icon>arrow_back</mat-icon></button>
        <button aria-label="Previous media"><mat-icon>arrow_left</mat-icon></button>
        <button aria-label="Next media"><mat-icon>arrow_right</mat-icon></button>
        <button aria-label="Done editing">Done</button>
      </header>
    `);
    const carouselClick = vi.fn();
    doc.querySelector('button[aria-label="Previous media"]')!.addEventListener("click", carouselClick);
    doc.querySelector('button[aria-label="Next media"]')!.addEventListener("click", carouselClick);
    const backClick = vi.fn(() => {
      window.history.pushState({}, "", projectPath);
      doc.body.innerHTML = `<flow-image-tile><img data-media-id="${id}" src="${galleryUrl}"></flow-image-tile>`;
      sizeElements(doc);
    });
    doc.querySelector('button[aria-label="Back button to go to previous page"]')!.addEventListener("click", backClick);

    const expectedOrigin = window.location.origin;
    const pending = flowRestoreGalleryAfterOriginalResolutionInPage({ mediaId: id, projectId: "project-98fde37f" });
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toMatchObject({
      ok: true,
      href: `${expectedOrigin}${projectPath}`,
    });
    expect(backClick).toHaveBeenCalledTimes(1);
    expect(carouselClick).not.toHaveBeenCalled();
  });
});

describe("production Flow video attachment picker action", () => {
  it("finds the exact pinned asset in the middle of a long virtualized project gallery", async () => {
    const doc = install("");
    const viewport = doc.createElement("cdk-virtual-scroll-viewport");
    viewport.style.overflowY = "auto";
    Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 1000 });
    Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 10_000 });
    doc.body.append(viewport);
    let top = 0;
    Object.defineProperty(viewport, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
        viewport.replaceChildren();
        if (value >= 5_900 && value <= 6_100) {
          const tile = doc.createElement("flow-image-tile");
          tile.innerHTML = `<img data-media-id="${MEDIA_ID}" src="${PINNED_URL}">`;
          viewport.append(tile);
          sizeElements(doc);
        }
      },
    });
    sizeElements(doc);

    await expect(flowVideoGalleryCandidateInPage(MEDIA_ID)).resolves.toMatchObject({
      ok: true,
      candidate: { id: MEDIA_ID, url: PINNED_URL },
    });
    expect(viewport.scrollTop).toBeGreaterThan(5_000);
  });

  it("does not report missing when a bounded scan cannot cover an enormous gallery", async () => {
    const doc = install("");
    const viewport = doc.createElement("cdk-virtual-scroll-viewport");
    viewport.style.overflowY = "auto";
    Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 100 });
    Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 1_000_000 });
    doc.body.append(viewport);
    sizeElements(doc);

    await expect(flowVideoGalleryCandidateInPage(MEDIA_ID)).resolves.toMatchObject({
      ok: false,
      reason: "candidate_search_incomplete",
    });
    expect(viewport.scrollTop).toBe(0);
  });

  it("reports an exact pinned asset as missing after a complete scan with no matching identity", async () => {
    install("");
    await expect(flowVideoGalleryCandidateInPage(MEDIA_ID)).resolves.toMatchObject({
      ok: false,
      reason: "candidate_missing",
    });
  });

  it("selects the exact gallery thumbnail before waiting for its delayed detail preview and Add control", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/shot-two-gallery-representation";
    const events: string[] = [];
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    const pickerOpen = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    pickerOpen.addEventListener("click", () => {
      events.push("picker-open");
      const section = doc.createElement("section");
      section.dataset.pickerDetailScope = "";
      section.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item" data-name="decoy"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/decoy"></button><button role="option" class="asset-item" data-name="pinned"><img class="asset-thumbnail-image" src="${galleryUrl}"></button></div><aside></aside>`;
      doc.body.append(section);
      sizeElements(doc);
      const row = section.querySelector<HTMLButtonElement>("[data-name=pinned]")!;
      row.addEventListener("click", () => {
        events.push("row-click");
        expect(section.querySelector("img.detail-preview-image")).toBeNull();
        expect(section.querySelector("button.add-to-prompt")).toBeNull();
        setTimeout(() => {
          const preview = doc.createElement("img");
          preview.className = "detail-preview-image";
          preview.alt = "Preview of selected asset";
          preview.src = galleryUrl;
          section.querySelector("aside")!.append(preview);
          sizeElements(doc);
          events.push("preview-settled");
          setTimeout(() => {
            const add = doc.createElement("button");
            add.className = "add-to-prompt";
            add.textContent = "Add to prompt";
            add.addEventListener("click", () => {
              events.push("add-click");
              const chip = doc.createElement("button");
              chip.setAttribute("aria-label", "Ingredient");
              chip.setAttribute("aria-busy", "false");
              chip.innerHTML = `<img alt="Ingredient image" src="https://flow-content.google/image/${id}?signed=ephemeral">`;
              doc.querySelector("flow-base-prompt-box")!.append(chip);
              sizeElements(doc);
            });
            section.querySelector("aside")!.append(add);
            sizeElements(doc);
          }, 30);
        }, 30);
      });
    });
    sizeElements(doc);

    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: true, already: false });
    expect(events).toEqual(["picker-open", "row-click", "preview-settled", "add-click"]);
    expect(doc.querySelectorAll("flow-base-prompt-box button[aria-label='Ingredient']")).toHaveLength(1);
  });

  it("reports exact-row absence separately and never activates Add", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/shot-two-gallery-representation";
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/other"></button></div><aside></aside>`;
      doc.body.append(section);
      sizeElements(doc);
    });
    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: false, reason: "picker_exact_row_missing" });
    expect(doc.querySelector("button.add-to-prompt")).toBeNull();
  });

  it("finds picker row /asb with a different =s suffix by token and clicks Add exactly once", async () => {
    const token = "token_picker_suffix_test";
    const galleryUrl = `https://flow.google.com/asb/${token}=s320`;
    const rowUrl = `https://flow.google.com/asb/${token}=s100`;
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    let addClicked = 0;
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="${rowUrl}"></button></div><aside></aside>`;
      doc.body.append(section);
      sizeElements(doc);
      const row = section.querySelector<HTMLButtonElement>("button.asset-item")!;
      row.addEventListener("click", () => {
        const preview = doc.createElement("img");
        preview.className = "detail-preview-image";
        preview.alt = "Preview of selected asset";
        preview.src = `https://flow.google.com/asb/${token}=s640`;
        const add = doc.createElement("button");
        add.className = "add-to-prompt";
        add.textContent = "Add to prompt";
        add.addEventListener("click", () => {
          addClicked++;
          const chip = doc.createElement("button");
          chip.setAttribute("aria-label", "Ingredient");
          chip.setAttribute("aria-busy", "false");
          chip.innerHTML = `<img src="https://flow.google.com/asb/${token}=s1600-rw">`;
          doc.querySelector("flow-base-prompt-box")!.append(chip);
          sizeElements(doc);
        });
        section.querySelector("aside")!.append(preview, add);
        sizeElements(doc);
      });
    });

    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: true, already: false });
    expect(addClicked).toBe(1);
  });

  it("returns picker_exact_row_missing and never clicks Add when picker row has different /asb token", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "token_expected_123";
    const otherToken = "token_different_456";
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/${otherToken}=s100"></button></div><aside></aside>`;
      doc.body.append(section);
      sizeElements(doc);
    });
    const result = await flowVideoAttachmentActionInPage(id, `https://flow.google.com/asb/${token}=s320`);
    expect(result).toEqual({ ok: false, reason: "picker_exact_row_missing" });
    expect(doc.querySelector("button.add-to-prompt")).toBeNull();
  });

  it("distinguishes a mismatched selected preview and an Add control that is not ready", async () => {
    vi.useFakeTimers();
    try {
      const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
      const galleryUrl = "https://flow.google.com/asb/shot-two-gallery-representation";
      const build = (previewUrl: string, disabled: boolean) => {
        const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
        doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
          const section = doc.createElement("section");
          section.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="${galleryUrl}"></button></div><aside><img class="detail-preview-image" alt="Preview of selected asset" src="${previewUrl}"><button class="add-to-prompt" ${disabled ? "disabled" : ""}>Add to prompt</button></aside>`;
          doc.body.append(section);
          sizeElements(doc);
        });
        return doc;
      };
      build("https://flow.google.com/asb/wrong", false);
      const mismatchPending = flowVideoAttachmentActionInPage(id, galleryUrl);
      await vi.advanceTimersByTimeAsync(7_000);
      expect(await mismatchPending).toMatchObject({
        ok: false,
        reason: "picker_selected_preview_mismatch",
        diagnostic: {
          producer: "picker_selected_preview_check_before_add",
          previewMatchesExpected: false,
        },
      });
      build(galleryUrl, true);
      const notReadyPending = flowVideoAttachmentActionInPage(id, galleryUrl);
      await vi.advanceTimersByTimeAsync(7_000);
      expect(await notReadyPending).toMatchObject({
        ok: false,
        reason: "picker_add_not_ready",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for an asynchronously mounted picker before resolving the exact row", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/async-gallery-representation";
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      setTimeout(() => {
        const section = doc.createElement("section");
        section.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="${galleryUrl}"></button></div><aside></aside>`;
        doc.body.append(section);
        sizeElements(doc);
        setTimeout(() => {
          const preview = doc.createElement("img");
          preview.className = "detail-preview-image";
          preview.alt = "Preview of selected asset";
          preview.src = galleryUrl;
          const add = doc.createElement("button");
          add.textContent = "Add to prompt";
          add.addEventListener("click", () => {
            const chip = doc.createElement("button");
            chip.setAttribute("aria-label", "Ingredient");
            chip.setAttribute("aria-busy", "false");
            chip.innerHTML = `<img alt="Ingredient image" src="https://flow-content.google/image/${id}?signed=async">`;
            doc.querySelector("flow-base-prompt-box")!.append(chip);
            sizeElements(doc);
          });
          section.querySelector("aside")!.append(preview, add);
          sizeElements(doc);
        }, 30);
      }, 120);
    });

    await expect(flowVideoAttachmentActionInPage(id, galleryUrl)).resolves.toEqual({ ok: true, already: false });
  });

  it("returns picker_not_open when only a stale hidden Asset list exists", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/stale-hidden-representation";
    const addClick = vi.fn();
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    const stale = doc.createElement("section");
    stale.style.display = "none";
    stale.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="${galleryUrl}"></button></div><aside><img class="detail-preview-image" alt="Preview of selected asset" src="${galleryUrl}"><button class="add-to-prompt">Add to prompt</button></aside>`;
    stale.querySelector<HTMLElement>("[role=listbox]")!.style.display = "none";
    stale.querySelector("button.add-to-prompt")!.addEventListener("click", addClick);
    doc.body.append(stale);
    sizeElements(doc);

    await expect(flowVideoAttachmentActionInPage(id, galleryUrl)).resolves.toEqual({
      ok: false,
      reason: "picker_not_open",
    });
    expect(addClick).not.toHaveBeenCalled();
  });

  it("scrolls the picker's virtual viewport instead of the listbox element", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/virtualized-gallery-representation";
    let addClicks = 0;
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const viewport = doc.createElement("cdk-virtual-scroll-viewport");
      viewport.style.overflowY = "auto";
      Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 100 });
      Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 400 });
      const list = doc.createElement("div");
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", "Asset list");
      list.innerHTML = `<button role="option" class="asset-item"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/other"></button>`;
      viewport.append(list);
      const section = doc.createElement("section");
      section.innerHTML = `<aside></aside>`;
      section.prepend(viewport);
      doc.body.append(section);
      sizeElements(doc);
      let top = 0;
      Object.defineProperty(viewport, "scrollTop", {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = value;
          if (value <= 0 || list.querySelector("[data-pinned]")) return;
          const row = doc.createElement("button");
          row.setAttribute("role", "option");
          row.className = "asset-item";
          row.dataset.pinned = "";
          row.innerHTML = `<img class="asset-thumbnail-image" src="${galleryUrl}">`;
          row.addEventListener("click", () => {
            const preview = doc.createElement("img");
            preview.className = "detail-preview-image";
            preview.alt = "Preview of selected asset";
            preview.src = galleryUrl;
            const add = doc.createElement("button");
            add.textContent = "Add to prompt";
            add.addEventListener("click", () => {
              addClicks++;
              const chip = doc.createElement("button");
              chip.setAttribute("aria-label", "Ingredient");
              chip.setAttribute("aria-busy", "false");
              chip.innerHTML = `<img alt="Ingredient image" src="https://flow-content.google/image/${id}?signed=virtual">`;
              doc.querySelector("flow-base-prompt-box")!.append(chip);
              sizeElements(doc);
            });
            section.querySelector("aside")!.append(preview, add);
            sizeElements(doc);
          });
          list.append(row);
          sizeElements(doc);
        },
      });
    });

    await expect(flowVideoAttachmentActionInPage(id, galleryUrl)).resolves.toEqual({ ok: true, already: false });
    expect(addClicks).toBe(1);
    expect(doc.querySelector("[data-pinned]")).not.toBeNull();
  });

  it("refuses ambiguous exact rows without activating Add", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/duplicate-gallery-representation";
    const addClick = vi.fn();
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="${galleryUrl}"></button><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="${galleryUrl}"></button></div><aside><img class="detail-preview-image" alt="Preview of selected asset" src="${galleryUrl}"><button class="activation">Add to prompt</button></aside>`;
      section.querySelector("button.activation")!.addEventListener("click", addClick);
      doc.body.append(section);
      sizeElements(doc);
    });

    await expect(flowVideoAttachmentActionInPage(id, galleryUrl)).resolves.toEqual({
      ok: false,
      reason: "picker_exact_row_ambiguous",
    });
    expect(addClick).not.toHaveBeenCalled();
    expect(doc.querySelector("button.add-to-prompt")).toBeNull();
  });

  it("matches the pinned media ID when the picker uses a different signed representation", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/cross-surface-representation";
    const pickerUrl = `https://flow-content.google/image/${id}?signed=cross-surface`;
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="${pickerUrl}"></button></div><aside></aside>`;
      doc.body.append(section);
      sizeElements(doc);
      const row = section.querySelector<HTMLButtonElement>("button.asset-item")!;
      row.addEventListener("click", () => {
        const preview = doc.createElement("img");
        preview.className = "detail-preview-image";
        preview.alt = "Preview of selected asset";
        preview.src = pickerUrl;
        const add = doc.createElement("button");
        add.textContent = "Add to prompt";
        add.addEventListener("click", () => {
          const chip = doc.createElement("button");
          chip.setAttribute("aria-label", "Ingredient");
          chip.setAttribute("aria-busy", "false");
          chip.innerHTML = `<img alt="Ingredient image" src="${pickerUrl}">`;
          doc.querySelector("flow-base-prompt-box")!.append(chip);
          sizeElements(doc);
        });
        section.querySelector("aside")!.append(preview, add);
        sizeElements(doc);
      });
    });

    await expect(flowVideoAttachmentActionInPage(id, galleryUrl)).resolves.toEqual({ ok: true, already: false });
  });

  it("finds the pinned upload after switching from All to the Uploads tab", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/uploaded-gallery-representation";
    let addClicks = 0;
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `<nav><button data-tab="all" aria-selected="true">All</button><button data-tab="images">Images</button><button data-tab="uploads">Uploads</button></nav><div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/unrelated-recent"></button></div><aside></aside>`;
      doc.body.append(section);
      sizeElements(doc);
      const list = section.querySelector<HTMLElement>("[role=listbox]")!;
      for (const tab of section.querySelectorAll<HTMLButtonElement>("nav button")) {
        tab.addEventListener("click", () => {
          for (const other of section.querySelectorAll("nav button"))
            other.setAttribute("aria-selected", String(other === tab));
          if (tab.dataset.tab !== "uploads") {
            list.innerHTML = `<button role="option" class="asset-item"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/unrelated-recent"></button>`;
            sizeElements(doc);
            return;
          }
          list.innerHTML = `<button role="option" class="asset-item" data-upload="pinned"><img class="asset-thumbnail-image" src="${galleryUrl}"></button>`;
          const row = list.querySelector<HTMLButtonElement>("[data-upload=pinned]")!;
          row.addEventListener("click", () => {
            const preview = doc.createElement("img");
            preview.className = "detail-preview-image";
            preview.alt = "Preview of selected asset";
            preview.src = galleryUrl;
            const add = doc.createElement("button");
            add.textContent = "Add to prompt";
            add.addEventListener("click", () => {
              addClicks++;
              const chip = doc.createElement("button");
              chip.setAttribute("aria-label", "Ingredient");
              chip.setAttribute("aria-busy", "false");
              chip.innerHTML = `<img alt="Ingredient image" src="https://flow-content.google/image/${id}?signed=upload">`;
              doc.querySelector("flow-base-prompt-box")!.append(chip);
              sizeElements(doc);
            });
            section.querySelector("aside")!.append(preview, add);
            sizeElements(doc);
          });
          sizeElements(doc);
        });
      }
    });

    await expect(flowVideoAttachmentActionInPage(id, galleryUrl)).resolves.toEqual({ ok: true, already: false });
    expect(addClicks).toBe(1);
    expect(doc.querySelector("[data-upload=pinned]")).not.toBeNull();
  });
  it("selects a visible non-button option row and any thumbnail image", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/div-option-representation";
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `<div role="listbox" aria-label="Asset list"><div role="option"><img src="https://flow.google.com/asb/other"></div><div role="option" data-pinned="target"><img src="${galleryUrl}"></div></div><aside></aside>`;
      doc.body.append(section);
      sizeElements(doc);
      const row = section.querySelector<HTMLElement>("[data-pinned=target]")!;
      row.addEventListener("click", () => {
        const preview = doc.createElement("img");
        preview.className = "detail-preview-image";
        preview.alt = "Preview of selected asset";
        preview.src = galleryUrl;
        const add = doc.createElement("button");
        add.textContent = "Add to prompt";
        add.addEventListener("click", () => {
          const chip = doc.createElement("button");
          chip.setAttribute("aria-label", "Ingredient");
          chip.setAttribute("aria-busy", "false");
          chip.innerHTML = `<img src="https://flow-content.google/image/${id}?signed=div-option">`;
          doc.querySelector("flow-base-prompt-box")!.append(chip);
          sizeElements(doc);
        });
        section.querySelector("aside")!.append(preview, add);
        sizeElements(doc);
      });
    });

    await expect(flowVideoAttachmentActionInPage(id, galleryUrl)).resolves.toEqual({ ok: true, already: false });
  });

  it("waits for a chip thumbnail URL to settle after Add instead of failing on the first unreadable frame", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/delayed-chip-representation";
    const doc = install(`<flow-base-prompt-box><button aria-label="Add ingredients to the prompt box">Open picker</button></flow-base-prompt-box>`);
    doc.querySelector("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `<div role="listbox" aria-label="Asset list"><button role="option" class="asset-item"><img class="asset-thumbnail-image" src="${galleryUrl}"></button></div><aside></aside>`;
      doc.body.append(section);
      sizeElements(doc);
      const row = section.querySelector<HTMLButtonElement>("button.asset-item")!;
      row.addEventListener("click", () => {
        const preview = doc.createElement("img");
        preview.className = "detail-preview-image";
        preview.alt = "Preview of selected asset";
        preview.src = galleryUrl;
        const add = doc.createElement("button");
        add.textContent = "Add to prompt";
        add.addEventListener("click", () => {
          const chip = doc.createElement("button");
          chip.setAttribute("aria-label", "Ingredient");
          chip.setAttribute("aria-busy", "false");
          doc.querySelector("flow-base-prompt-box")!.append(chip);
          sizeElements(doc);
          setTimeout(() => {
            chip.innerHTML = `<img src="https://flow-content.google/image/${id}?signed=delayed">`;
            sizeElements(doc);
          }, 350);
        });
        section.querySelector("aside")!.append(preview, add);
        sizeElements(doc);
      });
    });

    await expect(flowVideoAttachmentActionInPage(id, galleryUrl)).resolves.toEqual({ ok: true, already: false });
  });

  it("accepts the exact existing chip after its initially delayed identity and busy state settle", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const doc = install(composer());
    const chip = doc.createElement("button");
    chip.setAttribute("aria-label", "Ingredient");
    chip.setAttribute("aria-busy", "true");
    chip.innerHTML = `<img src="https://flow-content.google/image/not-yet-readable">`;
    doc.querySelector("flow-base-prompt-box")!.append(chip);
    sizeElements(doc);
    setTimeout(() => {
      chip.querySelector("img")!.src = `https://flow-content.google/image/${id}?signed=settled`;
      chip.setAttribute("aria-busy", "false");
    }, 140);

    await expect(flowVideoAttachmentActionInPage(id, PINNED_URL)).resolves.toEqual({ ok: true, already: true });
  });

  it("re-resolves the chip from the replacement composer after a rerender", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const doc = install(composer());
    const oldChip = doc.createElement("button");
    oldChip.setAttribute("aria-label", "Ingredient");
    oldChip.innerHTML = `<img src="https://flow-content.google/image/not-yet-readable">`;
    doc.querySelector("flow-base-prompt-box")!.append(oldChip);
    sizeElements(doc);
    setTimeout(() => {
      const replacement = doc.createElement("flow-base-prompt-box");
      replacement.innerHTML = `<button aria-label="Add ingredients to the prompt box">Open picker</button><button aria-label="Ingredient" aria-busy="false"><img src="https://flow-content.google/image/${id}?signed=rerendered"></button>`;
      doc.querySelector("flow-base-prompt-box")!.replaceWith(replacement);
      sizeElements(doc);
    }, 140);

    await expect(flowVideoAttachmentActionInPage(id, PINNED_URL)).resolves.toEqual({ ok: true, already: true });
    expect(oldChip.isConnected).toBe(false);
  });

  it("blocks an existing chip with a readable but wrong reference identity", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const other = "77777777-7777-4777-8777-777777777777";
    const chip = `<button aria-label="Ingredient" aria-busy="false"><img src="https://flow-content.google/image/${other}"></button>`;
    const doc = install(composer().replace("</flow-base-prompt-box>", `${chip}</flow-base-prompt-box>`));
    const result = await flowVideoAttachmentActionInPage(id, PINNED_URL);
    expect(result).toMatchObject({
      ok: false,
      reason: "existing_chip_conflict",
      diagnostic: {
        producer: "existing_composer_chip_check_before_picker",
        chipCount: 1,
        visibleChipCount: 1,
        chips: [{
          visible: true,
          busy: "false",
          imageCount: 1,
          mediaIds: [other],
          asbTokens: [],
          asbSuffixes: [],
          expectedKeyMatches: 0,
          unexpectedKeyCount: 1,
        }],
      },
    });
    expect(doc.querySelector("[role=listbox]")).toBeNull();
  });

  it("recognizes Flow custom-element chip markup and ignores frame slots", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const matchingChip = `<flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false"><img alt="Ingredient image" src="https://flow.google.com/asb/pinned-opaque=s1600-rw"></button></flow-image-ingredient-chip>`;
    const frameChip = `<div class="frame-trigger"><flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false"><img src="https://flow.google.com/asb/frame-only-different"></button></flow-image-ingredient-chip></div>`;
    const doc = install(composer().replace("</flow-base-prompt-box>", `${frameChip}${matchingChip}</flow-base-prompt-box>`));
    await expect(flowVideoAttachmentActionInPage(id, PINNED_URL)).resolves.toEqual({ ok: true, already: true });
    expect(doc.querySelector("[role=listbox]")).toBeNull();
  });

  it("does not count a hidden stale chip as a second ingredient", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const other = "77777777-7777-4777-8777-777777777777";
    const hiddenChip = `<div><flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false" style="display:none"><img src="https://flow-content.google/image/${other}"></button></flow-image-ingredient-chip></div>`;
    const visibleChip = `<flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false"><img alt="Ingredient image" src="https://flow-content.google/image/${id}"></button></flow-image-ingredient-chip>`;
    const doc = install(composer().replace("</flow-base-prompt-box>", `${hiddenChip}${visibleChip}</flow-base-prompt-box>`));
    await expect(flowVideoAttachmentActionInPage(id, PINNED_URL)).resolves.toEqual({ ok: true, already: true });
    expect(doc.querySelector("[role=listbox]")).toBeNull();
  });

  it("treats a chip host without a recognized chip button as unreadable instead of adding", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    vi.useFakeTimers();
    const doc = install(composer().replace("</flow-base-prompt-box>", `<flow-image-ingredient-chip class="unrecognized"></flow-image-ingredient-chip></flow-base-prompt-box>`));
    const resultPromise = flowVideoAttachmentActionInPage(id, PINNED_URL);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(resultPromise).resolves.toEqual({ ok: false, reason: "existing_chip_identity_unreadable" });
    expect(doc.querySelector("[role=listbox]")).toBeNull();
    vi.useRealTimers();
  });

  it("treats multiple visible real ingredient chips in flow-ingredient-bar as a conflict", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const other = "77777777-7777-4777-8777-777777777777";
    const bar = `<flow-ingredient-bar>` +
      `<flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false"><img alt="Ingredient image" src="https://flow-content.google/image/${id}"></button></flow-image-ingredient-chip>` +
      `<flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false"><img alt="Ingredient image" src="https://flow-content.google/image/${other}"></button></flow-image-ingredient-chip>` +
      `</flow-ingredient-bar>`;
    const doc = install(composer().replace("</flow-base-prompt-box>", `${bar}</flow-base-prompt-box>`));
    const result = await flowVideoAttachmentActionInPage(id, PINNED_URL);
    expect(result).toMatchObject({
      ok: false,
      reason: "existing_chip_conflict",
      diagnostic: {
        producer: "existing_composer_chip_check_before_picker",
        chipCount: 2,
        visibleChipCount: 2,
        totalRealChipCount: 2,
      },
    });
    expect(doc.querySelector("[role=listbox]")).toBeNull();
  });

  it("treats a chip with an extra recognized image identity as a conflict", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const other = "77777777-7777-4777-8777-777777777777";
    const doubleImageChip = `<flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false">` +
      `<img alt="Ingredient image" src="https://flow-content.google/image/${id}">` +
      `<img src="https://flow-content.google/image/${other}">` +
      `</button></flow-image-ingredient-chip>`;
    const doc = install(composer().replace("</flow-base-prompt-box>", `${doubleImageChip}</flow-base-prompt-box>`));
    const result = await flowVideoAttachmentActionInPage(id, PINNED_URL);
    expect(result).toMatchObject({
      ok: false,
      reason: "existing_chip_conflict",
      diagnostic: {
        chips: [{
          imageCount: 2,
          hasExtraIdentities: true,
          unexpectedKeyCount: 1,
        }],
      },
    });
    expect(doc.querySelector("[role=listbox]")).toBeNull();
  });

  it("rejects a chip with a different /asb token as existing_chip_conflict", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const asbChip = `<flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false"><img alt="Ingredient image" src="https://flow.google.com/asb/completely-different-token=s1600-rw"></button></flow-image-ingredient-chip>`;
    const doc = install(composer().replace("</flow-base-prompt-box>", `${asbChip}</flow-base-prompt-box>`));
    const result = await flowVideoAttachmentActionInPage(id, PINNED_URL);
    expect(result).toMatchObject({
      ok: false,
      reason: "existing_chip_conflict",
    });
    expect(doc.querySelector("[role=listbox]")).toBeNull();
  });

  it("normalizes =s... size suffix on /asb token but rejects invalid suffix shapes", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    // Valid size suffix =s0 matches expected =s1600-rw
    const validChip = `<flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false"><img alt="Ingredient image" src="https://flow.google.com/asb/pinned-opaque=s0"></button></flow-image-ingredient-chip>`;
    install(composer().replace("</flow-base-prompt-box>", `${validChip}</flow-base-prompt-box>`));
    await expect(flowVideoAttachmentActionInPage(id, PINNED_URL)).resolves.toEqual({ ok: true, already: true });

    // Invalid suffix shape =invalid is not recognized as valid /asb, so identity is unreadable
    vi.useFakeTimers();
    const invalidChip = `<flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false"><img alt="Ingredient image" src="https://flow.google.com/asb/pinned-opaque=invalid-shape"></button></flow-image-ingredient-chip>`;
    install(composer().replace("</flow-base-prompt-box>", `${invalidChip}</flow-base-prompt-box>`));
    const invalidPromise = flowVideoAttachmentActionInPage(id, PINNED_URL);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(invalidPromise).resolves.toEqual({ ok: false, reason: "existing_chip_identity_unreadable" });
    vi.useRealTimers();
  });

  it("keeps a hidden-only existing chip guarded before Add", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    vi.useFakeTimers();
    const hiddenChip = `<div><flow-image-ingredient-chip><button class="chip-container" aria-label="Ingredient" aria-busy="false" style="display:none"><img src="https://flow-content.google/image/${id}"></button></flow-image-ingredient-chip></div>`;
    const doc = install(composer().replace("</flow-base-prompt-box>", `${hiddenChip}</flow-base-prompt-box>`));
    const resultPromise = flowVideoAttachmentActionInPage(id, PINNED_URL);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(resultPromise).resolves.toEqual({ ok: false, reason: "existing_chip_not_ready" });
    expect(doc.querySelector("[role=listbox]")).toBeNull();
    vi.useRealTimers();
  });

  it("keeps a persistently unreadable or busy existing chip guarded after the settle bound", async () => {
    vi.useFakeTimers();
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    for (const { chip, reason } of [
      { chip: `<button aria-label="Ingredient" aria-busy="false"><img src="https://flow-content.google/image/not-readable"></button>`, reason: "existing_chip_identity_unreadable" },
      { chip: `<button aria-label="Ingredient" aria-busy="true"><img src="https://flow-content.google/image/${id}"></button>`, reason: "existing_chip_not_ready" },
    ]) {
      const doc = install(composer().replace("</flow-base-prompt-box>", `${chip}</flow-base-prompt-box>`));
      const resultPromise = flowVideoAttachmentActionInPage(id, PINNED_URL);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await resultPromise).toEqual({ ok: false, reason });
      expect(doc.querySelector("[role=listbox]")).toBeNull();
    }
    vi.useRealTimers();
  });

  it("handles Flow preselecting the wrong asset by explicitly selecting the intended row and settling", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/pinned-dunes-token=s200";
    const decoyUrl = "https://flow.google.com/asb/decoy-dunes-token=s200";
    const doc = install(composer());
    const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    openBtn.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item selected" aria-selected="true" data-name="decoy">
            <img class="asset-thumbnail-image" src="${decoyUrl}">
          </button>
          <button role="option" class="asset-item" aria-selected="false" data-name="pinned">
            <img class="asset-thumbnail-image" src="${galleryUrl}">
          </button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" src="https://flow.google.com/asb/decoy-dunes-token=s800">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      const decoyBtn = section.querySelector("button[data-name='decoy']")!;
      const pinnedBtn = section.querySelector("button[data-name='pinned']")!;
      const preview = section.querySelector<HTMLImageElement>("img.detail-preview-image")!;
      pinnedBtn.addEventListener("click", () => {
        decoyBtn.setAttribute("aria-selected", "false");
        decoyBtn.className = "asset-item";
        pinnedBtn.setAttribute("aria-selected", "true");
        pinnedBtn.className = "asset-item selected";
        setTimeout(() => {
          preview.src = "https://flow.google.com/asb/pinned-dunes-token=s1600-rw";
        }, 50);
      });
      section.querySelector("button.add-to-prompt")!.addEventListener("click", () => {
        const chip = doc.createElement("button");
        chip.setAttribute("aria-label", "Ingredient");
        chip.setAttribute("aria-busy", "false");
        chip.innerHTML = `<img alt="Ingredient image" src="https://flow.google.com/asb/pinned-dunes-token=s1600-rw">`;
        doc.querySelector("flow-base-prompt-box")!.append(chip);
        sizeElements(doc);
      });
      doc.body.append(section);
      sizeElements(doc);
    });

    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: true, already: false });
  });

  it("waits for a stale preview to settle to the matching asset before Add", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "pinned-asset-token";
    const galleryUrl = `https://flow.google.com/asb/${token}=s200`;
    const settledPreviewUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const doc = install(composer());
    const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    openBtn.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item selected" aria-selected="true">
            <img class="asset-thumbnail-image" src="${galleryUrl}">
          </button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" src="https://flow.google.com/asb/stale-preview-token=s800">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      const preview = section.querySelector<HTMLImageElement>("img.detail-preview-image")!;
      setTimeout(() => {
        preview.src = settledPreviewUrl;
      }, 100);
      section.querySelector("button.add-to-prompt")!.addEventListener("click", () => {
        const chip = doc.createElement("button");
        chip.setAttribute("aria-label", "Ingredient");
        chip.setAttribute("aria-busy", "false");
        chip.innerHTML = `<img alt="Ingredient image" src="${settledPreviewUrl}">`;
        doc.querySelector("flow-base-prompt-box")!.append(chip);
        sizeElements(doc);
      });
      doc.body.append(section);
      sizeElements(doc);
    });

    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: true, already: false });
  });

  it("settles through a delayed preview update before activating Add", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/delayed-preview-token=s200";
    const doc = install(composer());
    const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    openBtn.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item selected" aria-selected="true">
            <img class="asset-thumbnail-image" src="${galleryUrl}">
          </button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" aria-busy="true" src="">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      const preview = section.querySelector<HTMLImageElement>("img.detail-preview-image")!;
      setTimeout(() => {
        preview.src = galleryUrl;
        preview.setAttribute("aria-busy", "false");
      }, 120);
      section.querySelector("button.add-to-prompt")!.addEventListener("click", () => {
        const chip = doc.createElement("button");
        chip.setAttribute("aria-label", "Ingredient");
        chip.setAttribute("aria-busy", "false");
        chip.innerHTML = `<img alt="Ingredient image" src="${galleryUrl}">`;
        doc.querySelector("flow-base-prompt-box")!.append(chip);
        sizeElements(doc);
      });
      doc.body.append(section);
      sizeElements(doc);
    });

    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: true, already: false });
  });

  it("selects the exact pinned asset row among duplicate titles with distinct asset IDs", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/dunes-pinned-token=s200";
    const otherUrl = "https://flow.google.com/asb/dunes-other-token=s200";
    const doc = install(composer());
    const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    openBtn.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item" data-media-id="00000000-0000-0000-0000-000000000001">
            <span>Dunes</span>
            <img class="asset-thumbnail-image" src="${otherUrl}">
          </button>
          <button role="option" class="asset-item" data-media-id="${id}">
            <span>Dunes</span>
            <img class="asset-thumbnail-image" src="${galleryUrl}">
          </button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" src="${galleryUrl}">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      section.querySelector("button.add-to-prompt")!.addEventListener("click", () => {
        const chip = doc.createElement("button");
        chip.setAttribute("aria-label", "Ingredient");
        chip.setAttribute("aria-busy", "false");
        chip.innerHTML = `<img alt="Ingredient image" src="${galleryUrl}">`;
        doc.querySelector("flow-base-prompt-box")!.append(chip);
        sizeElements(doc);
      });
      doc.body.append(section);
      sizeElements(doc);
    });

    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: true, already: false });
  });

  it("selects the exact row across multiple rows in the asset list", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/multi-row-target=s200";
    const doc = install(composer());
    const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    openBtn.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/decoy-1"></button>
          <button role="option" class="asset-item"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/decoy-2"></button>
          <button role="option" class="asset-item"><img class="asset-thumbnail-image" src="${galleryUrl}"></button>
          <button role="option" class="asset-item"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/decoy-3"></button>
          <button role="option" class="asset-item"><img class="asset-thumbnail-image" src="https://flow.google.com/asb/decoy-4"></button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" src="${galleryUrl}">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      section.querySelector("button.add-to-prompt")!.addEventListener("click", () => {
        const chip = doc.createElement("button");
        chip.setAttribute("aria-label", "Ingredient");
        chip.setAttribute("aria-busy", "false");
        chip.innerHTML = `<img alt="Ingredient image" src="${galleryUrl}">`;
        doc.querySelector("flow-base-prompt-box")!.append(chip);
        sizeElements(doc);
      });
      doc.body.append(section);
      sizeElements(doc);
    });

    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: true, already: false });
  });

  it("fails closed with bounded pickerDiagnostic and never activates Add when preview identity does not match", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const galleryUrl = "https://flow.google.com/asb/exact-intended-token=s200";
    const wrongPreviewUrl = "https://flow.google.com/asb/different-dunes-token=s800";
    const addClick = vi.fn();
    const doc = install(composer());
    const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    openBtn.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item selected" aria-selected="true">
            <img class="asset-thumbnail-image" src="${galleryUrl}">
          </button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" src="${wrongPreviewUrl}">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      section.querySelector("button.add-to-prompt")!.addEventListener("click", addClick);
      doc.body.append(section);
      sizeElements(doc);
    });

    vi.useFakeTimers();
    try {
      const pending = flowVideoAttachmentActionInPage(id, galleryUrl);
      await vi.advanceTimersByTimeAsync(7_000);
      const result = await pending;
      expect(result).toMatchObject({
        ok: false,
        reason: "picker_selected_preview_mismatch",
        diagnostic: {
          producer: "picker_selected_preview_check_before_add",
          expectedHasMediaUuid: true,
          expectedHasAsbToken: true,
          previewMatchesExpected: false,
          previewIdentityKind: "asb",
          rowCount: 1,
        },
      });
      expect(addClick).not.toHaveBeenCalled();
      expect(doc.querySelector("button[aria-label='Ingredient']")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("normalizes legitimate =s... size suffix on matching /asb token but rejects different token", async () => {
    const id = "66c14f25-59b9-42ea-a6f7-8eeb627dcf87";
    const token = "normalized-size-token-abc";
    const galleryUrl = `https://flow.google.com/asb/${token}=s200`;
    const previewUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const doc = install(composer());
    const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    openBtn.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item selected" aria-selected="true">
            <img class="asset-thumbnail-image" src="${galleryUrl}">
          </button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" src="${previewUrl}">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      section.querySelector("button.add-to-prompt")!.addEventListener("click", () => {
        const chip = doc.createElement("button");
        chip.setAttribute("aria-label", "Ingredient");
        chip.setAttribute("aria-busy", "false");
        chip.innerHTML = `<img alt="Ingredient image" src="${previewUrl}">`;
        doc.querySelector("flow-base-prompt-box")!.append(chip);
        sizeElements(doc);
      });
      doc.body.append(section);
      sizeElements(doc);
    });

    const successResult = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(successResult).toEqual({ ok: true, already: false });

    // Different token must fail closed
    const differentDoc = install(composer());
    differentDoc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!.addEventListener("click", () => {
      const section = differentDoc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item selected" aria-selected="true">
            <img class="asset-thumbnail-image" src="${galleryUrl}">
          </button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" src="https://flow.google.com/asb/completely-different-token=s1600-rw">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      differentDoc.body.append(section);
      sizeElements(differentDoc);
    });

    vi.useFakeTimers();
    try {
      const failPending = flowVideoAttachmentActionInPage(id, galleryUrl);
      await vi.advanceTimersByTimeAsync(7_000);
      const failResult = await failPending;
      expect(failResult).toMatchObject({
        ok: false,
        reason: "picker_selected_preview_mismatch",
        diagnostic: {
          producer: "picker_selected_preview_check_before_add",
          previewMatchesExpected: false,
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves row and preview when gallery URL has /u/0/ account prefix", async () => {
    const id = "e4f7a637-29cb-4c5b-9d41-382a51f893e1";
    const galleryUrl = "https://flow.google.com/u/0/asb/multi-account-token=s1600-rw";
    const rowUrl = "https://flow.google.com/u/0/asb/multi-account-token=s200";
    const previewUrl = "https://flow.google.com/u/0/asb/multi-account-token=s640";
    const chipUrl = "https://flow.google.com/u/0/asb/multi-account-token=s1600-rw";
    const doc = install(composer());
    const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    openBtn.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item" data-media-id="${id}">
            <img class="asset-thumbnail-image" src="${rowUrl}">
          </button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" src="${previewUrl}">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      section.querySelector("button.add-to-prompt")!.addEventListener("click", () => {
        const chip = doc.createElement("button");
        chip.setAttribute("aria-label", "Ingredient");
        chip.setAttribute("aria-busy", "false");
        chip.innerHTML = `<img alt="Ingredient image" src="${chipUrl}">`;
        doc.querySelector("flow-base-prompt-box")!.append(chip);
        sizeElements(doc);
      });
      doc.body.append(section);
      sizeElements(doc);
    });

    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: true, already: false });
  });

  it("resolves row by UUID when gallery URL has no ASB token and associates row /asb token for preview", async () => {
    const id = "e4f7a637-29cb-4c5b-9d41-382a51f893e1";
    const galleryUrl = `https://flow-content.google/image/${id}?sig=ephemeral`;
    const asbToken = "discovered-row-token";
    const rowUrl = `https://flow.google.com/asb/${asbToken}=s200`;
    const previewUrl = `https://flow.google.com/asb/${asbToken}=s800`;
    const chipUrl = `https://flow.google.com/asb/${asbToken}=s1600-rw`;
    const doc = install(composer());
    const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
    openBtn.addEventListener("click", () => {
      const section = doc.createElement("section");
      section.innerHTML = `
        <div role="listbox" aria-label="Asset list">
          <button role="option" class="asset-item" data-name="decoy">
            <img class="asset-thumbnail-image" src="https://flow.google.com/asb/dunes-unrelated=s200">
          </button>
          <button role="option" class="asset-item" data-asset-id="${id}">
            <img class="asset-thumbnail-image" src="${rowUrl}">
          </button>
        </div>
        <aside>
          <img class="detail-preview-image" alt="Preview of selected asset" src="${previewUrl}">
          <button class="add-to-prompt">Add to prompt</button>
        </aside>
      `;
      section.querySelector("button.add-to-prompt")!.addEventListener("click", () => {
        const chip = doc.createElement("button");
        chip.setAttribute("aria-label", "Ingredient");
        chip.setAttribute("aria-busy", "false");
        chip.innerHTML = `<img alt="Ingredient image" src="${chipUrl}">`;
        doc.querySelector("flow-base-prompt-box")!.append(chip);
        sizeElements(doc);
      });
      doc.body.append(section);
      sizeElements(doc);
    });

    const result = await flowVideoAttachmentActionInPage(id, galleryUrl);
    expect(result).toEqual({ ok: true, already: false });
  });
  it("waits past 2,000ms for a slow picker detail preview transition and attaches once exact identity settles", async () => {
    vi.useFakeTimers();
    try {
      const id = "e4f7a637-29cb-4c5b-9d41-382a51f893e1";
      const prevToken = "previous-shot-preview-token";
      const nextToken = "mist-wrapped-amazon-token";
      const galleryUrl = `https://flow.google.com/asb/${nextToken}=s1600-rw`;
      let addClicks = 0;
      const doc = install(composer());
      const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
      openBtn.addEventListener("click", () => {
        const section = doc.createElement("section");
        section.innerHTML = `
          <div role="listbox" aria-label="Asset list">
            <button role="option" class="asset-item" data-media-id="${id}">
              <img class="asset-thumbnail-image" src="https://flow.google.com/asb/${nextToken}=s200">
            </button>
          </div>
          <aside>
            <img class="detail-preview-image" alt="Preview of selected asset" src="https://flow.google.com/asb/${prevToken}=s800">
            <button class="add-to-prompt" disabled>Add to prompt</button>
          </aside>
        `;
        section.querySelector<HTMLButtonElement>("button.asset-item")!.addEventListener("click", () => {
          setTimeout(() => {
            const preview = section.querySelector<HTMLImageElement>("img.detail-preview-image")!;
            preview.src = `https://flow.google.com/asb/${nextToken}=s800`;
            const add = section.querySelector<HTMLButtonElement>("button.add-to-prompt")!;
            add.disabled = false;
            sizeElements(doc);
          }, 3_500);
        });
        section.querySelector("button.add-to-prompt")!.addEventListener("click", () => {
          addClicks++;
          const chip = doc.createElement("button");
          chip.setAttribute("aria-label", "Ingredient");
          chip.setAttribute("aria-busy", "false");
          chip.innerHTML = `<img alt="Ingredient image" src="https://flow.google.com/asb/${nextToken}=s1600-rw">`;
          doc.querySelector("flow-base-prompt-box")!.append(chip);
          sizeElements(doc);
        });
        doc.body.append(section);
        sizeElements(doc);
      });

      const pending = flowVideoAttachmentActionInPage(id, galleryUrl);
      await vi.advanceTimersByTimeAsync(4_500);
      await expect(pending).resolves.toEqual({ ok: true, already: false });
      expect(addClicks).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("scans virtualized Asset Picker beyond 12 steps with overlapping viewports so mid-list rows are not skipped", async () => {
    vi.useFakeTimers();
    try {
      const id = "e4f7a637-29cb-4c5b-9d41-382a51f893e1";
      const token = "deep-virtual-picker-row";
      const galleryUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
      let addClicks = 0;
      const doc = install(composer());
      const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
      openBtn.addEventListener("click", () => {
        const viewport = doc.createElement("cdk-virtual-scroll-viewport");
        viewport.style.overflowY = "auto";
        Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 500 });
        Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 10_000 });
        const list = doc.createElement("div");
        list.setAttribute("role", "listbox");
        list.setAttribute("aria-label", "Asset list");
        list.getBoundingClientRect = viewport.getBoundingClientRect;
        viewport.append(list);
        const section = doc.createElement("section");
        section.innerHTML = `<aside></aside>`;
        section.prepend(viewport);
        doc.body.append(section);
        sizeElements(doc);

        let top = 0;
        let selectedTarget = false;
        Object.defineProperty(viewport, "scrollTop", {
          configurable: true,
          get: () => top,
          set: (value: number) => {
            top = value;
            list.replaceChildren();
            // Window width 300px (< old 10,000/11 = 909px jump, but covered by <= 375px overlapping steps)
            if (value >= 5_100 && value <= 5_400) {
              const row = doc.createElement("button");
              row.setAttribute("role", "option");
              row.className = "asset-item";
              row.setAttribute("data-media-id", id);
              row.innerHTML = `<img class="asset-thumbnail-image" src="https://flow.google.com/asb/${token}=s200">`;
              row.addEventListener("click", () => {
                if (selectedTarget) return;
                selectedTarget = true;
                const preview = doc.createElement("img");
                preview.className = "detail-preview-image";
                preview.alt = "Preview of selected asset";
                preview.src = `https://flow.google.com/asb/${token}=s800`;
                const add = doc.createElement("button");
                add.className = "add-to-prompt";
                add.textContent = "Add to prompt";
                add.addEventListener("click", () => {
                  addClicks++;
                  const chip = doc.createElement("button");
                  chip.setAttribute("aria-label", "Ingredient");
                  chip.setAttribute("aria-busy", "false");
                  chip.innerHTML = `<img alt="Ingredient image" src="https://flow.google.com/asb/${token}=s1600-rw">`;
                  doc.querySelector("flow-base-prompt-box")!.append(chip);
                  sizeElements(doc);
                });
                section.querySelector("aside")!.replaceChildren(preview, add);
                sizeElements(doc);
              });
              list.append(row);
              sizeElements(doc);
            }
          },
        });
      });

      const pending = flowVideoAttachmentActionInPage(id, galleryUrl);
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(pending).resolves.toEqual({ ok: true, already: false });
      expect(addClicks).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reacquires a virtualized row recycled during scrollIntoView centering and retries row selection once if another row remains active", async () => {
    vi.useFakeTimers();
    try {
      const id = "e4f7a637-29cb-4c5b-9d41-382a51f893e1";
      const decoyToken = "default-active-row-4";
      const targetToken = "shot-4-recycled-target";
      const galleryUrl = `https://flow.google.com/asb/${targetToken}=s1600-rw`;
      let addClicks = 0;
      const doc = install(composer());
      const openBtn = doc.querySelector<HTMLButtonElement>("button[aria-label='Add ingredients to the prompt box']")!;
      openBtn.addEventListener("click", () => {
        const viewport = doc.createElement("cdk-virtual-scroll-viewport");
        viewport.style.overflowY = "auto";
        Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 515 });
        Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 1824 });
        viewport.getBoundingClientRect = () => ({
          x: 0, y: 485, left: 0, top: 485, right: 400, bottom: 1000, width: 400, height: 515, toJSON: () => ({}),
        });
        const list = doc.createElement("div");
        list.setAttribute("role", "listbox");
        list.setAttribute("aria-label", "Asset list");
        list.getBoundingClientRect = viewport.getBoundingClientRect;
        viewport.append(list);

        const decoyRow = doc.createElement("button");
        decoyRow.setAttribute("role", "option");
        decoyRow.className = "asset-item asset-item-active";
        decoyRow.setAttribute("aria-selected", "false");
        decoyRow.innerHTML = `<img class="asset-thumbnail-image" src="https://flow.google.com/asb/${decoyToken}=s200">`;
        decoyRow.getBoundingClientRect = () => ({
          x: 0, y: 677, left: 0, top: 677, right: 350, bottom: 725, width: 350, height: 48, toJSON: () => ({}),
        });

        let top = 0;
        Object.defineProperty(viewport, "scrollTop", {
          configurable: true,
          get: () => top,
          set: (value: number) => { top = value; },
        });

        const section = doc.createElement("section");
        section.innerHTML = `<aside><img class="detail-preview-image" alt="Preview of Amazon rainforest and winding" src="https://flow.google.com/asb/${decoyToken}=s800"><button class="add-to-prompt">Add to prompt</button></aside>`;
        section.prepend(viewport);
        doc.body.append(section);

        const addBtn = section.querySelector<HTMLButtonElement>("button.add-to-prompt")!;
        const previewImg = section.querySelector<HTMLImageElement>("img.detail-preview-image")!;
        previewImg.getBoundingClientRect = () => ({
          x: 420, y: 500, left: 420, top: 500, right: 700, bottom: 750, width: 280, height: 250, toJSON: () => ({}),
        });
        addBtn.getBoundingClientRect = () => ({
          x: 420, y: 800, left: 420, top: 800, right: 560, bottom: 840, width: 140, height: 40, toJSON: () => ({}),
        });
        addBtn.addEventListener("click", () => {
          addClicks++;
          const chip = doc.createElement("button");
          chip.setAttribute("aria-label", "Ingredient");
          chip.setAttribute("aria-busy", "false");
          chip.innerHTML = `<img alt="Ingredient image" src="https://flow.google.com/asb/${targetToken}=s1600-rw">`;
          doc.querySelector("flow-base-prompt-box")!.append(chip);
          sizeElements(doc);
        });

        let freshClicks = 0;
        const mountRow = (offscreen: boolean, onClickAccept: boolean) => {
          const r = doc.createElement("button");
          r.setAttribute("role", "option");
          r.className = "asset-item";
          r.setAttribute("aria-selected", "false");
          r.innerHTML = `<img class="asset-thumbnail-image" src="https://flow.google.com/asb/${targetToken}=s200">`;
          r.getBoundingClientRect = () => offscreen
            ? { x: 0, y: 1109, left: 0, top: 1109, right: 350, bottom: 1157, width: 350, height: 48, toJSON: () => ({}) }
            : { x: 0, y: 720, left: 0, top: 720, right: 350, bottom: 768, width: 350, height: 48, toJSON: () => ({}) };
          r.scrollIntoView = () => {
            top = 380;
            if (offscreen) {
              // Simulate Angular cdk-virtual-scroll-viewport detaching offscreen node on scroll
              list.replaceChildren(decoyRow, mountRow(false, false));
            }
          };
          let sawMouseDownWithCoords = false;
          r.addEventListener("mousedown", (event) => {
            if (event.clientX === 175 && event.clientY === 744) {
              sawMouseDownWithCoords = true;
            }
          });
          r.addEventListener("click", () => {
            expect(sawMouseDownWithCoords).toBe(true);
            freshClicks++;
            if (!onClickAccept && freshClicks === 1) {
              // Simulate first click ignored by Angular right after scroll, requiring clean re-click when decoy remained active
              list.replaceChildren(decoyRow, mountRow(false, true));
              return;
            }
            decoyRow.classList.remove("asset-item-active");
            r.classList.add("asset-item-active");
            section.querySelector<HTMLImageElement>("img.detail-preview-image")!.src = `https://flow.google.com/asb/${targetToken}=s800`;
          });
          return r;
        };
        list.replaceChildren(decoyRow, mountRow(true, false));
      });

      const pending = flowVideoAttachmentActionInPage(id, galleryUrl);
      await vi.advanceTimersByTimeAsync(2_000);
      await expect(pending).resolves.toEqual({ ok: true, already: false });
      expect(addClicks).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Flow pinned video reference attachment (offline fixtures)", () => {
  it("reads only the supported Flow chip image UUID path and ignores signed query changes", () => {
    const id = "67b8fc4f-e688-4a9b-8cc1-472ff37738d8";
    expect(flowVideoChipMediaIdFromImageUrl(`https://flow-content.google/image/${id}?sig=first`)).toBe(id);
    expect(flowVideoChipMediaIdFromImageUrl(`https://flow-content.google/image/${id}?sig=rotated`)).toBe(id);
    expect(flowVideoChipMediaIdFromImageUrl(`http://flow-content.google/image/${id}`)).toBeUndefined();
    expect(flowVideoChipMediaIdFromImageUrl(`https://other.google/image/${id}`)).toBeUndefined();
    expect(flowVideoChipMediaIdFromImageUrl(`https://flow-content.google/image/not-a-uuid`)).toBeUndefined();
    expect(flowVideoChipMediaIdFromImageUrl(`https://flow-content.google/image/11111111-1111-4111-8111-111111111111/extra`)).toBeUndefined();
  });
  it("regression: uses a separate text action and picks pinned media despite a wrong preview, duplicate titles, and row reorder", async () => {
    const { bytes, pinned, item } = fixture();
    const doc = install(
      `${composer()}${gallery("asset-decoy", DECOY_URL)}${gallery()}${picker([
        { id: "decoy", url: DECOY_URL },
        { id: "pinned", url: PINNED_URL },
      ])}`,
    );
    setPreviewOnRowClick(doc);
    let opens = 0;
    doc
      .querySelector<HTMLButtonElement>(
        "button[aria-label='Add ingredients to the prompt box']",
      )!
      .addEventListener("click", () => {
        opens++;
      });
    let activations = 0;
    const promptInput = vi.fn();
    const settingsClick = vi.fn();
    const generateClick = vi.fn();
    const queueDispatch = vi.fn();
    doc
      .querySelector("[contenteditable]")!
      .addEventListener("input", promptInput);
    doc
      .querySelector("[aria-label='Settings trigger']")!
      .addEventListener("click", settingsClick);
    doc
      .querySelector("[aria-label='Start generation']")!
      .addEventListener("click", generateClick);
    doc.addEventListener("automat:queue-dispatch", queueDispatch);
    doc.querySelector("aside button")!.addEventListener("click", () => {
      activations++;
      setTimeout(() => addChip(doc, MEDIA_ID), 20);
    });
    const ports = makePorts(pinned, bytes);
    const result = await attachPinnedFlowVideoReference(item, doc, ports);
    expect(result).toMatchObject({
      ok: true,
      referenceId: item.reference.referenceId,
      byteVerified: true,
      identityVerified: true,
    });
    expect(doc.querySelector("img.detail-preview-image")!.src).toBe(PINNED_URL);
    expect(ports.loadPinnedReference).toHaveBeenCalledWith(
      item.reference.referenceId,
    );
    expect(activations).toBe(1);
    expect(opens).toBe(0);
    expect(promptInput).not.toHaveBeenCalled();
    expect(settingsClick).not.toHaveBeenCalled();
    expect(generateClick).not.toHaveBeenCalled();
    expect(queueDispatch).not.toHaveBeenCalled();
  });

  it("resolves gallery-to-row by exact URL and rejects missing, ambiguous, or virtualized candidates", () => {
    const exact = install(
      `${gallery()}${picker([{ id: "one", url: PINNED_URL }], PINNED_URL)}`,
    );
    expect(resolveFlowPickerCandidate(exact, PINNED_URL)).toMatchObject({
      ok: true,
      candidate: { mediaId: MEDIA_ID },
    });
    const missing = install(
      `${gallery()}${picker([{ id: "other", url: DECOY_URL }])}`,
    );
    expect(resolveFlowPickerCandidate(missing, PINNED_URL)).toMatchObject({
      ok: false,
      reason: "candidate_missing_or_virtualized",
    });
    const duplicate = install(
      `${gallery()}${gallery()}${picker([{ id: "one", url: PINNED_URL }])}`,
    );
    expect(resolveFlowPickerCandidate(duplicate, PINNED_URL)).toMatchObject({
      ok: false,
      reason: "candidate_ambiguous",
    });
    expect(
      exact.querySelector(
        "button[role='option'] button[aria-label='Add to prompt']",
      ),
    ).toBeNull();
    expect(exact.querySelector("section aside button")?.textContent).toBe(
      "Add to prompt",
    );
  });

  it("opens a closed picker and selects the pinned row before using its separate detail action", async () => {
    const { bytes, pinned, item } = fixture();
    const doc = install(
      `${composer()}${gallery("asset-decoy", DECOY_URL)}${gallery()}`,
    );
    let opens = 0;
    let activations = 0;
    doc
      .querySelector<HTMLButtonElement>(
        "[aria-label='Add ingredients to the prompt box']",
      )!
      .addEventListener("click", () => {
        opens++;
        const wrapper = document.createElement("div");
        wrapper.innerHTML = picker([
          { id: "decoy", url: DECOY_URL },
          { id: "pinned", url: PINNED_URL },
        ]);
        const scope = wrapper.firstElementChild!;
        doc.body.append(scope);
        sizeElements(doc);
        setPreviewOnRowClick(doc);
        scope.querySelector("aside button")!.addEventListener("click", () => {
          activations++;
          setTimeout(() => addChip(doc, MEDIA_ID), 10);
        });
      });
    const result = await attachPinnedFlowVideoReference(
      item,
      doc,
      makePorts(pinned, bytes),
    );
    expect(result).toMatchObject({ ok: true, alreadyAttached: false });
    expect(opens).toBe(1);
    expect(activations).toBe(1);
    expect(doc.querySelector("img.detail-preview-image")!.src).toBe(PINNED_URL);
  });

  it("uses media ID for chip identity across distinct picker and signed chip URLs; missing identity remains unsupported", async () => {
    const { bytes, pinned, item } = fixture();
    const doc = install(
      `${composer()}${gallery()}${picker([{ id: "pinned", url: PINNED_URL }], PINNED_URL)}`,
    );
    addChip(doc, MEDIA_ID);
    const result = await attachPinnedFlowVideoReference(
      item,
      doc,
      makePorts(pinned, bytes),
    );
    expect(result).toMatchObject({
      ok: true,
      alreadyAttached: true,
      identityVerified: true,
    });
    const unsupported = install(
      `${composer()}${gallery()}${picker([{ id: "pinned", url: PINNED_URL }], PINNED_URL)}`,
    );
    // A chip with the observed signed URL form but no provider asset ID cannot be attributed.
    const chip = unsupported.createElement("button");
    chip.setAttribute("aria-label", "Ingredient");
    chip.setAttribute("aria-busy", "false");
    chip.innerHTML = `<img alt="Ingredient image" src="${CHIP_URL}">`;
    unsupported.querySelector("flow-base-prompt-box")!.append(chip);
    sizeElements(unsupported);
    expect(
      await attachPinnedFlowVideoReference(
        item,
        unsupported,
        makePorts(pinned, bytes),
      ),
    ).toMatchObject({ ok: false, reason: "attachment_unverified" });
  });

  it("rejects duplicate, conflicting, busy and missing-ready chips without removing ingredients", async () => {
    const { bytes, pinned, item } = fixture();
    for (const { setup, reason } of [
      {
        setup: (doc: Document) => addChip(doc, MEDIA_ID, { duplicate: true }),
        reason: "attachment_unverified",
      },
      {
        setup: (doc: Document) => {
          addChip(doc, MEDIA_ID);
          addChip(doc, "other-asset");
        },
        reason: "attachment_unverified",
      },
      {
        setup: (doc: Document) => addChip(doc, MEDIA_ID, { busy: true }),
        reason: "attachment_uncertain",
      },
      {
        setup: (doc: Document) => addChip(doc, MEDIA_ID, { ready: false }),
        reason: "attachment_unverified",
      },
    ]) {
      const doc = install(
        `${composer()}${gallery()}${picker([{ id: "pinned", url: PINNED_URL }], PINNED_URL)}`,
      );
      setup(doc);
      const count = doc.querySelectorAll(
        "button[aria-label='Ingredient']",
      ).length;
      expect(
        await attachPinnedFlowVideoReference(
          item,
          doc,
          makePorts(pinned, bytes),
        ),
      ).toMatchObject({ ok: false, reason });
      expect(
        doc.querySelectorAll("button[aria-label='Ingredient']"),
      ).toHaveLength(count);
    }
  });

  it("checks saved and candidate bytes separately and preserves the prepared reference after reselection", async () => {
    const { bytes, pinned, item } = fixture();
    const corrupt = {
      ...pinned,
      bytes: new Blob([new Uint8Array([9, 2, 3])]),
    } as ReferenceAssignmentRecord;
    const doc = install(
      `${composer()}${gallery()}${picker([{ id: "pinned", url: PINNED_URL }], PINNED_URL)}`,
    );
    expect(
      await attachPinnedFlowVideoReference(
        item,
        doc,
        makePorts(corrupt, bytes),
      ),
    ).toMatchObject({ ok: false, reason: "reference_bytes_corrupt" });
    const ports = makePorts(pinned, new Uint8Array([9]));
    expect(
      await attachPinnedFlowVideoReference(item, doc, ports),
    ).toMatchObject({ ok: false, reason: "candidate_bytes_mismatch" });
    expect(ports.loadPinnedReference).toHaveBeenCalledWith(
      item.reference.referenceId,
    );
  });

  it("rechecks candidate, document and target after awaited capture before any attachment", async () => {
    const { bytes, pinned, item } = fixture();
    const changedDoc = install(
      `${composer()}${gallery()}${picker([{ id: "pinned", url: PINNED_URL }], PINNED_URL)}`,
    );
    const changed = makePorts(pinned, bytes, {
      revalidateBinding: vi
        .fn()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false),
    });
    const changedAction = vi.fn();
    changedDoc
      .querySelector("aside button")!
      .addEventListener("click", changedAction);
    expect(
      await attachPinnedFlowVideoReference(item, changedDoc, changed),
    ).toMatchObject({ ok: false, reason: "target_changed" });
    expect(changedAction).not.toHaveBeenCalled();

    const candidateDoc = install(
      `${composer()}${gallery()}${picker([{ id: "pinned", url: PINNED_URL }], PINNED_URL)}`,
    );
    const candidateAction = vi.fn();
    candidateDoc
      .querySelector("aside button")!
      .addEventListener("click", candidateAction);
    const changedCandidate = makePorts(pinned, bytes, {
      captureCandidate: async () => {
        candidateDoc.querySelector<HTMLImageElement>(
          "flow-image-tile img",
        )!.src = DECOY_URL;
        return bytes;
      },
    });
    expect(
      await attachPinnedFlowVideoReference(
        item,
        candidateDoc,
        changedCandidate,
      ),
    ).toMatchObject({ ok: false, reason: "candidate_missing_or_virtualized" });
    expect(candidateAction).not.toHaveBeenCalled();

    const previewDoc = install(
      `${composer()}${gallery()}${picker([{ id: "pinned", url: PINNED_URL }])}`,
    );
    setPreviewOnRowClick(previewDoc);
    const previewAction = vi.fn();
    previewDoc
      .querySelector("aside button")!
      .addEventListener("click", previewAction);
    let bindingReads = 0;
    const previewChangesDuringRecheck = makePorts(pinned, bytes, {
      revalidateBinding: async () => {
        bindingReads++;
        if (bindingReads === 3) {
          previewDoc.querySelector<HTMLImageElement>(
            "img.detail-preview-image",
          )!.src = DECOY_URL;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        return true;
      },
    });
    expect(
      await attachPinnedFlowVideoReference(
        item,
        previewDoc,
        previewChangesDuringRecheck,
      ),
    ).toMatchObject({ ok: false, reason: "attachment_uncertain" });
    expect(previewAction).not.toHaveBeenCalled();
  });

  it("waits for a delayed identity-ready chip, activates once, and blocks concurrent/uncertain replay", async () => {
    const { bytes, pinned, item } = fixture();
    const doc = install(
      `${composer()}${gallery()}${picker([{ id: "pinned", url: PINNED_URL }], PINNED_URL)}`,
    );
    let activations = 0;
    doc.querySelector("aside button")!.addEventListener("click", () => {
      activations++;
      setTimeout(() => addChip(doc, MEDIA_ID), 70);
    });
    const ports = makePorts(pinned, bytes);
    const [first, concurrent] = await Promise.all([
      attachPinnedFlowVideoReference(item, doc, ports),
      attachPinnedFlowVideoReference(item, doc, ports),
    ]);
    expect(first).toMatchObject({ ok: true, alreadyAttached: false });
    expect(concurrent).toEqual(first);
    expect(activations).toBe(1);

    const uncertainDoc = install(
      `${composer()}${gallery()}${picker([{ id: "pinned", url: PINNED_URL }], PINNED_URL)}`,
    );
    const noChipPorts = makePorts(pinned, bytes, { maxWaitMs: 80 });
    const click = vi.fn();
    uncertainDoc
      .querySelector("aside button")!
      .addEventListener("click", click);
    expect(
      await attachPinnedFlowVideoReference(item, uncertainDoc, noChipPorts),
    ).toMatchObject({ ok: false, reason: "attachment_uncertain" });
    expect(
      await attachPinnedFlowVideoReference(item, uncertainDoc, noChipPorts),
    ).toMatchObject({ ok: false, reason: "attachment_uncertain" });
    expect(click).toHaveBeenCalledTimes(1);
    addChip(uncertainDoc, MEDIA_ID);
    expect(
      await attachPinnedFlowVideoReference(item, uncertainDoc, noChipPorts),
    ).toMatchObject({ ok: true, alreadyAttached: true });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("handles an already attached reference with the picker closed and performs no prompt, setting, Generate, or queue action", async () => {
    const { bytes, pinned, item } = fixture();
    const doc = install(`${composer()}${gallery()}`);
    addChip(doc, MEDIA_ID);
    const input = vi.fn(),
      setting = vi.fn(),
      generate = vi.fn(),
      queue = vi.fn();
    doc.querySelector("[contenteditable]")!.addEventListener("input", input);
    doc
      .querySelector("[aria-label='Settings trigger']")!
      .addEventListener("click", setting);
    doc
      .querySelector("[aria-label='Start generation']")!
      .addEventListener("click", generate);
    doc.addEventListener("automat:queue-dispatch", queue);
    const result = await attachPinnedFlowVideoReference(
      item,
      doc,
      makePorts(pinned, bytes),
    );
    expect(result, JSON.stringify(result)).toMatchObject({
      ok: true,
      alreadyAttached: true,
    });
    expect(doc.querySelector("[role=listbox]")).toBeNull();
    expect(input).not.toHaveBeenCalled();
    expect(setting).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(queue).not.toHaveBeenCalled();
  });
});
