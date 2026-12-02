import type { CutSegment } from "./cutPlanner";
import styles from "./VidsClipCutter.module.css";

export type ClipCutterProgressStage =
  | "preparing"
  | "encoding"
  | "saving"
  | "waiting"
  | "complete"
  | "cancelled"
  | "error";

export type SavedClipProgressItem = { fileName: string };

export function addUniqueSavedClip<T extends SavedClipProgressItem>(
  saved: readonly T[],
  clip: T,
): { saved: T[]; added: boolean } {
  if (saved.some((item) => item.fileName === clip.fileName)) {
    return { saved: [...saved], added: false };
  }
  return { saved: [...saved, clip], added: true };
}

export function calculateClipProgress(
  saved: readonly SavedClipProgressItem[],
  totalCount: number,
) {
  const validTotal = Number.isSafeInteger(totalCount) && totalCount > 0;
  const total = validTotal ? totalCount : 0;
  const uniqueSavedCount = new Set(saved.map((clip) => clip.fileName)).size;
  const savedCount = total > 0 ? Math.min(uniqueSavedCount, total) : 0;
  const ratio = total > 0 ? savedCount / total : 0;
  const isComplete = total > 0 && savedCount === total;
  const displayPercentage = isComplete
    ? 100
    : Math.min(99.9, Math.round(ratio * 1000) / 10);

  return {
    savedCount,
    totalCount: total,
    barPercentage: ratio * 100,
    displayPercentage,
    percentageLabel: `${Number.isInteger(displayPercentage) ? displayPercentage : displayPercentage.toFixed(1)}%`,
    isComplete,
  };
}

export function clipCutterProgressStatus(
  stage: ClipCutterProgressStage,
  savedCount: number,
  totalCount: number,
  current?: CutSegment,
  message?: string,
): string {
  if (stage === "complete") return `All ${totalCount} clips saved`;

  const savedSummary = `${savedCount} of ${totalCount} clips saved`;
  switch (stage) {
    case "preparing":
      return `${savedSummary} · Preparing the local cutter`;
    case "encoding":
      return `${savedSummary} · Encoding ${current?.fileName ?? "the next clip"}`;
    case "saving":
      return `${savedSummary} · Saving ${current?.fileName ?? "the current clip"}`;
    case "waiting":
      return `${savedSummary} · Waiting for your save confirmation.`;
    case "cancelled":
      return `${savedSummary} · Cancelled`;
    case "error":
      return `${savedSummary} · ${message ?? "Clip processing failed."}`;
  }
}

export class ClipCutterProgressEventLedger {
  private readonly claimed = new Set<string>();

  reset(): void {
    this.claimed.clear();
  }

  claim(jobId: string, transition: string): boolean {
    const key = `${jobId}:${transition}`;
    if (this.claimed.has(key)) return false;
    this.claimed.add(key);
    return true;
  }
}

export function ClipCutterProgress({
  saved,
  totalCount,
  stage,
  current,
  message,
}: {
  saved: readonly SavedClipProgressItem[];
  totalCount: number;
  stage: ClipCutterProgressStage;
  current?: CutSegment;
  message?: string;
}) {
  const progress = calculateClipProgress(saved, totalCount);
  const isActive =
    stage === "preparing" ||
    stage === "encoding" ||
    stage === "saving";
  const status = clipCutterProgressStatus(
    stage,
    progress.savedCount,
    progress.totalCount,
    current,
    message,
  );

  return (
    <section className={`${styles.panel} ${styles.progressPanel}`} aria-labelledby="cutter-progress-title">
      <div className={styles.progressHeader}>
        <h2 id="cutter-progress-title">Clip cutting progress</h2>
        <span className={styles.progressPercentage}>{progress.percentageLabel}</span>
      </div>
      <div className={styles.progressRow}>
        <div
          className={styles.progressTrack}
          role="progressbar"
          aria-label="Clip cutting progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.barPercentage}
          aria-valuetext={`${progress.savedCount} of ${progress.totalCount} clips saved`}
        >
          <span
            className={styles.progressFill}
            style={{ width: `${progress.barPercentage}%` }}
          />
        </div>
        <span className={styles.progressActivitySlot} aria-hidden="true">
          {isActive ? <span className={styles.progressSpinner} /> : null}
          {stage === "complete" ? (
            <span className={styles.progressCheck}>✓</span>
          ) : null}
        </span>
      </div>
      <p className={`${styles.progressStatus} ${stage === "error" ? styles.progressStatusError : ""}`} role="status" aria-live="polite" aria-atomic="true">
        {status}
      </p>
    </section>
  );
}
