// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addUniqueSavedClip,
  calculateClipProgress,
  ClipCutterProgress,
  ClipCutterProgressEventLedger,
  clipCutterProgressStatus,
} from "../../src/app/features/clip-cutter/ClipCutterProgress";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

const saved = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    fileName: `Clip_${String(index + 1).padStart(3, "0")}.mp4`,
  }));

describe("Vids Clip Cutter progress calculation", () => {
  it.each([
    [0, 0],
    [1, 25],
    [2, 50],
    [3, 75],
    [4, 100],
  ])("reports %i of 4 as %i percent", (savedCount, percentage) => {
    const progress = calculateClipProgress(saved(savedCount), 4);
    expect(progress.displayPercentage).toBe(percentage);
    expect(progress.barPercentage).toBe(percentage);
    expect(progress.percentageLabel).toBe(`${percentage}%`);
  });

  it("shows fractional percentages without rounding an incomplete job to 100", () => {
    const fractional = calculateClipProgress(saved(1), 18);
    expect(fractional.percentageLabel).toBe("5.6%");
    expect(fractional.barPercentage).toBeCloseTo((1 / 18) * 100, 12);

    const nearComplete = calculateClipProgress(saved(9999), 10_000);
    expect(nearComplete.barPercentage).toBeCloseTo(99.99, 12);
    expect(nearComplete.percentageLabel).toBe("99.9%");
    expect(nearComplete.isComplete).toBe(false);
  });

  it("includes the planned remainder in the frozen denominator", () => {
    const progress = calculateClipProgress(saved(3), 4);
    expect(progress.savedCount).toBe(3);
    expect(progress.totalCount).toBe(4);
    expect(progress.percentageLabel).toBe("75%");
  });

  it("guards invalid totals and counts duplicate saved filenames once", () => {
    expect(calculateClipProgress(saved(2), 0)).toMatchObject({
      savedCount: 0,
      totalCount: 0,
      barPercentage: 0,
      percentageLabel: "0%",
      isComplete: false,
    });
    expect(calculateClipProgress(saved(2), Number.NaN).displayPercentage).toBe(0);
    expect(
      calculateClipProgress(
        [{ fileName: "Clip_001.mp4" }, { fileName: "Clip_001.mp4" }],
        4,
      ).savedCount,
    ).toBe(1);
  });
});

describe("Vids Clip Cutter progress transitions", () => {
  it("records a clip only once and emits each job transition once", () => {
    const first = { fileName: "Clip_001.mp4", durationSeconds: 2 };
    const recorded = addUniqueSavedClip([], first);
    const duplicate = addUniqueSavedClip(recorded.saved, first);
    expect(recorded.added).toBe(true);
    expect(duplicate.added).toBe(false);
    expect(calculateClipProgress(duplicate.saved, 4).savedCount).toBe(1);

    const ledger = new ClipCutterProgressEventLedger();
    expect(ledger.claim("job-1", "saved:Clip_001.mp4")).toBe(true);
    expect(ledger.claim("job-1", "saved:Clip_001.mp4")).toBe(false);
    expect(ledger.claim("job-1", "complete")).toBe(true);
    expect(ledger.claim("job-1", "cancelled")).toBe(true);
    ledger.reset();
    expect(ledger.claim("job-2", "saved:Clip_001.mp4")).toBe(true);
  });

  it("describes manual waiting, active stages, cancellation, and errors truthfully", () => {
    const current = {
      index: 2,
      fileName: "Clip_002.mp4",
      startSeconds: 2,
      endSeconds: 4,
      durationSeconds: 2,
      kind: "requested" as const,
    };
    expect(clipCutterProgressStatus("encoding", 1, 4, current)).toBe(
      "1 of 4 clips saved · Encoding Clip_002.mp4",
    );
    expect(clipCutterProgressStatus("saving", 1, 4, current)).toBe(
      "1 of 4 clips saved · Saving Clip_002.mp4",
    );
    expect(clipCutterProgressStatus("waiting", 1, 4, current)).toBe(
      "1 of 4 clips saved · Waiting for your save confirmation.",
    );
    expect(clipCutterProgressStatus("cancelled", 1, 4)).toBe(
      "1 of 4 clips saved · Cancelled",
    );
    expect(clipCutterProgressStatus("error", 1, 4, current, "Save denied")).toBe(
      "1 of 4 clips saved · Save denied",
    );
  });

  it("renders an accessible determinate bar, pauses its spinner while waiting, and reserves the completion slot", async () => {
    await act(async () => {
      root?.render(
        createElement(ClipCutterProgress, {
          saved: saved(1),
          totalCount: 4,
          stage: "waiting",
        }),
      );
    });
    const bar = container?.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute("aria-valuemin")).toBe("0");
    expect(bar?.getAttribute("aria-valuemax")).toBe("100");
    expect(bar?.getAttribute("aria-valuenow")).toBe("25");
    expect(container?.querySelector('[role="status"]')?.textContent).toContain(
      "1 of 4 clips saved · Waiting for your save confirmation.",
    );
    const activitySlot = container?.querySelector('[aria-hidden="true"]');
    expect(activitySlot?.childElementCount).toBe(0);

    await act(async () => {
      root?.render(
        createElement(ClipCutterProgress, {
          saved: saved(4),
          totalCount: 4,
          stage: "complete",
        }),
      );
    });
    expect(
      container?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"),
    ).toBe("100");
    expect(container?.querySelector('[role="status"]')?.textContent).toBe(
      "All 4 clips saved",
    );
    expect(container?.querySelector('[aria-hidden="true"]')?.textContent).toBe(
      "✓",
    );
  });
});
