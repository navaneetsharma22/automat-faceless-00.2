import { BUILD_ID, PROTOCOL_VERSION } from "./buildInfo";
import type { AppRequest } from "./schemas";
import type { VidsVideoGenerationOperation } from "../domain/jobs/vidsVideoGeneration";

export { BUILD_ID, PROTOCOL_VERSION };
export const FOUNDATION_WORKER_RESTARTED =
  "AUTOMAT_FOUNDATION_WORKER_RESTARTED";
export const CONNECTION_STATE_CHANGED_MESSAGE =
  "AUTOMAT_CONNECTION_STATE_CHANGED";
export {
  AppRequestSchema,
  AppResponseSchema,
  PromptBatchSnapshotSchema,
} from "./schemas";
export type { AppRequest, AppResponse, FailureCategory } from "./schemas";

export type RequestPayloads = {
  "foundation.ping": Record<string, never>;
  "promptDraft.put": { id: string; kind: "image" | "video"; rawText: string };
  "promptDraft.get": { id: string };
  "promptBatch.put": {
    workspaceId: string;
    kind: "image" | "video";
    sourceText: string;
  };
  "promptBatch.get": { workspaceId: string; kind: "image" | "video" };
  "imageQueue.createTimed": {
    workspaceId: string;
    queueId: string;
    settingsConfirmation: {
      confirmationId: string;
      confirmedAt: number;
      tabId: number;
      projectId: string;
      canonicalTarget: string;
      declaredVariantCount: number;
    };
  };
  "imageQueue.get": { queueId: string };
  "imageQueue.start": { queueId: string };
  "imageQueue.pause": { queueId: string; expectedRevision: number };
  "imageQueue.resume": { queueId: string; expectedRevision: number };
  "imageQueue.stop": { queueId: string; expectedRevision: number };
  "imageQueue.list": { workspaceId: string };
  "imageQueue.inspectReadback": { queueId: string; order?: number };
  "imageQueue.retryBlocked": {
    queueId: string;
    expectedRevision: number;
    order: number;
  };
  "connections.recordSelection": {
    provider: "Flow" | "Vids";
    tabId: number;
    canonicalTarget: string;
  };
  "connections.getSelection": { provider: "Flow" | "Vids" };
  "connections.revalidate": {
    provider: "Flow" | "Vids";
    enableReconnect?: boolean;
  };
  "connections.setReconnectIntent": {
    provider: "Flow" | "Vids";
    enabled: boolean;
  };
  "vids.timelineReady.get": Record<string, never>;
  "vids.timelineReady.declare": {
    documentId: string;
    canonicalTarget: string;
    tabId: number;
    sceneOrderConfirmed: true;
    documentSavedConfirmed: true;
  };
  "vids.timelineReady.invalidate": { expectedDocumentId?: string };
  "vids.download.arm": Record<string, never>;
  "vids.download.recoverUnknown": { expectedAttemptId: string; expectedDocumentId: string };
  "vids.download.get": Record<string, never>;
  "vids.download.reconcile": Record<string, never>;
  "flow.prompt.fill": { workspaceId: string; promptHash: string };
  "flow.image.generateOnce": {
    workspaceId: string;
    promptHash: string;
    settingsConfirmation: {
      confirmationId: string;
      confirmedAt: number;
      tabId: number;
      projectId: string;
      canonicalTarget: string;
      declaredVariantCount: number;
    };
    countMode:
      | {
          mode: "new_empty_project";
          countSessionId: string;
          startingImageCount: 0;
        }
      | {
          mode: "existing_project";
          countSessionId: string;
          startingImageCount: number;
          userConfirmed: true;
        };
  };
  "flow.image.checkReadiness": {
    countMode:
      | {
          mode: "new_empty_project";
          countSessionId: string;
          startingImageCount: 0;
        }
      | {
          mode: "existing_project";
          countSessionId: string;
          startingImageCount: number;
          userConfirmed: boolean;
        };
  };
  "flow.image.getCountDecision": { attemptId: string };
  "flow.image.inspectCountBlockers": Record<string, never>;
  "flow.image.rebaselineForNewPrompt": {
    oldAttemptId: string;
    workspaceId: string;
    promptHash: string;
    countSessionId: string;
    startingImageCount: number;
    userConfirmed: true;
  };
  "preferences.getTheme": Record<string, never>;
  "preferences.setTheme": { theme: "light" | "dark" };
  "flow.reference.startSelection": {
    workspaceId: string;
    batchId: string;
    shotId: string;
  };
  "flow.reference.cancelSelection": { sessionId: string };
  "flow.reference.getState": { workspaceId: string };
  "flow.reference.clearCandidate": { workspaceId: string; shotId: string };
  "flow.reference.listCandidates": { sessionId: string };
  "flow.reference.chooseCandidate": {
    sessionId: string;
    candidateId: string;
  };
  "flow.reference.getPreview": {
    sessionId: string;
    candidateId: string;
    previewId: string;
  };
  "flow.reference.cancelPreview": { sessionId: string; previewId: string };
  "flow.reference.capture": {
    workspaceId: string;
    batchId: string;
    shotId: string;
    selectionVersion: string;
    expectedAssignmentVersion: number;
    captureOperationId: string;
  };
  "flow.reference.cancelCapture": { captureOperationId: string };
  "flow.reference.getCaptureStatus": { captureOperationId: string };
  "flow.reference.getSavedReference": { referenceId: string };
  "videoBatch.prepare": {
    workspaceId: string;
    requestId: string;
    destination: "Flow" | "Vids";
    imageSourceBatchId: string;
    manualSettingsDeclaration: {
      confirmationId: string;
      confirmedAt: number;
      destination: "Flow" | "Vids";
      declaredDurationSeconds: number;
      tabId: number;
      canonicalTarget: string;
      projectId?: string;
      documentId?: string;
    };
    expectedVideoSourceHash?: string;
    expectedImageSourceHash?: string;
    expectedReferenceVersions?: Array<{
      canonicalShotId: string;
      referenceId: string;
      assignmentVersion: number;
    }>;
  };
  "videoBatch.getPrepared": {
    workspaceId: string;
  };
  "flow.video.attachReference": { preparedBatchId: string; itemId: string };
  "vids.video.attachReference": { preparedBatchId: string; itemId: string };
  "vids.video.getAttachmentStatus": { preparedBatchId: string; itemId: string };
  "vids.video.getReferencePreview": { preparedBatchId: string; itemId: string };
  "vids.video.generateOnce": { preparedBatchId: string; itemId: string };
  "vids.video.getGenerationStatus": { preparedBatchId: string; itemId: string };
  "vids.video.recoverPreActivationFailure": { expected: VidsVideoGenerationOperation };
  "vids.videoQueue.get": { preparedBatchId: string };
  "vids.videoQueue.start": { preparedBatchId: string };
  "vids.videoQueue.pause": { preparedBatchId: string; expectedRevision: number };
  "vids.videoQueue.resume": { preparedBatchId: string; expectedRevision: number; confirmSameAccount?: boolean };
  "vids.videoQueue.stop": { preparedBatchId: string; expectedRevision: number };
  "vids.videoQueue.inspectTransition": { preparedBatchId: string; itemId: string };
  "flow.video.inspectReferenceBytes": { preparedBatchId: string; itemId: string };
  "flow.video.verifyAttachedReference": { preparedBatchId: string; itemId: string };
  "flow.video.generateOnce": { preparedBatchId: string; itemId: string };
  "flow.video.getAttachmentStatus": { preparedBatchId: string; itemId: string };
  "flow.videoQueue.get": { preparedBatchId: string };
  "flow.videoQueue.start": { preparedBatchId: string };
  "flow.videoQueue.pause": { preparedBatchId: string; expectedRevision: number };
  "flow.videoQueue.resume": { preparedBatchId: string; expectedRevision: number; confirmSameAccount?: boolean };
  "flow.videoQueue.recheckAndResume": { preparedBatchId: string; expectedRevision: number; confirmSameAccount?: boolean };
  "flow.videoQueue.confirmUpdatedReferenceAndResume": {
    preparedBatchId: string;
    expectedRevision: number;
    expectedReferenceId: string;
    expectedSavedSha256: string;
    expectedCandidateSha256: string;
    confirmSameAccount?: boolean;
  };
  "flow.videoQueue.retryPreAddPickerFailure": { preparedBatchId: string; expectedRevision: number; confirmSameAccount?: boolean };
  "flow.videoQueue.verifyAttachedReferenceAndContinue": { preparedBatchId: string; expectedRevision: number; confirmSameAccount?: boolean };
  "flow.videoQueue.reconcilePreAddFailure": { preparedBatchId: "prepared:default:1235934d-8b2d-43b9-990c-8e103413d179"; expectedRevision: number };
  "flow.videoQueue.stop": { preparedBatchId: string; expectedRevision: number };
  "flow.video.reconcilePreClickFailure": {
    preparedBatchId: string;
    itemId: string;
    expectedStatus: "uncertain";
    expectedReason: "composer_unsupported";
    expectedReferenceId: string;
    expectedUpdatedAt: number;
  };
  "flow.downloadDiagnostic.arm": { identityCaptureEnabled?: boolean };
  "flow.downloadDiagnostic.stop": Record<string, never>;
  "flow.downloadDiagnostic.get": Record<string, never>;
  "flow.clipImport.importCurrent": Record<string, never>;
  "flow.clipImport.list": Record<string, never>;
  "flow.projectVideos.import.start": { singleCardCheck?: boolean };
  "flow.projectVideos.import.get": Record<string, never>;
  "flow.projectVideos.import.cancel": Record<string, never>;
  "flow.clipDownloadProof.inspect": { recordId: string };
  "flow.clipDownloadProof.arm": { recordId: string };
  "flow.clipDownload.start": { recordId: string; allowNewAttempt?: boolean };
};

export type RequestTypes = keyof RequestPayloads;

export type MessageTransport = {
  sendMessage: (message: AppRequest) => Promise<unknown>;
};

export type FoundationClientOptions = {
  buildId?: string;
  timeoutMs?: Partial<Record<RequestTypes, number>>;
  onPending?: (requestId: string, type: RequestTypes) => void;
  makeRequestId?: () => string;
};

export const DEFAULT_TIMEOUT_MS: Record<RequestTypes, number> = {
  "foundation.ping": 3000,
  "promptDraft.put": 15000,
  "promptDraft.get": 5000,
  "promptBatch.put": 30_000,
  "promptBatch.get": 30_000,
  "imageQueue.createTimed": 30_000,
  "imageQueue.get": 10_000,
  "imageQueue.start": 30_000,
  "imageQueue.pause": 10_000,
  "imageQueue.resume": 30_000,
  "imageQueue.stop": 10_000,
  "imageQueue.list": 10_000,
  "imageQueue.inspectReadback": 15_000,
  "imageQueue.retryBlocked": 30_000,
  "connections.recordSelection": 5000,
  "connections.getSelection": 5000,
  "connections.revalidate": 10_000,
  "connections.setReconnectIntent": 5000,
  "vids.timelineReady.get": 3000,
  "vids.timelineReady.declare": 15000,
  "vids.timelineReady.invalidate": 5000,
  "vids.download.arm": 15000,
  "vids.download.recoverUnknown": 15000,
  "vids.download.get": 3000,
  "vids.download.reconcile": 10000,
  "flow.prompt.fill": 20_000,
  "flow.image.generateOnce": 30_000,
  "flow.image.checkReadiness": 15_000,
  "flow.image.getCountDecision": 10_000,
  "flow.image.inspectCountBlockers": 10_000,
  "flow.image.rebaselineForNewPrompt": 20_000,
  "preferences.getTheme": 3000,
  "preferences.setTheme": 3000,
  "flow.reference.startSelection": 15_000,
  "flow.reference.cancelSelection": 5000,
  "flow.reference.getState": 5000,
  "flow.reference.clearCandidate": 5000,
  "flow.reference.listCandidates": 10_000,
  "flow.reference.chooseCandidate": 10_000,
  "flow.reference.getPreview": 15_000,
  "flow.reference.cancelPreview": 5000,
  "flow.reference.capture": 45_000,
  "flow.reference.cancelCapture": 5000,
  "flow.reference.getCaptureStatus": 5000,
  "flow.reference.getSavedReference": 15_000,
  "videoBatch.prepare": 30_000,
  "videoBatch.getPrepared": 10_000,
  "flow.video.attachReference": 45_000,
  "vids.video.attachReference": 45_000,
  "vids.video.getAttachmentStatus": 5_000,
  "vids.video.getReferencePreview": 15_000,
  "vids.video.generateOnce": 60_000,
  "vids.video.getGenerationStatus": 5_000,
  "vids.video.recoverPreActivationFailure": 30_000,
  "vids.videoQueue.get": 10_000,
  "vids.videoQueue.start": 30_000,
  "vids.videoQueue.pause": 10_000,
  "vids.videoQueue.resume": 30_000,
  "vids.videoQueue.stop": 10_000,
  "vids.videoQueue.inspectTransition": 30_000,
  "flow.video.inspectReferenceBytes": 60_000,
  "flow.video.verifyAttachedReference": 10_000,
  "flow.video.generateOnce": 45_000,
  "flow.video.getAttachmentStatus": 5_000,
  "flow.videoQueue.get": 10_000,
  "flow.videoQueue.start": 45_000,
  "flow.videoQueue.pause": 10_000,
  "flow.videoQueue.resume": 45_000,
  "flow.videoQueue.recheckAndResume": 60_000,
  "flow.videoQueue.confirmUpdatedReferenceAndResume": 60_000,
  "flow.videoQueue.retryPreAddPickerFailure": 60_000,
  "flow.videoQueue.verifyAttachedReferenceAndContinue": 90_000,
  "flow.videoQueue.reconcilePreAddFailure": 30_000,
  "flow.videoQueue.stop": 10_000,
  "flow.video.reconcilePreClickFailure": 5_000,
  "flow.downloadDiagnostic.arm": 30_000,
  "flow.downloadDiagnostic.stop": 10_000,
  "flow.downloadDiagnostic.get": 5_000,
  "flow.clipImport.importCurrent": 15_000,
  "flow.clipImport.list": 5_000,
  "flow.projectVideos.import.start": 15_000,
  "flow.projectVideos.import.get": 5_000,
  "flow.projectVideos.import.cancel": 5_000,
  "flow.clipDownloadProof.inspect": 15_000,
  "flow.clipDownloadProof.arm": 30_000,
  "flow.clipDownload.start": 30_000,
};

export function makeRequest<T extends RequestTypes>(
  type: T,
  payload: RequestPayloads[T],
  requestId: string,
  buildId: string = BUILD_ID,
): AppRequest {
  return {
    protocolVersion: PROTOCOL_VERSION,
    buildId,
    requestId,
    type,
    payload,
  } as AppRequest;
}
