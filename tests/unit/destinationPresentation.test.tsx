// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Destination } from "../../src/app/features/video-batch/Destination";
import { PreparedBatchReview } from "../../src/app/features/video-batch/PreparedBatchReview";
import { ToastHost } from "../../src/app/components/ToastHost";
import { FoundationClientError, type createFoundationClient } from "../../src/shared/messageClient";
import type { PreparedVideoBatchRecord } from "../../src/domain/batches/types";
import type { SelectedTargetRecord } from "../../src/storage/db";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);

  globalThis.URL.createObjectURL = vi.fn(
    () => `blob:mock-thumbnail-${Math.random()}`,
  );
  globalThis.URL.revokeObjectURL = vi.fn();
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("P08.3 Destination and manual settings confirmation UI", () => {
  it("renders exclusive Flow and Vids choices and highlights selected provider", () => {
    const onSelectDestination = vi.fn();
    const onDeclaredDurationChange = vi.fn();
    const onConfirmationChange = vi.fn();

    const target: SelectedTargetRecord = {
      provider: "Flow",
      tabId: 101,
      canonicalTarget: "https://flow.google.com/project/proj-1",
      verification: "verified",
      connectionState: "verified",
      updatedAt: 10_000,
      verificationBinding: {
        provider: "Flow",
        tabId: 101,
        canonicalTarget: "https://flow.google.com/project/proj-1",
        projectId: "proj-1",
        documentId: "doc-1",
        frameId: 0,
        documentToken: "tok-1",
        extensionBuildId: "b-1",
        extensionProtocolVersion: 1,
        connectorBuildId: "b-1",
        connectorProtocolVersion: 1,
        capability: "read-only-connection-v1",
        verifiedAt: 10_000,
      },
    };

    act(() => {
      root?.render(
        createElement(Destination, {
          destination: "Flow",
          onSelectDestination,
          connectedTarget: target,
          declaredDuration: "6",
          onDeclaredDurationChange,
          confirmed: false,
          onConfirmationChange,
          disabled: false,
        }),
      );
    });

    const flowRadio = container?.querySelector("input[value='Flow']") as HTMLInputElement;
    const vidsRadio = container?.querySelector("input[value='Vids']") as HTMLInputElement;

    expect(flowRadio).not.toBeNull();
    expect(vidsRadio).not.toBeNull();
    expect(flowRadio.checked).toBe(true);
    expect(vidsRadio.checked).toBe(false);

    // Select Vids
    act(() => {
      vidsRadio.click();
    });
    expect(onSelectDestination).toHaveBeenCalledWith("Vids");
  });

  it("displays provider-specific confirmation wording with 'this batch'", () => {
    const target: SelectedTargetRecord = {
      provider: "Flow",
      tabId: 101,
      canonicalTarget: "https://flow.google.com/project/proj-1",
      verification: "verified",
      connectionState: "verified",
      updatedAt: 10_000,
    };

    act(() => {
      root?.render(
        createElement(Destination, {
          destination: "Flow",
          onSelectDestination: vi.fn(),
          connectedTarget: target,
          declaredDuration: "8",
          onDeclaredDurationChange: vi.fn(),
          confirmed: false,
          onConfirmationChange: vi.fn(),
        }),
      );
    });

    const confirmLabel = container?.querySelector("label[for='video-settings-confirm']");
    expect(confirmLabel?.textContent).toContain(
      "I manually selected and checked the settings in Flow for this batch.",
    );
  });

  it("shows unverified warning when selected provider has no verified target", () => {
    const target: SelectedTargetRecord = {
      provider: "Flow",
      tabId: 101,
      canonicalTarget: "https://flow.google.com/project/proj-1",
      verification: "unverified",
      connectionState: "disconnected",
      updatedAt: 10_000,
    };

    act(() => {
      root?.render(
        createElement(Destination, {
          destination: "Flow",
          onSelectDestination: vi.fn(),
          connectedTarget: target,
          declaredDuration: "6",
          onDeclaredDurationChange: vi.fn(),
          confirmed: false,
          onConfirmationChange: vi.fn(),
        }),
      );
    });

    expect(container?.textContent).toContain("Not connected / Unverified");
    expect(container?.textContent).toContain(
      "Connect and verify a Flow project in Connections before preparing.",
    );
  });

  it("updates declared batch duration without provider inference or modification", () => {
    const onDeclaredDurationChange = vi.fn();
    const target: SelectedTargetRecord = {
      provider: "Vids",
      tabId: 202,
      canonicalTarget: "https://docs.google.com/videos/d/vids-doc/edit",
      verification: "verified",
      connectionState: "verified",
      updatedAt: 10_000,
    };

    act(() => {
      root?.render(
        createElement(Destination, {
          destination: "Vids",
          onSelectDestination: vi.fn(),
          connectedTarget: target,
          declaredDuration: "6",
          onDeclaredDurationChange,
          confirmed: false,
          onConfirmationChange: vi.fn(),
        }),
      );
    });

    const durationInput = container?.querySelector("#batch-duration-input") as HTMLInputElement;
    expect(durationInput).not.toBeNull();
    expect(durationInput.value).toBe("6");

    act(() => {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      nativeSetter?.call(durationInput, "8");
      durationInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(onDeclaredDurationChange).toHaveBeenCalledWith("8");
  });
});

describe("P08.3 PreparedBatchReview presentation UI", () => {
  const mockPreparedBatch: PreparedVideoBatchRecord = {
    id: "prepared:default:req-12345",
    requestId: "req-12345",
    workspaceId: "default",
    preparedAt: 1600000000000,
    videoBatchId: "import:default:video",
    videoSourceHash: "abc123hash",
    videoSourceText: '1: {"scene":"Tiger leaping across stream"}',
    imageSourceBatchId: "import:default:image",
    imageSourceBatchHash: "def456hash",
    destination: "Flow",
    target: {
      provider: "Flow",
      tabId: 101,
      canonicalTarget: "https://flow.google.com/project/proj-1",
      projectId: "proj-1",
      verification: "verified",
      verifiedAt: 1600000000000,
    },
    manualSettingsDeclaration: {
      confirmationId: "conf-1",
      confirmedAt: 1600000000000,
      destination: "Flow",
      declaredDurationSeconds: 8,
      tabId: 101,
      canonicalTarget: "https://flow.google.com/project/proj-1",
      projectId: "proj-1",
    },
    status: "prepared",
    itemCount: 1,
    items: [
      {
        itemId: "import:default:video:item:0",
        order: 0,
        shotId: "1",
        canonicalShotId: "1",
        rawJsonBody: '{"scene":"Tiger leaping across stream"}',
        contentHash: "hash-item-1",
        sourceSpan: { start: 3, end: 41 },
        reference: {
          referenceId: "00000000-0000-4000-8000-000000000001",
          assignmentVersion: 1,
          sha256: "ref-sha-256",
          mimeType: "image/png",
          byteSize: 1024,
          width: 512,
          height: 512,
          capturedAt: 1599999990000,
        },
      },
    ],
    createdAt: 1600000000000,
    updatedAt: 1600000000000,
  };

  const mockPersistenceClient = {
    request: vi.fn(async (type: string) => {
      if (type === "flow.reference.getSavedReference") {
        return {
          referenceId: "00000000-0000-4000-8000-000000000001",
          bytes: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
        };
      }
      return null;
    }),
  } as unknown as ReturnType<typeof createFoundationClient>;

  const batchForQueueItems = (
    batch: PreparedVideoBatchRecord,
    items: Array<{ itemId: string; order: number; shotId: string; referenceId: string; promptHash: string }>,
  ): PreparedVideoBatchRecord => ({
    ...batch,
    itemCount: items.length,
    items: items.map((item) => ({
      ...batch.items[0]!,
      ...item,
      canonicalShotId: item.shotId,
      contentHash: item.promptHash,
      reference: { ...batch.items[0]!.reference, referenceId: item.referenceId },
    })),
  });

  it("renders 'Prepared — not submitted to Flow.' banner", async () => {
    await act(async () => {
      root?.render(
        createElement(PreparedBatchReview, {
          preparedBatch: mockPreparedBatch,
          persistenceClient: mockPersistenceClient,
        }),
      );
      await Promise.resolve();
    });

    expect(container?.textContent).toContain(
      "Prepared — not submitted to Flow.",
    );
  });

  it("offers one Flow queue start action without per-shot action buttons", async () => {
    await act(async () => {
      root?.render(
        createElement(PreparedBatchReview, {
          preparedBatch: mockPreparedBatch,
          persistenceClient: mockPersistenceClient,
        }),
      );
      await Promise.resolve();
    });

    expect(container?.textContent).toContain("Flow video queue");

    const buttons = Array.from(container?.querySelectorAll("button") ?? []);
    const buttonTexts = buttons.map((b) => b.textContent?.trim());
    expect(buttonTexts).not.toContain("Generate");
    expect(buttonTexts).toContain("Start");
    expect(buttonTexts.filter((text) => text === "Start")).toHaveLength(1);
    expect(buttonTexts).not.toContain("Attach reference");
    expect(buttonTexts).not.toContain("Submit");
  });

  it("offers read-only inspection and the explicit server-side recheck action for a blocked mismatch", async () => {
    const queue = {
      queueId: "flow-video:prepared:default:req-12345", preparedBatchId: "prepared:default:req-12345", state: "paused",
      pauseReason: "candidate_bytes_mismatch", nextActionAt: null, revision: 4,
      items: [{ itemId: "import:default:video:item:0", order: 0, shotId: "1", referenceId: "00000000-0000-4000-8000-000000000001", promptHash: "x".repeat(64), state: "failed", reason: "candidate_bytes_mismatch" }],
    };
    const preparedBatch = batchForQueueItems(mockPreparedBatch, queue.items);
    const inspected = {
      status: "inspected", matches: false,
      diagnostic: {
        stage: "read_only_reference_inspection", acquisitionRoute: "verified_document_same_origin",
        preparedSha256: "a".repeat(64), metadataSha256: "a".repeat(64), savedBytesSha256: "a".repeat(64),
        candidateBytesSha256: "b".repeat(64), candidateMediaId: "67b8fc4f-e688-4a9b-8cc1-472ff37738d8",
        mimeType: "image/png", preparedByteSize: 4, savedByteSize: 4, candidateByteSize: 3,
        preparedWidth: 1, preparedHeight: 1, candidateWidth: 1, candidateHeight: 1,
      },
    };
    const request = vi.fn(async (type: string) => type === "flow.videoQueue.get" ? queue : type === "flow.video.inspectReferenceBytes" ? inspected : type === "flow.videoQueue.recheckAndResume" ? queue : null);
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;
    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch, persistenceClient: client }));
      await Promise.resolve();
    });
    const inspectButton = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.includes("Inspect reference bytes"));
    expect(inspectButton).toBeDefined();
    const recheckButton = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.includes("Recheck & Resume"));
    expect(recheckButton).toBeDefined();
    expect(Array.from(container?.querySelectorAll("button") ?? []).some((button) => button.textContent?.trim() === "Resume")).toBe(false);
    await act(async () => { inspectButton?.click(); await Promise.resolve(); });
    expect(container?.textContent).toContain("Fetched bytes differ from the prepared reference");
    expect(request).toHaveBeenCalledWith("flow.video.inspectReferenceBytes", { preparedBatchId: "prepared:default:req-12345", itemId: "import:default:video:item:0" });
    expect(request.mock.calls.some(([type]) => type === "flow.videoQueue.resume" || type === "flow.videoQueue.start" || type === "flow.video.attachReference" || type === "flow.video.generateOnce")).toBe(false);
    expect(request.mock.calls.some(([type]) => type === "flow.videoQueue.recheckAndResume")).toBe(false);
    await act(async () => { recheckButton?.click(); await Promise.resolve(); });
    expect(request).toHaveBeenCalledWith("flow.videoQueue.recheckAndResume", { preparedBatchId: "prepared:default:req-12345", expectedRevision: 4 });
  });

  it("offers Accept updated Flow bytes & Resume when MIME and dimensions match and sends confirmed recovery request", async () => {
    const queue = {
      queueId: "flow-video:prepared:default:req-12345",
      preparedBatchId: "prepared:default:req-12345",
      state: "paused",
      pauseReason: "candidate_bytes_mismatch",
      nextActionAt: null,
      revision: 4,
      items: [{
        itemId: "import:default:video:item:0",
        order: 0,
        shotId: "1",
        referenceId: "00000000-0000-4000-8000-000000000001",
        promptHash: "x".repeat(64),
        state: "failed",
        reason: "candidate_bytes_mismatch",
        byteMismatchDiagnostic: {
          stage: "candidate_byte_verification",
          acquisitionRoute: "verified_document_same_origin",
          preparedSha256: "ref-sha-256",
          metadataSha256: "ref-sha-256",
          savedBytesSha256: "ref-sha-256",
          candidateBytesSha256: "b".repeat(64),
          candidateMediaId: "67b8fc4f-e688-4a9b-8cc1-472ff37738d8",
          mimeType: "image/png",
          preparedByteSize: 1024,
          savedByteSize: 1024,
          candidateByteSize: 1026,
          preparedWidth: 512,
          preparedHeight: 512,
          candidateWidth: 512,
          candidateHeight: 512,
        },
      }],
    };
    const preparedBatch = batchForQueueItems(mockPreparedBatch, queue.items);
    const onPreparedBatchUpdated = vi.fn();
    const resumedQueue = { ...queue, state: "waiting", pauseReason: undefined, revision: 5 };
    const request = vi.fn(async (type: string) =>
      type === "flow.videoQueue.get" ? queue
      : type === "flow.videoQueue.confirmUpdatedReferenceAndResume" ? resumedQueue
      : null,
    );
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;
    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch, persistenceClient: client, onPreparedBatchUpdated }));
      await Promise.resolve();
    });
    expect(container?.textContent).toContain("Flow served 1026 B (expected 1024 B) for the same 512×512 image/png media");
    const acceptButton = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.includes("Accept updated Flow bytes & Resume"));
    expect(acceptButton).toBeDefined();
    await act(async () => { acceptButton?.click(); await Promise.resolve(); });
    expect(request).toHaveBeenCalledWith("flow.videoQueue.confirmUpdatedReferenceAndResume", {
      preparedBatchId: "prepared:default:req-12345",
      expectedRevision: 4,
      expectedReferenceId: "00000000-0000-4000-8000-000000000001",
      expectedSavedSha256: "ref-sha-256",
      expectedCandidateSha256: "b".repeat(64),
    });
    expect(onPreparedBatchUpdated).toHaveBeenCalledTimes(1);
    expect(request.mock.calls.some(([type]) => type === "flow.video.attachReference" || type === "flow.video.generateOnce")).toBe(false);
  });

  it("hides Accept updated Flow bytes & Resume when MIME or dimensions differ from the prepared reference", async () => {
    const mismatchedDimsDiagnostic = {
      stage: "candidate_byte_verification",
      acquisitionRoute: "verified_document_same_origin",
      preparedSha256: "a".repeat(64),
      metadataSha256: "a".repeat(64),
      savedBytesSha256: "a".repeat(64),
      candidateBytesSha256: "b".repeat(64),
      candidateMediaId: "67b8fc4f-e688-4a9b-8cc1-472ff37738d8",
      mimeType: "image/png",
      preparedByteSize: 4,
      savedByteSize: 4,
      candidateByteSize: 3,
      preparedWidth: 1,
      preparedHeight: 1,
      candidateWidth: 800,
      candidateHeight: 600,
    };
    const queue = {
      queueId: "flow-video:prepared:default:req-12345",
      preparedBatchId: "prepared:default:req-12345",
      state: "paused",
      pauseReason: "candidate_bytes_mismatch",
      nextActionAt: null,
      revision: 4,
      items: [{
        itemId: "import:default:video:item:0",
        order: 0,
        shotId: "1",
        referenceId: "00000000-0000-4000-8000-000000000001",
        promptHash: "x".repeat(64),
        state: "failed",
        reason: "candidate_bytes_mismatch",
        byteMismatchDiagnostic: mismatchedDimsDiagnostic,
      }],
    };
    const preparedBatch = batchForQueueItems(mockPreparedBatch, queue.items);
    const request = vi.fn(async (type: string) => type === "flow.videoQueue.get" ? queue : null);
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;
    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch, persistenceClient: client }));
      await Promise.resolve();
    });
    const buttons = Array.from(container?.querySelectorAll("button") ?? []).map((button) => button.textContent?.trim());
    expect(buttons).toContain("Recheck & Resume");
    expect(buttons.some((label) => label?.includes("Accept updated Flow bytes & Resume"))).toBe(false);
  });

  it("offers Resume for one pre-intent target_changed failure without attaching or generating from review", async () => {
    const queue = {
      queueId: "flow-video:prepared:default:req-12345", preparedBatchId: "prepared:default:req-12345", state: "paused",
      pauseReason: "target_changed", nextActionAt: null, revision: 5,
      items: [
        { itemId: "import:default:video:item:0", order: 0, shotId: "1", referenceId: "00000000-0000-4000-8000-000000000001", promptHash: "a".repeat(64), state: "failed", reason: "target_changed" },
        { itemId: "import:default:video:item:1", order: 1, shotId: "2", referenceId: "00000000-0000-4000-8000-000000000002", promptHash: "b".repeat(64), state: "pending" },
      ],
    };
    const preparedBatch = batchForQueueItems(mockPreparedBatch, queue.items);
    const request = vi.fn(async (type: string) => type === "flow.videoQueue.get" ? queue : type === "flow.videoQueue.resume" ? queue : null);
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;
    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch, persistenceClient: client }));
      await Promise.resolve();
    });
    expect(container?.textContent).toContain("Current blocker: target_changed");
    const resume = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.trim() === "Resume");
    expect(resume).toBeDefined();
    await act(async () => { resume?.click(); await Promise.resolve(); });
    expect(request).toHaveBeenCalledWith("flow.videoQueue.resume", { preparedBatchId: "prepared:default:req-12345", expectedRevision: 5 });
    expect(request.mock.calls.some(([type]) => type === "flow.video.attachReference" || type === "flow.video.generateOnce" || type === "flow.videoQueue.start")).toBe(false);
  });

  it("offers Resume for one pre-intent candidate_missing failure without attaching or generating from review", async () => {
    const queue = {
      queueId: "flow-video:prepared:default:req-12345", preparedBatchId: "prepared:default:req-12345", state: "paused",
      pauseReason: "candidate_missing", nextActionAt: null, revision: 6,
      items: [
        { itemId: "import:default:video:item:0", order: 0, shotId: "1", referenceId: "00000000-0000-4000-8000-000000000001", promptHash: "a".repeat(64), state: "failed", reason: "candidate_missing" },
        { itemId: "import:default:video:item:1", order: 1, shotId: "2", referenceId: "00000000-0000-4000-8000-000000000002", promptHash: "b".repeat(64), state: "pending" },
      ],
    };
    const preparedBatch = batchForQueueItems(mockPreparedBatch, queue.items);
    const request = vi.fn(async (type: string) => type === "flow.videoQueue.get" ? queue : type === "flow.videoQueue.resume" ? queue : null);
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;
    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch, persistenceClient: client }));
      await Promise.resolve();
    });
    expect(container?.textContent).toContain("Current blocker: candidate_missing");
    const resume = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.trim() === "Resume");
    expect(resume).toBeDefined();
    await act(async () => { resume?.click(); await Promise.resolve(); });
    expect(request).toHaveBeenCalledWith("flow.videoQueue.resume", { preparedBatchId: "prepared:default:req-12345", expectedRevision: 6 });
    expect(request.mock.calls.some(([type]) => type === "flow.video.attachReference" || type === "flow.video.generateOnce" || type === "flow.videoQueue.start")).toBe(false);
  });

  it("offers a guarded retry for one proven pre-Add picker failure without attaching or generating from review", async () => {
    const queue = {
      queueId: "flow-video:prepared:default:req-12345",
      preparedBatchId: "prepared:default:req-12345",
      state: "paused",
      pauseReason: "picker_exact_row_missing",
      nextActionAt: null,
      revision: 7,
      items: [
        {
          itemId: "import:default:video:item:0",
          order: 0,
          shotId: "1",
          referenceId: "00000000-0000-4000-8000-000000000001",
          promptHash: "a".repeat(64),
          state: "uncertain",
          reason: "picker_exact_row_missing",
        },
        {
          itemId: "import:default:video:item:1",
          order: 1,
          shotId: "2",
          referenceId: "00000000-0000-4000-8000-000000000002",
          promptHash: "b".repeat(64),
          state: "pending",
        },
      ],
    };
    const preparedBatch = batchForQueueItems(mockPreparedBatch, queue.items);
    const request = vi.fn(async (type: string) => {
      if (type === "flow.videoQueue.get") return queue;
      if (type === "flow.videoQueue.retryPreAddPickerFailure") return queue;
      return null;
    });
    const client = { request } as unknown as ReturnType<
      typeof createFoundationClient
    >;
    await act(async () => {
      root?.render(
        createElement(PreparedBatchReview, {
          preparedBatch,
          persistenceClient: client,
        }),
      );
      await Promise.resolve();
    });
    expect(container?.textContent).toContain(
      "Current blocker: picker_exact_row_missing",
    );
    const retry = Array.from(
      container?.querySelectorAll("button") ?? [],
    ).find((button) => button.textContent?.trim() === "Retry Shot 1");
    expect(retry).toBeDefined();
    await act(async () => {
      retry?.click();
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledWith(
      "flow.videoQueue.retryPreAddPickerFailure",
      {
        preparedBatchId: "prepared:default:req-12345",
        expectedRevision: 7,
      },
    );
    expect(container?.textContent).toContain("The retry action completed");
    expect(container?.textContent).not.toContain("retrying attachment");
    expect(
      request.mock.calls.some(
        ([type]) =>
          type === "flow.video.attachReference" ||
          type === "flow.video.generateOnce" ||
          type === "flow.videoQueue.start" ||
          type === "flow.videoQueue.resume",
      ),
    ).toBe(false);
  });

  it("offers read-only verification for an unreadable existing chip and keeps the blocked Shot current", async () => {
    const queue = {
      queueId: "flow-video:prepared:default:req-12345",
      preparedBatchId: "prepared:default:req-12345",
      state: "paused",
      pauseReason: "existing_chip_identity_unreadable",
      nextActionAt: null,
      revision: 8,
      items: [
        {
          itemId: "import:default:video:item:0",
          order: 0,
          shotId: "1",
          referenceId: "00000000-0000-4000-8000-000000000001",
          promptHash: "a".repeat(64),
          state: "uncertain",
          reason: "existing_chip_identity_unreadable",
        },
        {
          itemId: "import:default:video:item:1",
          order: 1,
          shotId: "2",
          referenceId: "00000000-0000-4000-8000-000000000002",
          promptHash: "b".repeat(64),
          state: "pending",
        },
      ],
    };
    const preparedBatch = batchForQueueItems(mockPreparedBatch, queue.items);
    const request = vi.fn(async (type: string) => {
      if (type === "flow.videoQueue.get") return queue;
      if (type === "flow.videoQueue.verifyAttachedReferenceAndContinue") return queue;
      return null;
    });
    const client = { request } as unknown as ReturnType<
      typeof createFoundationClient
    >;
    await act(async () => {
      root?.render(
        createElement(PreparedBatchReview, {
          preparedBatch,
          persistenceClient: client,
        }),
      );
      await Promise.resolve();
    });
    expect(container?.textContent).toContain(
      "Current blocker: existing_chip_identity_unreadable",
    );
    expect(container?.textContent).toContain("Blocked / next required ShotShot 1");
    const verify = Array.from(
      container?.querySelectorAll("button") ?? [],
    ).find((button) => button.textContent?.trim() === "Verify Shot 1 & Continue");
    expect(verify).toBeDefined();
    await act(async () => {
      verify?.click();
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledWith(
      "flow.videoQueue.verifyAttachedReferenceAndContinue",
      {
        preparedBatchId: "prepared:default:req-12345",
        expectedRevision: 8,
      },
    );
    expect(container?.textContent).toContain("Add was not replayed");
    expect(container?.textContent).toContain("Chip verification did not clear the blocker; the queue remains paused");
    expect(container?.textContent).not.toContain("retrying attachment");
    expect(
      request.mock.calls.some(
        ([type]) =>
          type === "flow.video.attachReference" ||
          type === "flow.video.generateOnce" ||
          type === "flow.videoQueue.start" ||
          type === "flow.videoQueue.resume",
      ),
    ).toBe(false);
  });


  it("exposes exact Shot 2 pre-Add reconciliation and then a separate Resume action", async () => {
    const batchId = "prepared:default:1235934d-8b2d-43b9-990c-8e103413d179";
    const shotTwoRef = "e8c9315f-f79a-45c6-8184-4fddfce541ce";
    const base = {
      queueId: `flow-video:${batchId}`, preparedBatchId: batchId, state: "paused", pauseReason: "candidate_missing_or_virtualized", nextActionAt: null, revision: 9,
      items: [
        { itemId: "import:default:video:item:0", order: 0, shotId: "1", referenceId: "014ebcff-06e3-4ac2-b980-568f0755febf", promptHash: "a".repeat(64), state: "sent", attemptId: "shot-one" },
        { itemId: "import:default:video:item:1", order: 1, shotId: "2", referenceId: shotTwoRef, promptHash: "b".repeat(64), state: "uncertain", reason: "candidate_missing_or_virtualized" },
      ],
    };
    let reconciled = false;
    const request = vi.fn(async (type: string) => {
      if (type === "flow.videoQueue.get") return base;
      if (type === "flow.videoQueue.reconcilePreAddFailure") {
        reconciled = true;
        return { ...base, state: "paused", pauseReason: "pre_add_failure_reconciled", revision: 10,
          items: [base.items[0], { ...base.items[1], state: "pending", reason: undefined, priorReason: "candidate_missing_or_virtualized" }] };
      }
      return null;
    });
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;
    const preparedBatch = { ...batchForQueueItems(mockPreparedBatch, base.items), id: batchId };
    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch, persistenceClient: client }));
      await Promise.resolve();
    });
    const reconcile = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.includes("Reconcile Shot 2 pre-Add failure"));
    expect(reconcile).toBeDefined();
    await act(async () => { reconcile?.click(); await Promise.resolve(); });
    expect(request).toHaveBeenCalledWith("flow.videoQueue.reconcilePreAddFailure", { preparedBatchId: batchId, expectedRevision: 9 });
    expect(container?.textContent).toContain("Resume is a separate action");
    expect(Array.from(container?.querySelectorAll("button") ?? []).some((button) => button.textContent?.trim() === "Resume")).toBe(true);
    expect(reconciled).toBe(true);
    expect(request.mock.calls.some(([type]) => type === "flow.videoQueue.resume" || type === "flow.video.attachReference" || type === "flow.video.generateOnce")).toBe(false);
  });

  it("announces the transition to durable all-sent once and does not toast on finished remount", async () => {
    const items = [0, 1].map((order) => ({
      itemId: `item-${order}`, order, shotId: String(order + 1), referenceId: `00000000-0000-4000-8000-00000000000${order + 1}`,
      promptHash: String(order).repeat(64), state: "pending", attemptId: undefined, dispatchReceipt: undefined,
    }));
    const preparedBatch = batchForQueueItems(mockPreparedBatch, items);
    let currentQueue = { queueId: `flow-video:${preparedBatch.id}`, preparedBatchId: preparedBatch.id, state: "ready", nextActionAt: null, revision: 1, items };
    const sentQueue = { ...currentQueue, state: "sent", revision: 2, items: items.map((item) => ({ ...item, state: "sent", attemptId: `attempt-${item.order}`, dispatchReceipt: { attemptId: `attempt-${item.order}`, storedAt: 10_000 + item.order } })) };
    const request = vi.fn(async (type: string) => {
      if (type === "flow.videoQueue.get") return currentQueue;
      if (type === "flow.videoQueue.start") { currentQueue = sentQueue; return sentQueue; }
      if (type === "flow.reference.getSavedReference") return { data: "", reference: { mimeType: "image/png" } };
      return null;
    });
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;
    await act(async () => {
      root?.render(createElement(ToastHost, null, createElement(PreparedBatchReview, { preparedBatch, persistenceClient: client })));
      await Promise.resolve();
    });
    const start = Array.from(container?.querySelectorAll("button") ?? []).find((button) => button.textContent?.trim() === "Start");
    await act(async () => { start?.click(); await Promise.resolve(); });
    expect(container?.textContent).toContain("All 2 image–prompt pairs sent to Flow");
    expect(container?.textContent).toContain("Video completion is checked in Flow.");
    expect(container?.textContent).toContain("All 2 video prompts sent to Flow successfully.");
    await act(async () => {
      container?.querySelector<HTMLButtonElement>("button[aria-label='Dismiss success notification']")?.click();
      await new Promise((resolve) => window.setTimeout(resolve, 200));
      root?.render(createElement(ToastHost, null, null));
      await Promise.resolve();
      root?.render(createElement(ToastHost, null, createElement(PreparedBatchReview, { preparedBatch, persistenceClient: client })));
      await Promise.resolve();
    });
    expect(container?.textContent).not.toContain("All 2 video prompts sent to Flow successfully.");
    expect(container?.textContent).toContain("All 2 image–prompt pairs sent to Flow");
    expect(request.mock.calls.some(([type]) => type === "flow.videoQueue.resume" || type === "flow.video.attachReference" || type === "flow.video.generateOnce")).toBe(false);
  });

  it("displays metadata grid with destination, target, declared duration, and expandable JSON", () => {
    act(() => {
      root?.render(
        createElement(PreparedBatchReview, {
          preparedBatch: mockPreparedBatch,
          persistenceClient: mockPersistenceClient,
        }),
      );
    });

    expect(container?.textContent).toContain("Flow");
    expect(container?.textContent).toContain("https://flow.google.com/project/proj-1");
    expect(container?.textContent).toContain("8s");
    expect(container?.textContent).toContain("User-declared whole-batch metadata");
    expect(container?.textContent).toContain("Shot 1");
    expect(container?.textContent).toContain('{"scene":"Tiger leaping across stream"}');
  });

  it("keeps an old 14-item Sent response out of a newly prepared 15-item batch and its remount", async () => {
    const makeBatch = (id: string, count: number, hashPrefix: string): PreparedVideoBatchRecord => ({
      ...mockPreparedBatch,
      id,
      itemCount: count,
      items: Array.from({ length: count }, (_, order) => {
        const shotId = String(order + 1);
        const referenceId = `00000000-0000-4000-8000-${String(order + 1).padStart(12, "0")}`;
        return {
          ...mockPreparedBatch.items[0]!,
          itemId: `shared-import-item-${order}`,
          order,
          shotId,
          canonicalShotId: shotId,
          contentHash: hashPrefix.repeat(64),
          rawJsonBody: JSON.stringify({ prompt: `${id}-${shotId}` }),
          reference: { ...mockPreparedBatch.items[0]!.reference, referenceId },
        };
      }),
    });
    const batchA = makeBatch("prepared:batch-A", 14, "a");
    const batchB = makeBatch("prepared:batch-B", 15, "b");
    const queueFor = (batch: PreparedVideoBatchRecord, sent: boolean) => ({
      queueId: `flow-video:${batch.id}`,
      preparedBatchId: batch.id,
      state: sent ? "sent" : "ready",
      nextActionAt: null,
      revision: 4,
      items: batch.items.map((item, order) => ({
        itemId: item.itemId,
        order,
        shotId: item.canonicalShotId,
        referenceId: item.reference.referenceId,
        promptHash: item.contentHash,
        state: sent ? "sent" : "pending",
        ...(sent ? { attemptId: `attempt-A-${order}`, dispatchReceipt: { attemptId: `attempt-A-${order}`, storedAt: 1000 + order } } : {}),
      })),
    });
    let resolveA!: (queue: ReturnType<typeof queueFor>) => void;
    let resolveB!: (queue: ReturnType<typeof queueFor>) => void;
    let bReads = 0;
    const request = vi.fn((type: string, payload: { preparedBatchId?: string }) => {
      if (type === "flow.videoQueue.get" && payload.preparedBatchId === batchA.id) {
        return new Promise<ReturnType<typeof queueFor>>((resolve) => { resolveA = resolve; });
      }
      if (type === "flow.videoQueue.get" && payload.preparedBatchId === batchB.id) {
        bReads += 1;
        return bReads === 1
          ? new Promise<ReturnType<typeof queueFor>>((resolve) => { resolveB = resolve; })
          : Promise.resolve(queueFor(batchB, false));
      }
      return Promise.resolve(null);
    });
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;

    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch: batchA, persistenceClient: client }));
      await Promise.resolve();
    });
    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch: batchB, persistenceClient: client }));
      await Promise.resolve();
    });
    expect(container?.textContent).toContain("Loading saved Flow queue");
    expect(container?.textContent).not.toContain("All sent");
    expect(container?.textContent).not.toContain("14 of 14 prompts sent");

    await act(async () => { resolveA(queueFor(batchA, true)); await Promise.resolve(); });
    expect(container?.textContent).toContain("Loading saved Flow queue");
    expect(container?.textContent).not.toContain("All sent");

    await act(async () => { resolveB(queueFor(batchB, false)); await Promise.resolve(); });
    expect(container?.textContent).toContain("0 of 15 prompts sent");
    expect(container?.textContent).not.toContain("All sent");
    expect(container?.textContent).toContain("Prepared — not submitted to Flow.");

    await act(async () => {
      root?.render(null);
      await Promise.resolve();
      root?.render(createElement(PreparedBatchReview, { preparedBatch: batchB, persistenceClient: client }));
      await Promise.resolve();
    });
    expect(container?.textContent).toContain("0 of 15 prompts sent");
    expect(container?.textContent).not.toContain("14 of 14 prompts sent");
  });

  it("shows the concrete queue read failure and recovers to Start on the next poll", async () => {
    vi.useFakeTimers();
    let queueReads = 0;
    const request = vi.fn((type: string) => {
      if (type !== "flow.videoQueue.get") return Promise.resolve(null);
      queueReads += 1;
      return queueReads === 1
        ? Promise.reject(new FoundationClientError("storage_failure", "flow_video_queue_invalid", "Invalid queue", "queue_action"))
        : Promise.resolve(null);
    });
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;

    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch: mockPreparedBatch, persistenceClient: client }));
      await Promise.resolve();
    });
    expect(container?.textContent).toContain("flow_video_queue_invalid at queue_action");
    expect(Array.from(container?.querySelectorAll("button") ?? []).some((button) => button.textContent?.trim() === "Start")).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(queueReads).toBe(2);
    expect(container?.textContent).toContain("Prepared — not submitted to Flow.");
    expect(container?.textContent).not.toContain("flow_video_queue_invalid");
    expect(Array.from(container?.querySelectorAll("button") ?? []).some((button) => button.textContent?.trim() === "Start")).toBe(true);
    vi.useRealTimers();
  });

  it("renders Waiting for Flow tab status, Split View guidance, and Pause/Stop actions for waiting_for_tab queues", async () => {
    const queue = {
      queueId: "flow-video:prepared:default:req-12345",
      preparedBatchId: "prepared:default:req-12345",
      state: "waiting_for_tab",
      pauseReason: "flow_waiting_for_tab",
      nextActionAt: null,
      revision: 9,
      items: [
        {
          itemId: "import:default:video:item:0",
          order: 0,
          shotId: "1",
          referenceId: "00000000-0000-4000-8000-000000000001",
          promptHash: "a".repeat(64),
          state: "sent",
          attemptId: "attempt-1",
          dispatchReceipt: { attemptId: "attempt-1", storedAt: 10 },
        },
        {
          itemId: "import:default:video:item:1",
          order: 1,
          shotId: "2",
          referenceId: "00000000-0000-4000-8000-000000000002",
          promptHash: "b".repeat(64),
          state: "pending",
          reason: "flow_waiting_for_tab",
        },
      ],
    };
    const preparedBatch = batchForQueueItems(mockPreparedBatch, queue.items);
    const request = vi.fn(async (type: string) => (type === "flow.videoQueue.get" ? queue : null));
    const client = { request } as unknown as ReturnType<typeof createFoundationClient>;
    await act(async () => {
      root?.render(createElement(PreparedBatchReview, { preparedBatch, persistenceClient: client }));
      await Promise.resolve();
    });
    expect(container?.textContent).toContain("Waiting for Flow tab");
    expect(container?.textContent).toContain("keep Flow visible side-by-side in Split View");
    const buttons = Array.from(container?.querySelectorAll("button") ?? []).map((b) => b.textContent?.trim());
    expect(buttons).toContain("Pause");
    expect(buttons).toContain("Stop queue");
  });
});
