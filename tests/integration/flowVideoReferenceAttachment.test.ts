/**
 * Offline integration coverage for the production request → dispatcher →
 * attachment handler → repository path. Chrome scripting/tab APIs are the
 * only simulated boundary; returned page state is fixture data, not Flow acceptance.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createConnectionMessageListener } from "../../src/background/handlers/connections";
import { createFlowVideoQueueHandler } from "../../src/background/handlers/flowVideoQueue";
import {
  createFlowVideoGenerateHandler,
  inspectFlowVideoReferenceInPage,
} from "../../src/background/handlers/flowVideo";
import {
  createFlowVideoAttachmentHandler,
  flowVideoAttachmentActionInPage,
  flowVideoAttachmentStructurePreflightInPage,
  flowVideoGalleryCandidateInPage,
} from "../../src/background/handlers/flowVideoAttachment";
import {
  flowReferenceCaptureInPage,
  flowResolveOriginalImageUrlInPage,
  flowRestoreGalleryAfterOriginalResolutionInPage,
} from "../../src/platforms/flow/references";
import {
  createFoundationClient,
  FoundationClientError,
} from "../../src/shared/messageClient";
import { AppRequestSchema } from "../../src/shared/schemas";
import { BUILD_ID, PROTOCOL_VERSION } from "../../src/shared/buildInfo";
import { CONNECTOR_PROTOCOL_VERSION } from "../../src/platforms/shared/contracts";
import {
  ChromePreferenceRepository,
  ExtensionRepositories,
} from "../../src/storage/repositories";
import { sha256Bytes } from "../../src/domain/media/references";
import { sha256Hex } from "../../src/domain/batches/hashPrompt";
import { createMemoryRepositoryDatabase } from "../unit/repositoryTestSupport";

const extensionId = "flow-video-attachment-integration";
const batchId = "prepared:default:1235934d-8b2d-43b9-990c-8e103413d179";
const itemId = "import:default:video:item:0";
const referenceId = "014ebcff-06e3-4ac2-b980-568f0755febf";
const priorOperationUpdatedAt = 1793605485721;
const mediaId = "67b8fc4f-e688-4a9b-8cc1-472ff37738d8";
const tabId = 77;
const documentId = "flow-document-1";
const projectId = "flow-project-1";
const canonicalTarget = `https://flow.google.com/project/${projectId}`;
const candidateUrl = "https://flow.google.com/asb/pinned-fixture";
const bytes = new Uint8Array([1, 2, 3, 4]);
type MockInjection = {
  func: (...args: never[]) => unknown;
  args?: unknown[];
  target: unknown;
};

function base64(data: Uint8Array) {
  return btoa(Array.from(data, (byte) => String.fromCharCode(byte)).join(""));
}

async function fixture(
  overrides: {
    destination?: "Flow" | "Vids";
    candidateBytes?: Uint8Array;
    savedReferenceBytes?: Uint8Array;
    candidateSourceUrl?: string;
    originalSourceUrl?: string;
    detailResolutionDocumentId?: string;
    detailRestoreDocumentId?: string;
    detailResolveFailure?: boolean;
    detailResolveCode?: string;
    detailRestoreHref?: string;
    tabUrl?: string;
    detailResolveDelayMs?: number;
    captureBytes?: Uint8Array;
    captureFails?: boolean;
    captureCode?: string;
    candidateMimeType?: string;
    permissionResult?: boolean;
    permissionError?: Error;
    selectedDocumentId?: string;
    selectedVerified?: boolean;
    pinnedDocumentId?: string;
    pinnedProjectId?: string;
    pinnedTabId?: number;
    pinnedCanonicalTarget?: string;
    extensionProtocolVersion?: number;
    connectorProtocolVersion?: number;
    structurePreflight?: { ok: boolean; reason?: string };
    omitManualSettings?: boolean;
    mismatchManualSettingsTarget?: boolean;
    verificationDocumentId?: string;
    verificationChip?: { busy: string | null; url?: string; urls?: string[] };
    verificationChipSequence?: Array<{ busy: string | null; url?: string; urls?: string[] }>;
    galleryCandidates?: Array<{ id: string; url: string }>;
    galleryCandidateDocumentId?: string;
    galleryCandidateHref?: string;
    changeOperationDuringVerification?: boolean;
    changeDocumentDuringInspection?: boolean;
    injectedDocumentId?: string;
    pageResult?: { ok: boolean; already?: boolean; reason?: string; diagnostic?: unknown };
    actionError?: Error;
    delayAction?: boolean;
    asbWebpBytes?: Uint8Array;
    asbWebpMimeType?: string;
    asbWebpFails?: boolean;
    asbWebpCode?: string;
    asbWebpHttpStatus?: number;
    asbWebpRedirectOriginValid?: boolean;
    asbWebpDocumentId?: string;
    detailCaptureBytes?: Uint8Array;
    observedCandidates?: Array<{
      url: string;
      sourceKind: "observed_detail_image" | "observed_gallery_tile" | "observed_srcset" | "observed_detail_link";
      width?: number;
      height?: number;
    }>;
    observedUrls?: string[];
    observedCandidateCaptureBytes?: Record<string, Uint8Array>;
  } = {},
) {
  const database = createMemoryRepositoryDatabase();
  const repositories = new ExtensionRepositories(database, () => 1000);
  const savedReferenceBytes = overrides.savedReferenceBytes ?? bytes;
  const sha256 = await sha256Bytes(savedReferenceBytes);
  const pin = {
    assignmentId: "workspace:batch:1",
    referenceId,
    captureOperationId: "22222222-2222-4222-8222-222222222222",
    workspaceId: "workspace-1",
    batchId: "image-batch-1",
    batchSourceHash: "a".repeat(64),
    shotId: "1",
    promptHash: "b".repeat(64),
    selectionVersion: "33333333-3333-4333-8333-333333333333",
    assignmentVersion: 1,
    flowProjectId: overrides.pinnedProjectId ?? projectId,
    tabId: overrides.pinnedTabId ?? tabId,
    canonicalTarget: overrides.pinnedCanonicalTarget ?? canonicalTarget,
    documentId: overrides.pinnedDocumentId ?? documentId,
    providerAssetId: mediaId,
    observedSourceSha256: "c".repeat(64),
    sha256,
    mimeType: (overrides.candidateMimeType ?? "image/png") as "image/png",
    byteSize: savedReferenceBytes.length,
    width: 1,
    height: 1,
    capturedAt: 1,
    acquisitionProvenance: "verified_flow_document_same_origin_fetch" as const,
    qualityProvenance: "observed_resource_original_bytes_no_upscale" as const,
    bytes: new Blob([savedReferenceBytes], { type: overrides.candidateMimeType ?? "image/png" }),
  };
  const item = {
    itemId,
    order: 0,
    canonicalShotId: "1",
    rawJsonBody: '{"scene":"preserve this exact body"}',
    contentHash: "d".repeat(64),
    sourceSpan: { start: 0, end: 32 },
    reference: {
      referenceId,
      assignmentVersion: 1,
      sha256,
      mimeType: overrides.candidateMimeType ?? "image/png",
      byteSize: savedReferenceBytes.length,
      width: 1,
      height: 1,
      capturedAt: 1,
    },
  };
  const batch = {
    id: batchId,
    requestId: "44444444-4444-4444-8444-444444444444",
    workspaceId: "workspace-1",
    preparedAt: 1,
    videoBatchId: "video-source-1",
    videoSourceHash: "e".repeat(64),
    videoSourceText: item.rawJsonBody,
    imageSourceBatchId: "image-source-1",
    imageSourceBatchHash: "f".repeat(64),
    destination: overrides.destination ?? "Flow",
    target: {
      provider: overrides.destination ?? "Flow",
      tabId,
      canonicalTarget,
      projectId,
      documentId,
      verification: "verified" as const,
      verifiedAt: 1,
    },
    manualSettingsDeclaration: {
      confirmationId: "confirm-1",
      confirmedAt: 1,
      destination: overrides.destination ?? "Flow",
      declaredDurationSeconds: 5,
      tabId,
      canonicalTarget,
      projectId,
      documentId,
    },
    status: "prepared" as const,
    itemCount: 1,
    items: [item],
    createdAt: 1,
    updatedAt: 1,
  };
  const storedBatch = {
    ...batch,
    ...(overrides.mismatchManualSettingsTarget
      ? {
          manualSettingsDeclaration: {
            ...batch.manualSettingsDeclaration,
            canonicalTarget: `${canonicalTarget}/other`,
          },
        }
      : {}),
  } as typeof batch;
  if (overrides.omitManualSettings)
    delete (storedBatch as unknown as Record<string, unknown>)
      .manualSettingsDeclaration;
  await database.preparedVideoBatches.put(storedBatch);
  await database.pinnedReferenceMedia.put(pin);
  await database.selectedTargets.put({
    provider: "Flow",
    tabId,
    canonicalTarget,
    verification:
      overrides.selectedVerified === false ? "unverified" : "verified",
    connectionState:
      overrides.selectedVerified === false ? "disconnected" : "verified",
    verificationBinding: {
      provider: "Flow",
      tabId,
      canonicalTarget,
      projectId,
      frameId: 0,
      documentId: overrides.selectedDocumentId ?? documentId,
      documentToken: "doc-token",
      extensionBuildId: BUILD_ID,
      extensionProtocolVersion:
        overrides.extensionProtocolVersion ?? PROTOCOL_VERSION,
      connectorBuildId: BUILD_ID,
      connectorProtocolVersion:
        overrides.connectorProtocolVersion ?? CONNECTOR_PROTOCOL_VERSION,
      capability: "read-only-connection-v1",
      verifiedAt: 1,
    },
    updatedAt: 1,
  });

  const observedCandidateUrl = overrides.candidateSourceUrl ?? candidateUrl;
  const observedOriginalUrl = overrides.originalSourceUrl ?? `https://flow-content.google/image/${mediaId}?signed=fresh-original`;
  const hasMediaHostPermission = vi.fn(async (permission: string) => {
    expect(permission).toBe(`https://${new URL(observedOriginalUrl).hostname}/*`);
    if (overrides.permissionError) throw overrides.permissionError;
    return overrides.permissionResult ?? true;
  });
  const fetchResource = vi.fn(async (url: string) => {
    expect(url).toBe(observedCandidateUrl === candidateUrl ? observedOriginalUrl : observedCandidateUrl);
    const response = new Response(overrides.candidateBytes ?? bytes, {
      status: 200,
      headers: { "content-type": overrides.candidateMimeType ?? "image/png" },
    });
    Object.defineProperty(response, "url", { value: url });
    return response;
  });
  const addActivation = vi.fn(async () => {
    if (overrides.delayAction)
      await new Promise((resolve) => setTimeout(resolve, 20));
    if (overrides.actionError) throw overrides.actionError;
    return overrides.pageResult ?? { ok: true, already: false };
  });
  const preflightOperationStates: Array<string | undefined> = [];
  let verificationRevalidations = 0;
  let verificationChipReads = 0;
  const activeDocId = overrides.selectedDocumentId ?? documentId;
  const executeScript = vi.fn(async (input: unknown) => {
    const injection = input as MockInjection;
    if (injection.func === flowResolveOriginalImageUrlInPage) {
      expect(injection.target).toEqual({ tabId, documentIds: [activeDocId] });
      expect(injection.args?.[0]).toMatchObject({ mediaId, galleryUrl: observedCandidateUrl });
      if (overrides.detailResolveDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, overrides.detailResolveDelayMs));
      }
      return [{ documentId: overrides.detailResolutionDocumentId ?? activeDocId, result: {
        ok: !overrides.detailResolveFailure,
        opened: true,
        url: observedOriginalUrl,
        href: `${canonicalTarget}/edit/268e65f5-7fd4-4918-9e9e-6744371d16a8`,
        ...(overrides.observedCandidates ? { observedCandidates: overrides.observedCandidates } : {}),
        ...(overrides.observedUrls ? { observedUrls: overrides.observedUrls } : {}),
        ...(overrides.detailResolveFailure ? { code: overrides.detailResolveCode ?? "reference_detail_unavailable" } : {}),
      } }];
    }
    if (injection.func === flowRestoreGalleryAfterOriginalResolutionInPage) {
      expect(injection.target).toEqual({ tabId, documentIds: [activeDocId] });
      return [{ documentId: overrides.detailRestoreDocumentId ?? activeDocId, result: { ok: true, href: overrides.detailRestoreHref ?? canonicalTarget } }];
    }
    if (injection.func === flowVideoGalleryCandidateInPage) {
      expect(injection.target).toEqual({ tabId, documentIds: [activeDocId] });
      expect(injection.args).toEqual([mediaId]);
      const candidates = overrides.galleryCandidates ?? [
        { id: mediaId, url: observedCandidateUrl },
      ];
      return [
        {
          documentId:
            overrides.galleryCandidateDocumentId ??
            overrides.injectedDocumentId ??
            activeDocId,
          result: {
            ok: candidates.length === 1,
            href: overrides.galleryCandidateHref ?? canonicalTarget,
            ...(candidates.length === 1
              ? { candidate: candidates[0] }
              : {
                  reason:
                    candidates.length > 1
                      ? "candidate_ambiguous"
                      : "candidate_missing",
                }),
          },
        },
      ];
    }
    if (injection.func === flowVideoAttachmentStructurePreflightInPage) {
      preflightOperationStates.push(
        (
          await repositories.getFlowVideoAttachmentOperation(
            `${batchId}:${itemId}`,
          )
        )?.status,
      );
      return [
        {
          documentId: activeDocId,
          result: {
            ...(overrides.structurePreflight ?? { ok: true }),
            href: canonicalTarget,
          },
        },
      ];
    }
    if (injection.func === flowReferenceCaptureInPage) {
      expect(injection.target).toEqual({ tabId, documentIds: [activeDocId] });
      const captureInput = injection.args?.[0] as
        | { sourceUrl?: string; expectedOrigin?: string }
        | undefined;
      const asbWebpUrl = `https://flow.google.com/asb/pinned-fixture=s1600-rw`;
      const allowedCaptureUrls = [
        observedOriginalUrl,
        observedCandidateUrl,
        asbWebpUrl,
        ...Object.keys(overrides.observedCandidateCaptureBytes ?? {}),
      ];
      expect(allowedCaptureUrls).toContain(captureInput?.sourceUrl);
      expect(captureInput).toMatchObject({
        expectedOrigin: "https://flow.google.com",
      });
      if (captureInput?.sourceUrl === asbWebpUrl) {
        if (overrides.asbWebpFails) {
          return [
            {
              documentId: overrides.asbWebpDocumentId ?? activeDocId,
              result: {
                ok: false,
                code: overrides.asbWebpCode ?? "candidate_capture_failed",
                httpStatus: overrides.asbWebpHttpStatus,
                redirectOriginValid: overrides.asbWebpRedirectOriginValid,
              },
            },
          ];
        }
        const webpData = overrides.asbWebpBytes ?? overrides.captureBytes ?? bytes;
        return [
          {
            documentId: overrides.asbWebpDocumentId ?? activeDocId,
            result: {
              ok: true,
              data: base64(webpData),
              mimeType: overrides.asbWebpMimeType ?? "image/webp",
              width: 1376,
              height: 768,
              byteLength: webpData.byteLength,
              redirectOriginValid: overrides.asbWebpRedirectOriginValid ?? true,
            },
          },
        ];
      }
      if (overrides.captureFails) {
        return [
          {
            documentId: activeDocId,
            result: {
              ok: false,
              code: overrides.captureCode ?? "candidate_capture_failed",
            },
          },
        ];
      }
      let captureData = overrides.captureBytes ?? overrides.candidateBytes ?? bytes;
      if (captureInput?.sourceUrl === observedOriginalUrl && overrides.detailCaptureBytes) {
        captureData = overrides.detailCaptureBytes;
      } else if (captureInput?.sourceUrl && overrides.observedCandidateCaptureBytes?.[captureInput.sourceUrl]) {
        captureData = overrides.observedCandidateCaptureBytes[captureInput.sourceUrl]!;
      }
      return [
        {
          documentId: activeDocId,
          result: {
            ok: true,
            data: base64(captureData),
            mimeType: overrides.candidateMimeType ?? "image/png",
            width: 1,
            height: 1,
            byteLength: captureData.byteLength,
          },
        },
      ];
    }
    if (!injection.args && String(injection.func).includes("flow-base-prompt-box") && String(injection.func).includes("aria-busy")) {
      expect(injection.target).toEqual({ tabId, documentIds: [activeDocId] });
      const sequence = overrides.verificationChipSequence;
      const sequenceChip = sequence?.[
        Math.min(verificationChipReads++, sequence.length - 1)
      ];
      const selectedChip = sequenceChip ?? overrides.verificationChip ?? {
        busy: "false",
        url: `https://flow-content.google/image/${mediaId}?signed=readback`,
      };
      return [
        {
          documentId: overrides.verificationDocumentId ?? documentId,
          result: {
            ok: true,
            href: canonicalTarget,
            count: 1,
            chips: [{
              busy: selectedChip.busy,
              urls: selectedChip.urls ?? (selectedChip.url ? [selectedChip.url] : []),
            }],
          },
        },
      ];
    }
    if (!injection.args) {
      expect(injection.target).toEqual({ tabId, documentIds: [documentId] });
      return [
        {
          documentId: overrides.injectedDocumentId ?? documentId,
          result: {
            href: canonicalTarget,
            candidates: [{ id: mediaId, url: observedCandidateUrl }],
          },
        },
      ];
    }
    expect(injection.target).toEqual({ tabId, documentIds: [documentId] });
    const durable = await repositories.getFlowVideoAttachmentOperation(
      `${batchId}:${itemId}`,
    );
    expect(durable?.status).toBe("action_intent");
    if (overrides.pageResult?.ok !== false) await addActivation();
    return [
      {
        documentId,
        result: overrides.pageResult ?? { ok: true, already: false },
      },
    ];
  });
  const handler = createFlowVideoAttachmentHandler({
    repositories,
    scripting: { executeScript },
    getTab: async (id) => ({ id, url: overrides.tabUrl ?? canonicalTarget }),
    revalidate: async () => {
      verificationRevalidations += 1;
      if (overrides.changeOperationDuringVerification && verificationRevalidations === 2) {
        const current = await repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`);
        if (current) await repositories.putFlowVideoAttachmentOperation({ ...current, reason: "concurrent_update", updatedAt: current.updatedAt + 1 });
      }
      if (overrides.changeDocumentDuringInspection && verificationRevalidations === 2) {
        const target = await repositories.getSelectedTarget("Flow");
        if (target?.verificationBinding) {
          await database.selectedTargets.put({
            ...target,
            verificationBinding: { ...target.verificationBinding, documentId: "document-mutated-during-inspection" },
          });
        }
      }
    },
    hasMediaHostPermission,
    fetchResource,
  });
  const listener = createConnectionMessageListener(extensionId, {
    repositories,
    preferences: new ChromePreferenceRepository({
      get: async () => ({}),
      set: async () => undefined,
    }),
    flowVideoAttachment: handler,
  });
  const sendMessage = (request: unknown) =>
    new Promise<unknown>((resolve) => {
      listener(
        request,
        {
          id: extensionId,
          url: `chrome-extension://${extensionId}/index.html`,
        },
        resolve,
      );
    });
  const client = createFoundationClient({
    sendMessage: (request) => sendMessage(request),
  });
  return {
    database,
    repositories,
    handler,
    listener,
    client,
    executeScript,
    addActivation,
    fetchResource,
    hasMediaHostPermission,
    preflightOperationStates,
    batch,
    item,
    pin,
  };
}

describe("Flow video reference attachment request-to-handler integration (offline browser boundary)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("loads the prepared pin, verifies bytes, binds tab/document, persists intent before one action, and returns structured success", async () => {
    const f = await fixture();
    expect(
      (await f.repositories.getSelectedTarget("Flow"))?.verificationBinding,
    ).toMatchObject({
      extensionProtocolVersion: PROTOCOL_VERSION,
      connectorProtocolVersion: CONNECTOR_PROTOCOL_VERSION,
    });
    const result = await f.client.request("flow.video.attachReference", {
      preparedBatchId: batchId,
      itemId,
    });
    expect(result).toEqual({ status: "attached" });
    expect(f.preflightOperationStates[0]).toBeUndefined();
    expect(f.addActivation).toHaveBeenCalledTimes(1);
    expect(f.executeScript.mock.calls.every(([call]) =>
      JSON.stringify((call as MockInjection).target) === JSON.stringify({ tabId, documentIds: [documentId] }),
    )).toBe(true);
    expect(f.executeScript.mock.calls.some(([call]) => (call as MockInjection).func === flowResolveOriginalImageUrlInPage)).toBe(true);
    expect(f.executeScript.mock.calls.some(([call]) => (call as MockInjection).func === flowRestoreGalleryAfterOriginalResolutionInPage)).toBe(true);
    expect(await f.repositories.getReferenceById(referenceId)).toMatchObject({
      referenceId,
      sha256: f.item.reference.sha256,
    });
    expect(
      (await f.repositories.getPreparedVideoBatchById(batchId))?.items[0]
        ?.rawJsonBody,
    ).toBe(f.item.rawJsonBody);
    expect(
      await f.repositories.getFlowVideoAttachmentOperation(
        `${batchId}:${itemId}`,
      ),
    ).toMatchObject({ status: "attached", referenceId });
  });

  it("records durable proof that an unreadable existing chip failed before picker/Add", async () => {
    const f = await fixture({
      pageResult: { ok: false, reason: "existing_chip_identity_unreadable" },
    });
    await expect(f.client.request("flow.video.attachReference", {
      preparedBatchId: batchId,
      itemId,
    })).resolves.toMatchObject({ status: "uncertain", reason: "existing_chip_identity_unreadable" });
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toMatchObject({
      status: "uncertain",
      reason: "existing_chip_identity_unreadable",
      existingChipPreAddEvidence: {
        reason: "existing_chip_identity_unreadable",
        producer: "existing_composer_chip_check_before_picker",
        addClickAttempted: false,
      },
    });
  });

  it("records bounded existing-chip conflict evidence and returns it without activating Add", async () => {
    const diagnostic = {
      producer: "existing_composer_chip_check_before_picker",
      chipCount: 1,
      visibleChipCount: 1,
      candidateCount: 0,
      chips: [{
        visible: true,
        busy: "false",
        imageCount: 1,
        mediaIds: ["77777777-7777-4777-8777-777777777777"],
        asbTokens: [],
        asbSuffixes: [],
        expectedKeyMatches: 0,
        unexpectedKeyCount: 1,
      }],
    };
    const f = await fixture({
      pageResult: { ok: false, reason: "existing_chip_conflict", diagnostic },
    });
    await expect(f.client.request("flow.video.attachReference", {
      preparedBatchId: batchId,
      itemId,
    })).resolves.toMatchObject({
      status: "uncertain",
      reason: "existing_chip_conflict",
      existingChipDiagnostic: diagnostic,
    });
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toMatchObject({
      status: "uncertain",
      reason: "existing_chip_conflict",
      existingChipPreAddEvidence: {
        reason: "existing_chip_conflict",
        producer: "existing_composer_chip_check_before_picker",
        addClickAttempted: false,
        diagnostic,
      },
    });
  });

  it("drops an out-of-shape existing-chip diagnostic while keeping the conflict fail-closed", async () => {
    const f = await fixture({
      pageResult: {
        ok: false,
        reason: "existing_chip_conflict",
        diagnostic: { producer: "existing_composer_chip_check_before_picker", chipCount: -1 },
      },
    });
    await expect(f.client.request("flow.video.attachReference", {
      preparedBatchId: batchId,
      itemId,
    })).resolves.toMatchObject({ status: "uncertain", reason: "existing_chip_conflict" });
    expect(f.addActivation).not.toHaveBeenCalled();
    const operation = await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`);
    expect(operation?.existingChipPreAddEvidence).toMatchObject({
      reason: "existing_chip_conflict",
      addClickAttempted: false,
    });
    expect(operation?.existingChipPreAddEvidence?.diagnostic).toBeUndefined();
  });

  it("accepts a pinned reference from an older document in the same tab/project after a Flow reload", async () => {
    const f = await fixture({ pinnedDocumentId: "flow-document-before-reload" });
    expect(f.pin.documentId).toBe("flow-document-before-reload");
    await expect(
      f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toEqual({ status: "attached" });
    expect(f.preflightOperationStates[0]).toBeUndefined();
    expect(f.addActivation).toHaveBeenCalledTimes(1);
    expect(
      await f.repositories.getFlowVideoAttachmentOperation(
        `${batchId}:${itemId}`,
      ),
    ).toMatchObject({ status: "attached", referenceId });
  });

  it("still rejects a pinned reference from a different tab or project", async () => {
    for (const options of [
      { pinnedProjectId: "other-project" },
      { pinnedTabId: tabId + 1 },
      { pinnedCanonicalTarget: `${canonicalTarget}/other` },
    ]) {
      const f = await fixture(options);
      await expect(
        f.client.request("flow.video.attachReference", {
          preparedBatchId: batchId,
          itemId,
        }),
      ).resolves.toMatchObject({
        status: "blocked",
        reason: "target_changed",
      });
      expect(f.addActivation).not.toHaveBeenCalled();
      expect(
        await f.repositories.getFlowVideoAttachmentOperation(
          `${batchId}:${itemId}`,
        ),
      ).toBeUndefined();
    }
  });

  it("rejects malformed requests in the production schema and refuses missing IDs or Vids destination before injection", async () => {
    const f = await fixture();
    expect(
      AppRequestSchema.safeParse({
        protocolVersion: PROTOCOL_VERSION,
        buildId: BUILD_ID,
        requestId: "x",
        type: "flow.video.attachReference",
        payload: {
          preparedBatchId: batchId,
          itemId,
          providerAssetId: "caller-controlled",
        },
      }).success,
    ).toBe(false);
    const malformed = await new Promise<unknown>((resolve) =>
      f.listener(
        {
          protocolVersion: PROTOCOL_VERSION,
          buildId: BUILD_ID,
          requestId: "malformed",
          type: "flow.video.attachReference",
          payload: { preparedBatchId: batchId, itemId, url: candidateUrl },
        },
        {
          id: extensionId,
          url: `chrome-extension://${extensionId}/index.html`,
        },
        resolve,
      ),
    );
    expect(malformed).toMatchObject({ ok: false });
    await expect(
      f.client.request("flow.video.attachReference", {
        preparedBatchId: "absent",
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      reason: "prepared_flow_item_required",
    });
    await expect(
      f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId: "missing",
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      reason: "prepared_item_missing",
    });
    const vids = await fixture({ destination: "Vids" });
    await expect(
      vids.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({ status: "blocked" });
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(vids.addActivation).not.toHaveBeenCalled();
    expect(f.executeScript).not.toHaveBeenCalled();
  });

  it("inspects the blocked candidate bytes read-only without changing the queue or attachment operation", async () => {
    const f = await fixture({ candidateSourceUrl: candidateUrl, candidateBytes: new Uint8Array([9, 8, 7]) });
    const queueId = `flow-video:${batchId}`;
    const queue = {
      queueId, preparedBatchId: batchId, state: "paused" as const, pauseReason: "candidate_bytes_mismatch",
      items: [{ itemId, order: 0, shotId: "1", referenceId, promptHash: f.item.contentHash, state: "failed" as const, reason: "candidate_bytes_mismatch" }],
      lastDispatchAt: null, nextActionAt: null, revision: 4, createdAt: 1, updatedAt: 2,
    };
    await f.repositories.createFlowVideoQueue(queue);
    const operation = {
      id: `${batchId}:${itemId}`, preparedBatchId: batchId, itemId, referenceId,
      status: "blocked" as const, reason: "candidate_bytes_mismatch", updatedAt: 5,
    };
    await f.repositories.putFlowVideoAttachmentOperation(operation);
    const result = await f.client.request("flow.video.inspectReferenceBytes", { preparedBatchId: batchId, itemId });
    expect(result).toMatchObject({
      status: "inspected", matches: false,
      diagnostic: {
        stage: "read_only_reference_inspection",
        acquisitionRoute: "verified_detail_original_extension_fetch",
        preparedSha256: f.item.reference.sha256,
        metadataSha256: f.pin.sha256,
        savedBytesSha256: f.pin.sha256,
        candidateBytesSha256: await sha256Bytes(new Uint8Array([9, 8, 7])),
        candidateMediaId: mediaId, mimeType: "image/png",
        preparedByteSize: 4, savedByteSize: 4, candidateByteSize: 3,
      },
    });
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(await f.repositories.getFlowVideoQueue(queueId)).toEqual(queue);
    expect(await f.repositories.getFlowVideoAttachmentOperation(operation.id)).toEqual(operation);
  });

  it("inspects a pinned reference saved before a Flow reload without treating it as a target change", async () => {
    const f = await fixture({
      candidateSourceUrl: candidateUrl,
      candidateBytes: new Uint8Array([9, 8, 7]),
      pinnedDocumentId: "older-flow-document",
    });
    const queueId = `flow-video:${batchId}`;
    await f.repositories.createFlowVideoQueue({
      queueId, preparedBatchId: batchId, state: "paused" as const, pauseReason: "candidate_bytes_mismatch",
      items: [{ itemId, order: 0, shotId: "1", referenceId, promptHash: f.item.contentHash, state: "failed" as const, reason: "candidate_bytes_mismatch" }],
      lastDispatchAt: null, nextActionAt: null, revision: 4, createdAt: 1, updatedAt: 2,
    });
    await f.repositories.putFlowVideoAttachmentOperation({
      id: `${batchId}:${itemId}`, preparedBatchId: batchId, itemId, referenceId,
      status: "blocked" as const, reason: "candidate_bytes_mismatch", updatedAt: 5,
    });
    await expect(
      f.client.request("flow.video.inspectReferenceBytes", { preparedBatchId: batchId, itemId }),
    ).resolves.toMatchObject({ status: "inspected", matches: false });
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("blocks changed/unverified target, document mismatch, corrupt saved bytes, and candidate hash mismatch without page action", async () => {
    for (const options of [
      { selectedDocumentId: "different-document" },
      { selectedVerified: false },
      { injectedDocumentId: "different-document" },
      { candidateBytes: new Uint8Array([9]) },
      { extensionProtocolVersion: 3 },
      { connectorProtocolVersion: 4 },
    ]) {
      const f = await fixture(options);
      const result = await f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      });
      expect(result).toMatchObject({ status: "blocked" });
      expect(f.addActivation).not.toHaveBeenCalled();
    }
    const corrupt = await fixture();
    await corrupt.database.pinnedReferenceMedia.put({
      ...corrupt.pin,
      bytes: new Blob([new Uint8Array([0, 0, 0, 0])]),
    });
    await expect(
      corrupt.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      reason: "reference_bytes_corrupt",
    });
    expect(corrupt.executeScript).not.toHaveBeenCalled();
    const missingPin = await fixture();
    await missingPin.database.pinnedReferenceMedia.bulkDelete([referenceId]);
    await expect(
      missingPin.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      reason: "pinned_reference_mismatch",
    });
    expect(missingPin.executeScript).not.toHaveBeenCalled();
  });

  it("requires the existing manual-settings confirmation before provider activation", async () => {
    for (const overrides of [
      { omitManualSettings: true },
      { mismatchManualSettingsTarget: true },
    ]) {
      const f = await fixture(overrides);
      await expect(
        f.client.request("flow.video.attachReference", {
          preparedBatchId: batchId,
          itemId,
        }),
      ).resolves.toMatchObject({ status: "blocked" });
      expect(f.executeScript).not.toHaveBeenCalled();
      expect(f.addActivation).not.toHaveBeenCalled();
    }
  });

  it("verifies one ready matching chip in the bound document and atomically updates the same uncertain operation without activation", async () => {
    const f = await fixture();
    const original = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "attachment_unverified",
      updatedAt: 90,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(f.client.request("flow.video.verifyAttachedReference", { preparedBatchId: batchId, itemId })).resolves.toMatchObject({
      status: "attached",
      reason: "attachment_unverified",
      operation: {
        id: original.id,
        status: "attached",
        reason: "attachment_unverified",
        verifiedAttachment: { documentId, mediaId },
      },
    });
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(f.executeScript).toHaveBeenCalledTimes(1);
    expect((await f.repositories.getFlowVideoAttachmentOperation(original.id))?.id).toBe(original.id);
  });

  it("verifies an attached chip in the current document when the pin predates a Flow reload", async () => {
    const f = await fixture({ pinnedDocumentId: "flow-document-before-reload" });
    const original = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "attachment_unverified",
      updatedAt: 90,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(f.client.request("flow.video.verifyAttachedReference", { preparedBatchId: batchId, itemId })).resolves.toMatchObject({
      status: "attached",
      operation: { status: "attached", verifiedAttachment: { documentId, mediaId } },
    });
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("rejects a verification result from a different document without changing the operation", async () => {
    const f = await fixture({ verificationDocumentId: "other-document" });
    const original = {
      id: `${batchId}:${itemId}`, preparedBatchId: batchId, itemId, referenceId,
      status: "uncertain" as const, reason: "attachment_unverified", updatedAt: 91,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(f.client.request("flow.video.verifyAttachedReference", { preparedBatchId: batchId, itemId })).resolves.toMatchObject({
      status: "uncertain", reason: "verification_document_mismatch",
    });
    expect(await f.repositories.getFlowVideoAttachmentOperation(original.id)).toEqual(original);
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("rejects a changed operation snapshot after successful chip inspection", async () => {
    const f = await fixture({ changeOperationDuringVerification: true });
    const original = {
      id: `${batchId}:${itemId}`, preparedBatchId: batchId, itemId, referenceId,
      status: "uncertain" as const, reason: "attachment_unverified", updatedAt: 92,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(f.client.request("flow.video.verifyAttachedReference", { preparedBatchId: batchId, itemId })).resolves.toMatchObject({
      status: "uncertain", reason: "operation_changed",
    });
    expect(await f.repositories.getFlowVideoAttachmentOperation(original.id)).toMatchObject({
      status: "uncertain", reason: "concurrent_update", updatedAt: 93,
    });
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("requires exactly one ready chip matching the pinned media identity", async () => {
    const f = await fixture({ verificationChip: { busy: "true", urls: [`https://flow-content.google/image/${mediaId}`] } });
    const original = {
      id: `${batchId}:${itemId}`, preparedBatchId: batchId, itemId, referenceId,
      status: "uncertain" as const, reason: "attachment_unverified", updatedAt: 93,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(f.client.request("flow.video.verifyAttachedReference", { preparedBatchId: batchId, itemId })).resolves.toMatchObject({
      status: "uncertain", reason: "verification_chip_not_exact_ready",
    });
    expect(await f.repositories.getFlowVideoAttachmentOperation(original.id)).toEqual(original);
    expect(f.addActivation).not.toHaveBeenCalled();
  }, 10_000);

  it("verifies the exact chip identity when the first chip image is not the Flow thumbnail", async () => {
    const f = await fixture({
      verificationChip: {
        busy: "false",
        urls: [
          "https://www.gstatic.com/flow/ingredient-badge.png",
          `https://flow-content.google/image/${mediaId}?signed=settled`,
        ],
      },
    });
    const original = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "verification_chip_not_exact_ready",
      updatedAt: 93,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(
      f.client.request("flow.video.verifyAttachedReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "attached",
      operation: {
        status: "attached",
        verifiedAttachment: { mediaId },
      },
    });
    const stored = await f.repositories.getFlowVideoAttachmentOperation(original.id);
    expect(stored?.verifiedAttachment?.mediaId).toBe(mediaId);
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("does not verify a chip whose images resolve to different Flow media identities", async () => {
    const differentMediaId = "99999999-9999-4999-8999-999999999999";
    const f = await fixture({
      verificationChip: {
        busy: "false",
        urls: [
          `https://flow-content.google/image/${mediaId}?signed=one`,
          `https://flow-content.google/image/${differentMediaId}?signed=two`,
        ],
      },
    });
    const original = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "attachment_unverified",
      updatedAt: 93,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(
      f.client.request("flow.video.verifyAttachedReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "uncertain",
      reason: "verification_chip_not_exact_ready",
    });
    expect(await f.repositories.getFlowVideoAttachmentOperation(original.id)).toEqual(original);
    expect(f.addActivation).not.toHaveBeenCalled();
  }, 10_000);

  it("waits for a settling chip identity during read-only verification without activating Add", async () => {
    const f = await fixture({
      verificationChipSequence: [
        {
          busy: "false",
          url: "https://flow-content.google/image/not-yet-readable",
        },
        {
          busy: "false",
          url: `https://flow-content.google/image/${mediaId}?signed=settled`,
        },
      ],
    });
    const original = {
      id: `${batchId}:${itemId}`, preparedBatchId: batchId, itemId, referenceId,
      status: "uncertain" as const, reason: "chip_identity_unreadable_after_add", updatedAt: 93,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(f.client.request("flow.video.verifyAttachedReference", { preparedBatchId: batchId, itemId })).resolves.toMatchObject({
      status: "attached",
      operation: {
        status: "attached",
        verifiedAttachment: { documentId, mediaId },
      },
    });
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(
      f.executeScript.mock.calls.filter(([call]) =>
        String((call as MockInjection).func).includes("aria-busy"),
      ),
    ).toHaveLength(2);
  });

  it("read-only verifies the exact existing chip after a proven pre-Add identity failure", async () => {
    const f = await fixture();
    const original = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "existing_chip_identity_unreadable",
      updatedAt: 100,
      existingChipPreAddEvidence: {
        reason: "existing_chip_identity_unreadable" as const,
        updatedAt: 100,
        producer: "existing_composer_chip_check_before_picker" as const,
        addClickAttempted: false as const,
      },
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(f.client.request("flow.video.verifyAttachedReference", {
      preparedBatchId: batchId,
      itemId,
    })).resolves.toMatchObject({
      status: "attached",
      operation: {
        status: "attached",
        verifiedAttachment: { documentId, mediaId },
        existingChipPreAddEvidence: { addClickAttempted: false },
      },
    });
    expect(f.addActivation).not.toHaveBeenCalled();
  });


  it("blocks a missing attachment control before durable intent and activation", async () => {
    const f = await fixture({
      structurePreflight: {
        ok: false,
        reason: "attachment_control_unavailable",
      },
    });
    await expect(
      f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      stage: "attachment_structure_preflight",
      reason: "attachment_control_unavailable",
    });
    expect(
      f.executeScript.mock.calls.some(
        ([input]) =>
          (input as MockInjection).func ===
          flowVideoAttachmentStructurePreflightInPage,
      ),
    ).toBe(true);
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(
      await f.repositories.getFlowVideoAttachmentOperation(
        `${batchId}:${itemId}`,
      ),
    ).toBeUndefined();
  });

  it("blocks a virtualized gallery tile that is missing or ambiguous before durable intent and activation", async () => {
    for (const options of [
      { galleryCandidates: [], expected: "candidate_missing" },
      {
        galleryCandidates: [
          { id: mediaId, url: candidateUrl },
          { id: mediaId, url: `${candidateUrl}-duplicate` },
        ],
        expected: "candidate_ambiguous",
      },
    ]) {
      const f = await fixture(options);
      await expect(
        f.client.request("flow.video.attachReference", {
          preparedBatchId: batchId,
          itemId,
        }),
      ).resolves.toMatchObject({
        status: "blocked",
        reason: options.expected,
      });
      expect(f.addActivation).not.toHaveBeenCalled();
      expect(
        await f.repositories.getFlowVideoAttachmentOperation(
          `${batchId}:${itemId}`,
        ),
      ).toBeUndefined();
    }
  });

  it("reconciles only the inspected pre-click record atomically and preserves unrelated uncertainty without activation", async () => {
    const f = await fixture();
    const exact = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "composer_unsupported",
      updatedAt: priorOperationUpdatedAt,
    };
    const unrelated = {
      id: "another-prepared-batch:another-item",
      preparedBatchId: "another-prepared-batch",
      itemId: "another-item",
      referenceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status: "uncertain" as const,
      reason: "attachment_uncertain",
      updatedAt: 12,
    };
    await f.repositories.putFlowVideoAttachmentOperation(exact);
    await f.repositories.putFlowVideoAttachmentOperation(unrelated);

    const result = await f.client.request(
      "flow.video.reconcilePreClickFailure",
      {
        preparedBatchId: batchId,
        itemId,
        expectedStatus: "uncertain",
        expectedReason: "composer_unsupported",
        expectedReferenceId: referenceId,
        expectedUpdatedAt: priorOperationUpdatedAt,
      },
    );
    expect(result).toMatchObject({
      status: "reconciled",
      reason: "pre_activation_failure_reconciled",
      operation: {
        id: exact.id,
        status: "blocked",
        reason: "pre_activation_failure_reconciled",
        preActivationEvidence: {
          priorStatus: "uncertain",
          priorReason: "composer_unsupported",
          priorUpdatedAt: priorOperationUpdatedAt,
          producer: "historical_composer_unsupported_before_picker_click",
          pickerClickAttempted: false,
        },
      },
    });
    const reconciled = await f.repositories.getFlowVideoAttachmentOperation(
      exact.id,
    );
    expect(reconciled?.id).toBe(exact.id);
    expect(reconciled?.preActivationEvidence?.reconciledAt).toBe(
      reconciled?.updatedAt,
    );
    expect(
      await f.repositories.getFlowVideoAttachmentOperation(unrelated.id),
    ).toEqual(unrelated);
    expect(f.executeScript).not.toHaveBeenCalled();
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("rejects a changed exact operation snapshot without overwriting it", async () => {
    const f = await fixture();
    const changed = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "attachment_uncertain",
      updatedAt: priorOperationUpdatedAt + 1,
    };
    await f.repositories.putFlowVideoAttachmentOperation(changed);
    await expect(
      f.client.request("flow.video.reconcilePreClickFailure", {
        preparedBatchId: batchId,
        itemId,
        expectedStatus: "uncertain",
        expectedReason: "composer_unsupported",
        expectedReferenceId: referenceId,
        expectedUpdatedAt: priorOperationUpdatedAt,
      }),
    ).resolves.toMatchObject({
      status: "uncertain",
      reason: "operation_changed",
    });
    expect(
      await f.repositories.getFlowVideoAttachmentOperation(changed.id),
    ).toEqual(changed);
    expect(f.executeScript).not.toHaveBeenCalled();
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("uses scoped worker acquisition for flow-content gallery bytes and verifies the hash before claiming intent", async () => {
    const crossOriginUrl = `https://flow-content.google/image/${mediaId}?signed=short-lived`;
    const good = await fixture({ candidateSourceUrl: crossOriginUrl });
    await expect(
      good.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toEqual({ status: "attached" });
    expect(good.fetchResource).toHaveBeenCalledTimes(1);
    expect(good.fetchResource.mock.calls[0]?.[0]).toBe(crossOriginUrl);
    expect(good.hasMediaHostPermission).toHaveBeenCalledWith(
      "https://flow-content.google/*",
    );
    expect(
      good.executeScript.mock.calls.some(
        ([call]) => (call as MockInjection).func === flowReferenceCaptureInPage,
      ),
    ).toBe(false);
    expect(good.addActivation).toHaveBeenCalledTimes(1);

    const missing = await fixture({
      candidateSourceUrl: crossOriginUrl,
      permissionResult: false,
    });
    await expect(
      missing.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      stage: "reference_byte_acquisition",
      reason: "reference_media_permission_needed",
    });
    expect(missing.addActivation).not.toHaveBeenCalled();
    expect(
      await missing.repositories.getFlowVideoAttachmentOperation(
        `${batchId}:${itemId}`,
      ),
    ).toBeUndefined();

    const inspectionRejected = await fixture({
      candidateSourceUrl: crossOriginUrl,
      permissionError: new Error("inspection rejected"),
    });
    await expect(
      inspectionRejected.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      stage: "reference_byte_acquisition",
      reason: "reference_permission_inspection_failed",
    });
    expect(inspectionRejected.addActivation).not.toHaveBeenCalled();

    const mismatch = await fixture({
      candidateSourceUrl: candidateUrl,
      candidateBytes: new Uint8Array([9, 8, 7]),
    });
    const mismatchResult = await mismatch.client.request(
      "flow.video.attachReference",
      {
        preparedBatchId: batchId,
        itemId,
      },
    );
    expect(mismatchResult).toMatchObject({
      status: "blocked",
      stage: "candidate_byte_verification",
      reason: "candidate_bytes_mismatch",
      diagnostic: {
        stage: "candidate_byte_verification",
        acquisitionRoute: "verified_detail_original_extension_fetch",
        preparedSha256: mismatch.item.reference.sha256,
        metadataSha256: mismatch.pin.sha256,
        savedBytesSha256: mismatch.pin.sha256,
        candidateBytesSha256: await sha256Bytes(new Uint8Array([9, 8, 7])),
        candidateMediaId: mediaId,
        mimeType: "image/png",
        preparedByteSize: 4,
        savedByteSize: 4,
        candidateByteSize: 3,
      },
    });
    expect(mismatch.addActivation).not.toHaveBeenCalled();
    expect(
      await mismatch.repositories.getFlowVideoAttachmentOperation(
        `${batchId}:${itemId}`,
      ),
    ).toBeUndefined();
  });

  it("resolves the observed detail original for an /asb WebP and verifies unchanged original JPEG bytes before intent", async () => {
    const originalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);
    const originalUrl = `https://flow-content.google/image/${mediaId}?signed=observed-fresh`;
    const f = await fixture({ candidateBytes: originalJpeg, savedReferenceBytes: originalJpeg, candidateMimeType: "image/jpeg", originalSourceUrl: originalUrl });
    const result = await f.client.request("flow.video.attachReference", { preparedBatchId: batchId, itemId });
    expect(result).toEqual({ status: "attached" });
    expect(f.fetchResource).toHaveBeenCalledWith(originalUrl, expect.anything());
    const calls = f.executeScript.mock.calls.map(([call]) => (call as MockInjection).func);
    const pickerAction = f.executeScript.mock.calls.find(([call]) => (call as MockInjection).func === flowVideoAttachmentActionInPage)?.[0] as MockInjection | undefined;
    expect(pickerAction?.args).toEqual([mediaId, candidateUrl]);
    expect(pickerAction?.args?.[1]).not.toBe(originalUrl);
    expect(calls.indexOf(flowResolveOriginalImageUrlInPage)).toBeLessThan(calls.indexOf(flowRestoreGalleryAfterOriginalResolutionInPage));
    const galleryChecks = calls.flatMap((func, index) => func === flowVideoGalleryCandidateInPage ? [index] : []);
    expect(galleryChecks.length).toBeGreaterThanOrEqual(2);
    expect(galleryChecks[0]).toBeLessThan(calls.indexOf(flowResolveOriginalImageUrlInPage));
    expect(galleryChecks[1]).toBeGreaterThan(calls.indexOf(flowRestoreGalleryAfterOriginalResolutionInPage));
    expect(f.addActivation).toHaveBeenCalledTimes(1);
  });

  it("accepts the previously supported verified lh3 original URL through the production attachment path", async () => {
    const originalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);
    const originalUrl = "https://lh3.googleusercontent.com/image/verified-original?token=fresh";
    const f = await fixture({
      candidateBytes: originalJpeg,
      savedReferenceBytes: originalJpeg,
      candidateMimeType: "image/jpeg",
      originalSourceUrl: originalUrl,
    });

    const result = await f.client.request("flow.video.attachReference", {
      preparedBatchId: batchId,
      itemId,
    });

    expect(result).toEqual({ status: "attached" });
    expect(f.fetchResource).toHaveBeenCalledWith(originalUrl, expect.anything());
    expect(f.hasMediaHostPermission).toHaveBeenCalledWith(
      "https://lh3.googleusercontent.com/*",
    );
    expect(f.addActivation).toHaveBeenCalledTimes(1);
  });

  it("blocks a wrong observed original UUID and restores the detail view without claiming intent", async () => {
    const wrongUrl = "https://flow-content.google/image/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?signed=fresh";
    const f = await fixture({ originalSourceUrl: wrongUrl });
    await expect(f.client.request("flow.video.attachReference", { preparedBatchId: batchId, itemId })).resolves.toMatchObject({ status: "blocked", stage: "reference_byte_acquisition", reason: "reference_media_id_mismatch" });
    expect(f.executeScript.mock.calls.some(([call]) => (call as MockInjection).func === flowRestoreGalleryAfterOriginalResolutionInPage)).toBe(true);
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toBeUndefined();
  });

  it("never fetches a loaded /asb detail preview as the original reference resource", async () => {
    const previewUrl = "https://flow.google.com/asb/detail-preview.webp";
    const f = await fixture({ originalSourceUrl: previewUrl });
    await expect(f.client.request("flow.video.attachReference", { preparedBatchId: batchId, itemId }))
      .resolves.toMatchObject({ status: "blocked", stage: "reference_byte_acquisition", reason: "reference_asb_token_missing" });
    expect(f.fetchResource).not.toHaveBeenCalled();
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toBeUndefined();
  });

  it("blocks a detail document change and an original byte SHA mismatch before action intent", async () => {
    const changed = await fixture({ detailResolutionDocumentId: "changed-document" });
    await expect(changed.client.request("flow.video.attachReference", { preparedBatchId: batchId, itemId })).resolves.toMatchObject({ status: "blocked" });
    expect(changed.addActivation).not.toHaveBeenCalled();
    expect(await changed.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toBeUndefined();

    const mismatch = await fixture({ candidateBytes: new Uint8Array([1, 2, 3, 5]) });
    await expect(mismatch.client.request("flow.video.attachReference", { preparedBatchId: batchId, itemId })).resolves.toMatchObject({ status: "blocked", reason: "candidate_bytes_mismatch" });
    expect(mismatch.addActivation).not.toHaveBeenCalled();
    expect(await mismatch.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toBeUndefined();
  });

  it("accepts the pinned gallery representation when the detail original is the same image re-encoded", async () => {
    const f = await fixture({
      candidateBytes: new Uint8Array([9, 8, 7]),
      captureBytes: bytes,
    });
    await expect(
      f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toEqual({ status: "attached" });
    expect(f.addActivation).toHaveBeenCalledTimes(1);
    const captures = f.executeScript.mock.calls
      .map(([call]) => call as MockInjection)
      .filter((call) => call.func === flowReferenceCaptureInPage);
    expect(captures).toHaveLength(1);
    expect(captures[0]?.args?.[0]).toMatchObject({ sourceUrl: candidateUrl });
    expect(f.fetchResource).toHaveBeenCalledTimes(1);
  });

  it("inspects the pinned gallery representation when the detail original is the same image re-encoded", async () => {
    const f = await fixture({
      candidateBytes: new Uint8Array([9, 8, 7]),
      captureBytes: bytes,
    });
    const queueId = `flow-video:${batchId}`;
    await f.repositories.createFlowVideoQueue({
      queueId, preparedBatchId: batchId, state: "paused" as const, pauseReason: "candidate_bytes_mismatch",
      items: [{ itemId, order: 0, shotId: "1", referenceId, promptHash: f.item.contentHash, state: "failed" as const, reason: "candidate_bytes_mismatch" }],
      lastDispatchAt: null, nextActionAt: null, revision: 4, createdAt: 1, updatedAt: 2,
    });
    await f.repositories.putFlowVideoAttachmentOperation({
      id: `${batchId}:${itemId}`, preparedBatchId: batchId, itemId, referenceId,
      status: "blocked" as const, reason: "candidate_bytes_mismatch", updatedAt: 5,
    });
    await expect(
      f.client.request("flow.video.inspectReferenceBytes", { preparedBatchId: batchId, itemId }),
    ).resolves.toMatchObject({
      status: "inspected",
      matches: true,
      diagnostic: { acquisitionRoute: "verified_document_same_origin" },
    });
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("reports the exact read-only binding gate instead of one umbrella target_changed code", async () => {
    const seedQueue = async (f: Awaited<ReturnType<typeof fixture>>) => {
      await f.repositories.createFlowVideoQueue({
        queueId: `flow-video:${batchId}`, preparedBatchId: batchId, state: "paused" as const, pauseReason: "candidate_bytes_mismatch",
        items: [{ itemId, order: 0, shotId: "1", referenceId, promptHash: f.item.contentHash, state: "failed" as const, reason: "candidate_bytes_mismatch" }],
        lastDispatchAt: null, nextActionAt: null, revision: 4, createdAt: 1, updatedAt: 2,
      });
    };
    const reloadedDocument = await fixture({ selectedDocumentId: "different-document" });
    await seedQueue(reloadedDocument);
    await expect(
      reloadedDocument.client.request("flow.video.inspectReferenceBytes", { preparedBatchId: batchId, itemId }),
    ).resolves.toMatchObject({ status: "inspected", matches: true });

    const documentChangedDuringInspection = await fixture({ changeDocumentDuringInspection: true });
    await seedQueue(documentChangedDuringInspection);
    await expect(
      documentChangedDuringInspection.client.request("flow.video.inspectReferenceBytes", { preparedBatchId: batchId, itemId }),
    ).resolves.toMatchObject({ status: "blocked", reason: "inspection_document_changed" });

    const buildChanged = await fixture({ extensionProtocolVersion: 3 });
    await seedQueue(buildChanged);
    await expect(
      buildChanged.client.request("flow.video.inspectReferenceBytes", { preparedBatchId: batchId, itemId }),
    ).resolves.toMatchObject({ status: "blocked", reason: "inspection_extension_build_changed" });
    expect(buildChanged.addActivation).not.toHaveBeenCalled();
  });

  it("/asb gallery + /asb detail with same token captures same-origin bytes, records observedAsbToken, and attaches with Add clicked once without extension fetch", async () => {
    const token = "token_asb_integration_success";
    const galleryUrl = `https://flow.google.com/asb/${token}=s320`;
    const detailUrl = `https://flow.google.com/asb/${token}=s0`;
    const chipUrl = `https://flow.google.com/asb/${token}=s1600-rw`;
    const f = await fixture({
      candidateSourceUrl: galleryUrl,
      originalSourceUrl: detailUrl,
      verificationChip: { busy: "false", urls: [chipUrl] },
    });
    const result = await f.client.request("flow.video.attachReference", {
      preparedBatchId: batchId,
      itemId,
    });
    expect(result).toEqual({ status: "attached" });
    expect(f.addActivation).toHaveBeenCalledTimes(1);
    expect(f.fetchResource).not.toHaveBeenCalled();
    const stored = await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`);
    expect(stored?.status).toBe("attached");
    expect(stored?.observedAsbToken).toBe(token);
    expect(stored?.verifiedAttachment?.asbToken).toBe(token);
    expect(stored?.verifiedAttachment?.mediaId).toBe(mediaId);
  });

  it("blocks before operation and never activates Add when /asb detail has a different token", async () => {
    const galleryToken = "token_gallery_token";
    const detailToken = "token_different_detail_token";
    const f = await fixture({
      candidateSourceUrl: `https://flow.google.com/asb/${galleryToken}=s320`,
      originalSourceUrl: `https://flow.google.com/asb/${detailToken}=s0`,
    });
    await expect(
      f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      stage: "reference_byte_acquisition",
      reason: "reference_asb_token_mismatch",
    });
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(f.fetchResource).not.toHaveBeenCalled();
    expect(await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toBeUndefined();
  });

  it("blocks before operation and never activates Add when /asb detail capture fails", async () => {
    const token = "token_capture_fail";
    const f = await fixture({
      candidateSourceUrl: `https://flow.google.com/asb/${token}=s320`,
      originalSourceUrl: `https://flow.google.com/asb/${token}=s0`,
      captureFails: true,
      captureCode: "candidate_capture_failed",
    });
    await expect(
      f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      stage: "reference_byte_acquisition",
      reason: "candidate_capture_failed",
    });
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(f.fetchResource).not.toHaveBeenCalled();
    expect(await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toBeUndefined();
  });

  it("blocks before Add when same-origin captured bytes differ from pinned SHA-256", async () => {
    const token = "token_asb_bytes_diff";
    const f = await fixture({
      candidateSourceUrl: `https://flow.google.com/asb/${token}=s320`,
      originalSourceUrl: `https://flow.google.com/asb/${token}=s0`,
      candidateBytes: new Uint8Array([9, 9, 9, 9]),
    });
    await expect(
      f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "blocked",
      stage: "candidate_byte_verification",
      reason: "candidate_bytes_mismatch",
    });
    expect(f.addActivation).not.toHaveBeenCalled();
    expect(f.fetchResource).not.toHaveBeenCalled();
    expect(await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toBeUndefined();
  });

  it("verifyAttachedReference accepts /asb chip with the stored token without Add", async () => {
    const token = "token_verify_match";
    const f = await fixture({
      verificationChip: {
        busy: "false",
        urls: [`https://flow.google.com/asb/${token}=s1600-rw`],
      },
    });
    const original = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "verification_chip_not_exact_ready",
      observedAsbToken: token,
      updatedAt: 100,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(
      f.client.request("flow.video.verifyAttachedReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "attached",
      operation: {
        status: "attached",
        observedAsbToken: token,
        verifiedAttachment: {
          mediaId,
          asbToken: token,
        },
      },
    });
    const stored = await f.repositories.getFlowVideoAttachmentOperation(original.id);
    expect(stored?.verifiedAttachment?.asbToken).toBe(token);
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("verifyAttachedReference rejects /asb chip with different token without Add", async () => {
    const token = "token_verify_stored";
    const differentToken = "token_verify_different";
    const f = await fixture({
      verificationChip: {
        busy: "false",
        urls: [`https://flow.google.com/asb/${differentToken}=s1600-rw`],
      },
    });
    const original = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "attachment_unverified",
      observedAsbToken: token,
      updatedAt: 100,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(
      f.client.request("flow.video.verifyAttachedReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "uncertain",
      reason: "verification_chip_not_exact_ready",
    });
    expect(await f.repositories.getFlowVideoAttachmentOperation(original.id)).toEqual(original);
    expect(f.addActivation).not.toHaveBeenCalled();
  }, 10_000);

  it("verifyAttachedReference fails closed when legacy operation has no observedAsbToken and chip is /asb", async () => {
    const token = "token_legacy_test";
    const f = await fixture({
      verificationChip: {
        busy: "false",
        urls: [`https://flow.google.com/asb/${token}=s1600-rw`],
      },
    });
    const legacy = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "attachment_unverified",
      updatedAt: 100,
    };
    await f.repositories.putFlowVideoAttachmentOperation(legacy);
    await expect(
      f.client.request("flow.video.verifyAttachedReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "uncertain",
      reason: "verification_chip_not_exact_ready",
    });
    expect(await f.repositories.getFlowVideoAttachmentOperation(legacy.id)).toEqual(legacy);
    expect(f.addActivation).not.toHaveBeenCalled();
  }, 10_000);

  it("verifies chip with badge image plus matching /asb image without Add", async () => {
    const token = "token_badge_asb_match";
    const f = await fixture({
      verificationChip: {
        busy: "false",
        urls: [
          "https://www.gstatic.com/flow/ingredient-badge.png",
          `https://flow.google.com/asb/${token}=s1600-rw`,
        ],
      },
    });
    const original = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "verification_chip_not_exact_ready",
      observedAsbToken: token,
      updatedAt: 100,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(
      f.client.request("flow.video.verifyAttachedReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "attached",
      operation: {
        status: "attached",
        observedAsbToken: token,
        verifiedAttachment: { mediaId, asbToken: token },
      },
    });
    const stored = await f.repositories.getFlowVideoAttachmentOperation(original.id);
    expect(stored?.verifiedAttachment?.asbToken).toBe(token);
    expect(f.addActivation).not.toHaveBeenCalled();
  });

  it("does not verify chip with matching /asb image plus a different recognized identity", async () => {
    const token = "token_matching_asb_identity";
    const differentMediaId = "88888888-8888-4888-8888-888888888888";
    const f = await fixture({
      verificationChip: {
        busy: "false",
        urls: [
          `https://flow.google.com/asb/${token}=s1600-rw`,
          `https://flow-content.google/image/${differentMediaId}?signed=extra`,
        ],
      },
    });
    const original = {
      id: `${batchId}:${itemId}`,
      preparedBatchId: batchId,
      itemId,
      referenceId,
      status: "uncertain" as const,
      reason: "attachment_unverified",
      observedAsbToken: token,
      updatedAt: 100,
    };
    await f.repositories.putFlowVideoAttachmentOperation(original);
    await expect(
      f.client.request("flow.video.verifyAttachedReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({
      status: "uncertain",
      reason: "verification_chip_not_exact_ready",
    });
    expect(await f.repositories.getFlowVideoAttachmentOperation(original.id)).toEqual(original);
    expect(f.addActivation).not.toHaveBeenCalled();
  }, 10_000);

  it("does not replay on concurrent requests, lost reply, or worker recreation after an injection error", async () => {
    const concurrent = await fixture({ delayAction: true });
    const results = await Promise.all(
      [1, 2].map(() =>
        concurrent.client.request("flow.video.attachReference", {
          preparedBatchId: batchId,
          itemId,
        }),
      ),
    );
    expect(concurrent.addActivation).toHaveBeenCalledTimes(1);
    expect(results).toContainEqual({ status: "attached" });
    expect(results).toContainEqual({
      status: "uncertain",
      reason: "concurrent_or_prior_activation",
    });

    const lost = await fixture();
    const droppingClient = createFoundationClient({
      sendMessage: async (request) => {
        await new Promise((resolve) =>
          lost.listener(
            request,
            {
              id: extensionId,
              url: `chrome-extension://${extensionId}/index.html`,
            },
            resolve,
          ),
        );
        throw new Error("simulated response loss");
      },
    });
    await expect(
      droppingClient.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).rejects.toBeInstanceOf(FoundationClientError);
    await expect(
      lost.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({ status: "already_attached" });
    expect(lost.addActivation).toHaveBeenCalledTimes(1);

    const interrupted = await fixture({
      actionError: new Error("simulated injection reply loss"),
    });
    await expect(
      interrupted.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).rejects.toBeInstanceOf(FoundationClientError);
    expect(
      await interrupted.repositories.getFlowVideoAttachmentOperation(
        `${batchId}:${itemId}`,
      ),
    ).toMatchObject({ status: "action_intent" });
    const reopenedRepositories = new ExtensionRepositories(
      interrupted.database,
    );
    const restartedHandler = createFlowVideoAttachmentHandler({
      repositories: reopenedRepositories,
      scripting: {
        executeScript: async (input: unknown) => {
          const injection = input as MockInjection;
          if (injection.func === flowReferenceCaptureInPage)
            return [{ documentId, result: { ok: true, data: base64(bytes) } }];
          if (!injection.args && String(injection.func).includes("flow-base-prompt-box") && String(injection.func).includes("aria-busy"))
            return [
              {
                documentId,
                result: {
                  ok: true,
                  href: canonicalTarget,
                  count: 1,
                  chips: [{
                    busy: "false",
                    urls: [`https://flow-content.google/image/${mediaId}?signed=rotated`],
                  }],
                },
              },
            ];
          if (!injection.args)
            return [
              {
                documentId,
                result: {
                  href: canonicalTarget,
                  candidates: [{ id: mediaId, url: candidateUrl }],
                },
              },
            ];
          return [
            {
              documentId,
              result: [
                {
                  busy: "false",
                  url: `https://flow-content.google/image/${mediaId}?signed=rotated`,
                },
              ],
            },
          ];
        },
      },
      getTab: async (id) => ({ id, url: canonicalTarget }),
      revalidate: async () => undefined,
    });
    const restartedListener = createConnectionMessageListener(extensionId, {
      repositories: reopenedRepositories,
      preferences: new ChromePreferenceRepository({
        get: async () => ({}),
        set: async () => undefined,
      }),
      flowVideoAttachment: restartedHandler,
    });
    const restartedClient = createFoundationClient({
      sendMessage: (request) =>
        new Promise((resolve) =>
          restartedListener(
            request,
            {
              id: extensionId,
              url: `chrome-extension://${extensionId}/index.html`,
            },
            resolve,
          ),
        ),
    });
    await expect(
      restartedClient.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({ status: "attached" });
    expect(interrupted.addActivation).toHaveBeenCalledTimes(1);
  });

  it("preserves the prepared reference and source records across a later Shot assignment; simulated chip mismatch cannot claim success", async () => {
    const mismatch = await fixture({
      pageResult: { ok: false, reason: "attachment_unverified" },
    });
    const oldPin = await mismatch.repositories.getReferenceById(referenceId);
    await mismatch.database.referenceAssignments.put({
      ...mismatch.pin,
      referenceId: "55555555-5555-4555-8555-555555555555",
      assignmentVersion: 2,
    });
    await expect(
      mismatch.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      }),
    ).resolves.toMatchObject({ status: "uncertain" });
    expect(mismatch.addActivation).not.toHaveBeenCalled();
    expect(await mismatch.repositories.getReferenceById(referenceId)).toEqual(
      oldPin,
    );
    expect(
      (await mismatch.repositories.getPreparedVideoBatchById(batchId))?.items[0]
        ?.reference.referenceId,
    ).toBe(referenceId);
    expect(await mismatch.database.imageSubmissionQueues.toArray()).toEqual([]);
  });

  describe("Verified ASB WebP representation fallback", () => {
    const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x14, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x01, 0x02, 0x03, 0x04]);
    const dynamicJpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x99, 0x88, 0x77]);
    const asbDetailUrl = "https://flow.google.com/asb/pinned-fixture=s1600";

    it("uses the exact pinned gallery bytes when the detail image remains incomplete", async () => {
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        candidateSourceUrl: "https://flow.google.com/asb/pinned-fixture=s1600-rw",
        originalSourceUrl: asbDetailUrl,
        detailResolveFailure: true,
        detailResolveCode: "reference_detail_image_incomplete",
        captureBytes: webpBytes,
      });

      await expect(f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      })).resolves.toEqual({ status: "attached" });
      const captures = f.executeScript.mock.calls
        .map(([call]) => call as MockInjection)
        .filter((call) => call.func === flowReferenceCaptureInPage);
      expect(captures).toHaveLength(1);
      expect(captures[0]?.args?.[0]).toMatchObject({
        sourceUrl: "https://flow.google.com/asb/pinned-fixture=s1600-rw",
      });
      expect(f.addActivation).toHaveBeenCalledTimes(1);
    });

    it("rejects wrong gallery bytes after incomplete detail without activating Add", async () => {
      const wrongBytes = new Uint8Array([...webpBytes, 0xff]);
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        candidateSourceUrl: "https://flow.google.com/asb/pinned-fixture=s1600-rw",
        originalSourceUrl: asbDetailUrl,
        detailResolveFailure: true,
        detailResolveCode: "reference_detail_image_incomplete",
        captureBytes: wrongBytes,
      });

      await expect(f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      })).resolves.toMatchObject({ status: "blocked", reason: "reference_detail_image_incomplete" });
      expect(f.addActivation).not.toHaveBeenCalled();
      expect(await f.repositories.getFlowVideoAttachmentOperation(`${batchId}:${itemId}`)).toBeUndefined();
    });

    it("accepts the exact saved WebP representation when detail original is dynamic JPEG with mismatched hash", async () => {
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: asbDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpBytes: webpBytes,
        asbWebpMimeType: "image/webp",
      });

      const result = await f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(result).toEqual({ status: "attached" });
      expect(f.addActivation).toHaveBeenCalledTimes(1);

      const captures = f.executeScript.mock.calls
        .map(([call]) => call as MockInjection)
        .filter((call) => call.func === flowReferenceCaptureInPage);
      expect(captures.length).toBeGreaterThanOrEqual(2);
      expect((captures[0]?.args?.[0] as { sourceUrl?: string })?.sourceUrl).toBe(asbDetailUrl);
      expect((captures[1]?.args?.[0] as { sourceUrl?: string })?.sourceUrl).toBe("https://flow.google.com/asb/pinned-fixture=s1600-rw");
    });

    it("read-only inspects the exact saved WebP representation with matches: true", async () => {
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: asbDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpBytes: webpBytes,
        asbWebpMimeType: "image/webp",
      });
      const webpSha = await sha256Bytes(webpBytes);

      const queueId = `flow-video:${batchId}`;
      await f.repositories.createFlowVideoQueue({
        queueId,
        preparedBatchId: batchId,
        state: "paused" as const,
        pauseReason: "candidate_bytes_mismatch",
        items: [
          {
            itemId,
            order: 0,
            shotId: "1",
            referenceId,
            promptHash: f.item.contentHash,
            state: "failed" as const,
            reason: "candidate_bytes_mismatch",
          },
        ],
        lastDispatchAt: null,
        nextActionAt: null,
        revision: 4,
        createdAt: 1,
        updatedAt: 2,
      });

      const inspectResult = await f.client.request("flow.video.inspectReferenceBytes", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(inspectResult).toMatchObject({
        status: "inspected",
        matches: true,
        diagnostic: {
          acquisitionRoute: "verified_document_same_origin",
          preparedSha256: webpSha,
          candidateBytesSha256: webpSha,
          mimeType: "image/webp",
          candidateByteSize: webpBytes.byteLength,
          attemptedRepresentation: "asb_webp_s1600_rw",
        },
      });
      expect(f.addActivation).not.toHaveBeenCalled();
    });

    it("rejects correct token when WebP bytes do not match saved reference SHA-256", async () => {
      const wrongWebpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x99, 0x99, 0x99, 0x99]);
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: asbDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpBytes: wrongWebpBytes,
        asbWebpMimeType: "image/webp",
      });
      const wrongSha = await sha256Bytes(wrongWebpBytes);

      const result = await f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(result).toMatchObject({
        status: "blocked",
        stage: "candidate_byte_verification",
        reason: "candidate_bytes_mismatch",
        diagnostic: expect.objectContaining({
          attemptedRepresentation: "detail_original",
          representationFailureReason: "webp_sha256_mismatch",
          fallbackDiagnostic: expect.objectContaining({
            attemptedRepresentation: "asb_webp_s1600_rw",
            fetchSucceeded: true,
            mimeType: "image/webp",
            byteLength: wrongWebpBytes.byteLength,
            sha256: wrongSha,
            sha256Matches: false,
            width: 1376,
            height: 768,
            redirectOriginValid: true,
          }),
        }),
      });
      expect(f.addActivation).not.toHaveBeenCalled();
    });

    it("captures detailed fallback diagnostic when WebP fetch fails with HTTP status (e.g. 404)", async () => {
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: asbDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpFails: true,
        asbWebpCode: "capture_http_404",
        asbWebpHttpStatus: 404,
        asbWebpRedirectOriginValid: true,
      });

      const result = await f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(result).toMatchObject({
        status: "blocked",
        stage: "candidate_byte_verification",
        reason: "candidate_bytes_mismatch",
        diagnostic: expect.objectContaining({
          attemptedRepresentation: "detail_original",
          representationFailureReason: "capture_http_404",
          fallbackDiagnostic: expect.objectContaining({
            attemptedRepresentation: "asb_webp_s1600_rw",
            fetchSucceeded: false,
            failureReason: "capture_http_404",
            httpStatus: 404,
            redirectOriginValid: true,
          }),
        }),
      });
      expect(f.addActivation).not.toHaveBeenCalled();
    });

    it("reports fallback diagnostic in read-only inspection when WebP fetch fails", async () => {
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: asbDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpFails: true,
        asbWebpCode: "capture_http_404",
        asbWebpHttpStatus: 404,
        asbWebpRedirectOriginValid: true,
      });

      const queueId = `flow-video:${batchId}`;
      await f.repositories.createFlowVideoQueue({
        queueId,
        preparedBatchId: batchId,
        state: "paused" as const,
        pauseReason: "candidate_bytes_mismatch",
        items: [
          {
            itemId,
            order: 0,
            shotId: "1",
            referenceId,
            promptHash: f.item.contentHash,
            state: "failed" as const,
            reason: "candidate_bytes_mismatch",
          },
        ],
        lastDispatchAt: null,
        nextActionAt: null,
        revision: 4,
        createdAt: 1,
        updatedAt: 2,
      });

      const inspectResult = await f.client.request("flow.video.inspectReferenceBytes", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(inspectResult).toMatchObject({
        status: "inspected",
        matches: false,
        diagnostic: expect.objectContaining({
          attemptedRepresentation: "detail_original",
          representationFailureReason: "capture_http_404",
          fallbackDiagnostic: expect.objectContaining({
            attemptedRepresentation: "asb_webp_s1600_rw",
            fetchSucceeded: false,
            failureReason: "capture_http_404",
            httpStatus: 404,
            redirectOriginValid: true,
          }),
        }),
      });
      expect(f.addActivation).not.toHaveBeenCalled();
    });

    it("rejects different ASB token before WebP fallback or Add activation", async () => {
      const differentTokenDetailUrl = "https://flow.google.com/asb/completely-different-token=s1600";
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: differentTokenDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpBytes: webpBytes,
      });

      const result = await f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(result).toMatchObject({
        status: "blocked",
        reason: "reference_asb_token_mismatch",
      });
      expect(f.addActivation).not.toHaveBeenCalled();

      // Confirm no WebP fallback was attempted
      const captures = f.executeScript.mock.calls
        .map(([call]) => call as MockInjection)
        .filter((call) => call.func === flowReferenceCaptureInPage);
      expect(captures).toHaveLength(0);
    });

    it("fails closed without activation when WebP fetch throws or is inaccessible", async () => {
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: asbDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpFails: true,
        asbWebpCode: "candidate_capture_failed",
      });

      const result = await f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(result).toMatchObject({
        status: "blocked",
        stage: "candidate_byte_verification",
        reason: "candidate_bytes_mismatch",
        diagnostic: expect.objectContaining({
          representationFailureReason: "candidate_capture_failed",
        }),
      });
      expect(f.addActivation).not.toHaveBeenCalled();
    });

    it("fails closed when documentId changes during WebP acquisition", async () => {
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: asbDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpBytes: webpBytes,
        asbWebpDocumentId: "mutated-doc-id",
      });

      const result = await f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(result).toMatchObject({
        status: "blocked",
        stage: "reference_byte_acquisition",
        reason: "target_changed",
      });
      expect(f.addActivation).not.toHaveBeenCalled();
    });

    it("accepts an actually observed DOM WebP candidate URL when detail original is dynamic JPEG with mismatched hash", async () => {
      const observedWebpUrl = "https://flow.google.com/asb/pinned-fixture=s1600-rw";
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: asbDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpBytes: webpBytes,
        observedCandidates: [
          { url: observedWebpUrl, sourceKind: "observed_srcset", width: 1376, height: 768 },
        ],
        observedCandidateCaptureBytes: {
          [observedWebpUrl]: webpBytes,
        },
      });

      const result = await f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(result).toEqual({ status: "attached" });
      expect(f.addActivation).toHaveBeenCalledTimes(1);

      const queueId = `flow-video:${batchId}`;
      await f.repositories.createFlowVideoQueue({
        queueId,
        preparedBatchId: batchId,
        state: "paused" as const,
        pauseReason: "candidate_bytes_mismatch",
        items: [
          {
            itemId,
            order: 0,
            shotId: "1",
            referenceId,
            promptHash: f.item.contentHash,
            state: "failed" as const,
            reason: "candidate_bytes_mismatch",
          },
        ],
        lastDispatchAt: null,
        nextActionAt: null,
        revision: 4,
        createdAt: 1,
        updatedAt: 2,
      });

      const inspectResult = await f.client.request("flow.video.inspectReferenceBytes", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(inspectResult).toMatchObject({
        status: "inspected",
        matches: true,
        diagnostic: expect.objectContaining({
          attemptedRepresentation: "observed_dom_candidate",
          fallbackDiagnostic: expect.objectContaining({
            attemptedRepresentation: "observed_dom_candidate",
            sourceProvenance: "observed_dom",
            sha256Matches: true,
          }),
        }),
      });
    });

    it("captures detailed bounded diagnostics with observedRepresentations when synthesized fallback returns HTTP 403", async () => {
      const f = await fixture({
        savedReferenceBytes: webpBytes,
        candidateMimeType: "image/webp",
        originalSourceUrl: asbDetailUrl,
        detailCaptureBytes: dynamicJpegBytes,
        asbWebpFails: true,
        asbWebpCode: "capture_http_403",
        asbWebpHttpStatus: 403,
        asbWebpRedirectOriginValid: true,
      });

      const result = await f.client.request("flow.video.attachReference", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(result).toMatchObject({
        status: "blocked",
        stage: "candidate_byte_verification",
        reason: "candidate_bytes_mismatch",
        diagnostic: expect.objectContaining({
          attemptedRepresentation: "detail_original",
          representationFailureReason: "capture_http_403",
          fallbackDiagnostic: expect.objectContaining({
            attemptedRepresentation: "asb_webp_s1600_rw",
            sourceProvenance: "synthesized",
            fetchSucceeded: false,
            failureReason: "capture_http_403",
            httpStatus: 403,
            observedRepresentations: expect.arrayContaining([
              expect.objectContaining({
                sourceKind: "observed_detail_image",
                suffixCategory: "s1600",
                identityVerified: true,
                sha256Matches: false,
              }),
              expect.objectContaining({
                sourceKind: "synthesized_fallback",
                suffixCategory: "s1600_rw",
                identityVerified: true,
                fetchSucceeded: false,
                httpStatus: 403,
                failureReason: "capture_http_403",
              }),
            ]),
          }),
        }),
      });
      expect(f.addActivation).not.toHaveBeenCalled();

      const queueId = `flow-video:${batchId}`;
      await f.repositories.createFlowVideoQueue({
        queueId,
        preparedBatchId: batchId,
        state: "paused" as const,
        pauseReason: "candidate_bytes_mismatch",
        items: [
          {
            itemId,
            order: 0,
            shotId: "1",
            referenceId,
            promptHash: f.item.contentHash,
            state: "failed" as const,
            reason: "candidate_bytes_mismatch",
          },
        ],
        lastDispatchAt: null,
        nextActionAt: null,
        revision: 4,
        createdAt: 1,
        updatedAt: 2,
      });

      const inspectResult = await f.client.request("flow.video.inspectReferenceBytes", {
        preparedBatchId: batchId,
        itemId,
      });

      expect(inspectResult).toMatchObject({
        status: "inspected",
        matches: false,
        diagnostic: expect.objectContaining({
          attemptedRepresentation: "detail_original",
          representationFailureReason: "capture_http_403",
          fallbackDiagnostic: expect.objectContaining({
            attemptedRepresentation: "asb_webp_s1600_rw",
            sourceProvenance: "synthesized",
            httpStatus: 403,
          }),
        }),
      });
      expect(f.addActivation).not.toHaveBeenCalled();
    });
  });

  describe("Flow /edit/ detail lifecycle and inspectReferenceBytes timeout budget", () => {
    it("fails closed when detail restoration returns an /edit/ href instead of the gallery root", async () => {
      const f = await fixture({
        detailRestoreHref: `${canonicalTarget}/edit/268e65f5-7fd4-4918-9e9e-6744371d16a8`,
      });
      await expect(
        f.client.request("flow.video.attachReference", { preparedBatchId: batchId, itemId }),
      ).resolves.toMatchObject({
        status: "blocked",
        reason: "reference_gallery_restore_failed",
      });
      expect(f.addActivation).not.toHaveBeenCalled();
      expect(
        f.executeScript.mock.calls.some(
          ([call]) => (call as MockInjection).func === flowVideoAttachmentStructurePreflightInPage,
        ),
      ).toBe(false);
    });

    it("refuses inspectReferenceBytes and attachReference safely when the tab is on /edit/ rather than gallery root", async () => {
      const f = await fixture({
        tabUrl: `${canonicalTarget}/edit/268e65f5-7fd4-4918-9e9e-6744371d16a8`,
      });
      await f.repositories.createFlowVideoQueue({
        queueId: `flow-video:${batchId}`,
        preparedBatchId: batchId,
        state: "paused",
        pauseReason: "reference_original_unavailable",
        items: [{
          itemId,
          order: 0,
          shotId: "1",
          referenceId,
          promptHash: f.item.contentHash,
          state: "failed",
          reason: "reference_original_unavailable",
        }],
        lastDispatchAt: null,
        nextActionAt: null,
        revision: 4,
        createdAt: 1,
        updatedAt: 2,
      });

      await expect(
        f.client.request("flow.video.inspectReferenceBytes", { preparedBatchId: batchId, itemId }),
      ).resolves.toEqual({ status: "blocked", reason: "gallery_root_required" });
      await expect(
        f.client.request("flow.video.attachReference", { preparedBatchId: batchId, itemId }),
      ).resolves.toMatchObject({ status: "blocked", reason: "gallery_root_required" });
      expect(f.executeScript).not.toHaveBeenCalled();
      expect(f.addActivation).not.toHaveBeenCalled();

      const fromCandidateFn = await fixture({
        galleryCandidateHref: `${canonicalTarget}/edit/268e65f5-7fd4-4918-9e9e-6744371d16a8`,
      });
      await expect(
        fromCandidateFn.client.request("flow.video.attachReference", { preparedBatchId: batchId, itemId }),
      ).resolves.toMatchObject({ status: "blocked", reason: "gallery_root_required" });
      expect(fromCandidateFn.addActivation).not.toHaveBeenCalled();
    });

    it("honors the 60s inspectReferenceBytes budget without hitting a 30s response_timeout and verifies SHA-256 before Add", async () => {
      const token = "token_slow_inspect_ok";
      const f = await fixture({
        candidateSourceUrl: `https://flow.google.com/asb/${token}=s320`,
        originalSourceUrl: `https://flow.google.com/asb/${token}=s0`,
        verificationChip: { busy: "false", url: `https://flow.google.com/asb/${token}=s1600-rw` },
        detailResolveDelayMs: 35_000,
      });
      await f.repositories.createFlowVideoQueue({
        queueId: `flow-video:${batchId}`,
        preparedBatchId: batchId,
        state: "paused",
        pauseReason: "reference_original_unavailable",
        items: [{
          itemId,
          order: 0,
          shotId: "1",
          referenceId,
          promptHash: f.item.contentHash,
          state: "failed",
          reason: "reference_original_unavailable",
        }],
        lastDispatchAt: null,
        nextActionAt: null,
        revision: 4,
        createdAt: 1,
        updatedAt: 2,
      });

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      try {
        const inspectPromise = f.client.request("flow.video.inspectReferenceBytes", {
          preparedBatchId: batchId,
          itemId,
        });
        let inspectDone = false;
        void inspectPromise.finally(() => { inspectDone = true; });
        for (let step = 0; step < 240 && !inspectDone; step++) {
          await vi.advanceTimersByTimeAsync(250);
        }
        await expect(inspectPromise).resolves.toMatchObject({
          status: "inspected",
          matches: true,
          diagnostic: {
            stage: "read_only_reference_inspection",
            preparedSha256: f.pin.sha256,
            candidateBytesSha256: f.pin.sha256,
          },
        });
        expect(f.addActivation).not.toHaveBeenCalled();

        const attachPromise = f.client.request("flow.video.attachReference", {
          preparedBatchId: batchId,
          itemId,
        });
        let attachDone = false;
        void attachPromise.finally(() => { attachDone = true; });
        for (let step = 0; step < 240 && !attachDone; step++) {
          await vi.advanceTimersByTimeAsync(250);
        }
        await expect(attachPromise).resolves.toEqual({ status: "attached" });
        expect(f.addActivation).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("Explicit user-confirmed Flow reference bytes update (Option 2)", () => {
    const makeWebp = (...tail: number[]) =>
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, ...tail]);

    async function setupDriftFixture(opts: {
      originalWebp?: Uint8Array;
      updatedWebp?: Uint8Array;
      candidateMimeType?: string;
      candidateWidth?: number;
      candidateHeight?: number;
      rotatedAsbTokenFromPin?: boolean;
      candidateGalleryUrlOverride?: string;
      existingOpOnFailed?: boolean;
      reloadedDocumentId?: string;
      sharedRefAcrossShots?: boolean;
    } = {}) {
      const database = createMemoryRepositoryDatabase();
      let nowClock = 1_000_000;
      const repositories = new ExtensionRepositories(database, () => nowClock++);
      const origBytes = opts.originalWebp ?? makeWebp(1, 2, 3, 4);
      const nextBytes = opts.updatedWebp ?? makeWebp(1, 2, 3, 4, 5, 6);
      const origSha = await sha256Bytes(origBytes);
      const nextSha = await sha256Bytes(nextBytes);

      const shot1RefId = "00000000-0000-4000-8000-000000000101";
      const shot2RefId = "00000000-0000-4000-8000-000000000102";
      const shot1Media = "11111111-1111-4111-8111-111111111101";
      const shot2Media = "d7691480-5d78-4314-86ce-6745da37df9c";
      const shot2AsbToken = "shot2_asb_token_stable";
      const shot2CanonicalKey = `https://flow.google.com/asb/${shot2AsbToken}`;
      const shot2GalleryUrl = `${shot2CanonicalKey}=s1600-rw`;
      const activeGalleryUrl = opts.candidateGalleryUrlOverride ?? shot2GalleryUrl;
      const shot2PinCanonicalKey = opts.rotatedAsbTokenFromPin
        ? "https://flow.google.com/asb/shot2_asb_token_older_session"
        : shot2CanonicalKey;
      const shot2ObservedSha = await sha256Hex(shot2PinCanonicalKey);
      const shot2CanonicalSha = await sha256Hex(shot2CanonicalKey);
      const docId = opts.reloadedDocumentId ?? documentId;

      const makePin = (refId: string, shotId: string, assetId: string, sourceSha: string, pBytes: Uint8Array, pSha: string) => ({
        assignmentId: `default:image-batch:${shotId}`,
        referenceId: refId,
        captureOperationId: `22222222-2222-4222-8222-22222222210${shotId}`,
        workspaceId: "default",
        batchId: "image-batch-1",
        batchSourceHash: "a".repeat(64),
        shotId,
        promptHash: String(Number(shotId) + 1).repeat(64).slice(0, 64),
        selectionVersion: `33333333-3333-4333-8333-33333333310${shotId}`,
        assignmentVersion: 1,
        flowProjectId: projectId,
        tabId,
        canonicalTarget,
        documentId,
        providerAssetId: assetId,
        observedSourceSha256: sourceSha,
        sha256: pSha,
        mimeType: "image/webp" as const,
        byteSize: pBytes.byteLength,
        width: 1376,
        height: 768,
        capturedAt: 1,
        acquisitionProvenance: "verified_flow_document_same_origin_fetch" as const,
        qualityProvenance: "observed_resource_original_bytes_no_upscale" as const,
        bytes: new Blob([pBytes.slice().buffer as ArrayBuffer], { type: "image/webp" }),
      });

      const pin1 = makePin(shot1RefId, "1", shot1Media, await sha256Hex("https://flow.google.com/asb/shot1"), origBytes, origSha);
      const pin2 = makePin(shot2RefId, "2", shot2Media, shot2ObservedSha, origBytes, origSha);
      await database.pinnedReferenceMedia.put(pin1);
      await database.pinnedReferenceMedia.put(pin2);

      const shot1Hash = "1".repeat(64);
      const shot2Hash = "2".repeat(64);
      const driftBatch = {
        id: batchId,
        requestId: "44444444-4444-4444-8444-444444444444",
        workspaceId: "default",
        preparedAt: 1,
        videoBatchId: "video-source-1",
        videoSourceHash: "e".repeat(64),
        videoSourceText: '{"scene":"shot 1"}\n{"scene":"shot 2"}',
        imageSourceBatchId: "image-batch-1",
        imageSourceBatchHash: "f".repeat(64),
        destination: "Flow" as const,
        target: {
          provider: "Flow" as const,
          tabId,
          canonicalTarget,
          projectId,
          documentId,
          verification: "verified" as const,
          verifiedAt: 1,
        },
        manualSettingsDeclaration: {
          confirmationId: "confirm-1",
          confirmedAt: 1,
          destination: "Flow" as const,
          declaredDurationSeconds: 8,
          tabId,
          canonicalTarget,
          projectId,
          documentId,
        },
        status: "prepared" as const,
        itemCount: 2,
        items: [
          {
            itemId: "import:default:video:item:0",
            order: 0,
            canonicalShotId: "1",
            rawJsonBody: '{"scene":"shot 1"}',
            contentHash: shot1Hash,
            sourceSpan: { start: 0, end: 18 },
            reference: {
              referenceId: opts.sharedRefAcrossShots ? shot2RefId : shot1RefId,
              assignmentVersion: 1,
              sha256: origSha,
              mimeType: "image/webp",
              byteSize: origBytes.byteLength,
              width: 1376,
              height: 768,
              capturedAt: 1,
            },
          },
          {
            itemId: "import:default:video:item:1",
            order: 1,
            canonicalShotId: "2",
            rawJsonBody: '{"scene":"shot 2"}',
            contentHash: shot2Hash,
            sourceSpan: { start: 19, end: 37 },
            reference: {
              referenceId: shot2RefId,
              assignmentVersion: 1,
              sha256: origSha,
              mimeType: "image/webp",
              byteSize: origBytes.byteLength,
              width: 1376,
              height: 768,
              capturedAt: 1,
            },
          },
        ],
        createdAt: 1,
        updatedAt: 1,
      };
      await database.preparedVideoBatches.put(driftBatch);
      await database.selectedTargets.put({
        provider: "Flow",
        tabId,
        canonicalTarget,
        verification: "verified",
        connectionState: "verified",
        verificationBinding: {
          provider: "Flow",
          tabId,
          canonicalTarget,
          projectId,
          frameId: 0,
          documentId: docId,
          documentToken: "doc-token",
          extensionBuildId: BUILD_ID,
          extensionProtocolVersion: PROTOCOL_VERSION,
          connectorBuildId: BUILD_ID,
          connectorProtocolVersion: CONNECTOR_PROTOCOL_VERSION,
          capability: "read-only-connection-v1",
          verifiedAt: 1,
        },
        updatedAt: 1,
      });

      const shot1Op = {
        id: `${batchId}:import:default:video:item:0`,
        preparedBatchId: batchId,
        itemId: "import:default:video:item:0",
        referenceId: opts.sharedRefAcrossShots ? shot2RefId : shot1RefId,
        status: "attached" as const,
        updatedAt: 10,
        verifiedAttachment: { documentId, mediaId: shot1Media, verifiedAt: 10 },
        videoGeneration: {
          attemptId: "attempt-shot-1",
          state: "dispatched" as const,
          preparedBatchId: batchId,
          itemId: "import:default:video:item:0",
          canonicalShotId: "1",
          promptHash: shot1Hash,
          referenceId: opts.sharedRefAcrossShots ? shot2RefId : shot1RefId,
          tabId,
          documentId,
          projectId,
          canonicalTarget,
          updatedAt: 20,
        },
      };
      await database.flowVideoAttachmentOperations.put(shot1Op);
      if (opts.existingOpOnFailed) {
        await database.flowVideoAttachmentOperations.put({
          id: `${batchId}:import:default:video:item:1`,
          preparedBatchId: batchId,
          itemId: "import:default:video:item:1",
          referenceId: shot2RefId,
          status: "uncertain",
          reason: "attachment_uncertain",
          updatedAt: 30,
        });
      }

      const byteMismatchDiagnostic = {
        stage: "candidate_byte_verification" as const,
        acquisitionRoute: "verified_document_same_origin" as const,
        preparedSha256: origSha,
        metadataSha256: origSha,
        savedBytesSha256: origSha,
        candidateBytesSha256: nextSha,
        candidateMediaId: shot2Media,
        mimeType: "image/webp",
        preparedByteSize: origBytes.byteLength,
        savedByteSize: origBytes.byteLength,
        candidateByteSize: nextBytes.byteLength,
        preparedWidth: 1376,
        preparedHeight: 768,
        candidateWidth: 1376,
        candidateHeight: 768,
        attemptedRepresentation: "detail_original" as const,
        representationFailureReason: "webp_sha256_mismatch",
      };

      const queueId = `flow-video:${batchId}`;
      await repositories.createFlowVideoQueue({
        queueId,
        preparedBatchId: batchId,
        state: "paused",
        pauseReason: "candidate_bytes_mismatch",
        items: [
          {
            itemId: "import:default:video:item:0",
            order: 0,
            shotId: "1",
            referenceId: opts.sharedRefAcrossShots ? shot2RefId : shot1RefId,
            promptHash: shot1Hash,
            state: "sent",
            attemptId: "attempt-shot-1",
            dispatchReceipt: { attemptId: "attempt-shot-1", storedAt: 20 },
          },
          {
            itemId: "import:default:video:item:1",
            order: 1,
            shotId: "2",
            referenceId: shot2RefId,
            promptHash: shot2Hash,
            state: "failed",
            reason: "candidate_bytes_mismatch",
            byteMismatchDiagnostic,
          },
        ],
        lastDispatchAt: 20,
        nextActionAt: null,
        revision: 3,
        createdAt: 1,
        updatedAt: 30,
      });

      const addActivation = vi.fn(async () => ({ ok: true, already: false }));
      const generateOnce = vi.fn(async (pBatchId: string, pItemId: string) => {
        const currentOp = await repositories.getFlowVideoAttachmentOperation(`${pBatchId}:${pItemId}`);
        if (currentOp) {
          await repositories.putFlowVideoAttachmentOperation({
            ...currentOp,
            videoGeneration: {
              attemptId: `attempt-${pItemId}`,
              state: "dispatched",
              preparedBatchId: pBatchId,
              itemId: pItemId,
              canonicalShotId: "2",
              promptHash: shot2Hash,
              referenceId: shot2RefId,
              tabId,
              documentId: docId,
              projectId,
              canonicalTarget,
              updatedAt: nowClock++,
            },
            updatedAt: nowClock++,
          });
        }
        return { status: "dispatched", attemptId: `attempt-${pItemId}` };
      });
      let liveCaptureBytes = nextBytes;
      const executeScript = vi.fn(async (input: unknown) => {
        const injection = input as MockInjection;
        if (injection.func === flowVideoGalleryCandidateInPage) {
          return [{ documentId: docId, result: { ok: true, href: canonicalTarget, candidate: { id: shot2Media, url: activeGalleryUrl } } }];
        }
        if (injection.func === flowResolveOriginalImageUrlInPage) {
          return [{
            documentId: docId,
            result: {
              ok: true,
              opened: true,
              url: shot2GalleryUrl,
              href: `${canonicalTarget}/edit/268e65f5-7fd4-4918-9e9e-6744371d16a8`,
              observedUrls: [shot2GalleryUrl],
              observedCandidates: [{ url: shot2GalleryUrl, sourceKind: "observed_detail_image", width: 1376, height: 768 }],
            },
          }];
        }
        if (injection.func === flowRestoreGalleryAfterOriginalResolutionInPage) {
          return [{ documentId: docId, result: { ok: true, href: canonicalTarget } }];
        }
        if (injection.func === flowReferenceCaptureInPage) {
          const data = Buffer.from(liveCaptureBytes).toString("base64");
          return [{
            documentId: docId,
            result: {
              ok: true,
              data,
              mimeType: opts.candidateMimeType ?? "image/webp",
              width: opts.candidateWidth ?? 1376,
              height: opts.candidateHeight ?? 768,
              byteLength: liveCaptureBytes.byteLength,
              redirectOriginValid: true,
            },
          }];
        }
        if (injection.func === flowVideoAttachmentStructurePreflightInPage) {
          return [{ documentId: docId, result: { ok: true, href: canonicalTarget } }];
        }
        if (injection.func === flowVideoAttachmentActionInPage) {
          return [{ documentId: docId, result: await addActivation() }];
        }
        return [{ documentId: docId, result: { ok: true } }];
      });

      const attachmentHandler = createFlowVideoAttachmentHandler({
        repositories,
        scripting: { executeScript },
        getTab: async () => ({ id: tabId, url: canonicalTarget }),
        revalidate: async () => undefined,
      });
      const queueHandler = createFlowVideoQueueHandler({
        repositories,
        alarms: { create: vi.fn(), clear: vi.fn() } as never,
        attachReference: (pBatchId, pItemId) => attachmentHandler.attach(pBatchId, pItemId),
        generateOnce,
        inspectReferenceBytes: (pBatchId, pItemId) => attachmentHandler.inspectReferenceBytes(pBatchId, pItemId),
        captureUpdatedSameIdentityReferenceBytes: (cInput) =>
          attachmentHandler.captureUpdatedSameIdentityReferenceBytes(cInput),
        revalidate: async () => undefined,
        now: () => nowClock++,
      });
      const listener = createConnectionMessageListener(extensionId, {
        repositories,
        preferences: new ChromePreferenceRepository({
          get: async () => ({}),
          set: async () => undefined,
        }),
        flowVideoAttachment: attachmentHandler,
        flowVideoQueue: queueHandler,
      });
      const client = createFoundationClient(
        {
          async sendMessage(request: unknown) {
            return await new Promise((resolve) => {
              listener(
                request,
                { id: extensionId, url: `chrome-extension://${extensionId}/index.html` },
                resolve,
              );
            });
          },
        },
        { makeRequestId: () => `req-${nowClock++}` },
      );

      return {
        client,
        repositories,
        addActivation,
        generateOnce,
        origSha,
        nextSha,
        origBytes,
        nextBytes,
        shot2RefId,
        shot2CanonicalSha,
        setLiveCaptureBytes(value: Uint8Array) {
          liveCaptureBytes = value;
        },
      };
    }

    it("keeps attach/recheck strict, then atomically accepts confirmed 2-byte WebP drift and dispatches remaining shot without replaying Sent shot 1", async () => {
      const f = await setupDriftFixture();

      await expect(
        f.client.request("flow.videoQueue.recheckAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
        }),
      ).rejects.toMatchObject({ code: "reference_recheck_did_not_match" });
      expect(f.addActivation).not.toHaveBeenCalled();

      const updatedQueue = await f.client.request(
        "flow.videoQueue.confirmUpdatedReferenceAndResume",
        {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: f.shot2RefId,
          expectedSavedSha256: f.origSha,
          expectedCandidateSha256: f.nextSha,
        },
      ) as {
        state: string;
        items: Array<{ itemId: string; state: string; priorReason?: string; attemptId?: string }>;
      };

      expect(updatedQueue.state).toBe("sent");
      expect(updatedQueue.items[0]).toMatchObject({
        itemId: "import:default:video:item:0",
        state: "sent",
        attemptId: "attempt-shot-1",
      });
      expect(updatedQueue.items[1]).toMatchObject({
        itemId: "import:default:video:item:1",
        state: "sent",
        priorReason: "candidate_bytes_mismatch",
        attemptId: "attempt-import:default:video:item:1",
      });
      expect(f.addActivation).toHaveBeenCalledTimes(1);
      expect(f.generateOnce).toHaveBeenCalledTimes(1);
      expect(f.generateOnce).toHaveBeenCalledWith(batchId, "import:default:video:item:1");

      const updatedBatch = await f.repositories.getPreparedVideoBatchById(batchId);
      expect(updatedBatch?.items[0]?.reference.sha256).toBe(f.origSha);
      expect(updatedBatch?.items[1]?.reference.sha256).toBe(f.nextSha);
      expect(updatedBatch?.items[1]?.reference.assignmentVersion).toBe(2);
      expect(updatedBatch?.items[1]?.reference.byteSize).toBe(f.nextBytes.byteLength);

      const updatedPin = await f.repositories.getReferenceById(f.shot2RefId);
      expect(updatedPin?.sha256).toBe(f.nextSha);
      expect(updatedPin?.assignmentVersion).toBe(2);
      expect(await sha256Bytes(new Uint8Array(await updatedPin!.bytes.arrayBuffer()))).toBe(f.nextSha);
    });

    it("allows confirmUpdatedReferenceAndResume when Flow rotates the /asb/ preview token on the same Media ID UUID, updating observedSourceSha256 and dispatching", async () => {
      const f = await setupDriftFixture({ rotatedAsbTokenFromPin: true });
      const beforePin = await f.repositories.getReferenceById(f.shot2RefId);
      expect(beforePin?.observedSourceSha256).not.toBe(f.shot2CanonicalSha);

      const updatedQueue = await f.client.request(
        "flow.videoQueue.confirmUpdatedReferenceAndResume",
        {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: f.shot2RefId,
          expectedSavedSha256: f.origSha,
          expectedCandidateSha256: f.nextSha,
        },
      ) as { state: string };

      expect(updatedQueue.state).toBe("sent");
      expect(f.addActivation).toHaveBeenCalledTimes(1);
      expect(f.generateOnce).toHaveBeenCalledTimes(1);
      const afterPin = await f.repositories.getReferenceById(f.shot2RefId);
      expect(afterPin?.observedSourceSha256).toBe(f.shot2CanonicalSha);
      expect(afterPin?.sha256).toBe(f.nextSha);
      expect(afterPin?.assignmentVersion).toBe(2);
    });

    it("rejects confirmUpdatedReferenceAndResume on untrusted or mismatched canonical source, dimension/MIME/signature mismatch, TOCTOU drift, existing operation, shared ref, and missing reload confirmation", async () => {
      const untrustedHost = await setupDriftFixture({
        candidateGalleryUrlOverride: "https://evil.example/asb/spoofed=s1600-rw",
      });
      await expect(
        untrustedHost.client.request("flow.videoQueue.confirmUpdatedReferenceAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: untrustedHost.shot2RefId,
          expectedSavedSha256: untrustedHost.origSha,
          expectedCandidateSha256: untrustedHost.nextSha,
        }),
      ).rejects.toMatchObject({ code: "reference_origin_unsupported" });

      const mismatchedAssetUrl = await setupDriftFixture({
        candidateGalleryUrlOverride: "https://flow-content.google/image/99999999-9999-4999-8999-999999999999",
      });
      await expect(
        mismatchedAssetUrl.client.request("flow.videoQueue.confirmUpdatedReferenceAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: mismatchedAssetUrl.shot2RefId,
          expectedSavedSha256: mismatchedAssetUrl.origSha,
          expectedCandidateSha256: mismatchedAssetUrl.nextSha,
        }),
      ).rejects.toMatchObject({ code: "reference_media_id_mismatch" });

      const wrongDims = await setupDriftFixture({ candidateWidth: 800, candidateHeight: 600 });
      await expect(
        wrongDims.client.request("flow.videoQueue.confirmUpdatedReferenceAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: wrongDims.shot2RefId,
          expectedSavedSha256: wrongDims.origSha,
          expectedCandidateSha256: wrongDims.nextSha,
        }),
      ).rejects.toMatchObject({ code: "reference_dimensions_mismatch" });

      const wrongMime = await setupDriftFixture({ candidateMimeType: "image/jpeg" });
      await expect(
        wrongMime.client.request("flow.videoQueue.confirmUpdatedReferenceAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: wrongMime.shot2RefId,
          expectedSavedSha256: wrongMime.origSha,
          expectedCandidateSha256: wrongMime.nextSha,
        }),
      ).rejects.toMatchObject({ code: "reference_mime_mismatch" });

      const badSignature = await setupDriftFixture({ updatedWebp: new Uint8Array([9, 9, 9, 9, 9, 9]) });
      await expect(
        badSignature.client.request("flow.videoQueue.confirmUpdatedReferenceAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: badSignature.shot2RefId,
          expectedSavedSha256: badSignature.origSha,
          expectedCandidateSha256: badSignature.nextSha,
        }),
      ).rejects.toMatchObject({ code: "reference_signature_invalid" });

      const toctouDrift = await setupDriftFixture();
      toctouDrift.setLiveCaptureBytes(makeWebp(7, 8, 9, 10, 11, 12));
      await expect(
        toctouDrift.client.request("flow.videoQueue.confirmUpdatedReferenceAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: toctouDrift.shot2RefId,
          expectedSavedSha256: toctouDrift.origSha,
          expectedCandidateSha256: toctouDrift.nextSha,
        }),
      ).rejects.toMatchObject({ code: "candidate_bytes_changed_since_diagnostic" });

      const existingOp = await setupDriftFixture({ existingOpOnFailed: true });
      await expect(
        existingOp.client.request("flow.videoQueue.confirmUpdatedReferenceAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: existingOp.shot2RefId,
          expectedSavedSha256: existingOp.origSha,
          expectedCandidateSha256: existingOp.nextSha,
        }),
      ).rejects.toMatchObject({ code: "failed_item_has_existing_operation" });

      const sharedRef = await setupDriftFixture({ sharedRefAcrossShots: true });
      await expect(
        sharedRef.client.request("flow.videoQueue.confirmUpdatedReferenceAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: sharedRef.shot2RefId,
          expectedSavedSha256: sharedRef.origSha,
          expectedCandidateSha256: sharedRef.nextSha,
        }),
      ).rejects.toMatchObject({ code: "shared_reference_id_not_recoverable" });

      const reloaded = await setupDriftFixture({ reloadedDocumentId: "flow-document-reloaded" });
      await expect(
        reloaded.client.request("flow.videoQueue.confirmUpdatedReferenceAndResume", {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: reloaded.shot2RefId,
          expectedSavedSha256: reloaded.origSha,
          expectedCandidateSha256: reloaded.nextSha,
        }),
      ).rejects.toMatchObject({ code: "flow_same_account_confirmation_required" });

      const rebound = await reloaded.client.request(
        "flow.videoQueue.confirmUpdatedReferenceAndResume",
        {
          preparedBatchId: batchId,
          expectedRevision: 3,
          expectedReferenceId: reloaded.shot2RefId,
          expectedSavedSha256: reloaded.origSha,
          expectedCandidateSha256: reloaded.nextSha,
          confirmSameAccount: true,
        },
      ) as { state: string; executionDocumentRebind?: { toDocumentId: string } };
      expect(rebound.state).toBe("sent");
      expect(rebound.executionDocumentRebind?.toDocumentId).toBe("flow-document-reloaded");
    });
  });

  describe("Flow video Split-Window & background waiting_for_tab integration", () => {
    const makeWebpBytes = (...tail: number[]) =>
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, ...tail]);
    it("holds in waiting_for_tab on hidden picker pre-Add failure and automatically attaches & dispatches via onTargetVisible when tab becomes visible", async () => {
      const database = createMemoryRepositoryDatabase();
      let nowClock = 5_000_000;
      const repositories = new ExtensionRepositories(database, () => nowClock++);
      const shot1Bytes = makeWebpBytes(1, 2, 3);
      const shot1Sha = await sha256Bytes(shot1Bytes);
      const refId = "00000000-0000-4000-8000-000000000201";
      const mediaId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const localBatchId = "prepared:default:waiting-for-tab-integration";
      const targetUrl = `https://flow.google.com/project/${projectId}`;

      await database.pinnedReferenceMedia.put({
        assignmentId: "default:img:1",
        referenceId: refId,
        captureOperationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        workspaceId: "default",
        batchId: "img-batch",
        batchSourceHash: "a".repeat(64),
        shotId: "1",
        promptHash: "c".repeat(64),
        selectionVersion: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        assignmentVersion: 1,
        flowProjectId: projectId,
        tabId,
        canonicalTarget: targetUrl,
        documentId,
        providerAssetId: mediaId,
        observedSourceSha256: await sha256Hex("https://flow.google.com/asb/vis_shot1"),
        sha256: shot1Sha,
        mimeType: "image/webp",
        byteSize: shot1Bytes.byteLength,
        width: 1376,
        height: 768,
        capturedAt: 1,
        acquisitionProvenance: "verified_flow_document_same_origin_fetch",
        qualityProvenance: "observed_resource_original_bytes_no_upscale",
        bytes: new Blob([shot1Bytes.slice().buffer as ArrayBuffer], { type: "image/webp" }),
      });

      const rawJsonBody = JSON.stringify({ shot_id: "1", prompt_type: "video", scene: "Visible check" });
      const contentHash = await sha256Hex(rawJsonBody);
      await database.preparedVideoBatches.put({
        id: localBatchId,
        requestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        workspaceId: "default",
        preparedAt: 1,
        videoBatchId: "video-src-vis",
        videoSourceHash: contentHash,
        videoSourceText: rawJsonBody,
        imageSourceBatchId: "img-batch",
        imageSourceBatchHash: "f".repeat(64),
        destination: "Flow",
        target: {
          provider: "Flow",
          tabId,
          canonicalTarget: targetUrl,
          projectId,
          documentId,
          verification: "verified",
          verifiedAt: 1,
        },
        manualSettingsDeclaration: {
          confirmationId: "confirm-vis",
          confirmedAt: 1,
          destination: "Flow",
          declaredDurationSeconds: 8,
          tabId,
          canonicalTarget: targetUrl,
          projectId,
          documentId,
        },
        status: "prepared",
        itemCount: 1,
        items: [
          {
            itemId: "import:default:video:item:0",
            order: 0,
            shotId: "1",
            canonicalShotId: "1",
            rawJsonBody,
            contentHash,
            sourceSpan: { start: 0, end: rawJsonBody.length },
            reference: {
              referenceId: refId,
              assignmentVersion: 1,
              sha256: shot1Sha,
              mimeType: "image/webp",
              byteSize: shot1Bytes.byteLength,
              width: 1376,
              height: 768,
              capturedAt: 1,
            },
          },
        ],
        createdAt: 1,
        updatedAt: 1,
      });

      await database.selectedTargets.put({
        provider: "Flow",
        tabId,
        canonicalTarget: targetUrl,
        title: "Flow Project",
        verification: "verified",
        connectionState: "verified",
        reconnectEnabled: true,
        revision: 1,
        updatedAt: 1,
        verificationBinding: {
          provider: "Flow",
          tabId,
          canonicalTarget: targetUrl,
          projectId,
          documentId,
          verifiedAt: 1,
          extensionBuildId: BUILD_ID,
          extensionProtocolVersion: PROTOCOL_VERSION,
          connectorBuildId: BUILD_ID,
          connectorProtocolVersion: CONNECTOR_PROTOCOL_VERSION,
        },
      });

      let tabHidden = true;
      let pickerClicks = 0;
      const activateCalls = vi.fn(async () => ({ complete: true, pressAttempted: true, releaseAttempted: true }));
      const executeScript = vi.fn(async (input: unknown) => {
        const injection = input as MockInjection;
        if (injection.func === flowVideoGalleryCandidateInPage) {
          return [{
            documentId,
            result: {
              ok: true,
              href: targetUrl,
              candidate: { id: mediaId, url: "https://flow.google.com/asb/vis_shot1=s1600-rw" },
            },
          }];
        }
        if (injection.func === flowResolveOriginalImageUrlInPage) {
          return [{
            documentId,
            result: {
              ok: true,
              opened: true,
              url: "https://flow.google.com/asb/vis_shot1=s1600-rw",
              href: `${targetUrl}/edit/12345`,
              observedUrls: ["https://flow.google.com/asb/vis_shot1=s1600-rw"],
              observedCandidates: [{ url: "https://flow.google.com/asb/vis_shot1=s1600-rw", sourceKind: "observed_detail_image", width: 1376, height: 768 }],
            },
          }];
        }
        if (injection.func === flowRestoreGalleryAfterOriginalResolutionInPage) {
          return [{ documentId, result: { ok: true, href: targetUrl } }];
        }
        if (injection.func === flowReferenceCaptureInPage) {
          return [{
            documentId,
            result: {
              ok: true,
              data: Buffer.from(shot1Bytes).toString("base64"),
              mimeType: "image/webp",
              width: 1376,
              height: 768,
              byteLength: shot1Bytes.byteLength,
              redirectOriginValid: true,
            },
          }];
        }
        if (injection.func === flowVideoAttachmentStructurePreflightInPage) {
          return [{ documentId, result: { ok: true, href: targetUrl } }];
        }
        if (injection.func === flowVideoAttachmentActionInPage) {
          pickerClicks += 1;
          if (tabHidden) {
            return [{ documentId, result: { ok: false, reason: "picker_selected_preview_mismatch" } }];
          }
          return [{ documentId, result: { ok: true, already: false } }];
        }
        if (injection.func === inspectFlowVideoReferenceInPage) {
          return [{
            documentId,
            result: {
              href: targetUrl,
              composerCount: 1,
              chips: [{ busy: "false", urls: ["https://flow.google.com/asb/vis_shot1=s1600-rw"], url: "https://flow.google.com/asb/vis_shot1=s1600-rw" }],
            },
          }];
        }
        // Visibility probe () => document.visibilityState === "hidden"
        return [{ documentId, result: tabHidden }];
      });

      const attachmentHandler = createFlowVideoAttachmentHandler({
        repositories,
        scripting: { executeScript },
        getTab: async () => ({ id: tabId, url: targetUrl }),
        revalidate: async () => undefined,
      });
      const generateHandler = createFlowVideoGenerateHandler({
        repositories,
        scripting: { executeScript },
        getTab: async () => ({ id: tabId, url: targetUrl }),
        revalidate: async () => undefined,
        promptPort: {
          getSelection: async () => ({ tabId, canonicalTarget: targetUrl }),
          getTab: async () => ({ tabId, provider: "Flow", projectId, canonicalTarget: targetUrl, title: "Flow", url: targetUrl }),
          hasRequiredApis: () => true,
          hasDebuggerPermission: async () => true,
          attach: async () => undefined,
          sendCommand: async () => ({}),
          detach: async () => undefined,
          captureFrame: async () => ({ frameId: "f1", loaderId: "l1", url: targetUrl, documentId, senderFrameId: 0 }),
          readFrame: async () => ({ frameId: "f1", loaderId: "l1", url: targetUrl, documentId, senderFrameId: 0 }),
        },
        enterPrompt: async (text) => ({
          outcome: "filled",
          stage: "settled-readback",
          code: "fill_verified",
          message: "ok",
          connectorReachable: true,
          composer: "identified",
          methodCompatible: true,
          fillVerified: true,
          generationAvailable: false,
          inputMethod: "CDP Input.insertText",
          expectedCodeUnits: text.length,
          expectedUtf8Bytes: text.length,
          expectedSha256: contentHash,
          immediateMatch: true,
          settledMatch: true,
          stableReadback: true,
          elapsedMs: 10,
        }),
        inspectGenerate: async () => ({
          composer: "identified",
          exactPrompt: true,
          generate: "identified",
          buttonObjectId: "btn-1",
        }),
        buttonPosition: async () => ({ x: 100, y: 200 }),
        activate: activateCalls,
        now: () => nowClock++,
      });
      const queueHandler = createFlowVideoQueueHandler({
        repositories,
        alarms: { create: vi.fn(), clear: vi.fn() } as never,
        attachReference: (pBatchId, pItemId) => attachmentHandler.attach(pBatchId, pItemId),
        generateOnce: (pBatchId, pItemId) => generateHandler.generateOnce(pBatchId, pItemId),
        revalidate: async () => undefined,
        now: () => nowClock++,
      });

      const hiddenQueue = await queueHandler.start(localBatchId);
      expect(hiddenQueue.state).toBe("waiting_for_tab");
      expect(hiddenQueue.pauseReason).toBe("flow_waiting_for_tab");
      expect(hiddenQueue.items[0]?.state).toBe("pending");
      const opAfterHidden = await repositories.getFlowVideoAttachmentOperation(`${localBatchId}:import:default:video:item:0`);
      expect(opAfterHidden?.status).toBe("blocked");
      expect(opAfterHidden?.preAddReconciliationEvidence?.addClickAttempted).toBe(false);
      expect(activateCalls).not.toHaveBeenCalled();

      // Switch to split-window / visible Flow tab and wake automatically
      tabHidden = false;
      await queueHandler.onTargetVisible(tabId);
      const sentQueue = await queueHandler.get(localBatchId);
      expect(sentQueue?.state).toBe("sent");
      expect(sentQueue?.items[0]?.state).toBe("sent");
      expect(pickerClicks).toBe(2);
      expect(activateCalls).toHaveBeenCalledTimes(1);

      // Post-Add uncertain failure never transitions to waiting_for_tab even when tab is hidden
      tabHidden = true;
      await repositories.putFlowVideoAttachmentOperation({
        id: `${localBatchId}:uncertain-post-add`,
        preparedBatchId: localBatchId,
        itemId: "uncertain-post-add",
        referenceId: refId,
        status: "uncertain",
        reason: "attachment_uncertain",
        updatedAt: nowClock++,
      });
      const postAddOp = await attachmentHandler.attach(localBatchId, "uncertain-post-add");
      expect(postAddOp.status).toBe("blocked");
      expect(postAddOp.status).not.toBe("waiting_for_tab");
    });
  });
});
