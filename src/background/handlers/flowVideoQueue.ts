import type {
  FlowVideoExecutionRebind,
  FlowVideoExistingChipDiagnostic,
  FlowVideoPickerDiagnostic,
  FlowVideoQueueItem,
  FlowVideoQueueRecord,
} from "../../domain/jobs/videoQueue";
import type { ReferenceByteComparisonDiagnostic } from "../../domain/media/references";
import {
  FLOW_VIDEO_PRE_INTENT_REFERENCE_REASONS,
  isFlowVideoPickerPreAddReason,
  isFlowVideoPreAddRetryReason,
  isFlowVideoPostAddAttachmentReason,
  isFlowVideoPostAddRecoveryReason,
  nextVideoDispatchAt,
  nextVideoReadinessDeadline,
  VIDEO_QUEUE_DISPATCH_GAP_MS,
} from "../../domain/jobs/videoQueue";
import type { ExtensionRepositories } from "../../storage/repositories";
import { PreparedVideoBatchRecordSchema } from "../../shared/schemas";
import type { PreparedVideoBatchRecord } from "../../domain/batches/types";
import type { FlowVideoAttachmentOperation } from "../../storage/db";
import { ReferenceAssignmentRecordSchema, sha256Bytes } from "../../domain/media/references";
import { createQueueAlarmRuntime } from "../scheduler";
import { FlowVideoStartupReconciliationError } from "../flowVideoAlarmLifecycle";
import { BUILD_ID, PROTOCOL_VERSION } from "../../shared/buildInfo";
import { CONNECTOR_PROTOCOL_VERSION } from "../../platforms/shared/contracts";

export const FLOW_VIDEO_QUEUE_ALARM_PREFIX = "automat-flow-video-queue:";
const PRE_INTENT_RECOVERY_REASONS = new Set([
  // Byte mismatches keep their dedicated read-only recheck path; a plain
  // Resume must not replay a known-different candidate.
  ...FLOW_VIDEO_PRE_INTENT_REFERENCE_REASONS.filter(
    (reason) => reason !== "candidate_bytes_mismatch",
  ),
  "target_changed",
  "candidate_missing",
  "candidate_search_incomplete",
]);
const HISTORIC_SHOT_ONE_BATCH = "prepared:default:1235934d-8b2d-43b9-990c-8e103413d179";
const HISTORIC_SHOT_ONE_ITEM = "import:default:video:item:0";
const HISTORIC_SHOT_TWO_BATCH = "prepared:default:1235934d-8b2d-43b9-990c-8e103413d179";
const HISTORIC_SHOT_TWO_ITEM = "import:default:video:item:1";
const HISTORIC_SHOT_TWO_REFERENCE = "e8c9315f-f79a-45c6-8184-4fddfce541ce";
const HISTORIC_SHOT_TWO_UPDATED_AT = 1793616678655;

export type FlowVideoQueueView = FlowVideoQueueRecord;

export function createFlowVideoQueueHandler(input: {
  repositories: ExtensionRepositories;
  alarms: Pick<typeof chrome.alarms, "create" | "clear">;
  attachReference: (preparedBatchId: string, itemId: string) => Promise<{
    status: string;
    reason?: string;
    diagnostic?: ReferenceByteComparisonDiagnostic;
    existingChipDiagnostic?: FlowVideoExistingChipDiagnostic;
    pickerDiagnostic?: FlowVideoPickerDiagnostic;
  }>;
  generateOnce: (preparedBatchId: string, itemId: string) => Promise<{ status: string; reason?: string; readinessDisabled?: boolean; attemptId?: string }>;
  revalidate?: (preparedBatchId: string) => Promise<string | undefined>;
  inspectReferenceBytes?: (preparedBatchId: string, itemId: string) => Promise<{
    status: string; reason?: string; matches?: boolean;
    diagnostic?: ReferenceByteComparisonDiagnostic;
  }>;
  captureUpdatedSameIdentityReferenceBytes?: (input: {
    preparedBatchId: string;
    itemId: string;
    expectedSavedSha256: string;
    expectedCandidateSha256: string;
  }) => Promise<{
    status: "captured" | "blocked";
    reason?: string;
    bytes?: Uint8Array;
    sha256?: string;
    mimeType?: "image/jpeg" | "image/png" | "image/webp" | "image/avif" | "image/gif";
    byteSize?: number;
    width?: number;
    height?: number;
    documentId?: string;
    observedSourceSha256?: string;
    acquisitionProvenance?: "verified_flow_document_same_origin_fetch" | "verified_flow_document_extension_fetch";
    pinned?: Awaited<ReturnType<ExtensionRepositories["getReferenceById"]>>;
    batch?: PreparedVideoBatchRecord;
    item?: PreparedVideoBatchRecord["items"][number];
    queue?: FlowVideoQueueRecord;
  }>;
  now?: () => number;
}) {
  const now = input.now ?? Date.now;
  const alarms = createQueueAlarmRuntime({ alarms: input.alarms, prefix: FLOW_VIDEO_QUEUE_ALARM_PREFIX, now });
  const queueIdFor = (batchId: string) => `flow-video:${batchId}`;
  const generationMatches = (
    batch: PreparedVideoBatchRecord,
    item: PreparedVideoBatchRecord["items"][number],
    generation: NonNullable<FlowVideoAttachmentOperation["videoGeneration"]>,
    rebound?: FlowVideoExecutionRebind,
  ) => generation.preparedBatchId === batch.id && generation.itemId === item.itemId &&
    generation.canonicalShotId === item.canonicalShotId && generation.promptHash === item.contentHash &&
    generation.referenceId === item.reference.referenceId && generation.tabId === (rebound?.toTabId ?? batch.target.tabId) &&
    generation.projectId === batch.target.projectId && generation.canonicalTarget === batch.target.canonicalTarget &&
    (generation.documentId === (rebound?.toDocumentId ?? batch.target.documentId) ||
     (rebound !== undefined && generation.documentId === rebound.fromDocumentId));

  async function makeQueue(preparedBatchId: string): Promise<FlowVideoQueueRecord> {
    const old = await input.repositories.getFlowVideoQueue(queueIdFor(preparedBatchId));
    if (old) return old;
    const batch = PreparedVideoBatchRecordSchema.safeParse(await input.repositories.getPreparedVideoBatchById(preparedBatchId));
    if (!batch.success || batch.data.id !== preparedBatchId || batch.data.destination !== "Flow") throw new Error("prepared_flow_batch_invalid");
    const at = now();
    const items: FlowVideoQueueItem[] = [];
    for (const [order, item] of batch.data.items.entries()) {
      const historicalShotOne = batch.data.id === HISTORIC_SHOT_ONE_BATCH && item.itemId === HISTORIC_SHOT_ONE_ITEM;
      const operation = await input.repositories.getFlowVideoAttachmentOperation(`${preparedBatchId}:${item.itemId}`);
      const generation = operation?.videoGeneration;
      const generationBound = Boolean(generation && generationMatches(batch.data, item, generation));
      const dispatched = generation?.state === "dispatched" && generationBound ? generation : undefined;
      const priorIntent = generation && (generation.state !== "dispatched" || !generationBound) ? generation : undefined;
      items.push({
        itemId: item.itemId, order, shotId: item.canonicalShotId, referenceId: item.reference.referenceId, promptHash: item.contentHash,
        state: dispatched ? "sent" : priorIntent ? "uncertain" : historicalShotOne ? "uncertain" : "pending",
        ...(dispatched ? { attemptId: dispatched.attemptId, dispatchReceipt: { attemptId: dispatched.attemptId, storedAt: dispatched.updatedAt } } : {}),
        ...(priorIntent ? { attemptId: priorIntent.attemptId, reason: !generationBound ? "existing_generation_binding_mismatch" : priorIntent.reason ?? "existing_generation_no_replay" } : {}),
        ...(historicalShotOne && !dispatched && !priorIntent ? { reason: "historical_shot_one_requires_operation_verification" } : {}),
      });
    }
    const lastDispatchAt = items.reduce<number | null>((latest, item) => item.dispatchReceipt ? Math.max(latest ?? 0, item.dispatchReceipt.storedAt) : latest, null);
    return input.repositories.createFlowVideoQueue({
      queueId: queueIdFor(preparedBatchId), preparedBatchId, state: items.every((item) => item.state === "sent") ? "sent" : "ready",
      items, lastDispatchAt, nextActionAt: null, revision: 0, createdAt: at, updatedAt: at,
    });
  }

  async function save(queue: FlowVideoQueueRecord, patch: Partial<FlowVideoQueueRecord>) {
    const next = { ...queue, ...patch, revision: queue.revision + 1, updatedAt: now() };
    const saved = await input.repositories.updateFlowVideoQueue({ expectedRevision: queue.revision, next });
    if (!saved) throw new Error("flow_video_queue_revision_changed");
    return saved;
  }

  const schedule = (queue: FlowVideoQueueRecord) => alarms.schedule(queue.queueId,
    ["waiting_for_tab", "paused", "blocked", "stopped", "sent"].includes(queue.state) ? null : queue.nextActionAt);

  async function enterWaitingForTab(
    queue: FlowVideoQueueRecord,
    item: FlowVideoQueueItem,
    reason = "flow_waiting_for_tab",
    preserveReadiness?: { startedAt: number; deadlineAt: number },
  ) {
    const latest = (await input.repositories.getFlowVideoQueue(queue.queueId)) ?? queue;
    if (latest.state === "paused" || latest.state === "stopped") {
      await schedule(latest);
      return latest;
    }
    const saved = await save(latest, {
      state: "waiting_for_tab",
      pauseReason: reason,
      nextActionAt: null,
      items: latest.items.map((entry) =>
        entry.itemId === item.itemId
          ? preserveReadiness
            ? {
                ...entry,
                state: "waiting_for_generate" as const,
                readinessStartedAt: preserveReadiness.startedAt,
                readinessDeadlineAt: preserveReadiness.deadlineAt,
                reason,
              }
            : {
                ...entry,
                state: "pending" as const,
                reason,
              }
          : entry,
      ),
    });
    await schedule(saved);
    return saved;
  }

  async function fail(
    queue: FlowVideoQueueRecord,
    item: FlowVideoQueueItem,
    reason: string,
    uncertain: boolean,
    byteMismatchDiagnostic?: ReferenceByteComparisonDiagnostic,
    existingChipDiagnostic?: FlowVideoExistingChipDiagnostic,
    pickerDiagnostic?: FlowVideoPickerDiagnostic,
  ) {
    const latest = (await input.repositories.getFlowVideoQueue(queue.queueId)) ?? queue;
    const preserveControl = latest.state === "paused" || latest.state === "stopped";
    const saved = await save(latest, {
      items: latest.items.map((entry) =>
        entry.itemId === item.itemId
          ? {
              ...entry,
              state: uncertain ? ("uncertain" as const) : ("failed" as const),
              reason,
              ...(byteMismatchDiagnostic ? { byteMismatchDiagnostic } : {}),
              ...(existingChipDiagnostic ? { existingChipDiagnostic } : {}),
              ...(pickerDiagnostic ? { pickerDiagnostic } : {}),
            }
          : entry,
      ),
      state: preserveControl ? latest.state : "paused",
      pauseReason: preserveControl ? latest.pauseReason : reason,
      nextActionAt: null,
    });
    await schedule(saved);
    return saved;
  }

  async function persistReceipt(queue: FlowVideoQueueRecord, item: FlowVideoQueueItem, attemptId: string, storedAt: number) {
    const latest = await input.repositories.getFlowVideoQueue(queue.queueId);
    if (!latest) throw new Error("flow_video_queue_not_found");
    // A Pause/Stop received during activation is preserved while the durable receipt is still recorded.
    const sentItems = latest.items.map((entry) => entry.itemId === item.itemId
      ? { ...entry, state: "sent" as const, attemptId, dispatchReceipt: { attemptId, storedAt }, reason: undefined, readinessStartedAt: undefined, readinessDeadlineAt: undefined }
      : entry);
    const nextPending = sentItems.find((entry) => entry.state === "pending" || entry.state === "waiting_for_generate");
    const timedAt = nextPending ? nextVideoDispatchAt(storedAt, now()) : null;
    const preserveControl = latest.state === "paused" || latest.state === "stopped";
    const saved = await save(latest, {
      items: sentItems,
      lastDispatchAt: Math.max(latest.lastDispatchAt ?? 0, storedAt),
      state: preserveControl ? latest.state : nextPending ? "waiting" : "sent",
      pauseReason: preserveControl ? latest.pauseReason : undefined,
      nextActionAt: preserveControl ? null : timedAt,
    });
    await schedule(saved);
    return saved;
  }

  async function recoverPreIntentResolutionFailure(
    queue: FlowVideoQueueRecord,
    expectedRevision: number,
  ): Promise<FlowVideoQueueRecord | undefined> {
    const unresolved = queue.items.filter(
      (entry) => entry.state === "failed" || entry.state === "uncertain",
    );
    if (unresolved.length !== 1) return undefined;
    const failed = unresolved[0]!;
    // These failures are produced before the sole attachment action intent:
    // target_changed fails target validation, candidate_missing means a full
    // exact-ID gallery scan found no match, and candidate_search_incomplete
    // means the bounded scan could not establish presence or absence.
    // reference_origin_unsupported is also pre-intent: resource validation
    // happens before an attachment operation is claimed. The operation check
    // below still refuses recovery if any attachment/Generate intent exists.
    // reference_original_unavailable is emitted by the bounded in-page resolver
    // before resource acquisition or attachment intent as well.
    if (
      failed.state !== "failed" ||
      !PRE_INTENT_RECOVERY_REASONS.has(failed.reason ?? "")
    )
      return undefined;
    if (!input.revalidate) return undefined;

    const batchResult = PreparedVideoBatchRecordSchema.safeParse(
      await input.repositories.getPreparedVideoBatchById(queue.preparedBatchId),
    );
    if (
      !batchResult.success ||
      batchResult.data.id !== queue.preparedBatchId ||
      batchResult.data.destination !== "Flow"
    )
      return undefined;
    const batch = batchResult.data;
    const preparedItem = batch.items.find(
      (entry) => entry.itemId === failed.itemId,
    );
    if (
      !preparedItem ||
      preparedItem.reference.referenceId !== failed.referenceId ||
      preparedItem.contentHash !== failed.promptHash
    )
      return undefined;

    const readOperations = async () =>
      Promise.all(
        queue.items.map(async (entry) => ({
          id: `${queue.preparedBatchId}:${entry.itemId}`,
          operation:
            await input.repositories.getFlowVideoAttachmentOperation(
              `${queue.preparedBatchId}:${entry.itemId}`,
            ),
        })),
      );
    const operationsBefore = await readOperations();
    for (const { id, operation } of operationsBefore) {
      const entry = queue.items.find(
        (candidate) => `${queue.preparedBatchId}:${candidate.itemId}` === id,
      )!;
      if (entry.itemId === failed.itemId) {
        // The failure was produced before the sole attachment action intent.
        // Any operation or generation means replay is not authorized.
        if (operation !== undefined) return undefined;
        continue;
      }
      if (entry.state === "sent") {
        const sentItem = batch.items.find(
          (candidate) => candidate.itemId === entry.itemId,
        );
        const generation = operation?.videoGeneration;
        if (
          !sentItem ||
          generation?.state !== "dispatched" ||
          !generationMatches(batch, sentItem, generation, queue.executionDocumentRebind) ||
          entry.dispatchReceipt?.attemptId !== generation.attemptId
        )
          return undefined;
        continue;
      }
      if (entry.state !== "pending" || operation !== undefined) return undefined;
    }

    const targetBefore = await input
      .revalidate(queue.preparedBatchId)
      .catch(() => "target_revalidation_failed");
    if (targetBefore) return undefined;

    const latestQueue = await input.repositories.getFlowVideoQueue(
      queue.queueId,
    );
    if (
      !latestQueue ||
      latestQueue.revision !== expectedRevision ||
      latestQueue.state !== queue.state
    )
      return undefined;
    const latestFailed = latestQueue.items.find(
      (entry) => entry.itemId === failed.itemId,
    );
    if (
      !latestFailed ||
      latestFailed.state !== "failed" ||
      !PRE_INTENT_RECOVERY_REASONS.has(latestFailed.reason ?? "") ||
      latestFailed.referenceId !== failed.referenceId ||
      latestFailed.promptHash !== failed.promptHash
    )
      return undefined;
    const operationsAfter = await readOperations();
    if (JSON.stringify(operationsBefore) !== JSON.stringify(operationsAfter))
      return undefined;

    const updatedItems = latestQueue.items.map((entry) =>
      entry.itemId === failed.itemId
        ? {
            ...entry,
            state: "pending" as const,
            priorReason: entry.priorReason ?? entry.reason,
            reason: undefined,
          }
        : entry,
    );
    const nextRecord: FlowVideoQueueRecord = {
      ...latestQueue,
      items: updatedItems,
      state: "waiting",
      pauseReason: undefined,
      nextActionAt: nextVideoDispatchAt(latestQueue.lastDispatchAt, now()),
      revision: latestQueue.revision + 1,
      updatedAt: now(),
    };
    const next =
      await input.repositories.updateFlowVideoQueueIfOperationsUnchanged({
        expectedRevision: latestQueue.revision,
        expectedOperations: operationsBefore,
        next: nextRecord,
      });
    if (!next) throw new Error("flow_video_queue_or_operation_changed");
    await schedule(next);
    return next;
  }

  async function recoverPreAddPickerFailure(
    queue: FlowVideoQueueRecord,
    expectedRevision: number,
  ): Promise<FlowVideoQueueRecord | undefined> {
    const unresolved = queue.items.filter(
      (entry) => entry.state === "failed" || entry.state === "uncertain",
    );
    if (unresolved.length !== 1) return undefined;
    const failed = unresolved[0]!;
    // These reasons are emitted by the in-page action only before its Add
    // click. The operation checks below still refuse any recorded attachment
    // verification, Generate intent, or snapshot drift.
    const pickerFailure = isFlowVideoPickerPreAddReason(failed.reason);
    if (failed.state !== "uncertain" || !isFlowVideoPreAddRetryReason(failed.reason))
      return undefined;
    if (!input.revalidate) return undefined;

    const batchResult = PreparedVideoBatchRecordSchema.safeParse(
      await input.repositories.getPreparedVideoBatchById(queue.preparedBatchId),
    );
    if (
      !batchResult.success ||
      batchResult.data.id !== queue.preparedBatchId ||
      batchResult.data.destination !== "Flow"
    )
      return undefined;
    const batch = batchResult.data;
    const preparedItem = batch.items.find(
      (entry) => entry.itemId === failed.itemId,
    );
    if (
      !preparedItem ||
      preparedItem.reference.referenceId !== failed.referenceId ||
      preparedItem.contentHash !== failed.promptHash
    )
      return undefined;

    const failedOperationId = `${queue.preparedBatchId}:${failed.itemId}`;
    const failedOperation =
      await input.repositories.getFlowVideoAttachmentOperation(failedOperationId);
    if (
      !failedOperation ||
      failedOperation.id !== failedOperationId ||
      failedOperation.preparedBatchId !== queue.preparedBatchId ||
      failedOperation.itemId !== failed.itemId ||
      failedOperation.referenceId !== failed.referenceId ||
      failedOperation.status !== "uncertain" ||
      failedOperation.reason !== failed.reason ||
      failedOperation.verifiedAttachment ||
      failedOperation.videoGeneration
    )
      return undefined;
    // Newer builds record the pre-Add proof explicitly. Legacy picker
    // operations predate the field; their reason is still proof because no
    // post-Add branch can emit a picker reason.
    const existingChipEvidence = failedOperation.existingChipPreAddEvidence;
    if (pickerFailure) {
      // A picker failure never carries existing-chip evidence; refuse a record
      // that would otherwise mix the two gates.
      if (existingChipEvidence) return undefined;
      if (
        failedOperation.pickerPreAddEvidence &&
        (failedOperation.pickerPreAddEvidence.addClickAttempted !== false ||
          failedOperation.pickerPreAddEvidence.reason !== failedOperation.reason ||
          failedOperation.pickerPreAddEvidence.updatedAt !==
            failedOperation.updatedAt)
      )
        return undefined;
    } else {
      // existing_chip_conflict is returned by the chip gate before the picker
      // opens. Legacy operations predate existingChipPreAddEvidence; the
      // closed reason set is still proof that no Add was activated.
      if (failedOperation.pickerPreAddEvidence) return undefined;
      if (
        existingChipEvidence &&
        (existingChipEvidence.addClickAttempted !== false ||
          existingChipEvidence.reason !== failedOperation.reason ||
          existingChipEvidence.updatedAt !== failedOperation.updatedAt ||
          existingChipEvidence.producer !==
            "existing_composer_chip_check_before_picker")
      )
        return undefined;
    }

    const readOperations = async () =>
      Promise.all(
        queue.items.map(async (entry) => ({
          id: `${queue.preparedBatchId}:${entry.itemId}`,
          operation:
            await input.repositories.getFlowVideoAttachmentOperation(
              `${queue.preparedBatchId}:${entry.itemId}`,
            ),
        })),
      );
    const operationsBefore = await readOperations();
    for (const { id, operation } of operationsBefore) {
      const entry = queue.items.find(
        (candidate) => `${queue.preparedBatchId}:${candidate.itemId}` === id,
      )!;
      if (entry.itemId === failed.itemId) continue;
      if (entry.state === "sent") {
        const sentItem = batch.items.find(
          (candidate) => candidate.itemId === entry.itemId,
        );
        const generation = operation?.videoGeneration;
        if (
          !sentItem ||
          generation?.state !== "dispatched" ||
          !generationMatches(batch, sentItem, generation, queue.executionDocumentRebind) ||
          entry.dispatchReceipt?.attemptId !== generation.attemptId
        )
          return undefined;
        continue;
      }
      if (entry.state !== "pending" || operation !== undefined) return undefined;
    }

    const targetBefore = await input
      .revalidate(queue.preparedBatchId)
      .catch(() => "target_revalidation_failed");
    if (targetBefore) return undefined;

    const latestQueue = await input.repositories.getFlowVideoQueue(
      queue.queueId,
    );
    if (
      !latestQueue ||
      latestQueue.revision !== expectedRevision ||
      latestQueue.state !== queue.state
    )
      return undefined;
    const latestFailed = latestQueue.items.find(
      (entry) => entry.itemId === failed.itemId,
    );
    if (
      !latestFailed ||
      latestFailed.state !== "uncertain" ||
      latestFailed.reason !== failed.reason ||
      latestFailed.referenceId !== failed.referenceId ||
      latestFailed.promptHash !== failed.promptHash
    )
      return undefined;
    const latestOperation =
      await input.repositories.getFlowVideoAttachmentOperation(failedOperationId);
    if (JSON.stringify(latestOperation) !== JSON.stringify(failedOperation))
      return undefined;
    const operationsAfter = await readOperations();
    if (JSON.stringify(operationsBefore) !== JSON.stringify(operationsAfter))
      return undefined;

    const reconciledAt = now();
    const nextOperation: FlowVideoAttachmentOperation = {
      ...failedOperation,
      status: "blocked",
      reason: "pre_add_failure_reconciled",
      updatedAt: reconciledAt,
      preAddReconciliationEvidence: {
        priorStatus: "uncertain",
        priorReason: failed.reason,
        priorUpdatedAt: failedOperation.updatedAt,
        producer: pickerFailure
          ? ("picker_failure_before_add_activation" as const)
          : ("existing_chip_failure_before_picker" as const),
        addClickAttempted: false,
        reconciledAt,
      },
    };
    const nextQueue: FlowVideoQueueRecord = {
      ...latestQueue,
      items: latestQueue.items.map((entry) =>
        entry.itemId === failed.itemId
          ? {
              ...entry,
              state: "pending" as const,
              priorReason: entry.priorReason ?? entry.reason,
              reason: undefined,
            }
          : entry,
      ),
      state: "waiting",
      pauseReason: undefined,
      nextActionAt: nextVideoDispatchAt(latestQueue.lastDispatchAt, now()),
      revision: latestQueue.revision + 1,
      updatedAt: reconciledAt,
    };
    const saved = await input.repositories.reconcileFlowVideoPreAddFailure({
      expectedRevision,
      expectedOperations: operationsBefore,
      expectedOperation: failedOperation,
      nextOperation,
      nextQueue,
    });
    if (!saved) throw new Error("flow_video_queue_or_operation_changed");
    await schedule(saved);
    return saved;
  }

  /**
   * Continues a queue paused on an unresolved composer chip. It never replays
   * Add: attachReference delegates the uncertain operation to read-only
   * verifyAttachedReference. Generate runs only after that exact chip check.
   */
  async function recoverUncertainChipVerificationFailure(
    queue: FlowVideoQueueRecord,
    expectedRevision: number,
  ): Promise<FlowVideoQueueRecord | undefined> {
    const unresolved = queue.items.filter(
      (entry) => entry.state === "failed" || entry.state === "uncertain",
    );
    if (unresolved.length !== 1) return undefined;
    const failed = unresolved[0]!;
    if (
      failed.state !== "uncertain" ||
      !isFlowVideoPostAddRecoveryReason(failed.reason)
    )
      return undefined;
    if (!input.revalidate) return undefined;

    const batchResult = PreparedVideoBatchRecordSchema.safeParse(
      await input.repositories.getPreparedVideoBatchById(queue.preparedBatchId),
    );
    if (
      !batchResult.success ||
      batchResult.data.id !== queue.preparedBatchId ||
      batchResult.data.destination !== "Flow"
    )
      return undefined;
    const batch = batchResult.data;
    const preparedItem = batch.items.find(
      (entry) => entry.itemId === failed.itemId,
    );
    if (
      !preparedItem ||
      preparedItem.reference.referenceId !== failed.referenceId ||
      preparedItem.contentHash !== failed.promptHash
    )
      return undefined;

    const failedOperationId = `${queue.preparedBatchId}:${failed.itemId}`;
    const failedOperation =
      await input.repositories.getFlowVideoAttachmentOperation(failedOperationId);
    if (
      !failedOperation ||
      failedOperation.id !== failedOperationId ||
      failedOperation.preparedBatchId !== queue.preparedBatchId ||
      failedOperation.itemId !== failed.itemId ||
      failedOperation.referenceId !== failed.referenceId ||
      (failedOperation.status !== "uncertain" &&
        failedOperation.status !== "action_intent") ||
      !isFlowVideoPostAddAttachmentReason(failedOperation.reason) ||
      failedOperation.pickerPreAddEvidence ||
      failedOperation.verifiedAttachment ||
      failedOperation.videoGeneration
    )
      return undefined;
    const existingChipEvidence = failedOperation.existingChipPreAddEvidence;
    if (existingChipEvidence && (
      existingChipEvidence.reason !== failedOperation.reason ||
      existingChipEvidence.updatedAt !== failedOperation.updatedAt ||
      existingChipEvidence.producer !== "existing_composer_chip_check_before_picker" ||
      existingChipEvidence.addClickAttempted !== false
    )) return undefined;
    // The first post-Add failure keeps the same reason on both records. Later
    // read-only verification attempts may replace only the queue-item reason.
    if (
      isFlowVideoPostAddAttachmentReason(failed.reason) &&
      failedOperation.reason !== failed.reason
    )
      return undefined;

    const readOperations = async () =>
      Promise.all(
        queue.items.map(async (entry) => ({
          id: `${queue.preparedBatchId}:${entry.itemId}`,
          operation:
            await input.repositories.getFlowVideoAttachmentOperation(
              `${queue.preparedBatchId}:${entry.itemId}`,
            ),
        })),
      );
    const operationsBefore = await readOperations();
    for (const { id, operation } of operationsBefore) {
      const entry = queue.items.find(
        (candidate) => `${queue.preparedBatchId}:${candidate.itemId}` === id,
      )!;
      if (entry.itemId === failed.itemId) continue;
      if (entry.state === "sent") {
        const sentItem = batch.items.find(
          (candidate) => candidate.itemId === entry.itemId,
        );
        const generation = operation?.videoGeneration;
        if (
          !sentItem ||
          generation?.state !== "dispatched" ||
          !generationMatches(batch, sentItem, generation, queue.executionDocumentRebind) ||
          entry.dispatchReceipt?.attemptId !== generation.attemptId
        )
          return undefined;
        continue;
      }
      if (entry.state !== "pending" || operation !== undefined) return undefined;
    }

    const targetBefore = await input
      .revalidate(queue.preparedBatchId)
      .catch(() => "target_revalidation_failed");
    if (targetBefore) return undefined;

    const latestQueue = await input.repositories.getFlowVideoQueue(
      queue.queueId,
    );
    if (
      !latestQueue ||
      latestQueue.revision !== expectedRevision ||
      latestQueue.state !== queue.state
    )
      return undefined;
    const latestFailed = latestQueue.items.find(
      (entry) => entry.itemId === failed.itemId,
    );
    if (
      !latestFailed ||
      latestFailed.state !== "uncertain" ||
      latestFailed.reason !== failed.reason ||
      latestFailed.referenceId !== failed.referenceId ||
      latestFailed.promptHash !== failed.promptHash
    )
      return undefined;
    const latestOperation =
      await input.repositories.getFlowVideoAttachmentOperation(failedOperationId);
    if (JSON.stringify(latestOperation) !== JSON.stringify(failedOperation))
      return undefined;
    const operationsAfter = await readOperations();
    if (JSON.stringify(operationsBefore) !== JSON.stringify(operationsAfter))
      return undefined;

    const recoveredAt = now();
    const nextQueue: FlowVideoQueueRecord = {
      ...latestQueue,
      items: latestQueue.items.map((entry) =>
        entry.itemId === failed.itemId
          ? {
              ...entry,
              state: "pending" as const,
              priorReason: entry.priorReason ?? entry.reason,
              reason: undefined,
            }
          : entry,
      ),
      state: "waiting",
      pauseReason: undefined,
      nextActionAt: nextVideoDispatchAt(latestQueue.lastDispatchAt, recoveredAt),
      revision: latestQueue.revision + 1,
      updatedAt: recoveredAt,
    };
    const saved =
      await input.repositories.updateFlowVideoQueueIfOperationsUnchanged({
        expectedRevision,
        expectedOperations: operationsBefore,
        next: nextQueue,
      });
    if (!saved) throw new Error("flow_video_queue_or_operation_changed");
    await schedule(saved);
    return saved;
  }

  async function process(queueId: string): Promise<FlowVideoQueueRecord> {
    let queue = await input.repositories.getFlowVideoQueue(queueId);
    if (!queue) throw new Error("flow_video_queue_not_found");
    if (["waiting_for_tab", "paused", "blocked", "stopped", "sent"].includes(queue.state)) return queue;
    if (input.revalidate) {
      const invalid = await input.revalidate(queue.preparedBatchId).catch(() => "target_revalidation_failed");
      if (invalid) { queue = await save(queue, { state: "paused", pauseReason: invalid, nextActionAt: null }); await schedule(queue); return queue; }
    }
    const unresolved = queue.items.find((entry) => entry.state === "uncertain" || entry.state === "failed");
    if (unresolved) {
      queue = await save(queue, { state: "paused", pauseReason: unresolved.reason ?? "item_requires_review", nextActionAt: null });
      await schedule(queue); return queue;
    }
    const item = queue.items.find((entry) => entry.state === "pending" || entry.state === "waiting_for_generate");
    if (!item) {
      const uncertain = queue.items.find((entry) => entry.state === "dispatching" || entry.state === "attaching");
      if (uncertain) { queue = await save(queue, { state: "paused", pauseReason: uncertain.reason ?? "item_requires_review", nextActionAt: null }); await schedule(queue); return queue; }
      queue = await save(queue, { state: "sent", pauseReason: undefined, nextActionAt: null }); await schedule(queue); return queue;
    }
    if (item.state === "waiting_for_generate" && item.readinessDeadlineAt !== undefined && now() >= item.readinessDeadlineAt) {
      queue = await save(queue, { state: "paused", pauseReason: "flow_generate_readiness_timeout", nextActionAt: null });
      await schedule(queue); return queue;
    }
    if (queue.nextActionAt !== null && now() < queue.nextActionAt) { await schedule(queue); return queue; }
    if (queue.lastDispatchAt !== null && now() < queue.lastDispatchAt + VIDEO_QUEUE_DISPATCH_GAP_MS) {
      queue = await save(queue, { state: "waiting", nextActionAt: queue.lastDispatchAt + VIDEO_QUEUE_DISPATCH_GAP_MS }); await schedule(queue); return queue;
    }

    if (item.state === "pending") {
      queue = await save(queue, { state: "waiting", nextActionAt: null, items: queue.items.map((entry) => entry.itemId === item.itemId ? { ...entry, state: "attaching" as const, reason: undefined } : entry) });
      const attachment = await input.attachReference(queue.preparedBatchId, item.itemId).catch((): Awaited<ReturnType<typeof input.attachReference>> => ({ status: "uncertain", reason: "attachment_response_lost" }));
      if (attachment.status === "waiting_for_tab") {
        return enterWaitingForTab(queue, item, attachment.reason);
      }
      if (attachment.status !== "attached" && attachment.status !== "already_attached")
        return fail(
          queue,
          item,
          attachment.reason ?? "attachment_blocked",
          attachment.status === "uncertain",
          attachment.diagnostic,
          attachment.existingChipDiagnostic,
          attachment.pickerDiagnostic,
        );
      const operation = await input.repositories.getFlowVideoAttachmentOperation(`${queue.preparedBatchId}:${item.itemId}`);
      if (operation?.videoGeneration) {
        if (operation.videoGeneration.state === "dispatched") return persistReceipt(queue, item, operation.videoGeneration.attemptId, operation.videoGeneration.updatedAt);
        return fail(queue, item, operation.videoGeneration.reason ?? "existing_generation_no_replay", true);
      }
      queue = await save(await input.repositories.getFlowVideoQueue(queueId) ?? queue, { items: (await input.repositories.getFlowVideoQueue(queueId) ?? queue).items.map((entry) => entry.itemId === item.itemId ? { ...entry, state: "dispatching" as const } : entry) });
    } else {
      queue = await save(queue, { state: "waiting", items: queue.items.map((entry) => entry.itemId === item.itemId ? { ...entry, state: "dispatching" as const } : entry) });
    }

    const dispatchGate = await input.repositories.getFlowVideoQueue(queueId);
    if (!dispatchGate || dispatchGate.state === "paused" || dispatchGate.state === "stopped") return dispatchGate ?? queue;
    const generated = await input.generateOnce(queue.preparedBatchId, item.itemId).catch(() => ({ status: "uncertain", reason: "generation_response_lost" }));
    const operation = await input.repositories.getFlowVideoAttachmentOperation(`${queue.preparedBatchId}:${item.itemId}`);
    const generation = operation?.videoGeneration;
    if (generation?.state === "dispatched") {
      const batch = PreparedVideoBatchRecordSchema.safeParse(await input.repositories.getPreparedVideoBatchById(queue.preparedBatchId));
      const preparedItem = batch.success ? batch.data.items.find((entry) => entry.itemId === item.itemId) : undefined;
      if (!batch.success || !preparedItem || !generationMatches(batch.data, preparedItem, generation, queue.executionDocumentRebind))
        return fail(queue, item, "dispatched_generation_binding_mismatch", true);
      return persistReceipt(queue, item, generation.attemptId, generation.updatedAt);
    }
    if (generated.status === "waiting_for_tab" && !generation) {
      if ("readinessDisabled" in generated && generated.readinessDisabled) {
        const startedAt = item.readinessStartedAt ?? now();
        const deadlineAt = item.readinessDeadlineAt ?? nextVideoReadinessDeadline(startedAt);
        return enterWaitingForTab(queue, item, generated.reason, { startedAt, deadlineAt });
      }
      return enterWaitingForTab(queue, item, generated.reason);
    }
    if (generated.reason === "generate_disabled" && !generation) {
      const current = await input.repositories.getFlowVideoQueue(queueId) ?? queue;
      if (current.state === "paused" || current.state === "stopped") return current;
      const startedAt = item.readinessStartedAt ?? now();
      const deadlineAt = item.readinessDeadlineAt ?? nextVideoReadinessDeadline(startedAt);
      const checkAt = Math.min(deadlineAt, now() + 30_000);
      const waiting = await save(current, {
        state: "waiting", pauseReason: undefined, nextActionAt: checkAt,
        items: current.items.map((entry) => entry.itemId === item.itemId ? { ...entry, state: "waiting_for_generate" as const, readinessStartedAt: startedAt, readinessDeadlineAt: deadlineAt, reason: "generate_disabled" } : entry),
      });
      await schedule(waiting); return waiting;
    }
    return fail(queue, item, generated.reason ?? "generation_not_confirmed", generated.status === "uncertain" || generation?.state === "dispatch_intent");
  }

  async function prepareCandidateBytesRecovery(
    preparedBatchId: string,
    expectedRevision: number,
    confirmSameAccount?: boolean,
  ) {
    const queueId = queueIdFor(preparedBatchId);
    const queue = await input.repositories.getFlowVideoQueue(queueId);
    if (!queue || queue.revision !== expectedRevision || !["paused", "blocked"].includes(queue.state))
      throw new Error("flow_video_queue_recheck_invalid");
    const failedItems = queue.items.filter((entry) => entry.state === "failed" || entry.state === "uncertain");
    if (failedItems.length !== 1 || failedItems[0]?.state !== "failed" || failedItems[0]?.reason !== "candidate_bytes_mismatch")
      throw new Error("flow_video_queue_failure_not_recheckable");
    if (!input.revalidate)
      throw new Error("flow_video_queue_recheck_unavailable");

    const batchResult = PreparedVideoBatchRecordSchema.safeParse(await input.repositories.getPreparedVideoBatchById(preparedBatchId));
    if (!batchResult.success || batchResult.data.id !== preparedBatchId || batchResult.data.destination !== "Flow")
      throw new Error("prepared_flow_batch_invalid");
    const batch = batchResult.data;
    const failedItem = failedItems[0];
    const preparedItem = batch.items.find((entry) => entry.itemId === failedItem.itemId);
    if (!preparedItem || preparedItem.reference.referenceId !== failedItem.referenceId || preparedItem.contentHash !== failedItem.promptHash)
      throw new Error("flow_video_queue_pairing_changed");

    const readOperations = async () => Promise.all(queue.items.map(async (entry) => ({
      itemId: entry.itemId,
      operation: await input.repositories.getFlowVideoAttachmentOperation(`${preparedBatchId}:${entry.itemId}`),
    })));
    const operationsBefore = await readOperations();
    for (const { itemId, operation } of operationsBefore) {
      const entry = queue.items.find((candidate) => candidate.itemId === itemId)!;
      if (entry.state === "sent") {
        const sentPreparedItem = batch.items.find((candidate) => candidate.itemId === itemId);
        const generation = operation?.videoGeneration;
        if (!sentPreparedItem || generation?.state !== "dispatched" || !generationMatches(batch, sentPreparedItem, generation, queue.executionDocumentRebind) || entry.dispatchReceipt?.attemptId !== generation.attemptId)
          throw new Error("sent_item_operation_changed");
        continue;
      }
      if (itemId === failedItem.itemId) {
        // candidate_bytes_mismatch is recorded before attachment action_intent.
        if (operation !== undefined) throw new Error("failed_item_has_existing_operation");
        continue;
      }
      if (["failed", "uncertain", "attaching", "dispatching"].includes(entry.state) ||
        operation?.status === "action_intent" || operation?.status === "uncertain" ||
        (operation?.videoGeneration && operation.videoGeneration.state !== "dispatched"))
        throw new Error("flow_video_queue_has_unresolved_intent");
    }

    const targetBefore = await input.revalidate(preparedBatchId).catch(() => "target_revalidation_failed");
    if (targetBefore) throw new Error("target_revalidation_failed");
    const selected = await input.repositories.getSelectedTarget("Flow");
    const binding = selected?.verificationBinding;
    const priorTabId = queue.executionDocumentRebind?.toTabId ?? batch.target.tabId;
    const priorDocumentId = queue.executionDocumentRebind?.toDocumentId ?? batch.target.documentId;
    if (selected && binding) {
      if (selected.provider !== "Flow" || binding.provider !== "Flow") throw new Error("flow_resume_provider_mismatch");
      if (selected.tabId !== priorTabId || binding.tabId !== selected.tabId) throw new Error("flow_resume_binding_tab_id_mismatch");
      if (selected.canonicalTarget !== batch.target.canonicalTarget || binding.canonicalTarget !== selected.canonicalTarget) throw new Error("flow_resume_binding_canonical_target_mismatch");
      if (binding.projectId !== batch.target.projectId) throw new Error("flow_resume_binding_project_id_mismatch");
      if (binding.extensionBuildId !== BUILD_ID || binding.connectorBuildId !== BUILD_ID) throw new Error("flow_resume_binding_build_mismatch");
      if (binding.extensionProtocolVersion !== PROTOCOL_VERSION || binding.connectorProtocolVersion !== CONNECTOR_PROTOCOL_VERSION) throw new Error("flow_resume_binding_protocol_mismatch");
    }
    const rebind = Boolean(binding && (binding.tabId !== priorTabId || binding.documentId !== priorDocumentId));
    if (rebind && !confirmSameAccount) {
      throw new Error("flow_same_account_confirmation_required");
    }
    return {
      queueId,
      queue,
      batch,
      failedItem,
      preparedItem,
      readOperations,
      operationsBefore,
      rebind,
      binding,
    };
  }

  async function finalizeCandidateBytesRecoveryRevalidation(
    preparedBatchId: string,
    expectedRevision: number,
    recovery: Awaited<ReturnType<typeof prepareCandidateBytesRecovery>>,
  ) {
    const latestQueue = await input.repositories.getFlowVideoQueue(recovery.queueId);
    if (!latestQueue || latestQueue.revision !== expectedRevision || latestQueue.state !== recovery.queue.state)
      throw new Error("flow_video_queue_changed_during_recheck");
    const latestFailed = latestQueue.items.find((entry) => entry.itemId === recovery.failedItem.itemId);
    if (!latestFailed || latestFailed.state !== "failed" || latestFailed.reason !== "candidate_bytes_mismatch" ||
      latestFailed.referenceId !== recovery.failedItem.referenceId || latestFailed.promptHash !== recovery.failedItem.promptHash)
      throw new Error("flow_video_queue_failure_changed");
    const operationsAfter = await recovery.readOperations();
    if (JSON.stringify(recovery.operationsBefore) !== JSON.stringify(operationsAfter))
      throw new Error("flow_video_operation_changed_during_recheck");
    const targetAfter = await input.revalidate!(preparedBatchId).catch(() => "target_revalidation_failed");
    if (targetAfter) throw new Error("target_revalidation_failed");
    const at = now();
    const executionDocumentRebind: FlowVideoExecutionRebind | undefined = recovery.rebind && recovery.binding
      ? {
          fromTabId: recovery.queue.executionDocumentRebind?.fromTabId ?? recovery.batch.target.tabId,
          toTabId: recovery.binding.tabId,
          fromDocumentId: recovery.queue.executionDocumentRebind?.fromDocumentId ?? recovery.batch.target.documentId ?? "unknown-document",
          toDocumentId: recovery.binding.documentId,
          projectId: recovery.binding.projectId,
          canonicalTarget: recovery.binding.canonicalTarget,
          verifiedAt: recovery.binding.verifiedAt,
          sameAccountConfirmedAt: at,
        }
      : recovery.queue.executionDocumentRebind;
    const updatedItems = latestQueue.items.map((entry) => entry.itemId === recovery.failedItem.itemId
      ? { ...entry, state: "pending" as const, priorReason: entry.priorReason ?? entry.reason, reason: undefined }
      : entry);
    const nextRecord: FlowVideoQueueRecord = {
      ...latestQueue,
      items: updatedItems,
      state: "waiting",
      pauseReason: undefined,
      ...(executionDocumentRebind ? { executionDocumentRebind } : {}),
      nextActionAt: nextVideoDispatchAt(latestQueue.lastDispatchAt, at),
      revision: latestQueue.revision + 1,
      updatedAt: at,
    };
    return { latestQueue, nextRecord, at };
  }

  async function run(queueId: string) { return alarms.serialize(queueId, () => process(queueId)); }
  return {
    get: async (preparedBatchId: string) => (await input.repositories.getFlowVideoQueue(queueIdFor(preparedBatchId))) ?? null,
    start: async (preparedBatchId: string) => {
      const queue = await makeQueue(preparedBatchId);
      if (queue.state === "ready") return run(queue.queueId);
      if (queue.state === "waiting") return queue;
      return queue;
    },
    pause: async (preparedBatchId: string, expectedRevision: number) => command(preparedBatchId, expectedRevision, "paused", "user_paused"),
    stop: async (preparedBatchId: string, expectedRevision: number) => command(preparedBatchId, expectedRevision, "stopped", "user_stopped"),
    resume: async (preparedBatchId: string, expectedRevision: number, confirmSameAccount?: boolean) => {
      const queue = await input.repositories.getFlowVideoQueue(queueIdFor(preparedBatchId));
      if (!queue || queue.revision !== expectedRevision || !["paused", "waiting_for_tab"].includes(queue.state)) throw new Error("flow_video_queue_resume_invalid");
      const unresolved = queue.items.filter((entry) => entry.state === "uncertain" || entry.state === "failed");
      if (unresolved.length > 0) {
        const recovered = await recoverPreIntentResolutionFailure(queue, expectedRevision);
        if (recovered) return run(recovered.queueId);
        const blocked = unresolved[0]!;
        const saved = await save(queue, { state: "blocked", pauseReason: blocked.reason ?? "item_requires_review", nextActionAt: null }); await schedule(saved); return saved;
      }

      const batchResult = PreparedVideoBatchRecordSchema.safeParse(await input.repositories.getPreparedVideoBatchById(preparedBatchId));
      if (!batchResult.success || batchResult.data.destination !== "Flow") throw new Error("prepared_flow_batch_invalid");
      const batch = batchResult.data;

      const targetCheck = await input.revalidate?.(preparedBatchId);
      if (targetCheck) throw new Error("target_revalidation_failed");
      const selected = await input.repositories.getSelectedTarget("Flow");
      const binding = selected?.verificationBinding;
      const priorTabId = queue.executionDocumentRebind?.toTabId ?? batch.target.tabId;
      const priorDocumentId = queue.executionDocumentRebind?.toDocumentId ?? batch.target.documentId;
      let executionDocumentRebind = queue.executionDocumentRebind;
      if (selected && binding) {
        if (selected.provider !== "Flow" || binding.provider !== "Flow") throw new Error("flow_resume_provider_mismatch");
        if (selected.tabId !== priorTabId || binding.tabId !== selected.tabId) throw new Error("flow_resume_binding_tab_id_mismatch");
        if (selected.canonicalTarget !== batch.target.canonicalTarget || binding.canonicalTarget !== selected.canonicalTarget) throw new Error("flow_resume_binding_canonical_target_mismatch");
        if (binding.projectId !== batch.target.projectId) throw new Error("flow_resume_binding_project_id_mismatch");
        if (binding.extensionBuildId !== BUILD_ID || binding.connectorBuildId !== BUILD_ID) throw new Error("flow_resume_binding_build_mismatch");
        if (binding.extensionProtocolVersion !== PROTOCOL_VERSION || binding.connectorProtocolVersion !== CONNECTOR_PROTOCOL_VERSION) throw new Error("flow_resume_binding_protocol_mismatch");
        const rebind = Boolean(binding.tabId !== priorTabId || binding.documentId !== priorDocumentId);
        if (rebind && !confirmSameAccount) {
          throw new Error("flow_same_account_confirmation_required");
        }
        if (rebind) {
          executionDocumentRebind = {
            fromTabId: queue.executionDocumentRebind?.fromTabId ?? batch.target.tabId,
            toTabId: binding.tabId,
            fromDocumentId: queue.executionDocumentRebind?.fromDocumentId ?? batch.target.documentId ?? "unknown-document",
            toDocumentId: binding.documentId,
            projectId: binding.projectId,
            canonicalTarget: binding.canonicalTarget,
            verifiedAt: binding.verifiedAt,
            sameAccountConfirmedAt: now(),
          };
        }
      }

      const items = queue.items.map((entry) => entry.state === "waiting_for_generate" ? { ...entry, readinessStartedAt: now(), readinessDeadlineAt: nextVideoReadinessDeadline(now()) } : entry);
      const next = await save(queue, { state: "waiting", pauseReason: undefined, items, ...(executionDocumentRebind ? { executionDocumentRebind } : {}), nextActionAt: queue.nextActionAt && queue.nextActionAt > now() ? queue.nextActionAt : now() });
      return run(next.queueId);
    },
    retryPreAddPickerFailure: async (preparedBatchId: string, expectedRevision: number) => {
      const queueId = queueIdFor(preparedBatchId);
      const queue = await input.repositories.getFlowVideoQueue(queueId);
      if (!queue || queue.revision !== expectedRevision || !["paused", "blocked"].includes(queue.state))
        throw new Error("flow_video_queue_retry_invalid");
      const recovered = await recoverPreAddPickerFailure(queue, expectedRevision);
      if (!recovered) throw new Error("flow_video_queue_picker_not_recoverable");
      return run(recovered.queueId);
    },
    verifyAttachedReferenceAndContinue: async (preparedBatchId: string, expectedRevision: number) => {
      const queueId = queueIdFor(preparedBatchId);
      const queue = await input.repositories.getFlowVideoQueue(queueId);
      if (!queue || queue.revision !== expectedRevision || !["paused", "blocked"].includes(queue.state))
        throw new Error("flow_video_queue_verification_invalid");
      const recovered = await recoverUncertainChipVerificationFailure(queue, expectedRevision);
      if (!recovered) throw new Error("flow_video_queue_verification_not_recoverable");
      return run(recovered.queueId);
    },
    recheckAndResume: async (preparedBatchId: string, expectedRevision: number, confirmSameAccount?: boolean) => {
      if (!input.inspectReferenceBytes)
        throw new Error("flow_video_queue_recheck_unavailable");
      const recovery = await prepareCandidateBytesRecovery(preparedBatchId, expectedRevision, confirmSameAccount);
      const inspection = await input.inspectReferenceBytes(preparedBatchId, recovery.failedItem.itemId);
      if (inspection.status !== "inspected" || inspection.matches !== true ||
        inspection.diagnostic?.preparedSha256 !== recovery.preparedItem.reference.sha256 ||
        inspection.diagnostic.candidateBytesSha256 !== recovery.preparedItem.reference.sha256)
        throw new Error(inspection.reason ?? "reference_recheck_did_not_match");
      const { latestQueue, nextRecord } = await finalizeCandidateBytesRecoveryRevalidation(
        preparedBatchId,
        expectedRevision,
        recovery,
      );
      const next = await input.repositories.updateFlowVideoQueueIfOperationsUnchanged({
        expectedRevision: latestQueue.revision,
        expectedOperations: recovery.operationsBefore.map(({ itemId, operation }) => ({ id: `${preparedBatchId}:${itemId}`, operation })),
        next: nextRecord,
      });
      if (!next) throw new Error("flow_video_queue_or_operation_changed");
      await schedule(next);
      return run(next.queueId);
    },
    confirmUpdatedReferenceAndResume: async (confirmInput: {
      preparedBatchId: string;
      expectedRevision: number;
      expectedReferenceId: string;
      expectedSavedSha256: string;
      expectedCandidateSha256: string;
      confirmSameAccount?: boolean;
    }) => {
      if (!input.captureUpdatedSameIdentityReferenceBytes)
        throw new Error("flow_video_queue_recheck_unavailable");
      const recovery = await prepareCandidateBytesRecovery(
        confirmInput.preparedBatchId,
        confirmInput.expectedRevision,
        confirmInput.confirmSameAccount,
      );
      if (
        recovery.preparedItem.reference.referenceId !== confirmInput.expectedReferenceId ||
        recovery.preparedItem.reference.sha256 !== confirmInput.expectedSavedSha256
      ) {
        throw new Error("prepared_reference_binding_mismatch");
      }
      const captured = await input.captureUpdatedSameIdentityReferenceBytes({
        preparedBatchId: confirmInput.preparedBatchId,
        itemId: recovery.failedItem.itemId,
        expectedSavedSha256: confirmInput.expectedSavedSha256,
        expectedCandidateSha256: confirmInput.expectedCandidateSha256,
      });
      if (
        captured.status !== "captured" ||
        !captured.bytes ||
        !captured.sha256 ||
        !captured.mimeType ||
        !captured.byteSize ||
        !captured.width ||
        !captured.height ||
        !captured.documentId ||
        !captured.acquisitionProvenance ||
        !captured.pinned
      ) {
        throw new Error(captured.reason ?? "reference_update_capture_failed");
      }
      const { latestQueue, nextRecord, at } = await finalizeCandidateBytesRecoveryRevalidation(
        confirmInput.preparedBatchId,
        confirmInput.expectedRevision,
        recovery,
      );
      const oldPinned = captured.pinned;
      const newAssignmentVersion = oldPinned.assignmentVersion + 1;
      const nextPinned = {
        ...oldPinned,
        captureOperationId: crypto.randomUUID(),
        selectionVersion: crypto.randomUUID(),
        assignmentVersion: newAssignmentVersion,
        documentId: captured.documentId,
        bytes: new Blob([captured.bytes.slice().buffer as ArrayBuffer], { type: captured.mimeType }),
        mimeType: captured.mimeType,
        byteSize: captured.byteSize,
        sha256: captured.sha256,
        ...(captured.observedSourceSha256 ? { observedSourceSha256: captured.observedSourceSha256 } : {}),
        width: captured.width,
        height: captured.height,
        capturedAt: at,
        acquisitionProvenance: captured.acquisitionProvenance,
      };
      const nextPreparedBatch: PreparedVideoBatchRecord = {
        ...recovery.batch,
        items: recovery.batch.items.map((entry) =>
          entry.itemId === recovery.failedItem.itemId
            ? {
                ...entry,
                reference: {
                  referenceId: entry.reference.referenceId,
                  assignmentVersion: newAssignmentVersion,
                  sha256: captured.sha256!,
                  mimeType: captured.mimeType!,
                  byteSize: captured.byteSize!,
                  width: captured.width!,
                  height: captured.height!,
                  capturedAt: at,
                },
              }
            : entry,
        ),
        updatedAt: at,
      };
      const updated = await input.repositories.updateFlowVideoReferenceAndResumeQueue({
        expectedRevision: latestQueue.revision,
        expectedOperations: recovery.operationsBefore.map(({ itemId, operation }) => ({
          id: `${confirmInput.preparedBatchId}:${itemId}`,
          operation,
        })),
        expectedBatchId: confirmInput.preparedBatchId,
        expectedItemId: recovery.failedItem.itemId,
        expectedReferenceId: confirmInput.expectedReferenceId,
        expectedAssignmentVersion: oldPinned.assignmentVersion,
        expectedSavedSha256: confirmInput.expectedSavedSha256,
        nextPinned,
        nextPreparedBatch,
        nextQueue: nextRecord,
      });
      if (!updated) throw new Error("flow_video_queue_or_operation_changed");
      await schedule(updated.queue);
      return run(updated.queue.queueId);
    },
    reconcilePreAddFailure: async (preparedBatchId: string, expectedRevision: number) => {
      if (preparedBatchId !== HISTORIC_SHOT_TWO_BATCH) throw new Error("flow_video_pre_add_snapshot_mismatch");
      const queueId = queueIdFor(preparedBatchId);
      const queue = await input.repositories.getFlowVideoQueue(queueId);
      if (!queue || queue.revision !== expectedRevision || !["paused", "blocked"].includes(queue.state))
        throw new Error("flow_video_queue_reconcile_invalid");
      const target = queue.items.filter((entry) => entry.itemId === HISTORIC_SHOT_TWO_ITEM);
      if (target.length !== 1 || target[0]?.state !== "uncertain" || target[0].reason !== "candidate_missing_or_virtualized" || target[0].referenceId !== HISTORIC_SHOT_TWO_REFERENCE)
        throw new Error("flow_video_pre_add_snapshot_mismatch");
      if (queue.items.some((entry) => entry.itemId !== HISTORIC_SHOT_TWO_ITEM && ["uncertain", "failed", "attaching", "dispatching"].includes(entry.state)))
        throw new Error("flow_video_queue_has_unrelated_uncertainty");
      if (!input.revalidate) throw new Error("target_revalidation_unavailable");

      const batchResult = PreparedVideoBatchRecordSchema.safeParse(await input.repositories.getPreparedVideoBatchById(preparedBatchId));
      if (!batchResult.success || batchResult.data.id !== HISTORIC_SHOT_TWO_BATCH || batchResult.data.destination !== "Flow") throw new Error("prepared_flow_batch_invalid");
      const batch = batchResult.data;
      const item = batch.items.find((entry) => entry.itemId === HISTORIC_SHOT_TWO_ITEM);
      const queueItem = target[0]!;
      if (!item || item.reference.referenceId !== HISTORIC_SHOT_TWO_REFERENCE || item.reference.referenceId !== queueItem.referenceId || item.contentHash !== queueItem.promptHash)
        throw new Error("flow_video_queue_pairing_changed");

      const operations = await Promise.all(queue.items.map(async (entry) => ({ id: `${preparedBatchId}:${entry.itemId}`, operation: await input.repositories.getFlowVideoAttachmentOperation(`${preparedBatchId}:${entry.itemId}`) })));
      let targetOperation: FlowVideoAttachmentOperation | undefined;
      for (const snapshot of operations) {
        const entry = queue.items.find((candidate) => `${preparedBatchId}:${candidate.itemId}` === snapshot.id)!;
        const operation = snapshot.operation;
        if (entry.itemId === HISTORIC_SHOT_TWO_ITEM) {
          if (!operation || operation.id !== `${preparedBatchId}:${HISTORIC_SHOT_TWO_ITEM}` || operation.preparedBatchId !== preparedBatchId || operation.itemId !== HISTORIC_SHOT_TWO_ITEM || operation.referenceId !== HISTORIC_SHOT_TWO_REFERENCE || operation.status !== "uncertain" || operation.reason !== "candidate_missing_or_virtualized" || operation.updatedAt !== HISTORIC_SHOT_TWO_UPDATED_AT || operation.videoGeneration || operation.verifiedAttachment || operation.preActivationEvidence || operation.preAddReconciliationEvidence)
            throw new Error("flow_video_pre_add_operation_snapshot_mismatch");
          targetOperation = operation;
          continue;
        }
        if (entry.state === "sent") {
          const sentItem = batch.items.find((candidate) => candidate.itemId === entry.itemId);
          const generation = operation?.videoGeneration;
          if (!sentItem || generation?.state !== "dispatched" || !generationMatches(batch, sentItem, generation, queue.executionDocumentRebind) || entry.dispatchReceipt?.attemptId !== generation.attemptId)
            throw new Error("sent_item_operation_changed");
          continue;
        }
        if (operation?.status === "action_intent" || operation?.status === "uncertain" || operation?.videoGeneration)
          throw new Error("flow_video_queue_has_unresolved_intent");
      }
      if (!targetOperation) throw new Error("flow_video_pre_add_operation_missing");

      const targetBefore = await input.revalidate(preparedBatchId).catch(() => "target_revalidation_failed");
      if (targetBefore) throw new Error("target_revalidation_failed");
      const savedReference = await input.repositories.getReferenceById(HISTORIC_SHOT_TWO_REFERENCE);
      if (!savedReference || !ReferenceAssignmentRecordSchema.safeParse(savedReference).success ||
        savedReference.assignmentVersion !== item.reference.assignmentVersion || savedReference.sha256 !== item.reference.sha256 || savedReference.byteSize !== item.reference.byteSize ||
        savedReference.mimeType !== item.reference.mimeType || savedReference.width !== item.reference.width || savedReference.height !== item.reference.height ||
        savedReference.workspaceId !== batch.workspaceId || savedReference.batchId !== batch.imageSourceBatchId || savedReference.batchSourceHash !== batch.imageSourceBatchHash ||
        savedReference.shotId !== item.canonicalShotId || savedReference.tabId !== batch.target.tabId || savedReference.flowProjectId !== batch.target.projectId ||
        savedReference.canonicalTarget !== batch.target.canonicalTarget || savedReference.documentId !== batch.target.documentId || !savedReference.providerAssetId)
        throw new Error("prepared_reference_binding_changed");
      const savedBytes = new Uint8Array(await savedReference.bytes.arrayBuffer());
      if (savedBytes.byteLength !== item.reference.byteSize || await sha256Bytes(savedBytes) !== item.reference.sha256 || savedReference.sha256 !== item.reference.sha256)
        throw new Error("prepared_reference_bytes_mismatch");
      const currentReference = await input.repositories.getReferenceById(HISTORIC_SHOT_TWO_REFERENCE);
      if (!currentReference || currentReference.assignmentVersion !== savedReference.assignmentVersion || currentReference.sha256 !== savedReference.sha256 ||
        currentReference.batchId !== savedReference.batchId || currentReference.batchSourceHash !== savedReference.batchSourceHash || currentReference.shotId !== savedReference.shotId ||
        currentReference.tabId !== savedReference.tabId || currentReference.flowProjectId !== savedReference.flowProjectId || currentReference.documentId !== savedReference.documentId ||
        currentReference.bytes.size !== item.reference.byteSize || await sha256Bytes(new Uint8Array(await currentReference.bytes.arrayBuffer())) !== item.reference.sha256)
        throw new Error("prepared_reference_changed_during_reconcile");
      const targetAfter = await input.revalidate(preparedBatchId).catch(() => "target_revalidation_failed");
      if (targetAfter) throw new Error("target_revalidation_failed");

      const latestQueue = await input.repositories.getFlowVideoQueue(queueId);
      if (!latestQueue || latestQueue.revision !== expectedRevision || JSON.stringify(latestQueue) !== JSON.stringify(queue)) throw new Error("flow_video_queue_changed_during_reconcile");
      const latestOperations = await Promise.all(queue.items.map(async (entry) => ({ id: `${preparedBatchId}:${entry.itemId}`, operation: await input.repositories.getFlowVideoAttachmentOperation(`${preparedBatchId}:${entry.itemId}`) })));
      if (JSON.stringify(latestOperations) !== JSON.stringify(operations)) throw new Error("flow_video_operation_changed_during_reconcile");
      const reconciledAt = now();
      const nextOperation: FlowVideoAttachmentOperation = {
        ...targetOperation, status: "blocked", reason: "pre_add_failure_reconciled", updatedAt: reconciledAt,
        preAddReconciliationEvidence: { priorStatus: "uncertain", priorReason: "candidate_missing_or_virtualized", priorUpdatedAt: HISTORIC_SHOT_TWO_UPDATED_AT, producer: "historical_candidate_missing_before_add_activation", addClickAttempted: false, reconciledAt },
      };
      const nextQueue: FlowVideoQueueRecord = {
        ...queue, state: "paused", pauseReason: "pre_add_failure_reconciled", nextActionAt: null,
        items: queue.items.map((entry) => entry.itemId === HISTORIC_SHOT_TWO_ITEM ? { ...entry, state: "pending", priorReason: entry.reason, reason: undefined } : entry),
        revision: queue.revision + 1, updatedAt: reconciledAt,
      };
      const saved = await input.repositories.reconcileFlowVideoPreAddFailure({ expectedRevision, expectedOperations: operations, expectedOperation: targetOperation, nextOperation, nextQueue });
      if (!saved) throw new Error("flow_video_queue_or_operation_changed");
      await schedule(saved);
      return saved;
    },
    onTargetVisible: async (tabId: number) => {
      const listing = await input.repositories.listFlowVideoQueuesForStartup().catch(() => ({ queues: [], invalidCount: 0, invalid: [] }));
      for (const candidate of listing.queues) {
        if (candidate.state !== "waiting_for_tab") continue;
        const batch = PreparedVideoBatchRecordSchema.safeParse(
          await input.repositories.getPreparedVideoBatchById(candidate.preparedBatchId),
        );
        if (!batch.success || batch.data.destination !== "Flow") continue;
        const expectedTabId = candidate.executionDocumentRebind?.toTabId ?? batch.data.target.tabId;
        if (expectedTabId !== tabId) continue;
        await alarms.serialize(candidate.queueId, async () => {
          const current = await input.repositories.getFlowVideoQueue(candidate.queueId);
          if (!current || current.state !== "waiting_for_tab") return current;
          const waitingItem = current.items.find((entry) => entry.state === "waiting_for_generate");
          if (waitingItem?.readinessDeadlineAt !== undefined && now() >= waitingItem.readinessDeadlineAt) {
            const timedOut = await save(current, { state: "paused", pauseReason: "flow_generate_readiness_timeout", nextActionAt: null });
            await schedule(timedOut);
            return timedOut;
          }
          const cooldownAt = nextVideoDispatchAt(current.lastDispatchAt, now());
          if (now() < cooldownAt) {
            const cooldownQueue = await save(current, {
              state: "waiting",
              pauseReason: undefined,
              nextActionAt: cooldownAt,
              items: current.items.map((entry) =>
                entry.reason === "flow_waiting_for_tab" ? { ...entry, reason: undefined } : entry,
              ),
            });
            await schedule(cooldownQueue);
            return cooldownQueue;
          }
          const resumed = await save(current, {
            state: "waiting",
            pauseReason: undefined,
            nextActionAt: null,
            items: current.items.map((entry) =>
              entry.reason === "flow_waiting_for_tab" ? { ...entry, reason: undefined } : entry,
            ),
          });
          await schedule(resumed);
          return process(resumed.queueId);
        });
      }
    },
    onAlarm: (name: string) => { const queueId = alarms.queueIdFromAlarm(name); return queueId ? run(queueId) : Promise.resolve(undefined); },
    reconcileStartup: async () => {
      let listing: Awaited<ReturnType<ExtensionRepositories["listFlowVideoQueuesForStartup"]>>;
      try {
        listing = await input.repositories.listFlowVideoQueuesForStartup();
      } catch (error) {
        throw new FlowVideoStartupReconciliationError("queue_list", error);
      }
      if (listing.invalidCount > 0) {
        console.warn("[flow_video_queue_startup_invalid_rows_skipped]", {
          at: now(),
          invalidCount: listing.invalidCount,
          invalid: listing.invalid,
        });
      }
      for (let queue of listing.queues) {
        // Migrate old completion-wait records only when their durable item operation proves Generate was dispatched.
        let changed = false;
        const items = [...queue.items];
        for (const [index, entry] of items.entries()) {
          if (!["awaiting_completion", "awaiting_verification"].includes(entry.state)) continue;
          const operation = await input.repositories.getFlowVideoAttachmentOperation(`${queue.preparedBatchId}:${entry.itemId}`);
          const generation = operation?.videoGeneration;
          const batch = PreparedVideoBatchRecordSchema.safeParse(await input.repositories.getPreparedVideoBatchById(queue.preparedBatchId));
          const preparedItem = batch.success ? batch.data.items.find((item) => item.itemId === entry.itemId) : undefined;
          if (generation?.state !== "dispatched" || !batch.success || !preparedItem || !generationMatches(batch.data, preparedItem, generation, queue.executionDocumentRebind)) continue;
          items[index] = { ...entry, state: "sent", attemptId: generation.attemptId, dispatchReceipt: { attemptId: generation.attemptId, storedAt: generation.updatedAt }, priorReason: entry.reason, reason: undefined };
          changed = true;
        }
        if (changed) {
          const lastDispatchAt = items.reduce<number | null>((latest, entry) => entry.dispatchReceipt ? Math.max(latest ?? 0, entry.dispatchReceipt.storedAt) : latest, null);
          const pending = items.some((entry) => entry.state === "pending" || entry.state === "waiting_for_generate");
          const legacyAttributionPause = queue.state === "paused" && queue.pauseReason === "video_result_attribution_unavailable";
          const preservePause = queue.state === "paused" && !legacyAttributionPause;
          queue = await save(queue, {
            items, lastDispatchAt,
            state: preservePause ? "paused" : pending ? "waiting" : "sent",
            pauseReason: preservePause ? queue.pauseReason : undefined,
            nextActionAt: preservePause ? null : pending ? nextVideoDispatchAt(lastDispatchAt, now()) : null,
          });
        }
        if (queue.state === "waiting" && queue.nextActionAt !== null) await schedule(queue);
        if (queue.items.some((entry) => entry.state === "dispatching" || entry.state === "attaching")) {
          const inFlight = queue.items.find((entry) => entry.state === "dispatching" || entry.state === "attaching")!;
          const operation = await input.repositories.getFlowVideoAttachmentOperation(`${queue.preparedBatchId}:${inFlight.itemId}`);
          const generation = operation?.videoGeneration;
          const batch = PreparedVideoBatchRecordSchema.safeParse(await input.repositories.getPreparedVideoBatchById(queue.preparedBatchId));
          const preparedItem = batch.success ? batch.data.items.find((item) => item.itemId === inFlight.itemId) : undefined;
          if (generation?.state === "dispatched" && batch.success && preparedItem && generationMatches(batch.data, preparedItem, generation, queue.executionDocumentRebind)) {
            const saved = await persistReceipt(queue, inFlight, generation.attemptId, generation.updatedAt);
            if (saved.state === "waiting") await schedule(saved);
          } else {
            const reason = inFlight.state === "dispatching" ? "worker_restart_during_generation" : "worker_restart_during_attachment";
            const saved = await save(queue, { state: "paused", pauseReason: reason, items: queue.items.map((entry) => entry.itemId === inFlight.itemId ? { ...entry, state: "uncertain" as const, attemptId: generation?.attemptId, reason } : entry), nextActionAt: null });
            await schedule(saved);
          }
        }
      }
    },
  };

  async function command(preparedBatchId: string, expectedRevision: number, state: "paused" | "stopped", reason: string) {
    const queue = await input.repositories.getFlowVideoQueue(queueIdFor(preparedBatchId));
    if (!queue || queue.revision !== expectedRevision || !["ready", "waiting", "waiting_for_tab", "paused"].includes(queue.state) && !(state === "stopped" && queue.state === "blocked")) throw new Error("flow_video_queue_command_invalid");
    const items = queue.items.map((entry) => {
      if (state === "stopped" && entry.state === "pending") return { ...entry, state: "skipped" as const };
      if (entry.state === "attaching" || entry.state === "dispatching") return { ...entry, state: "uncertain" as const, reason: entry.state === "dispatching" ? "pause_during_generation_delivery" : "pause_during_attachment_delivery" };
      return entry;
    });
    const saved = await save(queue, { state, pauseReason: reason, nextActionAt: null, items });
    await schedule(saved); return saved;
  }
}
