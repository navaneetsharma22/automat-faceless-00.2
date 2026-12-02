export const MAX_INPUT_BYTES = 150_000_000;

export type CutMode =
  | { kind: "fixed"; secondsPerClip: number }
  | { kind: "custom"; durations: readonly number[] };

export type CutSegment = {
  index: number;
  fileName: string;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
  kind: "requested" | "remainder";
  requestedSeconds?: number;
  shortened?: boolean;
};

export type CutPlan = {
  sourceDurationSeconds: number;
  segments: CutSegment[];
  unappliedCustomDurations: number[];
};

export type InputValidation = { ok: true } | { ok: false; reason: string };

export function validateMp4Input(
  name: string,
  sizeBytes: number,
  type: string,
): InputValidation {
  if (!name.toLowerCase().endsWith(".mp4")) {
    return { ok: false, reason: "Choose an MP4 video file." };
  }
  if (sizeBytes === 0) {
    return { ok: false, reason: "This video file is empty." };
  }
  if (sizeBytes > MAX_INPUT_BYTES) {
    return {
      ok: false,
      reason: "This file is larger than the 150 MB input limit.",
    };
  }
  if (type && type !== "video/mp4") {
    return { ok: false, reason: "This file is not identified as MP4 video." };
  }
  return { ok: true };
}

export function parseCustomDurations(value: string):
  | { ok: true; durations: number[] }
  | { ok: false; reason: string } {
  const entries = value
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    return { ok: false, reason: "Enter one or more clip durations in seconds." };
  }
  const durations = entries.map(Number);
  if (durations.some((duration) => !Number.isFinite(duration) || duration <= 0)) {
    return { ok: false, reason: "Every custom duration must be a positive number." };
  }
  return { ok: true, durations };
}

export function createCutPlan(
  sourceDurationSeconds: number,
  mode: CutMode,
): CutPlan {
  if (!Number.isFinite(sourceDurationSeconds) || sourceDurationSeconds <= 0) {
    throw new RangeError("Source duration must be a positive finite number.");
  }
  const requested =
    mode.kind === "fixed"
      ? [mode.secondsPerClip]
      : [...mode.durations];
  if (
    requested.length === 0 ||
    requested.some((duration) => !Number.isFinite(duration) || duration <= 0)
  ) {
    throw new RangeError("Clip durations must be positive finite numbers.");
  }

  const segments: CutSegment[] = [];
  let cursor = 0;
  let unappliedCustomDurations: number[] = [];
  const tolerance = Number.EPSILON * Math.max(1, sourceDurationSeconds) * 8;

  const append = (
    end: number,
    kind: CutSegment["kind"],
    requestedSeconds?: number,
  ) => {
    const boundedEnd = Math.min(sourceDurationSeconds, end);
    const durationSeconds = boundedEnd - cursor;
    if (durationSeconds <= 0) return;
    const index = segments.length + 1;
    segments.push({
      index,
      fileName: `Clip_${String(index).padStart(3, "0")}.mp4`,
      startSeconds: cursor,
      endSeconds: boundedEnd,
      durationSeconds,
      kind,
      ...(requestedSeconds === undefined ? {} : { requestedSeconds }),
      ...(requestedSeconds !== undefined &&
      requestedSeconds - durationSeconds > tolerance
        ? { shortened: true }
        : {}),
    });
    cursor = boundedEnd;
  };

  if (mode.kind === "fixed") {
    while (cursor < sourceDurationSeconds - tolerance) {
      const remaining = sourceDurationSeconds - cursor;
      const nextDuration = Math.min(mode.secondsPerClip, remaining);
      append(
        cursor + nextDuration,
        nextDuration < mode.secondsPerClip - tolerance
          ? "remainder"
          : "requested",
        mode.secondsPerClip,
      );
    }
  } else {
    for (let index = 0; index < mode.durations.length; index += 1) {
      if (cursor >= sourceDurationSeconds - tolerance) {
        unappliedCustomDurations = mode.durations.slice(index);
        break;
      }
      const requestedSeconds = mode.durations[index]!;
      append(
        cursor + requestedSeconds,
        "requested",
        requestedSeconds,
      );
    }
    if (cursor < sourceDurationSeconds - tolerance) {
      append(sourceDurationSeconds, "remainder");
    }
  }

  if (segments.length === 0) {
    throw new RangeError("The source does not contain a complete video frame.");
  }
  const last = segments.at(-1)!;
  if (sourceDurationSeconds - last.endSeconds <= tolerance) {
    last.endSeconds = sourceDurationSeconds;
    last.durationSeconds = last.endSeconds - last.startSeconds;
    cursor = sourceDurationSeconds;
  }
  if (cursor < sourceDurationSeconds - tolerance) {
    throw new Error("The cut plan does not cover the complete source video.");
  }

  return {
    sourceDurationSeconds,
    segments,
    unappliedCustomDurations,
  };
}

export function formatMediaTime(seconds: number): string {
  const totalMilliseconds = Math.max(0, Math.round(seconds * 1000));
  const milliseconds = totalMilliseconds % 1000;
  const totalSeconds = Math.floor(totalMilliseconds / 1000);
  const secs = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const clock = hours
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${String(totalMinutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${clock}.${String(milliseconds).padStart(3, "0")}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1_000_000) return `${(bytes / 1_000).toFixed(0)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
