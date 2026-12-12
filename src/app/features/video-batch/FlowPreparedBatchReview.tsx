import { useEffect, useRef, useState } from "react";
import type { PreparedVideoBatchRecord } from "../../../domain/batches/types";
import type { ReferenceByteComparisonDiagnostic } from "../../../domain/media/references";
import {
  VIDEO_QUEUE_DISPATCH_GAP_MS,
  isFlowVideoPreAddRetryReason,
  isFlowVideoPostAddRecoveryReason,
  isFlowVideoPreIntentReferenceReason,
} from "../../../domain/jobs/videoQueue";
import {
  FoundationClientError,
  type createFoundationClient,
} from "../../../shared/messageClient";
import styles from "./PreparedBatchReview.module.css";
import { Button } from "../../components/Button";
import { useOptionalToast } from "../../components/ToastHost";
import { ClearQueueAction } from "./ClearQueueAction";

export type PreparedBatchReviewProps = {
  preparedBatch: PreparedVideoBatchRecord;
  persistenceClient: ReturnType<typeof createFoundationClient>;
  currentVideoSourceHash?: string;
  currentImageSourceBatchId?: string;
  onQueueCleared?: (batch: PreparedVideoBatchRecord) => void;
  onPreparedBatchUpdated?: () => void | Promise<void>;
};

type AttachmentOperationSnapshot = {
  id: string;
  preparedBatchId: string;
  itemId: string;
  referenceId: string;
  status: "action_intent" | "attached" | "uncertain" | "blocked";
  reason?: string;
  updatedAt: number;
  verifiedAttachment?: { documentId: string; mediaId: string; verifiedAt: number };
  videoGeneration?: {
    attemptId: string;
    state: "dispatch_intent" | "dispatched" | "uncertain" | "blocked";
    reason?: string;
    promptHash: string;
  };
  preActivationEvidence?: unknown;
};

type VideoQueueSnapshot = {
  queueId: string;
  preparedBatchId: string;
  state: "ready" | "waiting" | "waiting_for_tab" | "sent" | "paused" | "blocked" | "stopped" | "completed";
  pauseReason?: string;
  nextActionAt: number | null;
  revision: number;
  items: Array<{
    itemId: string; order: number; shotId: string; referenceId: string; promptHash: string; state: string; reason?: string; priorReason?: string; attemptId?: string;
    readinessStartedAt?: number; readinessDeadlineAt?: number;
    dispatchReceipt?: { attemptId: string; storedAt: number };
    byteMismatchDiagnostic?: ReferenceByteComparisonDiagnostic;
    existingChipDiagnostic?: {
      producer: "existing_composer_chip_check_before_picker";
      chipCount: number;
      visibleChipCount: number;
      candidateCount: number;
      totalRealChipCount?: number;
      frameChipCount?: number;
      hiddenChipCount?: number;
      recognizedIdentityCount?: number;
      documentTargetValidation?: string;
      chips: Array<{
        visible: boolean;
        busy: string | null;
        imageCount: number;
        mediaIds: string[];
        asbTokens: string[];
        asbSuffixes: string[];
        expectedKeyMatches: number;
        unexpectedKeyCount: number;
        identityKinds?: Array<"uuid" | "asb">;
        hasSizeSuffix?: boolean;
        hasExtraIdentities?: boolean;
        matchesExpected?: boolean;
        chipReadiness?: string;
      }>;
    };
    pickerDiagnostic?: {
      producer: "picker_selected_preview_check_before_add";
      expectedHasMediaUuid: boolean; expectedHasAsbToken: boolean;
      rowCount: number; matchingRowCount: number; activeRowCount: number;
      matchingRowActive: boolean; matchingRowMediaId: "expected" | "different" | "missing";
      matchingRowExpectedKeys: number; matchingRowUnexpectedKeys: number;
      previewCandidateCount: number; visiblePreviewCount: number;
      previewPresent: boolean; previewVisible: boolean;
      previewComplete: boolean; previewNaturalWidth: number;
      previewIdentityKind: "asb" | "media" | "unrecognized" | "missing";
      previewHasSizeSuffix: boolean; previewExpectedKeys: number;
      previewUnexpectedKeys: number; previewMatchesExpected: boolean;
      addButtonCount: number;
    };
  }>;
};

type ReferenceByteInspection = {
  status: string;
  reason?: string;
  matches?: boolean;
  diagnostic?: ReferenceByteComparisonDiagnostic;
};

const RECONCILABLE_PRECLICK_RECORD = {
  preparedBatchId: "prepared:default:1235934d-8b2d-43b9-990c-8e103413d179",
  itemId: "import:default:video:item:0",
  referenceId: "014ebcff-06e3-4ac2-b980-568f0755febf",
  updatedAt: 1793605485721,
} as const;
const RECONCILABLE_PREADD_RECORD = {
  preparedBatchId: "prepared:default:1235934d-8b2d-43b9-990c-8e103413d179",
  itemId: "import:default:video:item:1",
  referenceId: "e8c9315f-f79a-45c6-8184-4fddfce541ce",
  reason: "candidate_missing_or_virtualized",
} as const;

export function FlowPreparedBatchReview({
  preparedBatch,
  persistenceClient,
  currentVideoSourceHash,
  currentImageSourceBatchId,
  onQueueCleared,
  onPreparedBatchUpdated,
}: PreparedBatchReviewProps) {
  const isStaleSource =
    (currentVideoSourceHash &&
      currentVideoSourceHash !== preparedBatch.videoSourceHash) ||
    (currentImageSourceBatchId &&
      currentImageSourceBatchId !== preparedBatch.imageSourceBatchId);
  const [videoQueue, setVideoQueue] = useState<VideoQueueSnapshot | null>(null);
  const [queueLoadState, setQueueLoadState] = useState<"loading" | "loaded" | "mismatch" | "error">("loading");
  const [queueReadFailure, setQueueReadFailure] = useState<{ code: string; stage: string | null } | null>(null);
  const [videoQueueBusy, setVideoQueueBusy] = useState(false);
  const [videoQueueAction, setVideoQueueAction] = useState<string | null>(null);
  const [videoQueueError, setVideoQueueError] = useState<string | null>(null);
  const [videoQueueErrorStage, setVideoQueueErrorStage] = useState<string | null>(null);
  const [videoQueueNotice, setVideoQueueNotice] = useState<string | null>(null);
  const [sameAccountConfirmed, setSameAccountConfirmed] = useState(false);
  const toast = useOptionalToast();
  const previousAllSent = useRef<{ queueId: string; allSent: boolean } | null>(null);
  const [referenceInspection, setReferenceInspection] = useState<Record<string, ReferenceByteInspection>>({});
  const [referenceInspectionBusy, setReferenceInspectionBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let latestRequest = 0;
    let timer: number | undefined;
    setVideoQueue(null);
    setQueueLoadState("loading");
    setQueueReadFailure(null);
    const scheduleNextRead = () => {
      if (!cancelled) timer = window.setTimeout(() => void load(), 10_000);
    };
    const load = async () => {
      const requestNumber = ++latestRequest;
      try {
        const value = await persistenceClient.request("flow.videoQueue.get", { preparedBatchId: preparedBatch.id });
        if (cancelled || requestNumber !== latestRequest) return;
        setQueueReadFailure(null);
        if (value == null) {
          setVideoQueue(null);
          setQueueLoadState("loaded");
          return;
        }
        const queue = value as VideoQueueSnapshot;
        if (!queueMatchesPreparedBatch(queue, preparedBatch)) {
          setVideoQueue(null);
          setQueueLoadState("mismatch");
          return;
        }
        setVideoQueue(queue);
        setQueueLoadState("loaded");
      } catch (error) {
        if (!cancelled && requestNumber === latestRequest) {
          const code = error instanceof FoundationClientError && /^[a-z0-9_]{1,64}$/.test(error.code) ? error.code : "queue_read_failed";
          const stage = error instanceof FoundationClientError && /^[a-z0-9_]{1,64}$/.test(error.stage ?? "") ? error.stage! : null;
          setVideoQueue(null);
          setQueueLoadState("error");
          setQueueReadFailure({ code, stage });
        }
      } finally {
        scheduleNextRead();
      }
    };
    void load();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [preparedBatch.id, persistenceClient]);

  const queueIsLoaded = queueLoadState === "loaded";
  const sentReceiptCount = videoQueue?.items.filter(hasDurableDispatchReceipt).length ?? 0;
  const allPromptsSent = Boolean(videoQueue && videoQueue.items.length > 0 && sentReceiptCount === videoQueue.items.length);

  useEffect(() => {
    if (!videoQueue) return;
    const previous = previousAllSent.current;
    if (previous?.queueId === videoQueue.queueId && !previous.allSent && allPromptsSent) {
      toast?.add({ kind: "success", message: `All ${videoQueue.items.length} video prompts sent to Flow successfully.` });
    }
    previousAllSent.current = { queueId: videoQueue.queueId, allSent: allPromptsSent };
  }, [allPromptsSent, toast, videoQueue]);

  async function runVideoQueue(action: "start" | "pause" | "resume" | "stop" | "recheckAndResume" | "retryPreAddPickerFailure" | "verifyAttachedReferenceAndContinue" | "reconcilePreAddFailure"): Promise<boolean> {
    setVideoQueueBusy(true);
    setVideoQueueAction(action);
    setVideoQueueError(null);
    setVideoQueueErrorStage(null);
    setVideoQueueNotice(null);
    const type = `flow.videoQueue.${action}` as const;
    const payload = action === "start"
      ? { preparedBatchId: preparedBatch.id }
      : {
          preparedBatchId: preparedBatch.id,
          expectedRevision: videoQueue?.revision ?? -1,
          ...((action === "recheckAndResume" || action === "resume" || action === "retryPreAddPickerFailure" || action === "verifyAttachedReferenceAndContinue") && sameAccountConfirmed ? { confirmSameAccount: true } : {}),
        };
    try {
      const result = await persistenceClient.request(type, payload);
      if (result) {
        const queue = result as VideoQueueSnapshot;
        if (!queueMatchesPreparedBatch(queue, preparedBatch)) {
          setVideoQueue(null);
          setQueueLoadState("mismatch");
          return false;
        }
        setVideoQueue(queue);
        setQueueLoadState("loaded");
        if (action === "reconcilePreAddFailure") setVideoQueueNotice("Shot 2's pre-Add failure was reconciled. Resume is a separate action; no attachment or Generate action was performed.");
        if (action === "retryPreAddPickerFailure") setVideoQueueNotice(queue.state === "waiting"
          ? "The pre-Add failure was reconciled and a retry is scheduled. Generate remains guarded by exact reference verification."
          : `The retry action completed, but the queue remains ${queue.state}${queue.pauseReason ? ` (${queue.pauseReason})` : ""}; no retry is running.`);
        if (action === "verifyAttachedReferenceAndContinue") setVideoQueueNotice(queue.state === "waiting"
          ? "Read-only chip verification completed and the queue continued. Add was not replayed; Generate remains guarded by reference and readiness checks."
          : `Add was not replayed. Chip verification did not clear the blocker; the queue remains ${queue.state}${queue.pauseReason ? ` (${queue.pauseReason})` : ""}.`);
        return true;
      }
      return false;
    } catch (error) {
      const code = error instanceof FoundationClientError && /^[a-z0-9_]{1,64}$/.test(error.code) ? error.code : "queue_request_failed";
      setVideoQueueError(code);
      const stage = error instanceof FoundationClientError && /^[a-z0-9_]{1,64}$/.test(error.stage ?? "") ? error.stage! : null;
      setVideoQueueErrorStage(stage);
      return false;
    } finally {
      setVideoQueueBusy(false);
      setVideoQueueAction(null);
    }
  }

  async function runConfirmUpdatedReferenceAndResume(): Promise<boolean> {
    if (
      !failedMismatchItem ||
      !failedMismatchPreparedItem ||
      !latestMismatchDiagnostic ||
      videoQueueBusy ||
      referenceInspectionBusy !== null
    ) {
      return false;
    }
    setVideoQueueBusy(true);
    setVideoQueueAction("confirmUpdatedReferenceAndResume");
    setVideoQueueError(null);
    setVideoQueueErrorStage(null);
    setVideoQueueNotice(null);
    try {
      const result = await persistenceClient.request(
        "flow.videoQueue.confirmUpdatedReferenceAndResume",
        {
          preparedBatchId: preparedBatch.id,
          expectedRevision: videoQueue?.revision ?? -1,
          expectedReferenceId: failedMismatchPreparedItem.reference.referenceId,
          expectedSavedSha256: failedMismatchPreparedItem.reference.sha256,
          expectedCandidateSha256: latestMismatchDiagnostic.candidateBytesSha256,
          ...(sameAccountConfirmed ? { confirmSameAccount: true } : {}),
        },
      );
      if (result) {
        const queue = result as VideoQueueSnapshot;
        if (!queueMatchesPreparedBatch(queue, preparedBatch)) {
          setVideoQueue(null);
          setQueueLoadState("mismatch");
          return false;
        }
        await onPreparedBatchUpdated?.();
        setVideoQueue(queue);
        setQueueLoadState("loaded");
        setVideoQueueNotice(
          queue.state === "waiting" || queue.state === "sent"
            ? `Accepted updated Flow bytes for Shot ${failedMismatchItem.shotId} after same-identity verification and resumed queue.`
            : `Updated reference verification completed, but queue remains ${queue.state}${queue.pauseReason ? ` (${queue.pauseReason})` : ""}.`,
        );
        return true;
      }
      return false;
    } catch (error) {
      const code =
        error instanceof FoundationClientError && /^[a-z0-9_]{1,64}$/.test(error.code)
          ? error.code
          : "queue_request_failed";
      setVideoQueueError(code);
      const stage =
        error instanceof FoundationClientError && /^[a-z0-9_]{1,64}$/.test(error.stage ?? "")
          ? error.stage!
          : null;
      setVideoQueueErrorStage(stage);
      return false;
    } finally {
      setVideoQueueBusy(false);
      setVideoQueueAction(null);
    }
  }

  async function clearBlockedVideoQueue() {
    if (videoQueue?.state !== "blocked" || videoQueueBusy) return false;
    const stopped = await runVideoQueue("stop");
    if (stopped) onQueueCleared?.(preparedBatch);
    return stopped;
  }

  async function inspectReferenceBytes(itemId: string) {
    if (referenceInspectionBusy) return;
    setReferenceInspectionBusy(itemId);
    setReferenceInspection((current) => ({ ...current, [itemId]: { status: "inspecting" } }));
    try {
      const result = await persistenceClient.request("flow.video.inspectReferenceBytes", {
        preparedBatchId: preparedBatch.id,
        itemId,
      }) as ReferenceByteInspection;
      setReferenceInspection((current) => ({ ...current, [itemId]: result }));
    } catch (error) {
      const code = error instanceof FoundationClientError && /^[a-z0-9_]{1,64}$/.test(error.code) ? error.code : "inspection_request_failed";
      setReferenceInspection((current) => ({ ...current, [itemId]: { status: "blocked", reason: code } }));
    } finally {
      setReferenceInspectionBusy(null);
    }
  }

  const failedQueueItems = videoQueue?.items.filter((item) => item.state === "failed") ?? [];
  const recheckableFailure = failedQueueItems.length === 1 &&
    failedQueueItems[0]?.reason === "candidate_bytes_mismatch" &&
    !videoQueue?.items.some((item) => item.state === "uncertain");
  const failedMismatchItem = recheckableFailure ? failedQueueItems[0] : undefined;
  const failedMismatchPreparedItem = failedMismatchItem
    ? preparedBatch.items.find((entry) => entry.itemId === failedMismatchItem.itemId)
    : undefined;
  const latestMismatchDiagnostic = failedMismatchItem
    ? referenceInspection[failedMismatchItem.itemId]?.matches === false &&
      referenceInspection[failedMismatchItem.itemId]?.diagnostic
      ? referenceInspection[failedMismatchItem.itemId]!.diagnostic
      : failedMismatchItem.byteMismatchDiagnostic
    : undefined;
  const confirmableBytesDrift = Boolean(
    failedMismatchItem &&
      failedMismatchPreparedItem &&
      latestMismatchDiagnostic &&
      latestMismatchDiagnostic.candidateBytesSha256 !== failedMismatchPreparedItem.reference.sha256 &&
      latestMismatchDiagnostic.mimeType === failedMismatchPreparedItem.reference.mimeType &&
      latestMismatchDiagnostic.candidateWidth === failedMismatchPreparedItem.reference.width &&
      latestMismatchDiagnostic.candidateHeight === failedMismatchPreparedItem.reference.height &&
      latestMismatchDiagnostic.candidateByteSize > 0,
  );
  const recoverablePreIntentResolutionFailure = videoQueue?.state === "paused" &&
    failedQueueItems.length === 1 &&
    (failedQueueItems[0]?.reason === "target_changed" || failedQueueItems[0]?.reason === "candidate_missing") &&
    !videoQueue.items.some((item) => item.state === "uncertain");
  const reconcilablePreAddFailure = preparedBatch.id === RECONCILABLE_PREADD_RECORD.preparedBatchId &&
    videoQueue?.preparedBatchId === RECONCILABLE_PREADD_RECORD.preparedBatchId &&
    (videoQueue.state === "paused" || videoQueue.state === "blocked") &&
    videoQueue.items.filter((item) => item.state === "uncertain" || item.state === "failed").length === 1 &&
    videoQueue.items.some((item) => item.itemId === RECONCILABLE_PREADD_RECORD.itemId && item.referenceId === RECONCILABLE_PREADD_RECORD.referenceId && item.state === "uncertain" && item.reason === RECONCILABLE_PREADD_RECORD.reason) &&
    !videoQueue.items.some((item) => item.itemId !== RECONCILABLE_PREADD_RECORD.itemId && ["uncertain", "failed", "attaching", "dispatching"].includes(item.state));
  const pickerBlockedItem = (() => {
    if (!videoQueue || !["paused", "blocked"].includes(videoQueue.state)) return undefined;
    const unresolved = videoQueue.items.filter((item) =>
      ["failed", "uncertain", "attaching", "dispatching"].includes(item.state));
    if (unresolved.length !== 1 || unresolved[0]?.state !== "uncertain") return undefined;
    return isFlowVideoPreAddRetryReason(unresolved[0].reason) ? unresolved[0] : undefined;
  })();
  const retryablePickerFailure = pickerBlockedItem !== undefined;
  const verificationBlockedItem = (() => {
    if (!videoQueue || !["paused", "blocked"].includes(videoQueue.state)) return undefined;
    const unresolved = videoQueue.items.filter((item) =>
      ["failed", "uncertain", "attaching", "dispatching"].includes(item.state));
    if (unresolved.length !== 1 || unresolved[0]?.state !== "uncertain") return undefined;
    return isFlowVideoPostAddRecoveryReason(unresolved[0].reason) ? unresolved[0] : undefined;
  })();
  const retryableVerificationFailure = verificationBlockedItem !== undefined;
  const activeQueueItem = videoQueue?.items.find((item) => item.state === "attaching" || item.state === "dispatching");
  const readinessQueueItem = videoQueue?.items.find((item) => item.state === "waiting_for_generate");
  const blockingQueueItem = videoQueue?.items.find((item) => item.state === "failed" || item.state === "uncertain");
  const nextQueueItem = blockingQueueItem ?? activeQueueItem ?? readinessQueueItem ?? videoQueue?.items.find((item) => item.state === "pending");
  const videoQueueStatus = queueLoadState === "loading"
    ? "Loading"
    : queueLoadState === "mismatch"
      ? "Queue identity mismatch"
      : queueLoadState === "error"
        ? "Queue unavailable"
        : getVideoQueueStatus(videoQueue, allPromptsSent, activeQueueItem, readinessQueueItem);
  const preparedHeading = allPromptsSent
    ? `All ${videoQueue?.items.length ?? 0} image–prompt pairs sent to Flow`
    : queueLoadState === "loading"
      ? "Loading saved Flow queue…"
      : queueLoadState === "mismatch"
        ? "Saved queue does not match this prepared batch"
        : queueLoadState === "error"
          ? "Saved Flow queue unavailable"
          : videoQueueStatus === "Ready" || !videoQueue
      ? "Prepared — not submitted to Flow."
      : videoQueueStatus === "Sending"
        ? "Sending video prompts to Flow"
        : `Video queue ${videoQueueStatus.toLowerCase()}`;

  return (
    <section
      className={styles.container}
      aria-labelledby="prepared-review-heading"
    >
      <div className={styles.header}>
        <div>
          <h3 id="prepared-review-heading" className={styles.title}>
            {preparedHeading}
          </h3>
          <p className={styles.disclaimer}>
            Use Start once to process the paired Flow references and video prompts sequentially. Provider settings remain user-controlled.
          </p>
        </div>
        <span className={styles.badge}>Status: {allPromptsSent ? "All sent" : videoQueueStatus}</span>
      </div>

      {isStaleSource ? (
        <p className={styles.staleAlert} role="note">
          Notice: Current video editor draft or selected image source differs
          from this saved prepared batch. The snapshot below remains preserved
          unchanged. To prepare an updated batch, review and confirm below.
        </p>
      ) : null}

      <div className={styles.metaGrid}>
        <div className={styles.metaItem}>
          <span className={styles.metaLabel}>Prepared Batch ID</span>
          <span className={styles.metaValue}>{preparedBatch.id}</span>
        </div>
        <div className={styles.metaItem}>
          <span className={styles.metaLabel}>Destination</span>
          <span className={styles.metaValue}>Flow</span>
          <span className={styles.metaSubtext}>
            Target: {preparedBatch.target.canonicalTarget} (Tab{" "}
            {preparedBatch.target.tabId})
          </span>
        </div>
        <div className={styles.metaItem}>
          <span className={styles.metaLabel}>Declared Duration</span>
          <span className={styles.metaValue}>
            {preparedBatch.manualSettingsDeclaration.declaredDurationSeconds}s
          </span>
          <span className={styles.metaSubtext}>
            User-declared whole-batch metadata
          </span>
        </div>
        <div className={styles.metaItem}>
          <span className={styles.metaLabel}>Items Prepared</span>
          <span className={styles.metaValue}>
            {preparedBatch.itemCount} paired shots
          </span>
          <span className={styles.metaSubtext}>
            Target revalidation required on execution
          </span>
        </div>
      </div>

      <div className={styles.itemList}>
          <section className={styles.videoQueue} aria-label="Flow video queue">
            <div className={styles.videoQueueHeader}>
              <div>
                <h3>Flow video queue</h3>
                <p>One start action sends paired references and prompts in order. Sent means Generate was dispatched; provider completion is not verified here.</p>
              </div>
              {queueIsLoaded && (!videoQueue || videoQueue.state === "ready") ? (
                <Button type="button" disabled={videoQueueBusy} loading={videoQueueAction === "start"} loadingLabel="Starting" onClick={() => void runVideoQueue("start")}>Start</Button>
              ) : videoQueue?.state === "waiting" || videoQueue?.state === "waiting_for_tab" ? (
                <div className={styles.videoQueueActions}>
                  <Button type="button" variant="secondary" disabled={videoQueueBusy} loading={videoQueueAction === "pause"} loadingLabel="Pausing" onClick={() => void runVideoQueue("pause")}>Pause</Button>
                  <Button type="button" variant="secondary" disabled={videoQueueBusy} onClick={() => void runVideoQueue("stop")}>Stop queue</Button>
                </div>
              ) : videoQueue && (videoQueue.state === "paused" || videoQueue.state === "blocked") && recheckableFailure ? (
                <div className={styles.videoQueueActions}>
                  {confirmableBytesDrift ? (
                    <Button type="button" disabled={videoQueueBusy || referenceInspectionBusy !== null || (videoQueueError === "flow_same_account_confirmation_required" && !sameAccountConfirmed)} loading={videoQueueAction === "confirmUpdatedReferenceAndResume"} loadingLabel="Updating & resuming" onClick={() => void runConfirmUpdatedReferenceAndResume()}>Accept updated Flow bytes &amp; Resume</Button>
                  ) : null}
                  <Button type="button" variant={confirmableBytesDrift ? "secondary" : undefined} disabled={videoQueueBusy || referenceInspectionBusy !== null || (videoQueueError === "flow_same_account_confirmation_required" && !sameAccountConfirmed)} loading={videoQueueAction === "recheckAndResume"} loadingLabel="Rechecking" onClick={() => void runVideoQueue("recheckAndResume")}>Recheck &amp; Resume</Button>
                </div>
              ) : videoQueue && (videoQueue.state === "paused" || videoQueue.state === "blocked") && reconcilablePreAddFailure ? (
                <Button type="button" disabled={videoQueueBusy} loading={videoQueueAction === "reconcilePreAddFailure"} loadingLabel="Reconciling" onClick={() => void runVideoQueue("reconcilePreAddFailure")}>Reconcile Shot 2 pre-Add failure</Button>
              ) : retryablePickerFailure ? (
                <div className={styles.videoQueueActions}>
                  <Button type="button" disabled={videoQueueBusy || (videoQueueError === "flow_same_account_confirmation_required" && !sameAccountConfirmed)} loading={videoQueueAction === "retryPreAddPickerFailure"} loadingLabel="Retrying" onClick={() => void runVideoQueue("retryPreAddPickerFailure")}>Retry Shot {pickerBlockedItem?.shotId}</Button>
                  <Button type="button" variant="secondary" disabled={videoQueueBusy} onClick={() => void runVideoQueue("stop")}>Stop queue</Button>
                </div>
              ) : retryableVerificationFailure ? (
                <div className={styles.videoQueueActions}>
                  <Button type="button" disabled={videoQueueBusy || (videoQueueError === "flow_same_account_confirmation_required" && !sameAccountConfirmed)} loading={videoQueueAction === "verifyAttachedReferenceAndContinue"} loadingLabel="Verifying" onClick={() => void runVideoQueue("verifyAttachedReferenceAndContinue")}>Verify Shot {verificationBlockedItem?.shotId} &amp; Continue</Button>
                  <Button type="button" variant="secondary" disabled={videoQueueBusy} onClick={() => void runVideoQueue("stop")}>Stop queue</Button>
                </div>
              ) : recoverablePreIntentResolutionFailure ? (
                <div className={styles.videoQueueActions}>
                  <Button type="button" disabled={videoQueueBusy || (videoQueueError === "flow_same_account_confirmation_required" && !sameAccountConfirmed)} loading={videoQueueAction === "resume"} loadingLabel="Rechecking" onClick={() => void runVideoQueue("resume")}>Resume</Button>
                  <Button type="button" variant="secondary" disabled={videoQueueBusy} onClick={() => void runVideoQueue("stop")}>Stop queue</Button>
                </div>
              ) : videoQueue?.state === "paused" && !videoQueue.items.some((item) => item.state === "uncertain" || item.state === "failed") ? (
                <div className={styles.videoQueueActions}>
                  <Button type="button" disabled={videoQueueBusy || (videoQueueError === "flow_same_account_confirmation_required" && !sameAccountConfirmed)} loading={videoQueueAction === "resume"} loadingLabel="Resuming" onClick={() => void runVideoQueue("resume")}>Resume</Button>
                  <Button type="button" variant="secondary" disabled={videoQueueBusy} onClick={() => void runVideoQueue("stop")}>Stop queue</Button>
                </div>
              ) : null}
              {videoQueue?.state === "blocked" ? (
                <ClearQueueAction
                  disabled={videoQueueBusy}
                  onConfirm={clearBlockedVideoQueue}
                />
              ) : null}
            </div>
            {queueLoadState === "loading" ? <p className={styles.queueChecking} role="status" aria-live="polite">Loading the queue for prepared batch {preparedBatch.id}…</p> : null}
            {queueLoadState === "mismatch" ? <p className={styles.currentBlocker} role="alert">The saved Flow queue identity or shot snapshot does not match prepared batch {preparedBatch.id}. Queue controls are unavailable until the saved snapshot can be read correctly.</p> : null}
            {queueLoadState === "error" ? <p className={styles.currentBlocker} role="alert">The saved Flow queue could not be read{queueReadFailure ? ` (${queueReadFailure.code}${queueReadFailure.stage ? ` at ${queueReadFailure.stage}` : ""})` : ""}. Queue controls are unavailable while its state is unresolved; the dashboard will retry automatically.</p> : null}
            {videoQueue ? (
              <>
                {confirmableBytesDrift && failedMismatchItem && failedMismatchPreparedItem && latestMismatchDiagnostic ? (
                  <p role="note">
                    Flow served {latestMismatchDiagnostic.candidateByteSize} B (expected {failedMismatchPreparedItem.reference.byteSize} B) for the same {latestMismatchDiagnostic.candidateWidth}×{latestMismatchDiagnostic.candidateHeight} {latestMismatchDiagnostic.mimeType} media ({latestMismatchDiagnostic.candidateMediaId}). Confirm &ldquo;Accept updated Flow bytes &amp; Resume&rdquo; only after verifying it is the same image.
                  </p>
                ) : null}
                {videoQueueNotice ? <p role="status">{videoQueueNotice}</p> : null}
                {videoQueueError ? (
                  <p role="alert">
                    Queue action failed{videoQueueErrorStage ? ` at ${videoQueueErrorStage}` : ""}: {videoQueueError}
                    {videoQueueError === "flow_same_account_confirmation_required"
                      ? " — after reloading or reconnecting Flow, verify the same authorized Google account is open below before rebinding future work."
                      : ""}
                  </p>
                ) : null}
                {videoQueueError === "flow_same_account_confirmation_required" ? (
                  <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.5rem" }}>
                    <input
                      type="checkbox"
                      checked={sameAccountConfirmed}
                      onChange={(event) => setSameAccountConfirmed(event.currentTarget.checked)}
                    />
                    I verified the same authorized Google account is open in this Flow project.
                  </label>
                ) : null}
                <div className={styles.queueOverview}>
                  <div className={styles.queueOverviewState}>
                    <span className={`${styles.stateBadge} ${styles[`state${videoQueueStatus.replace(/[^a-zA-Z0-9]/g, "")}`] ?? ""}`}>
                      <span aria-hidden="true">{statusIcon(videoQueueStatus)}</span> {videoQueueStatus}
                    </span>
                    {videoQueue.pauseReason && ["paused", "stopped", "blocked"].includes(videoQueue.state) ? <p>{videoQueue.pauseReason.replaceAll("_", " ")}</p> : null}
                  </div>
                  <div className={styles.queueOverviewProgress}>
                    <label htmlFor={`video-queue-progress-${videoQueue.queueId}`}>Prompts sent to Flow</label>
                    <progress id={`video-queue-progress-${videoQueue.queueId}`} max={videoQueue.items.length || 1} value={sentReceiptCount} aria-valuetext={`${sentReceiptCount} of ${videoQueue.items.length} prompts sent`} />
                    <strong>{sentReceiptCount} of {videoQueue.items.length} prompts sent</strong>
                    {allPromptsSent ? <p>Video completion is checked in Flow.</p> : null}
                  </div>
                  <div className={styles.queueOverviewShot}>
                    <span>{blockingQueueItem ? "Blocked / next required Shot" : activeQueueItem ? "Current Shot" : "Current / next Shot"}</span>
                    <strong>{nextQueueItem ? `Shot ${nextQueueItem.shotId}` : allPromptsSent ? "All prompts sent" : videoQueue.state === "stopped" ? "Queue stopped" : "No pending Shot"}</strong>
                    {nextQueueItem?.reason && (nextQueueItem.state === "failed" || nextQueueItem.state === "uncertain") ? <code>{nextQueueItem.reason}</code> : null}
                  </div>
                </div>
                {videoQueue.state === "waiting_for_tab" && !allPromptsSent ? (
                  <p className={styles.queueChecking} role="status" aria-live="polite">Waiting for Flow tab — focus the Flow tab or keep Flow visible side-by-side in Split View to automatically continue without replaying Sent shots.</p>
                ) : null}
                {videoQueue.state === "waiting" && videoQueue.nextActionAt !== null && !activeQueueItem && !allPromptsSent ? (
                  <VideoDispatchClock deadline={videoQueue.nextActionAt} waitingForGenerate={Boolean(readinessQueueItem)} intervalMs={VIDEO_QUEUE_DISPATCH_GAP_MS} shotId={nextQueueItem?.shotId} />
                ) : null}
                {videoQueue.state === "waiting" && videoQueue.nextActionAt === null && !allPromptsSent ? (
                  <p className={styles.queueChecking} role="status" aria-live="polite">{readinessQueueItem ? "Checking Generate readiness…" : activeQueueItem ? "Sending next shot…" : "Checking next shot…"}</p>
                ) : null}
                <p className={styles.queueStatusAnnouncement} role="status" aria-live="polite">{videoQueueStatus}{nextQueueItem && !allPromptsSent ? ` — Shot ${nextQueueItem.shotId}` : ""}</p>
                <details className={styles.queueDiagnostics}>
                  <summary>Queue diagnostics and recovery evidence</summary>
                <ol aria-label="Flow video shot statuses">
                  {videoQueue.items.map((item) => (
                    <li key={item.itemId}>
                      Shot {item.shotId}: {item.state === "pending" ? "Pending" : item.state === "attaching" || item.state === "dispatching" ? "Sending" : item.state === "waiting_for_generate" ? "Waiting for Generate" : item.state === "sent" || item.state === "awaiting_completion" || item.state === "awaiting_verification" || item.state === "completed" ? "Sent" : item.state === "skipped" ? "Stopped" : item.state === "failed" || item.state === "uncertain" ? "Blocked" : item.state}{item.reason ? ` (${item.reason})` : ""}{item.priorReason ? ` — previously blocked: ${item.priorReason}` : ""}
                      {item.byteMismatchDiagnostic ? (
                        <details>
                          <summary>Bounded candidate byte comparison</summary>
                          <dl>
                            <dt>Media ID</dt><dd>{item.byteMismatchDiagnostic.candidateMediaId}</dd>
                            <dt>Acquisition route</dt><dd>{item.byteMismatchDiagnostic.acquisitionRoute}</dd>
                            <dt>MIME</dt><dd>{item.byteMismatchDiagnostic.mimeType}</dd>
                            <dt>Bytes: prepared / saved / candidate</dt><dd>{item.byteMismatchDiagnostic.preparedByteSize} / {item.byteMismatchDiagnostic.savedByteSize} / {item.byteMismatchDiagnostic.candidateByteSize}</dd>
                            <dt>SHA-256: prepared</dt><dd>{item.byteMismatchDiagnostic.preparedSha256}</dd>
                            <dt>SHA-256: saved metadata</dt><dd>{item.byteMismatchDiagnostic.metadataSha256}</dd>
                            <dt>SHA-256: saved bytes</dt><dd>{item.byteMismatchDiagnostic.savedBytesSha256}</dd>
                            <dt>SHA-256: fetched candidate</dt><dd>{item.byteMismatchDiagnostic.candidateBytesSha256}</dd>
                            {item.byteMismatchDiagnostic.candidateWidth && item.byteMismatchDiagnostic.candidateHeight ? <><dt>Dimensions: prepared / candidate</dt><dd>{item.byteMismatchDiagnostic.preparedWidth}×{item.byteMismatchDiagnostic.preparedHeight} / {item.byteMismatchDiagnostic.candidateWidth}×{item.byteMismatchDiagnostic.candidateHeight}</dd></> : null}
                            {item.byteMismatchDiagnostic.attemptedRepresentation ? <><dt>Attempted representation</dt><dd>{item.byteMismatchDiagnostic.attemptedRepresentation}</dd></> : null}
                            {item.byteMismatchDiagnostic.representationFailureReason ? <><dt>Representation failure reason</dt><dd>{item.byteMismatchDiagnostic.representationFailureReason}</dd></> : null}
                            {item.byteMismatchDiagnostic.fallbackDiagnostic ? (
                              <>
                                <dt>Fallback representation</dt><dd>{item.byteMismatchDiagnostic.fallbackDiagnostic.attemptedRepresentation}</dd>
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.sourceProvenance ? <><dt>Fallback source provenance</dt><dd>{item.byteMismatchDiagnostic.fallbackDiagnostic.sourceProvenance}</dd></> : null}
                                <dt>Fallback fetch succeeded</dt><dd>{String(item.byteMismatchDiagnostic.fallbackDiagnostic.fetchSucceeded)}</dd>
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.httpStatus !== undefined ? <><dt>Fallback HTTP status</dt><dd>{item.byteMismatchDiagnostic.fallbackDiagnostic.httpStatus}</dd></> : null}
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.failureReason ? <><dt>Fallback failure reason</dt><dd>{item.byteMismatchDiagnostic.fallbackDiagnostic.failureReason}</dd></> : null}
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.mimeType ? <><dt>Fallback MIME</dt><dd>{item.byteMismatchDiagnostic.fallbackDiagnostic.mimeType}</dd></> : null}
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.byteLength !== undefined ? <><dt>Fallback byte length</dt><dd>{item.byteMismatchDiagnostic.fallbackDiagnostic.byteLength}</dd></> : null}
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.width && item.byteMismatchDiagnostic.fallbackDiagnostic.height ? <><dt>Fallback dimensions</dt><dd>{item.byteMismatchDiagnostic.fallbackDiagnostic.width}×{item.byteMismatchDiagnostic.fallbackDiagnostic.height}</dd></> : null}
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.sha256 ? <><dt>Fallback SHA-256</dt><dd>{item.byteMismatchDiagnostic.fallbackDiagnostic.sha256}</dd></> : null}
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.sha256Matches !== undefined ? <><dt>Fallback SHA-256 matches</dt><dd>{String(item.byteMismatchDiagnostic.fallbackDiagnostic.sha256Matches)}</dd></> : null}
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.redirectOriginValid !== undefined ? <><dt>Fallback redirect origin valid</dt><dd>{String(item.byteMismatchDiagnostic.fallbackDiagnostic.redirectOriginValid)}</dd></> : null}
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.observedRepresentations?.length ? (
                                  <>
                                    <dt>Observed representations</dt>
                                    <dd>
                                      <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
                                        {item.byteMismatchDiagnostic.fallbackDiagnostic.observedRepresentations.map((rep, idx) => (
                                          <li key={`persisted-rep-${idx}`}>
                                            {rep.sourceKind} ({rep.suffixCategory}): fetch {String(rep.fetchSucceeded)}{rep.httpStatus ? ` (HTTP ${rep.httpStatus})` : ""}{rep.mimeType ? `, ${rep.mimeType}` : ""}{rep.byteLength ? `, ${rep.byteLength} B` : ""}{rep.width && rep.height ? `, ${rep.width}×${rep.height}` : ""}, hash matches: {String(rep.sha256Matches ?? false)}
                                          </li>
                                        ))}
                                      </ul>
                                    </dd>
                                  </>
                                ) : null}
                                {item.byteMismatchDiagnostic.fallbackDiagnostic.httpStatus === 403 || item.byteMismatchDiagnostic.fallbackDiagnostic.failureReason === "capture_http_403" ? (
                                  <div role="note" style={{ marginTop: "0.5rem", padding: "0.5rem", background: "rgba(220, 38, 38, 0.1)", borderRadius: "4px" }}>
                                    <strong>Recovery guidance:</strong> Google Flow rejected the synthesized WebP representation (HTTP 403 Forbidden). Speculative URL synthesis is not authorized. To resolve this mismatch without bypassing security, open References → Flow images and save Shot {item.shotId}&apos;s reference again to capture Flow&apos;s current representation.
                                  </div>
                                ) : null}
                              </>
                            ) : null}
                          </dl>
                        </details>
                      ) : null}
                      {item.pickerDiagnostic ? (
                        <details open>
                          <summary>Picker selection / preview mismatch (no Add was activated)</summary>
                          <dl>
                            <dt>Expected identity</dt><dd>Media UUID: {String(item.pickerDiagnostic.expectedHasMediaUuid)}; /asb token: {String(item.pickerDiagnostic.expectedHasAsbToken)}</dd>
                            <dt>Rows total / matching / active</dt><dd>{item.pickerDiagnostic.rowCount} / {item.pickerDiagnostic.matchingRowCount} / {item.pickerDiagnostic.activeRowCount}</dd>
                            <dt>Expected row active</dt><dd>{String(item.pickerDiagnostic.matchingRowActive)}</dd>
                            <dt>Expected row media ID</dt><dd>{item.pickerDiagnostic.matchingRowMediaId}</dd>
                            <dt>Row keys: expected / unexpected</dt><dd>{item.pickerDiagnostic.matchingRowExpectedKeys} / {item.pickerDiagnostic.matchingRowUnexpectedKeys}</dd>
                            <dt>Preview candidates / visible</dt><dd>{item.pickerDiagnostic.previewCandidateCount} / {item.pickerDiagnostic.visiblePreviewCount}</dd>
                            <dt>Preview present / visible / loaded</dt><dd>{String(item.pickerDiagnostic.previewPresent)} / {String(item.pickerDiagnostic.previewVisible)} / {String(item.pickerDiagnostic.previewComplete && item.pickerDiagnostic.previewNaturalWidth > 0)}</dd>
                            <dt>Preview identity</dt><dd>{item.pickerDiagnostic.previewIdentityKind}{item.pickerDiagnostic.previewHasSizeSuffix ? " (size suffix)" : ""}</dd>
                            <dt>Preview keys: expected / unexpected</dt><dd>{item.pickerDiagnostic.previewExpectedKeys} / {item.pickerDiagnostic.previewUnexpectedKeys}</dd>
                            <dt>Preview exact match</dt><dd>{String(item.pickerDiagnostic.previewMatchesExpected)}</dd>
                            <dt>Add buttons found (not clicked)</dt><dd>{item.pickerDiagnostic.addButtonCount}</dd>
                          </dl>
                        </details>
                      ) : null}
                      {item.existingChipDiagnostic && ["existing_chip_conflict", "existing_chip_identity_unreadable", "existing_chip_not_ready"].includes(item.reason ?? "") ? (
                        <details>
                          <summary>Existing composer chip evidence (no Add was activated)</summary>
                          <dl>
                            <dt>Recognized / visible chips</dt><dd>{item.existingChipDiagnostic.chipCount} / {item.existingChipDiagnostic.visibleChipCount}</dd>
                            <dt>Chip hosts detected (frames excluded)</dt><dd>{item.existingChipDiagnostic.candidateCount}</dd>
                          </dl>
                          <ol>
                            {item.existingChipDiagnostic.chips.map((chip, index) => (
                              <li key={`${item.itemId}:chip:${index}`}>
                                Chip {index + 1}: {chip.visible ? "visible" : "hidden"}, aria-busy {chip.busy ?? "unset"}, {chip.imageCount} image{chip.imageCount === 1 ? "" : "s"}, {chip.expectedKeyMatches} expected / {chip.unexpectedKeyCount} unexpected identity key{chip.unexpectedKeyCount === 1 ? "" : "s"}
                                {chip.mediaIds.length ? <><br />Media: {chip.mediaIds.join(", ")}</> : null}
                                {chip.asbTokens.length ? <><br />/asb: {chip.asbTokens.join(", ")}{chip.asbSuffixes.length ? ` (${chip.asbSuffixes.join(", ")})` : ""}</> : null}
                              </li>
                            ))}
                          </ol>
                        </details>
                      ) : null}
                      {item.state === "failed" && isFlowVideoPreIntentReferenceReason(item.reason) ? (
                        <div>
                          <Button size="compact" variant="secondary" type="button" disabled={referenceInspectionBusy !== null} loading={referenceInspectionBusy === item.itemId} loadingLabel="Inspecting" onClick={() => void inspectReferenceBytes(item.itemId)}>
                            {referenceInspectionBusy === item.itemId ? "Inspecting reference bytes…" : "Inspect reference bytes"}
                          </Button>
                          {referenceInspection[item.itemId] ? (
                            referenceInspection[item.itemId]!.diagnostic ? (
                              <details open>
                                <summary>{referenceInspection[item.itemId]!.matches ? "Fetched bytes match the prepared reference" : "Fetched bytes differ from the prepared reference"}</summary>
                                <dl>
                                  <dt>Acquisition route</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.acquisitionRoute}</dd>
                                  <dt>Media ID</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.candidateMediaId}</dd>
                                  <dt>MIME</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.mimeType}</dd>
                                  <dt>Bytes: expected / saved / actual</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.preparedByteSize} / {referenceInspection[item.itemId]!.diagnostic!.savedByteSize} / {referenceInspection[item.itemId]!.diagnostic!.candidateByteSize}</dd>
                                  <dt>SHA-256: expected</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.preparedSha256}</dd>
                                  <dt>SHA-256: saved metadata</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.metadataSha256}</dd>
                                  <dt>SHA-256: saved bytes</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.savedBytesSha256}</dd>
                                  <dt>SHA-256: actual candidate</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.candidateBytesSha256}</dd>
                                  {referenceInspection[item.itemId]!.diagnostic!.candidateWidth && referenceInspection[item.itemId]!.diagnostic!.candidateHeight ? <><dt>Dimensions: expected / actual</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.preparedWidth}×{referenceInspection[item.itemId]!.diagnostic!.preparedHeight} / {referenceInspection[item.itemId]!.diagnostic!.candidateWidth}×{referenceInspection[item.itemId]!.diagnostic!.candidateHeight}</dd></> : null}
                                  {referenceInspection[item.itemId]!.diagnostic!.attemptedRepresentation ? <><dt>Attempted representation</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.attemptedRepresentation}</dd></> : null}
                                  {referenceInspection[item.itemId]!.diagnostic!.representationFailureReason ? <><dt>Representation failure reason</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.representationFailureReason}</dd></> : null}
                                  {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic ? (
                                    <>
                                      <dt>Fallback representation</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.attemptedRepresentation}</dd>
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.sourceProvenance ? <><dt>Fallback source provenance</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.sourceProvenance}</dd></> : null}
                                      <dt>Fallback fetch succeeded</dt><dd>{String(referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.fetchSucceeded)}</dd>
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.httpStatus !== undefined ? <><dt>Fallback HTTP status</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.httpStatus}</dd></> : null}
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.failureReason ? <><dt>Fallback failure reason</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.failureReason}</dd></> : null}
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.mimeType ? <><dt>Fallback MIME</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.mimeType}</dd></> : null}
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.byteLength !== undefined ? <><dt>Fallback byte length</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.byteLength}</dd></> : null}
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.width && referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.height ? <><dt>Fallback dimensions</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.width}×{referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.height}</dd></> : null}
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.sha256 ? <><dt>Fallback SHA-256</dt><dd>{referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.sha256}</dd></> : null}
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.sha256Matches !== undefined ? <><dt>Fallback SHA-256 matches</dt><dd>{String(referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.sha256Matches)}</dd></> : null}
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.redirectOriginValid !== undefined ? <><dt>Fallback redirect origin valid</dt><dd>{String(referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.redirectOriginValid)}</dd></> : null}
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.observedRepresentations?.length ? (
                                        <>
                                          <dt>Observed representations</dt>
                                          <dd>
                                            <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
                                              {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.observedRepresentations!.map((rep, idx) => (
                                                <li key={`fresh-rep-${idx}`}>
                                                  {rep.sourceKind} ({rep.suffixCategory}): fetch {String(rep.fetchSucceeded)}{rep.httpStatus ? ` (HTTP ${rep.httpStatus})` : ""}{rep.mimeType ? `, ${rep.mimeType}` : ""}{rep.byteLength ? `, ${rep.byteLength} B` : ""}{rep.width && rep.height ? `, ${rep.width}×${rep.height}` : ""}, hash matches: {String(rep.sha256Matches ?? false)}
                                                </li>
                                              ))}
                                            </ul>
                                          </dd>
                                        </>
                                      ) : null}
                                      {referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.httpStatus === 403 || referenceInspection[item.itemId]!.diagnostic!.fallbackDiagnostic!.failureReason === "capture_http_403" ? (
                                        <div role="note" style={{ marginTop: "0.5rem", padding: "0.5rem", background: "rgba(220, 38, 38, 0.1)", borderRadius: "4px" }}>
                                          <strong>Recovery guidance:</strong> Google Flow rejected the synthesized WebP representation (HTTP 403 Forbidden). Speculative URL synthesis is not authorized. To resolve this mismatch without bypassing security, open References → Flow images and save Shot {item.shotId}&apos;s reference again to capture Flow&apos;s current representation.
                                        </div>
                                      ) : null}
                                    </>
                                  ) : null}
                                </dl>
                              </details>
                            ) : <p role="status">Reference inspection: {referenceInspection[item.itemId]!.reason ?? referenceInspection[item.itemId]!.status}. No attachment action was taken.</p>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ol>
                </details>
              </>
            ) : null}
            {videoQueueError ? <p role="alert">Queue action failed: {videoQueueError}</p> : null}
          </section>
        {preparedBatch.items.map((item) => (
          <PreparedItemCard
            key={item.itemId}
            item={item}
            preparedBatchId={preparedBatch.id}
            eligible
            persistenceClient={persistenceClient}
            queueManaged
            queueItem={videoQueue?.items.find((entry) => entry.itemId === item.itemId)}
            queueState={videoQueue?.state}
          />
        ))}
      </div>
    </section>
  );
}

function hasDurableDispatchReceipt(item: VideoQueueSnapshot["items"][number]): boolean {
  return Boolean(item.attemptId && item.dispatchReceipt?.attemptId === item.attemptId && Number.isFinite(item.dispatchReceipt.storedAt));
}

function queueMatchesPreparedBatch(
  queue: VideoQueueSnapshot,
  batch: PreparedVideoBatchRecord,
): boolean {
  if (
    queue.preparedBatchId !== batch.id ||
    queue.queueId !== `flow-video:${batch.id}` ||
    !Array.isArray(queue.items) ||
    queue.items.length !== batch.items.length ||
    batch.itemCount !== batch.items.length
  ) return false;
  return batch.items.every((prepared, index) => {
    const queued = queue.items[index];
    return Boolean(
      queued &&
      queued.order === prepared.order &&
      queued.itemId === prepared.itemId &&
      queued.shotId === prepared.canonicalShotId &&
      queued.referenceId === prepared.reference.referenceId &&
      queued.promptHash === prepared.contentHash
    );
  });
}

function getVideoQueueStatus(
  queue: VideoQueueSnapshot | null,
  allSent: boolean,
  active?: VideoQueueSnapshot["items"][number],
  readiness?: VideoQueueSnapshot["items"][number],
): string {
  if (allSent) return "All sent";
  if (!queue) return "Ready";
  if (queue.state === "blocked") return "Blocked";
  if (queue.state === "paused") return "Paused";
  if (queue.state === "stopped") return "Stopped";
  if (queue.state === "waiting_for_tab") return "Waiting for Flow tab";
  if (active) return "Sending";
  if (readiness) return "Waiting for Generate";
  if (queue.state === "ready") return "Ready";
  return queue.nextActionAt === null ? "Checking" : "Waiting";
}

function statusIcon(status: string): string {
  if (status === "Sent" || status === "All sent") return "✓";
  if (status === "Sending") return "●";
  if (status.includes("Waiting")) return "◷";
  if (status === "Blocked") return "!";
  if (status === "Paused") return "Ⅱ";
  if (status === "Stopped") return "■";
  if (status === "Ready") return "○";
  return "…";
}

function getQueueItemStatus(item?: VideoQueueSnapshot["items"][number], queueState?: VideoQueueSnapshot["state"]): string {
  if (!item) return "Prepared";
  if (hasDurableDispatchReceipt(item)) return "Sent";
  if (item.state === "attaching" || item.state === "dispatching") return "Sending";
  if (item.state === "waiting_for_generate") return "Waiting for Generate";
  if (item.state === "failed" || item.state === "uncertain") return "Blocked";
  if (item.state === "skipped" || (item.state === "pending" && queueState === "stopped")) return "Stopped";
  if (item.state === "pending" && queueState === "paused") return "Paused";
  if (item.state === "pending" && queueState === "ready") return "Ready";
  return item.state === "pending" ? "Pending" : item.state.replaceAll("_", " ");
}

function QueueItemBadge({ item, queueState }: { item?: VideoQueueSnapshot["items"][number]; queueState?: VideoQueueSnapshot["state"] }) {
  const status = getQueueItemStatus(item, queueState);
  const stateClass = styles[`itemState${status.replace(/[^a-zA-Z0-9]/g, "")}`] ?? "";
  return <span className={`${styles.itemStatusBadge} ${stateClass}`}><span aria-hidden="true">{statusIcon(status)}</span> {status}</span>;
}

function VideoDispatchClock({
  deadline,
  waitingForGenerate,
  intervalMs,
  shotId,
}: {
  deadline: number;
  waitingForGenerate: boolean;
  intervalMs: number;
  shotId?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const remaining = Math.max(0, deadline - now);
  const seconds = Math.ceil(remaining / 1000);
  const display = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  const progress = Math.max(0, Math.min(100, ((intervalMs - remaining) / intervalMs) * 100));
  return (
    <section className={styles.dispatchClock} aria-label="Video dispatch interval">
      <div className={styles.dispatchClockHeader}>
        <strong>{waitingForGenerate ? "Waiting for Generate — remaining" : "Next shot in"}</strong>
        {shotId ? <span>{waitingForGenerate ? "Readiness check" : `Shot ${shotId}`}</span> : null}
      </div>
      <div className={styles.dispatchTimer} role="timer" aria-live="off" aria-label={`${waitingForGenerate ? "Waiting for Generate" : "Next shot in"}: ${display}`}>
        {display}
      </div>
      <div className={styles.dispatchTrack} aria-hidden="true"><span style={{ width: `${progress}%` }} /></div>
      <p>{remaining === 0 ? (waitingForGenerate ? "Checking Generate readiness…" : "Checking next shot…") : "The saved scheduler deadline controls the next check."}</p>
    </section>
  );
}

function PreparedItemCard({
  item,
  preparedBatchId,
  eligible,
  persistenceClient,
  queueManaged,
  queueItem,
  queueState,
}: {
  item: PreparedVideoBatchRecord["items"][number];
  preparedBatchId: string;
  eligible: boolean;
  persistenceClient: ReturnType<typeof createFoundationClient>;
  queueManaged: boolean;
  queueItem?: VideoQueueSnapshot["items"][number];
  queueState?: VideoQueueSnapshot["state"];
}) {
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attachmentStatus, setAttachmentStatus] = useState(
    "Loading attachment status…",
  );
  const [attachmentOperation, setAttachmentOperation] =
    useState<AttachmentOperationSnapshot | null>(null);
  const [attaching, setAttaching] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void persistenceClient
      .request("flow.video.getAttachmentStatus", {
        preparedBatchId,
        itemId: item.itemId,
      })
      .then((result) => {
        const operation = (
          result as { operation?: AttachmentOperationSnapshot }
        )?.operation;
        if (!cancelled) setAttachmentOperation(operation ?? null);
        const status =
          (result as { status?: string; reason?: string })?.status ??
          "not_started";
        const reason = (result as { reason?: string })?.reason;
        const generation = operation?.videoGeneration;
        if (!cancelled)
          setAttachmentStatus(
            generation?.state === "dispatched"
              ? "Generate was sent once; provider acceptance and completion are unverified"
              : generation?.state === "dispatch_intent" || generation?.state === "uncertain"
                ? `Generation delivery uncertain — inspect Flow before retrying${generation.reason ? ` (${generation.reason})` : ""}`
                : generation?.state === "blocked"
                  ? `Generation blocked${generation.reason ? ` (${generation.reason})` : ""}; no automatic retry`
                  : status === "attached" || status === "already_attached"
              ? "Attached and verified"
              : status === "uncertain"
                ? "Attachment delivery uncertain"
                : status === "blocked"
                  ? reason === "pre_activation_failure_reconciled"
                    ? "Reconciled: historical failure preceded the picker click. Attach reference remains a separate action."
                    : `Blocked: ${reason ?? "review required"}`
                  : "Not attached",
          );
      })
      .catch(() => {
        if (!cancelled) setAttachmentStatus("Status unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [preparedBatchId, item.itemId, persistenceClient]);

  async function attachReference() {
    setAttaching(true);
    setAttachmentStatus("Checking Flow target and reference…");
    try {
      const result = (await persistenceClient.request(
        "flow.video.attachReference",
        { preparedBatchId, itemId: item.itemId },
      )) as { status?: string; reason?: string };
      const status = result?.status;
      const stage = (result as { stage?: string }).stage;
      const diagnostic = [stage, result?.reason]
        .filter((part) => part && /^[a-z0-9_]{1,64}$/.test(part))
        .join(": ");
      setAttachmentStatus(
        status === "attached"
          ? "Attached and verified"
          : status === "already_attached"
            ? "Already attached and verified"
            : status === "uncertain"
              ? `Attachment delivery uncertain — inspect Flow before retrying${diagnostic ? ` (${diagnostic})` : ""}`
              : status === "blocked"
                ? `Blocked${diagnostic ? ` (${diagnostic})` : ": preflight failed"}`
                : "Attachment status unavailable",
      );
    } catch (error) {
      const code =
        error instanceof FoundationClientError &&
        /^[a-z0-9_]{1,64}$/.test(error.code)
          ? error.code
          : "request_failed";
      const stage =
        error instanceof FoundationClientError &&
        error.stage &&
        /^[a-z0-9_]{1,64}$/.test(error.stage)
          ? `${error.stage}:`
          : "";
      setAttachmentStatus(
        `Attachment delivery uncertain — inspect Flow before retrying (${stage}${code})`,
      );
    } finally {
      setAttaching(false);
    }
  }

  async function verifyAttachedReference() {
    if (!attachmentOperation || !["uncertain", "action_intent"].includes(attachmentOperation.status)) return;
    setAttaching(true);
    setAttachmentStatus("Verifying the existing reference in the bound Flow document…");
    try {
      const result = (await persistenceClient.request(
        "flow.video.verifyAttachedReference",
        { preparedBatchId, itemId: item.itemId },
      )) as { status?: string; reason?: string; operation?: AttachmentOperationSnapshot };
      if (result.status === "attached" && result.operation) {
        setAttachmentOperation(result.operation);
        setAttachmentStatus("Attached and verified in the bound Flow document");
      } else {
        const reason = result.reason && /^[a-z0-9_]{1,64}$/.test(result.reason) ? result.reason : "verification_unconfirmed";
        setAttachmentStatus(`Verification not confirmed (${reason}); no attachment action was taken`);
      }
    } catch (error) {
      const code = error instanceof FoundationClientError && /^[a-z0-9_]{1,64}$/.test(error.code) ? error.code : "request_failed";
      setAttachmentStatus(`Verification unavailable (${code}); no attachment action was taken`);
    } finally {
      setAttaching(false);
    }
  }

  async function generateVideoOnce() {
    if (!attachmentOperation || attachmentOperation.status !== "attached" || attachmentOperation.videoGeneration) return;
    setAttaching(true);
    setAttachmentStatus("Checking the prepared prompt and attached reference…");
    try {
      const result = (await persistenceClient.request("flow.video.generateOnce", {
        preparedBatchId,
        itemId: item.itemId,
      })) as {
        status?: string;
        reason?: string;
        operation?: AttachmentOperationSnapshot;
      };
      if (result.operation) setAttachmentOperation(result.operation);
      if (result.status === "dispatched" || result.status === "already_dispatched") {
        setAttachmentStatus("Generate was sent once; provider acceptance and completion are unverified");
      } else if (result.status === "uncertain") {
        setAttachmentStatus(`Generation delivery uncertain — inspect Flow before retrying${result.reason ? ` (${result.reason})` : ""}`);
      } else {
        setAttachmentStatus(`Generation blocked${result.reason ? ` (${result.reason})` : ""}; no automatic retry`);
      }
    } catch (error) {
      const code = error instanceof FoundationClientError && /^[a-z0-9_]{1,64}$/.test(error.code) ? error.code : "request_failed";
      setAttachmentStatus(`Generation result unavailable (${code}); inspect Flow before retrying`);
    } finally {
      try {
        const latest = (await persistenceClient.request("flow.video.getAttachmentStatus", { preparedBatchId, itemId: item.itemId })) as { operation?: AttachmentOperationSnapshot };
        if (latest.operation) setAttachmentOperation(latest.operation);
      } catch {
        // The generation operation itself remains authoritative; status is only a readback.
      }
      setAttaching(false);
    }
  }

  const canReconcilePreClickFailure = Boolean(
    eligible &&
    attachmentOperation &&
    preparedBatchId === RECONCILABLE_PRECLICK_RECORD.preparedBatchId &&
    item.itemId === RECONCILABLE_PRECLICK_RECORD.itemId &&
    item.reference.referenceId === RECONCILABLE_PRECLICK_RECORD.referenceId &&
    attachmentOperation.id ===
      `${RECONCILABLE_PRECLICK_RECORD.preparedBatchId}:${RECONCILABLE_PRECLICK_RECORD.itemId}` &&
    attachmentOperation.preparedBatchId ===
      RECONCILABLE_PRECLICK_RECORD.preparedBatchId &&
    attachmentOperation.itemId === RECONCILABLE_PRECLICK_RECORD.itemId &&
    attachmentOperation.referenceId ===
      RECONCILABLE_PRECLICK_RECORD.referenceId &&
    attachmentOperation.status === "uncertain" &&
    attachmentOperation.reason === "composer_unsupported" &&
    attachmentOperation.updatedAt === RECONCILABLE_PRECLICK_RECORD.updatedAt &&
    !attachmentOperation.preActivationEvidence,
  );

  async function reconcilePreClickFailure() {
    if (!canReconcilePreClickFailure || !attachmentOperation) return;
    setAttaching(true);
    setAttachmentStatus("Reconciling the recorded pre-click failure…");
    try {
      const result = (await persistenceClient.request(
        "flow.video.reconcilePreClickFailure",
        {
          preparedBatchId,
          itemId: item.itemId,
          expectedStatus: "uncertain",
          expectedReason: "composer_unsupported",
          expectedReferenceId: attachmentOperation.referenceId,
          expectedUpdatedAt: attachmentOperation.updatedAt,
        },
      )) as {
        status?: string;
        reason?: string;
        operation?: AttachmentOperationSnapshot;
      };
      if (result.status === "reconciled" && result.operation) {
        setAttachmentOperation(result.operation);
        setAttachmentStatus(
          "Reconciled: the recorded failure preceded the picker click. Attach reference remains a separate action.",
        );
      } else {
        setAttachmentStatus(
          `Reconciliation not applied: ${result.reason ?? "operation_changed"}`,
        );
      }
    } catch {
      setAttachmentStatus(
        "Reconciliation not confirmed. The operation was not automatically retried.",
      );
    } finally {
      setAttaching(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function loadThumbnail() {
      try {
        const response = (await persistenceClient.request(
          "flow.reference.getSavedReference",
          { referenceId: item.reference.referenceId },
        )) as { data: string; reference: { mimeType: string } };

        if (!cancelled && response?.data) {
          setThumbnailUrl(
            `data:${response.reference.mimeType};base64,${response.data}`,
          );
        }
      } catch {
        if (!cancelled) setLoadError(true);
      }
    }

    void loadThumbnail();
    return () => {
      cancelled = true;
    };
  }, [item.reference.referenceId, persistenceClient]);

  return (
    <article className={styles.itemCard}>
      <div className={styles.itemHeader}>
        <div className={styles.thumbnailContainer}>
          {thumbnailUrl ? (
            <img
              src={thumbnailUrl}
              alt={`Reference thumbnail for Shot ${item.canonicalShotId}`}
              className={styles.thumbnailImage}
            />
          ) : (
            <span className={styles.thumbnailPlaceholder}>
              {loadError ? "Unavailable" : "Loading..."}
            </span>
          )}
        </div>
        <div className={styles.itemMeta}>
          <h4 className={styles.itemShotTitle}>
            Shot {item.canonicalShotId}{" "}
            {item.shotId && item.shotId !== item.canonicalShotId
              ? `(raw "${item.shotId}")`
              : ""}
          </h4>
          {queueManaged ? <QueueItemBadge item={queueItem} queueState={queueState} /> : null}
          {queueItem && (queueItem.state === "failed" || queueItem.state === "uncertain") && queueItem.reason ? <p className={styles.currentBlocker} role="alert">Current blocker: <code>{queueItem.reason}</code></p> : null}
          <p className={styles.itemSpecs}>
            Reference: {item.reference.width}×{item.reference.height},{" "}
            {item.reference.mimeType}, version{" "}
            {item.reference.assignmentVersion}
          </p>
        </div>
      </div>

      {eligible && !queueManaged ? (
        <div>
          {canReconcilePreClickFailure ? (
            <button
              type="button"
              disabled={attaching}
              onClick={() => void reconcilePreClickFailure()}
            >
              Reconcile pre-click failure
            </button>
          ) : null}
          {attachmentOperation &&
          (attachmentOperation.status === "uncertain" || attachmentOperation.status === "action_intent") ? (
            <button type="button" disabled={attaching} onClick={() => void verifyAttachedReference()}>
              Verify attached reference
            </button>
          ) : null}
          {attachmentOperation?.status === "attached" ? (
            <button
              type="button"
              disabled={attaching || Boolean(attachmentOperation.videoGeneration)}
              onClick={() => void generateVideoOnce()}
            >
              {attaching ? "Preparing this shot…" : attachmentOperation.videoGeneration ? "Generation already attempted" : "Generate this shot once"}
            </button>
          ) : null}
          <button
            type="button"
            disabled={
              attaching ||
              attachmentStatus.startsWith("Attached") ||
              attachmentStatus.startsWith("Already attached")
            }
            onClick={() => void attachReference()}
          >
            {attaching ? "Attaching…" : "Attach reference"}
          </button>
          <span role="status" aria-live="polite">
            {" "}
            {attachmentStatus}
          </span>
        </div>
      ) : null}

      <details className={styles.details}>
        <summary className={styles.summary}>
          Exact video prompt JSON (hash: {item.contentHash.slice(0, 12)}...)
        </summary>
        <p className={styles.fullPromptHash}>SHA-256: <code>{item.contentHash}</code></p>
        <pre className={styles.rawJson}>{item.rawJsonBody}</pre>
        {queueItem?.priorReason ? <p className={styles.priorFailure}>Previous failure (resolved by explicit recovery): <code>{queueItem.priorReason}</code></p> : null}
      </details>
    </article>
  );
}
