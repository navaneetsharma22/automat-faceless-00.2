import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import {
  FlowClipImportRecordSchema,
  flowClipImportId,
  flowClipImportRouteMatches,
} from "../../src/domain/media/flowClipImport";
import { inspectCurrentFlowClipInPage } from "../../src/platforms/flow/clipImport";
import {
  FlowClipSourceVideoIdentitySchema,
  prepareFlowClipDownloadInPage,
} from "../../src/platforms/flow/clipDownload";
import { ExtensionRepositories } from "../../src/storage/repositories";
import { createMemoryRepositoryDatabase } from "./repositoryTestSupport";

const clipOne = "11111111-2222-4333-8444-555555555555";
const clipTwo = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("Flow detail clip import proof of concept", () => {
  it("keeps same-title clips separate by project plus clip UUID and upserts reimports", async () => {
    let now = 1_000;
    const repositories = new ExtensionRepositories(
      createMemoryRepositoryDatabase(),
      () => now,
    );
    const importClip = (clipId: string) =>
      repositories.upsertFlowClipImport({
        projectId: "project-test",
        clipId,
        title: "make it",
        detailUrl: `https://flow.google.com/project/project-test/edit/${clipId}`,
        thumbnail: {
          available: true,
          width: 1280,
          height: 720,
          fingerprint: "a".repeat(64),
        },
      });

    const first = await importClip(clipOne);
    now += 100;
    const second = await importClip(clipTwo);
    now += 100;
    const reimport = await importClip(clipOne);

    const rows = await repositories.listFlowClipImports();
    expect(first.reimported).toBe(false);
    expect(second.reimported).toBe(false);
    expect(reimport.reimported).toBe(true);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.title)).toEqual(["make it", "make it"]);
    expect(rows.map((row) => row.clipId)).toEqual([clipOne, clipTwo]);
    expect(rows[0]?.id).toBe(flowClipImportId("project-test", clipOne));
    expect(rows[1]?.id).toBe(flowClipImportId("project-test", clipTwo));
    expect(rows[0]?.importedAt).toBe(1_000);
    expect(rows[0]?.updatedAt).toBe(1_200);
    expect(rows.every(flowClipImportRouteMatches)).toBe(true);
  });

  it("rejects a row whose exact /edit/ URL points to another project or clip", async () => {
    const repositories = new ExtensionRepositories(
      createMemoryRepositoryDatabase(),
    );
    await expect(
      repositories.upsertFlowClipImport({
        projectId: "project-test",
        clipId: clipOne,
        title: "make it",
        detailUrl: `https://flow.google.com/project/other-project/edit/${clipOne}`,
        thumbnail: { available: false },
      }),
    ).rejects.toThrow("flow_clip_import_route_identity_mismatch");
    await expect(
      repositories.upsertFlowClipImport({
        projectId: "project-test",
        clipId: clipOne,
        title: "make it",
        detailUrl: `https://flow.google.com/project/project-test/edit/${clipTwo}`,
        thumbnail: { available: false },
      }),
    ).rejects.toThrow("flow_clip_import_route_identity_mismatch");
    expect(await repositories.listFlowClipImports()).toEqual([]);
  });

  it("reads title and already-loaded thumbnail metadata without exposing its URL or query token", async () => {
    const dom = new JSDOM(
      `<title>make it | Google Flow</title><main><h1>make it</h1><img src="https://flow-content.google/thumb/${clipOne}?signature=private-token"></main>`,
      {
        url: `https://flow.google.com/project/project-test/edit/${clipOne}?view=private-token`,
      },
    );
    const image = dom.window.document.querySelector("img")!;
    image.getBoundingClientRect = () =>
      ({ width: 640, height: 360 } as DOMRect);
    const scope = globalThis as unknown as Record<string, unknown>;
    const previousDocument = scope.document;
    const previousLocation = scope.location;
    const previousGetComputedStyle = scope.getComputedStyle;
    const fetch = vi.fn();
    const previousFetch = scope.fetch;
    scope.document = dom.window.document;
    scope.location = dom.window.location;
    scope.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    scope.fetch = fetch;
    try {
      const result = await inspectCurrentFlowClipInPage();
      expect(result).toMatchObject({
        projectId: "project-test",
        clipId: clipOne,
        title: "make it",
        thumbnail: {
          available: true,
          width: 640,
          height: 360,
          fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
        },
      });
      expect(JSON.stringify(result)).not.toContain("flow-content.google");
      expect(JSON.stringify(result)).not.toContain("private-token");
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      dom.window.close();
      if (previousDocument === undefined) delete scope.document;
      else scope.document = previousDocument;
      if (previousLocation === undefined) delete scope.location;
      else scope.location = previousLocation;
      if (previousGetComputedStyle === undefined)
        delete scope.getComputedStyle;
      else scope.getComputedStyle = previousGetComputedStyle;
      if (previousFetch === undefined) delete scope.fetch;
      else scope.fetch = previousFetch;
    }
  });

  it("runs both production identity readers after serialization and waits for the selected rail thumbnail", async () => {
    const detailAsset = "d8d91f05-e14d-4e15-964f-104981510af6";
    const dom = new JSDOM(
      `<title>make it</title><h1>make it</h1>`,
      {
        url: `https://flow.google.com/project/project-test/edit/${clipOne}`,
        runScripts: "outside-only",
      },
    );
    dom.window.HTMLElement.prototype.getBoundingClientRect = () =>
      ({ x: 0, y: 0, width: 640, height: 360, top: 0, right: 640, bottom: 360, left: 0, toJSON: () => ({}) }) as DOMRect;
    const serializedMetadataReader = dom.window.eval(
      `(${inspectCurrentFlowClipInPage.toString()})`,
    ) as () => Promise<unknown>;
    const serializedAssetReader = dom.window.eval(
      `(${prepareFlowClipDownloadInPage.toString()})`,
    ) as (...args: [string, string, null, boolean, boolean]) => Promise<unknown>;

    const metadata = await serializedMetadataReader();
    expect(metadata).toMatchObject({ projectId: "project-test", clipId: clipOne, title: "make it" });
    const beforeRail = await serializedAssetReader("project-test", clipOne, null, false, true);
    expect(beforeRail).toMatchObject({ status: "blocked", reason: "flow_clip_selected_rail_missing" });

    dom.window.document.body.insertAdjacentHTML(
      "beforeend",
      `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://storage.googleapis.com/flow-content.google/video/${detailAsset}_upsampled"></button></flow-navigation-rail-thumbnail>`,
    );
    const afterRail = await serializedAssetReader("project-test", clipOne, null, false, true);
    expect(afterRail).toMatchObject({
      status: "route_only",
      clipId: clipOne,
      preview: { pathType: "uuid_path" },
    });
    dom.window.history.pushState({}, "", `/project/project-test`);
    expect(await serializedMetadataReader()).toBeUndefined();
    dom.window.close();
  });

  it("extracts supported selected rail sources without touching menu controls or leaking query tokens", async () => {
    const assetA = "d8d91f05-e14d-4e15-964f-104981510af6";
    const assetB = "5a796d9e-5c1a-414a-a961-ed77e35c78a3";
    const cases = [
      {
        url: `https://flow.google.com/project/project-test/edit/${clipOne}`,
        src: `https://storage.googleapis.com/ai-sandbox-videofx/image/${assetA}?Signature=secret-token-a`,
        expectedPathType: "uuid_path",
      },
      {
        url: `https://flow.google.com/u/0/project/project-test/edit/${clipTwo}`,
        src: `https://flow-content.google/video/${assetB}?token=secret-token-b`,
        expectedPathType: "uuid_path",
      },
    ];
    for (const testCase of cases) {
      const dom = new JSDOM(
        `<flow-navigation-rail-thumbnail>
          <button aria-current="true"><img src="${testCase.src}"></button>
        </flow-navigation-rail-thumbnail>
        <button aria-label="Download media" aria-expanded="false"></button>
        <div role="menu" hidden><button role="menuitem">1080p Upscaled</button></div>`,
        { url: testCase.url, runScripts: "outside-only" },
      );
      dom.window.HTMLElement.prototype.getBoundingClientRect = () =>
        ({ x: 0, y: 0, width: 160, height: 90, top: 0, right: 160, bottom: 90, left: 0, toJSON: () => ({}) }) as DOMRect;
      const downloadClick = vi.fn();
      const qualityClick = vi.fn();
      dom.window.document
        .querySelector('[aria-label="Download media"]')!
        .addEventListener("click", downloadClick);
      dom.window.document
        .querySelector('[role="menuitem"]')!
        .addEventListener("click", qualityClick);
      const serializedAssetReader = dom.window.eval(
        `(${prepareFlowClipDownloadInPage.toString()})`,
      ) as (...args: [string, string, null, boolean, boolean]) => Promise<unknown>;
      const targetClip = testCase.url.endsWith(clipOne) ? clipOne : clipTwo;
      const result = await serializedAssetReader("project-test", targetClip, null, false, true);
      expect(result).toMatchObject({
        status: "route_only",
        clipId: targetClip,
        preview: { pathType: testCase.expectedPathType },
      });
      expect(JSON.stringify(result)).not.toContain("secret-token");
      expect(downloadClick).not.toHaveBeenCalled();
      expect(qualityClick).not.toHaveBeenCalled();
      dom.window.close();
    }
  });

  it("distinguishes missing, loading, hidden, untrusted-scheme, untrusted-host, credential, and ambiguous selected rail thumbnails", async () => {
    const assetA = "d8d91f05-e14d-4e15-964f-104981510af6";
    const assetB = "5a796d9e-5c1a-414a-a961-ed77e35c78a3";
    const scenarios: Array<{
      name: string;
      html: string;
      prepare?: (dom: JSDOM) => void;
      expectedReason: string;
    }> = [
      {
        name: "missing src attribute",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_thumbnail_source_missing",
      },
      {
        name: "empty src attribute does not resolve location.href",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img src=""></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_thumbnail_source_missing",
      },
      {
        name: "srcset loading without currentSrc",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img srcset="https://flow-content.google/video/${assetA} 1x"></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_thumbnail_source_loading",
      },
      {
        name: "incomplete image without currentSrc",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img></button></flow-navigation-rail-thumbnail>`,
        prepare: (dom) => {
          const img = dom.window.document.querySelector("img")!;
          Object.defineProperty(img, "complete", { value: false });
        },
        expectedReason: "flow_clip_selected_thumbnail_source_loading",
      },
      {
        name: "hidden thumbnail image",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img style="display:none" src="https://flow-content.google/video/${assetA}"></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_thumbnail_hidden",
      },
      {
        name: "blob scheme rejected",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="blob:https://flow.google.com/${assetA}"></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_asset_scheme_unsupported",
      },
      {
        name: "untrusted host with UUID rejected",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://untrusted.example/video/${assetA}"></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_asset_host_unsupported",
      },
      {
        name: "non-/asb/ path on flow.google.com rejected",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://flow.google.com/thumb/${assetA}"></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_asset_host_unsupported",
      },
      {
        name: "URL credentials rejected",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://user:pass@flow-content.google/video/${assetA}"></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_asset_source_invalid",
      },
      {
        name: "ambiguous active rail buttons",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://flow-content.google/video/${assetA}"></button><button aria-current="true"><img src="https://flow-content.google/video/${assetB}"></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_rail_ambiguous",
      },
      {
        name: "ambiguous thumbnail images inside active button",
        html: `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://flow-content.google/video/${assetA}"><img src="https://flow-content.google/video/${assetB}"></button></flow-navigation-rail-thumbnail>`,
        expectedReason: "flow_clip_selected_thumbnail_ambiguous",
      },
    ];
    for (const scenario of scenarios) {
      const dom = new JSDOM(scenario.html, {
        url: `https://flow.google.com/project/project-test/edit/${clipOne}`,
        runScripts: "outside-only",
      });
      dom.window.HTMLElement.prototype.getBoundingClientRect = () =>
        ({ x: 0, y: 0, width: 160, height: 90, top: 0, right: 160, bottom: 90, left: 0, toJSON: () => ({}) }) as DOMRect;
      scenario.prepare?.(dom);
      const serializedAssetReader = dom.window.eval(
        `(${prepareFlowClipDownloadInPage.toString()})`,
      ) as (...args: [string, string, null, boolean, boolean]) => Promise<unknown>;
      const result = await serializedAssetReader("project-test", clipOne, null, false, true);
      expect(result, scenario.name).toEqual({
        status: "blocked",
        reason: scenario.expectedReason,
      });
      dom.window.close();
    }
  });

  it("keeps ASB thumbnail previews separate from route identity and refuses unsupported hosts and wrong projects", async () => {
    const runSerialized = async (html: string, options: { url?: string; project?: string } = {}) => {
      const dom = new JSDOM(html, {
        url: options.url ?? `https://flow.google.com/project/project-test/edit/${clipOne}`,
        runScripts: "outside-only",
      });
      dom.window.HTMLElement.prototype.getBoundingClientRect = () =>
        ({ x: 0, y: 0, width: 160, height: 90, top: 0, right: 160, bottom: 90, left: 0, toJSON: () => ({}) }) as DOMRect;
      const serialized = dom.window.eval(
        `(${prepareFlowClipDownloadInPage.toString()})`,
      ) as (...args: [string, string, string | null, boolean, boolean]) => Promise<unknown>;
      const result = await serialized(options.project ?? "project-test", clipOne, null, false, true);
      dom.window.close();
      return result;
    };

    expect(
      await runSerialized(
        `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://flow.google.com/asb/opaque-token=s512"></button></flow-navigation-rail-thumbnail>`,
      ),
    ).toMatchObject({ status: "route_only", clipId: clipOne, preview: { pathType: "asb" } });
    expect(
      await runSerialized(
        `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://unreported-host.example/asb/opaque-token=s512"></button></flow-navigation-rail-thumbnail>`,
      ),
    ).toEqual({ status: "blocked", reason: "flow_clip_selected_asset_host_unsupported" });
    expect(
      await runSerialized(
        `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://storage.googleapis.com/flow-content.google/video/${clipOne}_preview"></button></flow-navigation-rail-thumbnail>`,
      ),
    ).toMatchObject({ status: "route_only", clipId: clipOne, preview: { pathType: "uuid_path" } });
    expect(
      await runSerialized(
        `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://flow.google.com/asb/opaque-token"></button></flow-navigation-rail-thumbnail>`,
        { project: "other-project" },
      ),
    ).toEqual({ status: "blocked", reason: "flow_clip_detail_route_mismatch" });
  });

  it("serializes the production reader and binds ASB previews to a unique stable detail video source", async () => {
    const sourceIds = [
      "407209b8-2f9d-4aaf-9fab-b8e1484194a9",
      "517209b8-2f9d-4aaf-9fab-b8e1484194aa",
    ];
    const makeDetail = (routeClip: string, videoSrc: string) => {
      const dom = new JSDOM(
        `<flow-navigation-rail-thumbnail><button aria-current="true"><img src="https://flow.google.com/asb/opaque-preview=s512"></button></flow-navigation-rail-thumbnail>
         <video src="${videoSrc}"></video>
         <button aria-label="Download media"></button><div role="menu"><button role="menuitem">1080p Upscaled</button></div>`,
        {
          url: `https://flow.google.com/project/project-test/edit/${routeClip}`,
          runScripts: "outside-only",
        },
      );
      dom.window.HTMLElement.prototype.getBoundingClientRect = () =>
        ({ x: 0, y: 0, width: 320, height: 180, top: 0, right: 320, bottom: 180, left: 0, toJSON: () => ({}) }) as DOMRect;
      const image = dom.window.document.querySelector("img")!;
      Object.defineProperties(image, {
        complete: { configurable: true, value: true },
        naturalWidth: { configurable: true, value: 512 },
        naturalHeight: { configurable: true, value: 288 },
      });
      const video = dom.window.document.querySelector("video")!;
      Object.defineProperties(video, {
        readyState: { configurable: true, value: 1 },
        videoWidth: { configurable: true, value: 1280 },
        videoHeight: { configurable: true, value: 720 },
        duration: { configurable: true, value: 8.042667 },
      });
      const clicks = vi.fn();
      dom.window.document.querySelector("[aria-label='Download media']")!
        .addEventListener("click", clicks);
      dom.window.document.querySelector("[role='menuitem']")!
        .addEventListener("click", clicks);
      const reader = dom.window.eval(
        `(${prepareFlowClipDownloadInPage.toString()})`,
      ) as (...args: [string, string, null, boolean, boolean]) => Promise<unknown>;
      return { dom, video, reader, clicks };
    };

    for (const [index, routeClip] of [clipOne, clipTwo].entries()) {
      const sourceVideoId = sourceIds[index]!;
      const fixture = makeDetail(
        routeClip,
        `https://flow-content.google/video/${sourceVideoId}`,
      );
      const result = await fixture.reader("project-test", routeClip, null, false, true);
      expect(FlowClipSourceVideoIdentitySchema.safeParse(result).success).toBe(true);
      expect(result).toMatchObject({
        status: "source_video_identity",
        sourceVideoId,
        identitySource: "detail_video_src",
        video: { width: 1280, height: 720, duration: 8.042667 },
        preview: { pathType: "asb", width: 512, height: 288 },
      });
      expect(JSON.stringify(result)).not.toContain("opaque-preview");
      expect(JSON.stringify(result)).not.toContain(routeClip);
      expect(fixture.clicks).not.toHaveBeenCalled();
      fixture.dom.window.close();
    }

    const ambiguous = makeDetail(
      clipOne,
      `https://flow-content.google/video/${sourceIds[0]}`,
    );
    const secondPlayer = ambiguous.video.cloneNode(true);
    ambiguous.dom.window.document.body.append(secondPlayer);
    expect(
      await ambiguous.reader("project-test", clipOne, null, false, true),
    ).toMatchObject({ status: "blocked", reason: "flow_clip_detail_video_ambiguous" });
    ambiguous.dom.window.close();

    const exclusions = makeDetail(
      clipOne,
      `https://flow-content.google/video/${sourceIds[0]}`,
    );
    const hidden = exclusions.video.cloneNode(true) as HTMLVideoElement;
    hidden.hidden = true;
    exclusions.dom.window.document.body.append(hidden);
    const unrelated = exclusions.dom.window.document.createElement("flow-video-tile");
    unrelated.append(exclusions.video.cloneNode(true));
    exclusions.dom.window.document.body.append(unrelated);
    expect(
      await exclusions.reader("project-test", clipOne, null, false, true),
    ).toMatchObject({ status: "source_video_identity", sourceVideoId: sourceIds[0] });
    exclusions.dom.window.close();

    const changing = makeDetail(
      clipOne,
      `https://flow-content.google/video/${sourceIds[0]}`,
    );
    const windowSetTimeout = changing.dom.window.setTimeout.bind(changing.dom.window);
    changing.dom.window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 0)
        changing.video.setAttribute("src", `https://flow-content.google/video/${sourceIds[1]}`);
      return windowSetTimeout(callback, delay, ...args);
    }) as typeof changing.dom.window.setTimeout;
    expect(
      await changing.reader("project-test", clipOne, null, false, true),
    ).toMatchObject({ status: "blocked", reason: "flow_clip_detail_video_changed" });
    changing.dom.window.close();

    const changingRoute = makeDetail(
      clipOne,
      `https://flow-content.google/video/${sourceIds[0]}`,
    );
    const routeSetTimeout = changingRoute.dom.window.setTimeout.bind(changingRoute.dom.window);
    changingRoute.dom.window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 0)
        changingRoute.dom.window.history.pushState({}, "", `/project/project-test/edit/${clipTwo}`);
      return routeSetTimeout(callback, delay, ...args);
    }) as typeof changingRoute.dom.window.setTimeout;
    expect(
      await changingRoute.reader("project-test", clipOne, null, false, true),
    ).toMatchObject({ status: "blocked", reason: "flow_clip_detail_route_changed" });
    changingRoute.dom.window.close();
  });

  it("validates route-only schema constraints and clears stale asset identity on route-only reimport", async () => {
    const assetA = "d8d91f05-e14d-4e15-964f-104981510af6";
    const baseRecord = {
      id: flowClipImportId("project-test", clipOne),
      projectId: "project-test",
      clipId: clipOne,
      title: "White serpent gliding in swamp",
      detailUrl: `https://flow.google.com/project/project-test/edit/${clipOne}`,
      thumbnail: { available: true, width: 512, height: 288 },
      importedAt: 100,
      updatedAt: 100,
    };

    expect(
      FlowClipImportRecordSchema.safeParse({
        ...baseRecord,
        galleryImportMethod: "native_card_navigation",
        detailIdentityEvidence: "route_only_preview",
      }).success,
    ).toBe(true);
    expect(
      FlowClipImportRecordSchema.safeParse({
        ...baseRecord,
        galleryImportMethod: "native_card_navigation",
        detailSelectedAssetId: assetA,
        detailIdentityEvidence: "route_only_preview",
      }).success,
    ).toBe(false);
    expect(
      FlowClipImportRecordSchema.safeParse({
        ...baseRecord,
        galleryImportMethod: "native_card_navigation",
        detailIdentityEvidence: "selected_asset_uuid",
      }).success,
    ).toBe(false);

    let now = 200;
    const repositories = new ExtensionRepositories(createMemoryRepositoryDatabase(), () => now);
    await repositories.upsertFlowClipImport({
      projectId: "project-test",
      clipId: clipOne,
      title: "White serpent gliding in swamp",
      detailUrl: `https://flow.google.com/project/project-test/edit/${clipOne}`,
      galleryImportMethod: "native_card_navigation",
      detailSelectedAssetId: assetA,
      detailIdentityEvidence: "selected_asset_uuid",
      thumbnail: { available: true, width: 512, height: 288 },
    });
    now = 300;
    const reimported = await repositories.upsertFlowClipImport({
      projectId: "project-test",
      clipId: clipOne,
      title: "White serpent gliding in swamp",
      detailUrl: `https://flow.google.com/project/project-test/edit/${clipOne}`,
      galleryImportMethod: "native_card_navigation",
      detailIdentityEvidence: "route_only_preview",
      thumbnail: { available: true, width: 512, height: 288 },
    });

    expect(reimported.reimported).toBe(true);
    expect(reimported.record.detailSelectedAssetId).toBeUndefined();
    expect(reimported.record.detailIdentityEvidence).toBe("route_only_preview");
    expect(await repositories.listFlowClipImports()).toHaveLength(1);
  });
});
