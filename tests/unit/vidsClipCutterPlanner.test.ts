import { describe, expect, it } from "vitest";
import {
  createCutPlan,
  formatMediaTime,
  MAX_INPUT_BYTES,
  parseCustomDurations,
  validateMp4Input,
} from "../../src/app/features/clip-cutter/cutPlanner";

describe("Vids Clip Cutter input boundary", () => {
  it("accepts exactly 150,000,000 bytes and rejects the next byte", () => {
    expect(
      validateMp4Input("source.mp4", MAX_INPUT_BYTES, "video/mp4"),
    ).toEqual({ ok: true });
    expect(
      validateMp4Input("source.mp4", MAX_INPUT_BYTES + 1, "video/mp4"),
    ).toMatchObject({ ok: false });
  });

  it("rejects empty and unsupported inputs", () => {
    expect(validateMp4Input("empty.mp4", 0, "video/mp4")).toMatchObject({
      ok: false,
    });
    expect(validateMp4Input("source.mov", 20, "video/quicktime")).toMatchObject(
      { ok: false },
    );
    expect(validateMp4Input("source.mp4", 20, "video/quicktime")).toMatchObject(
      { ok: false },
    );
  });
});

describe("Vids Clip Cutter time plan", () => {
  it("preserves exact multiples and the final short fixed-duration remainder", () => {
    expect(
      createCutPlan(21, { kind: "fixed", secondsPerClip: 7 }).segments.map(
        ({ startSeconds, endSeconds }) => [startSeconds, endSeconds],
      ),
    ).toEqual([
      [0, 7],
      [7, 14],
      [14, 21],
    ]);
    const remainder = createCutPlan(18.25, {
      kind: "fixed",
      secondsPerClip: 8,
    });
    expect(remainder.segments.map((clip) => clip.durationSeconds)).toEqual([
      8,
      8,
      2.25,
    ]);
    expect(remainder.segments.at(-1)?.kind).toBe("remainder");
  });

  it("handles a short source, fractional durations and a ten-minute source", () => {
    expect(createCutPlan(0.5, { kind: "fixed", secondsPerClip: 8 }).segments)
      .toHaveLength(1);
    const fractional = createCutPlan(9.3, {
      kind: "custom",
      durations: [2.1, 3.2],
    });
    expect(fractional.segments[0]?.durationSeconds).toBeCloseTo(2.1, 10);
    expect(fractional.segments[1]?.durationSeconds).toBeCloseTo(3.2, 10);
    expect(fractional.segments[2]?.durationSeconds).toBeCloseTo(4, 10);
    expect(
      createCutPlan(600, { kind: "fixed", secondsPerClip: 9 }).segments,
    ).toHaveLength(67);
  });

  it("retains custom leftover footage and reports entries beyond source end", () => {
    const plan = createCutPlan(11, {
      kind: "custom",
      durations: [4, 4],
    });
    expect(plan.segments.map((clip) => clip.durationSeconds)).toEqual([
      4,
      4,
      3,
    ]);
    expect(plan.segments.at(-1)?.kind).toBe("remainder");

    const exhausted = createCutPlan(10, {
      kind: "custom",
      durations: [4, 8, 3],
    });
    expect(exhausted.segments.map((clip) => clip.durationSeconds)).toEqual([
      4,
      6,
    ]);
    expect(exhausted.segments.at(-1)?.shortened).toBe(true);
    expect(exhausted.unappliedCustomDurations).toEqual([3]);
  });

  it("does not cap plans at 100 clips and creates stable numbered names", () => {
    const plan = createCutPlan(101, { kind: "fixed", secondsPerClip: 1 });
    expect(plan.segments).toHaveLength(101);
    expect(plan.segments[0]?.fileName).toBe("Clip_001.mp4");
    expect(plan.segments[100]?.fileName).toBe("Clip_101.mp4");
  });

  it("rejects invalid durations without imposing a source-length limit", () => {
    expect(() => createCutPlan(0, { kind: "fixed", secondsPerClip: 2 })).toThrow();
    expect(() => createCutPlan(10, { kind: "fixed", secondsPerClip: 0 })).toThrow();
    expect(parseCustomDurations("7, 8.5\n9")).toEqual({
      ok: true,
      durations: [7, 8.5, 9],
    });
    expect(parseCustomDurations("2, nope")).toMatchObject({ ok: false });
    expect(formatMediaTime(3661.234)).toBe("01:01:01.234");
    expect(createCutPlan(3600, { kind: "fixed", secondsPerClip: 600 }))
      .toMatchObject({ sourceDurationSeconds: 3600 });
  });

  it("keeps plan intervals contiguous with no overlap or gap", () => {
    const { segments } = createCutPlan(61.2, {
      kind: "custom",
      durations: [7.5, 8.2, 12.1],
    });
    expect(segments[0]?.startSeconds).toBe(0);
    for (let index = 1; index < segments.length; index += 1) {
      expect(segments[index]?.startSeconds).toBe(segments[index - 1]?.endSeconds);
    }
    expect(segments.at(-1)?.endSeconds).toBe(61.2);
  });
});
