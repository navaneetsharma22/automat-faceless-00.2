import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { Field } from "../../components/Field";
import { Notice } from "../../components/Notice";
import { Select } from "../../components/Select";
import { useToast } from "../../components/ToastHost";
import controlStyles from "../../components/controls.module.css";
import {
  addUniqueSavedClip,
  ClipCutterProgress,
  ClipCutterProgressEventLedger,
  type ClipCutterProgressStage,
} from "./ClipCutterProgress";
import {
  createCutPlan,
  formatFileSize,
  formatMediaTime,
  parseCustomDurations,
  validateMp4Input,
  type CutPlan,
  type CutSegment,
} from "./cutPlanner";
import {
  chooseOutputFolder,
  createUniqueOutputFolder,
  saveClipToFolder,
  supportsFolderSaving,
  type OutputFolderChoice,
} from "./localOutput";
import styles from "./VidsClipCutter.module.css";

type VideoMetadata = {
  duration: number;
  width: number;
  height: number;
};

type CompletedClip = {
  fileName: string;
  durationSeconds: number;
  startSeconds: number;
  endSeconds: number;
};

type JobStatus = "idle" | "running" | "complete" | "cancelled" | "error";

type JobState = {
  status: JobStatus;
  completed: CompletedClip[];
  totalCount: number;
  stage?: ClipCutterProgressStage;
  current?: CutSegment;
  message?: string;
};

type PendingDownload = {
  url: string;
  fileName: string;
  clicked: boolean;
};

type ManualPause = {
  resolve: () => void;
};

function fileErrorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "QuotaExceededError") {
    return "The browser could not allocate enough memory for this video. Close other tabs and try a smaller file.";
  }
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "The selected output folder no longer has write permission.";
  }
  if (error instanceof Error && /memory|allocation|out of bounds/i.test(error.message)) {
    return "The browser ran out of memory while processing this video. Close other tabs and try a smaller file.";
  }
  return error instanceof Error
    ? error.message
    : "The clip could not be processed or saved.";
}

function planFor(
  metadata: VideoMetadata | null,
  mode: string,
  fixedSeconds: string,
  customText: string,
): { plan?: CutPlan; error?: string } {
  if (!metadata) return {};
  if (mode === "fixed") {
    const secondsPerClip = Number(fixedSeconds);
    if (!Number.isFinite(secondsPerClip) || secondsPerClip <= 0) {
      return { error: "Enter a positive number of seconds per clip." };
    }
    return { plan: createCutPlan(metadata.duration, { kind: "fixed", secondsPerClip }) };
  }
  const parsed = parseCustomDurations(customText);
  if (!parsed.ok) return { error: parsed.reason };
  return { plan: createCutPlan(metadata.duration, { kind: "custom", durations: parsed.durations }) };
}

export default function VidsClipCutter() {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string>();
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);
  const [inputError, setInputError] = useState<string>();
  const [mode, setMode] = useState("fixed");
  const [fixedSeconds, setFixedSeconds] = useState("8");
  const [customText, setCustomText] = useState("7, 8, 9");
  const folderSavingAvailable = supportsFolderSaving();
  const [outputChoice, setOutputChoice] = useState<OutputFolderChoice>();
  const [manualFallback, setManualFallback] = useState(false);
  const [outputError, setOutputError] = useState<string>();
  const [job, setJob] = useState<JobState>({ status: "idle", completed: [], totalCount: 0 });
  const [savingClip, setSavingClip] = useState(false);
  const [pendingDownload, setPendingDownload] = useState<PendingDownload>();
  const videoRef = useRef<HTMLVideoElement>(null);
  const encoderRef = useRef<import("./ffmpegEngine").ClipEncoder | undefined>(undefined);
  const manualPauseRef = useRef<ManualPause | undefined>(undefined);
  const busyRef = useRef(false);
  const outputCommitRef = useRef(false);
  const generationRef = useRef(0);
  const progressEventsRef = useRef(new ClipCutterProgressEventLedger());
  const resultUrlRef = useRef<string | undefined>(undefined);
  const currentJobRef = useRef(job);
  currentJobRef.current = job;

  const planResult = useMemo(
    () => planFor(metadata, mode, fixedSeconds, customText),
    [customText, fixedSeconds, metadata, mode],
  );
  const plan = planResult.plan;
  const isRunning = job.status === "running";

  const notifyJobTransition = (
    jobId: string,
    transition: string,
    kind: "success" | "warning" | "error",
    message: string,
  ) => {
    if (!progressEventsRef.current.claim(jobId, transition)) return;
    toast.add({
      kind,
      message,
      dedupeKey: `clip-cutter:${jobId}:${transition}`,
    });
  };

  useEffect(() => {
    if (!file) {
      setFileUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(file);
    setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    resultUrlRef.current = pendingDownload?.url;
    return () => {
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = undefined;
    };
  }, [pendingDownload?.url]);

  useEffect(() => {
    const warnBeforeClose = (event: BeforeUnloadEvent) => {
      if (!busyRef.current) return;
      event.preventDefault();
      event.returnValue = "A clip split is in progress.";
      return event.returnValue;
    };
    window.addEventListener("beforeunload", warnBeforeClose);
    return () => window.removeEventListener("beforeunload", warnBeforeClose);
  }, []);

  const selectFile = (candidate?: File) => {
    if (busyRef.current) return;
    setInputError(undefined);
    setMetadata(null);
    setJob({ status: "idle", completed: [], totalCount: 0 });
    setFile(null);
    if (!candidate) return;
    const validation = validateMp4Input(candidate.name, candidate.size, candidate.type);
    if (!validation.ok) {
      setInputError(validation.reason);
      return;
    }
    setFile(candidate);
  };

  const onVideoMetadata = () => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
      setInputError("The MP4 duration could not be read. Choose a valid video file.");
      setMetadata(null);
      return;
    }
    if (video.videoWidth <= 0 || video.videoHeight <= 0) {
      setInputError("The MP4 dimensions could not be read. Choose a valid video file.");
      setMetadata(null);
      return;
    }
    setInputError(undefined);
    setMetadata({
      duration: video.duration,
      width: video.videoWidth,
      height: video.videoHeight,
    });
  };

  const selectFolder = async () => {
    setOutputError(undefined);
    try {
      const root = await chooseOutputFolder();
      const choice = await createUniqueOutputFolder(root);
      setOutputChoice(choice);
      setManualFallback(false);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        setOutputError("Write permission was not granted for the selected folder.");
        return;
      }
      setOutputError(fileErrorMessage(error));
    }
  };

  const chooseManualDownloads = () => {
    setOutputChoice(undefined);
    setManualFallback(true);
    setOutputError(undefined);
  };

  const finishManualPause = () => {
    manualPauseRef.current?.resolve();
    manualPauseRef.current = undefined;
    setPendingDownload(undefined);
  };

  const cancelJob = () => {
    if (!busyRef.current || outputCommitRef.current) return;
    const jobId = String(generationRef.current);
    generationRef.current += 1;
    busyRef.current = false;
    encoderRef.current?.terminate();
    encoderRef.current = undefined;
    finishManualPause();
    const completed = currentJobRef.current.completed;
    const totalCount = currentJobRef.current.totalCount;
    setJob({
      status: "cancelled",
      completed,
      totalCount,
      stage: "cancelled",
      message:
        completed.length > 0
          ? `Cancelled. ${completed.length} saved clip${completed.length === 1 ? "" : "s"} remain available.`
          : "Split cancelled before any clips were saved.",
    });
    notifyJobTransition(
      jobId,
      "cancelled",
      "warning",
      completed.length > 0
        ? `Split cancelled. ${completed.length} of ${totalCount} clips saved.`
        : "Split cancelled. No clips were saved.",
    );
  };

  const beginSplit = async () => {
    if (
      busyRef.current ||
      !file ||
      !metadata ||
      !plan ||
      (!outputChoice && !manualFallback)
    ) {
      return;
    }
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    const jobId = String(generation);
    const segments = [...plan.segments];
    const totalCount = segments.length;
    progressEventsRef.current.reset();
    busyRef.current = true;
    setOutputError(undefined);
    setPendingDownload(undefined);
    let completed: CompletedClip[] = [];
    let encoder: import("./ffmpegEngine").ClipEncoder | undefined;
    let activeSegment: CutSegment | undefined;
    let activeStage: ClipCutterProgressStage = "preparing";
    setJob({ status: "running", completed, totalCount, stage: activeStage });

    try {
      const { createClipEncoder } = await import("./ffmpegEngine");
      encoder = await createClipEncoder(file);
      if (generation !== generationRef.current) {
        encoder.terminate();
        return;
      }
      encoderRef.current = encoder;

      for (const segment of segments) {
        if (generation !== generationRef.current) return;
        activeSegment = segment;
        activeStage = "encoding";
        setJob({
          status: "running",
          completed: [...completed],
          totalCount,
          stage: activeStage,
          current: segment,
        });
        const blob = await encoder.encode(segment);
        if (generation !== generationRef.current) return;
        if (outputChoice) {
          outputCommitRef.current = true;
          activeStage = "saving";
          setSavingClip(true);
          setJob({
            status: "running",
            completed: [...completed],
            totalCount,
            stage: activeStage,
            current: segment,
          });
          try {
            await saveClipToFolder(outputChoice.directory, segment.fileName, blob);
          } finally {
            outputCommitRef.current = false;
            setSavingClip(false);
          }
        } else {
          const url = URL.createObjectURL(blob);
          activeStage = "waiting";
          setJob({
            status: "running",
            completed: [...completed],
            totalCount,
            stage: activeStage,
            current: segment,
          });
          setPendingDownload({ url, fileName: segment.fileName, clicked: false });
          await new Promise<void>((resolve) => {
            manualPauseRef.current = { resolve };
          });
        }
        if (generation !== generationRef.current) return;
        const savedResult = addUniqueSavedClip(completed, {
          fileName: segment.fileName,
          durationSeconds: segment.durationSeconds,
          startSeconds: segment.startSeconds,
          endSeconds: segment.endSeconds,
        });
        completed = savedResult.saved;
        if (savedResult.added) {
          notifyJobTransition(
            jobId,
            `saved:${segment.fileName}`,
            "success",
            `${segment.fileName} saved — ${completed.length} of ${totalCount}`,
          );
          const nextSegment = segments[segment.index];
          if (nextSegment) {
            activeStage = "encoding";
            setJob({
              status: "running",
              completed: [...completed],
              totalCount,
              stage: activeStage,
              current: nextSegment,
            });
          }
        }
      }
      if (generation !== generationRef.current) return;
      setJob({
        status: "complete",
        completed,
        totalCount,
        stage: "complete",
      });
      notifyJobTransition(
        jobId,
        "complete",
        "success",
        `All ${totalCount} clips saved successfully`,
      );
    } catch (error) {
      if (generation !== generationRef.current) return;
      const message = fileErrorMessage(error);
      const failureMessage = activeStage === "saving"
        ? `Could not save ${activeSegment?.fileName ?? "the clip"}: ${message}`
        : activeStage === "encoding"
          ? `Could not encode ${activeSegment?.fileName ?? "the clip"}: ${message}`
          : `Could not start the clip cutter: ${message}`;
      setJob({
        status: "error",
        completed: [...completed],
        totalCount,
        stage: "error",
        current: activeSegment,
        message: failureMessage,
      });
      notifyJobTransition(jobId, "failed", "error", failureMessage);
    } finally {
      if (encoder) await encoder.dispose();
      if (generation === generationRef.current) {
        encoderRef.current = undefined;
        busyRef.current = false;
        setPendingDownload(undefined);
      }
    }
  };

  return (
    <div className={styles.layout} data-build-id={__AUTOMAT_BUILD_ID__}>
      <div className={styles.topGrid}>
        <section className={styles.panel} aria-labelledby="cutter-source-title">
          <div className={styles.panelHeading}>
            <div>
              <h2 id="cutter-source-title">Choose video</h2>
              <p>Select an MP4 already stored on this device.</p>
            </div>
          </div>
          <input
            className={styles.fileControl}
            type="file"
            accept=".mp4,video/mp4"
            disabled={isRunning}
            onChange={(event) => selectFile(event.currentTarget.files?.[0])}
            aria-label="Choose local MP4 video"
          />
          {inputError ? (
            <div className={styles.outputChoice}>
              <Notice kind="error" urgent>{inputError}</Notice>
            </div>
          ) : null}
          {fileUrl ? (
            <>
              <video
                ref={videoRef}
                className={styles.preview}
                src={fileUrl}
                controls
                preload="metadata"
                onLoadedMetadata={onVideoMetadata}
                onError={() => {
                  setInputError("This MP4 could not be opened. It may be corrupt or use an unsupported codec.");
                  setMetadata(null);
                }}
              />
              {metadata && file ? (
                <div className={styles.metadata} aria-label="Video metadata">
                  <div><span>Duration</span> {formatMediaTime(metadata.duration)}</div>
                  <div><span>Dimensions</span> {metadata.width} × {metadata.height}</div>
                  <div><span>Input size</span> {formatFileSize(file.size)}</div>
                </div>
              ) : null}
            </>
          ) : null}
          <p className={styles.supportingText}>
            Maximum input size: 150 MB. Source duration is not limited. The original file is read locally and is never changed. Compressed file size does not predict working memory; available memory can still limit processing.
          </p>
        </section>

        <section className={styles.panel} aria-labelledby="cutter-settings-title">
          <div className={styles.panelHeading}>
            <div>
              <h2 id="cutter-settings-title">Cut settings</h2>
              <p>Choose one fixed duration or enter an ordered custom list.</p>
            </div>
          </div>
          <div className={styles.settingsFields}>
            <Select
              id="cutter-mode"
              label="Cut mode"
              value={mode}
              disabled={isRunning}
              options={[
                { value: "fixed", label: "Fixed duration" },
                { value: "custom", label: "Custom duration list" },
              ]}
              onChange={(event) => setMode(event.currentTarget.value)}
            />
            {mode === "fixed" ? (
              <Field
                id="cutter-fixed-seconds"
                label="Seconds per clip"
                hint="Enter a positive duration, for example 7, 8, or 9 seconds. The final short remainder is kept."
                required
                error={planResult.error}
              >
                <input
                  className={controlStyles.control}
                  type="number"
                  min="0.001"
                  step="any"
                  inputMode="decimal"
                  value={fixedSeconds}
                  disabled={isRunning}
                  onChange={(event) => setFixedSeconds(event.currentTarget.value)}
                />
              </Field>
            ) : (
              <Field
                id="cutter-custom-durations"
                label="Ordered durations in seconds"
                hint="Separate positive values with commas, spaces, or new lines. Any footage left after the list becomes an additional final clip."
                required
                error={planResult.error}
              >
                <textarea
                  className={`${controlStyles.control} ${styles.customDurations}`}
                  value={customText}
                  disabled={isRunning}
                  onChange={(event) => setCustomText(event.currentTarget.value)}
                />
              </Field>
            )}
          </div>
        </section>
      </div>

      <section className={styles.panel} aria-labelledby="cutter-plan-title">
        <div className={styles.panelHeading}>
          <div>
            <h2 id="cutter-plan-title">Cut plan</h2>
            <p>
              {plan
                ? `${plan.segments.length} planned clip${plan.segments.length === 1 ? "" : "s"} · ${formatMediaTime(plan.sourceDurationSeconds)} total`
                : "Choose a valid video and cut duration to preview every clip."}
            </p>
          </div>
        </div>
        {plan ? (
          <>
            <div className={styles.planTableWrap}>
              <table className={styles.planTable}>
                <thead>
                  <tr>
                    <th scope="col">Clip</th>
                    <th scope="col">Start</th>
                    <th scope="col">End</th>
                    <th scope="col">Duration</th>
                    <th scope="col">Plan</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.segments.map((segment) => (
                    <tr key={segment.fileName}>
                      <td>{segment.fileName}</td>
                      <td>{formatMediaTime(segment.startSeconds)}</td>
                      <td>{formatMediaTime(segment.endSeconds)}</td>
                      <td>{formatMediaTime(segment.durationSeconds)}</td>
                      <td>
                        {segment.kind === "remainder"
                          ? "Retained remainder"
                          : segment.shortened
                            ? `Custom ${formatMediaTime(segment.requestedSeconds ?? 0)} request shortened to source end`
                            : "Requested duration"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {plan.unappliedCustomDurations.length > 0 ? (
              <p className={styles.planSummary}>
                Source footage ended before these custom entries could be used: {plan.unappliedCustomDurations.map((value) => `${value}s`).join(", ")}.
              </p>
            ) : null}
          </>
        ) : null}
        <p className={styles.supportingText}>
          Time-based splitting follows the planned timestamps; it does not detect scene changes. Re-encoding preserves dimensions and frame timing where supported, but output bytes and picture quality are not identical to the source.
        </p>
      </section>

      <section className={styles.panel} aria-labelledby="cutter-output-title">
        <div className={styles.panelHeading}>
          <div>
            <h2 id="cutter-output-title">Choose output</h2>
            <p>Each clip is processed and saved before the next one starts.</p>
          </div>
        </div>
        <div className={styles.outputChoice}>
          <Button
            variant="secondary"
            disabled={isRunning || !folderSavingAvailable}
            aria-describedby={folderSavingAvailable ? undefined : "cutter-folder-unavailable-reason"}
            onClick={folderSavingAvailable ? () => void selectFolder() : undefined}
          >
            {folderSavingAvailable && outputChoice
              ? `Folder: ${outputChoice.name}`
              : "Choose output folder"}
          </Button>
          <Button
            variant={manualFallback ? "primary" : "secondary"}
            disabled={isRunning}
            onClick={chooseManualDownloads}
          >
            Use per-clip downloads
          </Button>
        </div>
        {!folderSavingAvailable ? (
          <p id="cutter-folder-unavailable-reason" className={styles.supportingText}>
            Automatic folder saving is unavailable in this browser context because the directory picker (showDirectoryPicker) is unsupported here. Use per-clip downloads instead.
          </p>
        ) : null}
        {outputError ? (
          <div className={styles.outputChoice}>
            <Notice kind="error" urgent>{outputError}</Notice>
          </div>
        ) : null}
        {folderSavingAvailable && outputChoice ? (
          <p className={styles.supportingText}>
            Clips will be written one at a time into the new folder {outputChoice.name}. Existing files are not overwritten.
          </p>
        ) : manualFallback ? (
          <p className={styles.supportingText}>
            Each clip will be offered as a separate download. Confirm each download before the next clip is encoded.
          </p>
        ) : (
          <p className={styles.supportingText}>
            {folderSavingAvailable
              ? "Choose a folder or explicitly select individual downloads before splitting."
              : "Select Use per-clip downloads before splitting."}
          </p>
        )}
        <div className={styles.actionRow}>
          {isRunning ? (
            <Button variant="secondary" disabled={savingClip} onClick={cancelJob}>
              Cancel split
            </Button>
          ) : (
            <Button
              disabled={!file || !metadata || !plan || (!outputChoice && !manualFallback)}
              onClick={() => void beginSplit()}
            >
              Split &amp; Save
            </Button>
          )}
        </div>
        {job.status !== "idle" && job.stage ? (
          <ClipCutterProgress
            saved={job.completed}
            totalCount={job.totalCount}
            stage={job.stage}
            current={job.current}
            message={job.message}
          />
        ) : null}
        {pendingDownload ? (
          <div className={styles.manualDownload}>
            <div>
              <strong>{pendingDownload.fileName}</strong>
              <p className={styles.resultDetails}>
                Download this clip to continue with the next one.
              </p>
            </div>
            <a
              className={styles.downloadLink}
              href={pendingDownload.url}
              download={pendingDownload.fileName}
              onClick={() => setPendingDownload((current) => current ? { ...current, clicked: true } : current)}
            >
              Download {pendingDownload.fileName}
            </a>
            <Button
              variant="secondary"
              disabled={!pendingDownload.clicked}
              onClick={finishManualPause}
            >
              I saved this clip — continue
            </Button>
          </div>
        ) : null}
      </section>

      {job.completed.length > 0 ? (
        <section className={styles.panel} aria-labelledby="cutter-results-title">
          <div className={styles.panelHeading}>
            <div>
              <h2 id="cutter-results-title">Saved clips ({job.completed.length})</h2>
              <p>Completed clips remain available if a later clip fails or the job is cancelled.</p>
            </div>
          </div>
          <ol className={styles.resultsList}>
            {job.completed.map((clip) => (
              <li key={clip.fileName}>
                <strong>{clip.fileName}</strong>
                <p className={styles.resultDetails}>
                  {formatMediaTime(clip.startSeconds)}–{formatMediaTime(clip.endSeconds)} · {formatMediaTime(clip.durationSeconds)}
                </p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
