import { expect, test } from "@playwright/test";
import { inspectVidsAiComposerInPage } from "../../src/platforms/vids/composer";
import { uploadVidsReferenceInPage } from "../../src/platforms/vids/references";
import { sha256Bytes } from "../../src/domain/media/references";

const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOo1nX+DwAD/QHrf7yFWAAAAABJRU5ErkJggg==";
const bytes = Uint8Array.from(atob(pngBase64), (value) => value.charCodeAt(0));
const sha256 = await sha256Bytes(bytes);

test("production Vids upload preserves portrait and landscape PNG/JPEG pixel orientation", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  for (const { width, height, mimeType } of [
    { width: 1080, height: 1920, mimeType: "image/png" },
    { width: 1080, height: 1920, mimeType: "image/jpeg" },
    { width: 1920, height: 1080, mimeType: "image/png" },
    { width: 1920, height: 1080, mimeType: "image/jpeg" },
  ]) {
    await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button aria-label="Add image">Add image</button><input type="file" accept="image/png, image/jpeg"></section></aside>`);
    await page.evaluate(() => {
      const panel = document.querySelector("[role=tabpanel]")!;
      panel.querySelector("input")!.addEventListener("change", () => {
        const image = document.createElement("img"); image.alt = "Uploaded image preview"; image.src = URL.createObjectURL(panel.querySelector<HTMLInputElement>("input")!.files![0]!);
        const remove = document.createElement("button"); remove.setAttribute("aria-label", "Remove image"); panel.append(image, remove);
      });
    });
    const dataUrl = await page.evaluate(({ width, height, mimeType }) => {
      const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d")!; context.fillStyle = "#d42"; context.fillRect(0, 0, width, height);
      return canvas.toDataURL(mimeType);
    }, { width, height, mimeType });
    const payloadBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    const payloadBytes = Uint8Array.from(atob(payloadBase64), (value) => value.charCodeAt(0));
    const payloadHash = await sha256Bytes(payloadBytes);
    const result = await page.evaluate(uploadVidsReferenceInPage, { base64: payloadBase64, mimeType, byteSize: payloadBytes.length, width, height, sha256: payloadHash, timeoutMs: 3000 });
    expect(result).toMatchObject({ ok: true, previewWidth: width, previewHeight: height });
  }
});

test("production worker decodes a 286x512 WebP and creates a separately hashed PNG upload without changing orientation", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  const result = await page.evaluate(async () => {
    const source = document.createElement("canvas"); source.width = 286; source.height = 512;
    const context = source.getContext("2d")!; context.fillStyle = "#4b73c5"; context.fillRect(0, 0, 286, 512);
    const webp = await new Promise<Blob>((resolve, reject) => source.toBlob((blob) => blob ? resolve(blob) : reject(new Error("webp encode unavailable")), "image/webp"));
    if (webp.type !== "image/webp") throw new Error(`actual WebP unavailable: ${webp.type}`);
    const sourceBytes = await webp.arrayBuffer();
    const hash = async (bytes: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((value) => value.toString(16).padStart(2, "0")).join("");
    const sourceHash = await hash(sourceBytes);
    const worker = new Worker("/tests/browser/fixtures/vidsReferencePreparationWorker.ts", { type: "module" });
    const response = await new Promise<{ ok: boolean; metadata?: { kind: string; mimeType: string; sha256: string; byteSize: number; width: number; height: number; sourceSha256: string }; bytes?: ArrayBuffer; reason?: string }>((resolve, reject) => {
      worker.onmessage = (event) => resolve(event.data); worker.onerror = (event) => reject(new Error(event.message));
      worker.postMessage({ bytes: sourceBytes, mimeType: "image/webp", width: 286, height: 512, sha256: sourceHash }, [sourceBytes]);
    });
    worker.terminate();
    if (!response.ok || !response.metadata || !response.bytes) throw new Error(`worker preparation failed: ${response.reason}`);
    const metadata = response.metadata, bytes = new Uint8Array(response.bytes);
    const signature = [...bytes.slice(0, 8)].join(",");
    const decoded = await createImageBitmap(new Blob([bytes], { type: metadata.mimeType }));
    const dimensions = { width: decoded.width, height: decoded.height }; decoded.close();
    let binary = ""; for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return { source: { type: webp.type, bytes: webp.size, signature: new TextDecoder().decode(new Uint8Array(await webp.arrayBuffer()).slice(0, 4)), width: 286, height: 512, hash: sourceHash }, output: { ...metadata, signature, dimensions, computedHash: await hash(response.bytes), bytes: bytes.length, base64: btoa(binary) } };
  });
  expect(result.source).toMatchObject({ type: "image/webp", signature: "RIFF", width: 286, height: 512 });
  expect(result.output).toMatchObject({ kind: "converted", mimeType: "image/png", width: 286, height: 512, dimensions: { width: 286, height: 512 }, signature: "137,80,78,71,13,10,26,10", computedHash: result.output.sha256, sourceSha256: result.source.hash });
  expect(result.output.sha256).not.toBe(result.source.hash);
  expect(result.output.bytes).toBe(result.output.byteSize);
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button aria-label="Add image">Add image</button><input type="file" accept="image/png, image/jpeg"></section></aside>`);
  await page.evaluate(() => { const panel = document.querySelector("[role=tabpanel]")!, input = panel.querySelector("input")!; input.addEventListener("change", () => { const preview = document.createElement("img"); preview.alt = "Uploaded image preview"; preview.src = URL.createObjectURL(input.files![0]!); const remove = document.createElement("button"); remove.setAttribute("aria-label", "Remove image"); panel.append(preview, remove); }); });
  const upload = await page.evaluate(uploadVidsReferenceInPage, { base64: result.output.base64, mimeType: "image/png", byteSize: result.output.byteSize, width: 286, height: 512, sha256: result.output.sha256, timeoutMs: 3000 });
  expect(upload).toMatchObject({ ok: true, previewLoaded: true, previewWidth: 286, previewHeight: 512 });
});

test("Add image Upload source menu selects only its owned Upload action and assigned input", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="add" aria-label="Add image" aria-controls="source-menu">Add image</button></section></aside><div id="portal" role="menu" aria-labelledby="add" hidden><button role="menuitem">Drive</button><button role="menuitem">Photos</button><button role="menuitem">Upload</button></div>`);
  expect(await page.evaluate(inspectVidsAiComposerInPage)).toMatchObject({ state: "ready", fileInputCount: 0, addImageCount: 1 });
  await page.evaluate(() => {
    const counts = { add: 0, drive: 0, photos: 0, upload: 0, input: 0 };
    const panel = document.querySelector<HTMLElement>("[role=tabpanel]")!, add = document.querySelector<HTMLButtonElement>("#add")!, menu = document.querySelector<HTMLElement>("#portal")!;
    add.addEventListener("click", () => { counts.add += 1; menu.hidden = false; });
    const actions = [...menu.querySelectorAll("button")];
    actions[0]!.addEventListener("click", () => { counts.drive += 1; }); actions[1]!.addEventListener("click", () => { counts.photos += 1; });
    actions[2]!.addEventListener("click", () => { counts.upload += 1; const input = document.createElement("input"); input.type = "file"; input.accept = "image/png, image/jpeg"; input.hidden = true; input.addEventListener("change", () => { counts.input += 1; const image = document.createElement("img"); image.alt = "Uploaded image preview"; image.src = URL.createObjectURL(input.files![0]!); const remove = document.createElement("button"); remove.setAttribute("aria-label", "Remove image"); panel.append(image, remove); }); panel.append(input); input.click(); menu.remove(); });
    (window as unknown as { testCounts: typeof counts }).testCounts = counts;
  });
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 3000 });
  expect(result).toMatchObject({ ok: true, previewWidth: 1, previewHeight: 1 });
  const clickCounts = await page.evaluate(() => (window as unknown as { testCounts: { add: number; drive: number; photos: number; upload: number; input: number } }).testCounts);
  expect(clickCounts).toMatchObject({ add: 1, drive: 0, photos: 0, upload: 1, input: 1 });
});

test("Animate Add image role=group binds Upload to its own input among three sources", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"></section></aside>`);
  await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>("[role=tabpanel]")!;
    const add = document.createElement("button"); add.id = `add-${crypto.randomUUID()}`; add.setAttribute("aria-label", "Add image"); add.setAttribute("aria-haspopup", "dialog"); add.setAttribute("aria-expanded", "true"); add.textContent = "Add image"; panel.append(add);
    const group = document.createElement("div"); group.setAttribute("role", "group"); group.setAttribute("aria-labelledby", add.id); panel.append(group);
    const counts = { drive: 0, photos: 0, upload: 0, driveInput: 0, photosInput: 0, uploadInput: 0, inputEvents: 0, changeEvents: 0 };
    for (const label of ["Drive", "Photos", "Upload"] as const) {
      const option = document.createElement("div"); option.dataset.option = label;
      const button = document.createElement("button"); button.setAttribute("aria-label", label); button.textContent = label;
      const fileInput = document.createElement("input"); fileInput.type = "file"; fileInput.accept = "image/png, image/jpeg"; fileInput.hidden = true;
      fileInput.addEventListener("click", () => { counts[`${label.toLowerCase()}Input` as "driveInput" | "photosInput" | "uploadInput"] += 1; });
      if (label === "Upload") {
        fileInput.addEventListener("input", () => { counts.inputEvents += 1; });
        fileInput.addEventListener("change", () => { counts.changeEvents += 1; const image = document.createElement("img"); image.alt = "Uploaded image preview"; image.src = URL.createObjectURL(fileInput.files![0]!); const remove = document.createElement("button"); remove.setAttribute("aria-label", "Remove image"); panel.append(image, remove); });
      }
      button.addEventListener("click", () => { counts[label.toLowerCase() as "drive" | "photos" | "upload"] += 1; fileInput.click(); });
      option.append(button, fileInput); group.append(option);
    }
    (window as unknown as { testCounts: typeof counts }).testCounts = counts;
  });
  expect(await page.evaluate(inspectVidsAiComposerInPage)).toMatchObject({ state: "ready", fileInputCount: 3, addImageCount: 1 });
  for (const { width, height } of [{ width: 286, height: 512 }, { width: 512, height: 286 }]) {
    await page.locator("[role=tabpanel] img[alt='Uploaded image preview']").evaluateAll((images) => images.forEach((image) => image.remove()));
    await page.locator("[role=tabpanel] button[aria-label='Remove image']").evaluateAll((buttons) => buttons.forEach((button) => button.remove()));
    const dataUrl = await page.evaluate(({ width, height }) => { const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; return canvas.toDataURL("image/png"); }, { width, height });
    const payloadBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1), payloadBytes = Uint8Array.from(atob(payloadBase64), (value) => value.charCodeAt(0));
    const result = await page.evaluate(uploadVidsReferenceInPage, { base64: payloadBase64, mimeType: "image/png", byteSize: payloadBytes.length, width, height, sha256: await sha256Bytes(payloadBytes), timeoutMs: 3000 });
    expect(result).toMatchObject({ ok: true, previewWidth: width, previewHeight: height });
  }
  expect(await page.evaluate(() => (window as unknown as { testCounts: Record<string, number> }).testCounts)).toEqual({ drive: 0, photos: 0, upload: 2, driveInput: 0, photosInput: 0, uploadInput: 0, inputEvents: 2, changeEvents: 2 });
});

test("Upload activation binds its input click receiver before popup teardown and delivers exact bytes to that detached input", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="add-teardown" aria-label="Add image" aria-haspopup="dialog" aria-expanded="true">Add image</button><div role="group" aria-labelledby="add-teardown"><div><button aria-label="Drive">Drive</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Photos">Photos</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Upload">Upload</button><input id="upload-source-input" type="file" accept="image/png, image/jpeg" hidden></div></div></section></aside>`);
  let chooserCount = 0;
  page.on("filechooser", () => { chooserCount += 1; });
  await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>("[role=tabpanel]")!, group = document.querySelector<HTMLElement>("[role=group]")!, input = document.querySelector<HTMLInputElement>("#upload-source-input")!;
    const counters = { upload: 0, drive: 0, photos: 0, inputClicks: 0, chooserPrevented: 0, inputEvents: 0, changeEvents: 0, connectedAtChange: false };
    input.addEventListener("click", (event) => { counters.inputClicks += 1; if (event.defaultPrevented) counters.chooserPrevented += 1; });
    input.addEventListener("input", () => { counters.inputEvents += 1; });
    input.addEventListener("change", () => { counters.changeEvents += 1; counters.connectedAtChange = input.isConnected; const preview = document.createElement("img"); preview.alt = "Uploaded image preview"; preview.src = URL.createObjectURL(input.files![0]!); const remove = document.createElement("button"); remove.setAttribute("aria-label", "Remove image"); panel.append(preview, remove); (window as unknown as { deliveredFile: File }).deliveredFile = input.files![0]!; });
    group.querySelector<HTMLButtonElement>("[aria-label=Upload]")!.addEventListener("click", () => { counters.upload += 1; input.click(); group.remove(); });
    group.querySelector<HTMLButtonElement>("[aria-label=Drive]")!.addEventListener("click", () => { counters.drive += 1; });
    group.querySelector<HTMLButtonElement>("[aria-label=Photos]")!.addEventListener("click", () => { counters.photos += 1; });
    (window as unknown as { lifecycleCounters: typeof counters }).lifecycleCounters = counters;
  });
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
  expect(result).toMatchObject({ ok: true, submitted: true, previewWidth: 1, previewHeight: 1 });
  expect(await page.evaluate(() => (window as unknown as { lifecycleCounters: Record<string, number> }).lifecycleCounters)).toEqual({ upload: 1, drive: 0, photos: 0, inputClicks: 0, chooserPrevented: 0, inputEvents: 1, changeEvents: 1, connectedAtChange: false });
  expect(await page.locator("[role=group]").count()).toBe(0);
  expect(await page.locator("input[type=file]").count()).toBe(0);
  expect(await page.evaluate(async () => { const file = (window as unknown as { deliveredFile: File }).deliveredFile; const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())); return { size: file.size, type: file.type, hash: [...digest].map((value) => value.toString(16).padStart(2, "0")).join("") }; })).toEqual({ size: bytes.length, type: "image/png", hash: sha256 });
  await page.waitForTimeout(50);
  expect(chooserCount).toBe(0);
});

test("Upload creates a different detached input and its own provider change handler receives the exact prepared file", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="add-detached" aria-label="Add image" aria-haspopup="dialog" aria-expanded="true">Add image</button><div role="group" aria-labelledby="add-detached"><div><button aria-label="Drive">Drive</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Photos">Photos</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Upload">Upload</button><input id="old-upload-input" type="file" accept="image/png, image/jpeg" hidden></div></div></section></aside>`);
  await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>("[role=tabpanel]")!, group = document.querySelector<HTMLElement>("[role=group]")!;
    const oldInput = document.querySelector<HTMLInputElement>("#old-upload-input")!;
    const counts = { upload: 0, input: 0, change: 0, exactFile: false };
    group.querySelector<HTMLButtonElement>("[aria-label=Upload]")!.addEventListener("click", () => {
      counts.upload += 1;
      const receiver = document.createElement("input"); receiver.type = "file"; receiver.accept = "image/png, image/jpeg";
      receiver.addEventListener("input", () => { counts.input += 1; });
      receiver.addEventListener("change", () => {
        counts.change += 1; counts.exactFile = receiver.files?.length === 1 && receiver.files[0] instanceof File;
        const preview = document.createElement("img"); preview.alt = "Uploaded image preview"; preview.src = URL.createObjectURL(receiver.files![0]!);
        const remove = document.createElement("button"); remove.setAttribute("aria-label", "Remove image"); panel.append(preview, remove);
        (window as unknown as { actualReceiver: HTMLInputElement }).actualReceiver = receiver;
      });
      receiver.click();
      group.remove();
      (window as unknown as { oldInput: HTMLInputElement }).oldInput = oldInput;
      (window as unknown as { detachedCounts: typeof counts }).detachedCounts = counts;
    });
  });
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
  expect(result).toMatchObject({ ok: true, submitted: true, previewWidth: 1, previewHeight: 1 });
  const proof = await page.evaluate(async () => {
    const state = window as unknown as { actualReceiver: HTMLInputElement; oldInput: HTMLInputElement; detachedCounts: Record<string, unknown> };
    const receiver = state.actualReceiver, file = receiver.files?.[0];
    const digest = file ? [...new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))].map((value) => value.toString(16).padStart(2, "0")).join("") : "";
    return { counts: state.detachedCounts, sameAsOld: receiver === state.oldInput, connected: receiver.isConnected, files: receiver.files?.length, size: file?.size, type: file?.type, hash: digest };
  });
  expect(proof).toEqual({ counts: { upload: 1, input: 1, change: 1, exactFile: true }, sameAsOld: false, connected: false, files: 1, size: bytes.length, type: "image/png", hash: sha256 });
  expect(await page.locator("[role=group]").count()).toBe(0);
  expect(await page.locator("input[type=file]").count()).toBe(0);
});

test("Upload activation restores HTMLElement.click when the activation call throws", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="add-throw" aria-label="Add image" aria-haspopup="dialog" aria-expanded="true">Add image</button><div role="group" aria-labelledby="add-throw"><div><button aria-label="Drive">Drive</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Photos">Photos</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Upload">Upload</button><input type="file" accept="image/png, image/jpeg" hidden></div></div></section></aside>`);
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>("[aria-label=Upload] + input")!;
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "click")!.value;
    input.addEventListener("change", () => { (window as unknown as { changeCount: number }).changeCount = 1; });
    Object.defineProperty(document.querySelector<HTMLButtonElement>("[aria-label=Upload]"), "click", { configurable: true, value: () => { throw new Error("fixture activation failed"); } });
    (window as unknown as { originalClick: unknown; sourceInput: HTMLInputElement }).originalClick = before;
    (window as unknown as { sourceInput: HTMLInputElement }).sourceInput = input;
  });
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
  expect(result).toMatchObject({ ok: false, reason: "upload_source_action_failed" });
  expect(await page.evaluate(() => {
    const state = window as unknown as { originalClick: unknown; sourceInput: HTMLInputElement; changeCount?: number };
    return { restored: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "click")?.value === state.originalClick, files: state.sourceInput.files?.length, changes: state.changeCount ?? 0 };
  })).toEqual({ restored: true, files: 0, changes: 0 });
});

test("ambiguous unrelated and Upload input receivers fail without assigning or dispatching either file", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="add-cancel" aria-label="Add image" aria-haspopup="dialog" aria-expanded="true">Add image</button><div role="group" aria-labelledby="add-cancel"><div><button aria-label="Drive">Drive</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Photos">Photos</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Upload">Upload</button><input id="cancelled-input" type="file" accept="image/png, image/jpeg" hidden></div></div></section></aside>`);
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>("#cancelled-input")!, group = document.querySelector<HTMLElement>("[role=group]")!;
    const unrelated = document.createElement("input"); unrelated.type = "file"; unrelated.accept = "image/png, image/jpeg";
    const counters = { upload: 0, unrelatedChange: 0, inputEvents: 0, changeEvents: 0 };
    unrelated.addEventListener("change", () => { counters.unrelatedChange += 1; });
    input.addEventListener("input", () => { counters.inputEvents += 1; }); input.addEventListener("change", () => { counters.changeEvents += 1; });
    group.querySelector<HTMLButtonElement>("[aria-label=Upload]")!.addEventListener("click", () => { counters.upload += 1; unrelated.click(); input.click(); group.remove(); });
    (window as unknown as { lifecycleCounters: typeof counters; cancelledInput: HTMLInputElement; unrelatedInput: HTMLInputElement }).lifecycleCounters = counters;
    (window as unknown as { cancelledInput: HTMLInputElement }).cancelledInput = input;
    (window as unknown as { unrelatedInput: HTMLInputElement }).unrelatedInput = unrelated;
  });
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
  expect(result).toMatchObject({ ok: false, reason: "upload_file_activation_ambiguous" });
  expect(result.submitted).toBeUndefined();
  expect(await page.evaluate(() => (window as unknown as { lifecycleCounters: Record<string, number> }).lifecycleCounters)).toEqual({ upload: 1, unrelatedChange: 0, inputEvents: 0, changeEvents: 0 });
  expect(await page.evaluate(() => {
    const state = window as unknown as { cancelledInput: HTMLInputElement; unrelatedInput: HTMLInputElement };
    return [state.cancelledInput.files?.length ?? 0, state.unrelatedInput.files?.length ?? 0];
  })).toEqual([0, 0]);
});

test("repeated Upload input activation fails before delivering a file", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="add-duplicate-click" aria-label="Add image" aria-haspopup="dialog" aria-expanded="true">Add image</button><div role="group" aria-labelledby="add-duplicate-click"><div><button aria-label="Drive">Drive</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Photos">Photos</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Upload">Upload</button><input type="file" accept="image/png, image/jpeg" hidden></div></div></section></aside>`);
  await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>("[role=tabpanel]")!, group = document.querySelector<HTMLElement>("[role=group]")!, option = group.querySelector<HTMLButtonElement>("[aria-label=Upload]")!.parentElement!, input = option.querySelector<HTMLInputElement>("input")!;
    const counts = { upload: 0, clicks: 0, inputEvents: 0, changeEvents: 0 };
    input.addEventListener("click", () => { counts.clicks += 1; }); input.addEventListener("input", () => { counts.inputEvents += 1; });
    input.addEventListener("change", () => { counts.changeEvents += 1; const image = document.createElement("img"); image.alt = "Uploaded image preview"; image.src = URL.createObjectURL(input.files![0]!); const remove = document.createElement("button"); remove.setAttribute("aria-label", "Remove image"); panel.append(image, remove); });
    option.querySelector<HTMLButtonElement>("[aria-label=Upload]")!.addEventListener("click", () => { counts.upload += 1; input.click(); input.click(); group.remove(); });
    (window as unknown as { duplicateActivationCounts: typeof counts }).duplicateActivationCounts = counts;
  });
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
  expect(result).toMatchObject({ ok: false, reason: "upload_file_activation_ambiguous" });
  expect(await page.evaluate(() => (window as unknown as { duplicateActivationCounts: Record<string, number> }).duplicateActivationCounts)).toEqual({ upload: 1, clicks: 0, inputEvents: 0, changeEvents: 0 });
});

test("Upload action with no file-input activation fails without delivering bytes", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="add-no-activation" aria-label="Add image" aria-haspopup="dialog" aria-expanded="true">Add image</button><div role="group" aria-labelledby="add-no-activation"><div><button aria-label="Drive">Drive</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Photos">Photos</button><input type="file" accept="image/png, image/jpeg" hidden></div><div><button aria-label="Upload">Upload</button><input type="file" accept="image/png, image/jpeg" hidden></div></div></section></aside>`);
  const counts = await page.evaluate(() => { const group = document.querySelector<HTMLElement>("[role=group]")!; const state = { upload: 0 }; group.querySelector<HTMLButtonElement>("[aria-label=Upload]")!.addEventListener("click", () => { state.upload += 1; group.remove(); }); (window as unknown as { noActivationCounts: typeof state }).noActivationCounts = state; return state; });
  expect(counts.upload).toBe(0);
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
  expect(result).toMatchObject({ ok: false, reason: "upload_file_input_activation_unavailable" });
  expect(await page.evaluate(() => (window as unknown as { noActivationCounts: { upload: number } }).noActivationCounts.upload)).toBe(1);
  expect(await page.locator("input[type=file]").evaluateAll((inputs) => inputs.reduce((sum, input) => sum + ((input as HTMLInputElement).files?.length ?? 0), 0))).toBe(0);
});

test("missing or replaced Add image control has a distinct bounded diagnostic", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate" style="min-height:40px">Composer</section></aside>`);
  expect(await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 })).toMatchObject({ ok: false, reason: "add_image_button_unavailable" });
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate" style="min-height:40px"><button id="add-removed" aria-label="Add image">Add image</button></section></aside>`);
  await page.evaluate(() => document.querySelector("#add-removed")!.addEventListener("click", (event) => (event.currentTarget as Element).remove()));
  expect(await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 })).toMatchObject({ ok: false, reason: "add_image_button_replaced_or_missing" });
});

test("actual role=group structure rejects missing or ambiguous Upload actions without selecting other sources", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  for (const uploadCount of [0, 2]) {
    await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="dynamic-add-${uploadCount}" aria-label="Add image" aria-haspopup="dialog" aria-expanded="true">Add image</button><div role="group" aria-labelledby="dynamic-add-${uploadCount}">${["Drive", "Photos", ...Array(uploadCount).fill("Upload")].map((label) => `<div><button aria-label="${label}">${label}</button><input type="file" accept="image/png, image/jpeg" hidden></div>`).join("")}</div></section></aside>`);
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[role=group] button")].forEach((button) => button.addEventListener("click", () => { button.dataset.clicked = "true"; })));
    const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
    expect(result).toMatchObject({ ok: false, reason: uploadCount ? "upload_source_action_ambiguous" : "upload_source_action_missing" });
    expect(await page.locator("[role=group] button[data-clicked=true]").count()).toBe(0);
  }
});

test("pre-open Upload menu is reused; missing or ambiguous Upload fails without choosing Drive or Photos", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  for (const actions of [[], ["Upload", "Upload"]]) {
    await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="add" aria-label="Add image" aria-controls="menu">Add image</button></section></aside><div role="menu" aria-labelledby="add">${actions.map((action) => `<button role="menuitem">${action}</button>`).join("")}<button role="menuitem">Drive</button><button role="menuitem">Photos</button></div>`);
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].forEach((element) => element.addEventListener("click", () => { element.dataset.clicked = "true"; })));
    const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
    expect(result).toMatchObject({ ok: false, reason: actions.length ? "upload_source_action_ambiguous" : "upload_source_action_missing" });
    expect(await page.evaluate(() => [...document.querySelectorAll("[role=menuitem]")].filter((element) => (element as HTMLElement).dataset.clicked === "true").length)).toBe(0);
  }
});

test("waits for a delayed owned Upload group after Add image rerenders with a new id", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button id="add-before" aria-label="Add image" aria-haspopup="dialog">Add image</button></section></aside>`);
  await page.evaluate(() => {
    const add = document.querySelector<HTMLButtonElement>("#add-before")!, panel = document.querySelector<HTMLElement>("[role=tabpanel]")!;
    add.addEventListener("click", () => {
      const replacement = add.cloneNode(true) as HTMLButtonElement; replacement.id = `add-after-${crypto.randomUUID()}`; replacement.setAttribute("aria-expanded", "true"); add.replaceWith(replacement);
      setTimeout(() => {
        const menu = document.createElement("div"); menu.setAttribute("role", "group"); menu.setAttribute("aria-labelledby", replacement.id);
        const option = document.createElement("div"), upload = document.createElement("button"), fileInput = document.createElement("input");
        upload.setAttribute("aria-label", "Upload"); upload.textContent = "Upload"; fileInput.type = "file"; fileInput.accept = "image/png, image/jpeg"; fileInput.hidden = true;
        fileInput.addEventListener("click", () => fileInput.dataset.clicked = "true"); fileInput.addEventListener("change", () => { fileInput.dataset.delivered = "true"; const preview = document.createElement("img"); preview.alt = "Uploaded image preview"; preview.src = URL.createObjectURL(fileInput.files![0]!); const remove = document.createElement("button"); remove.setAttribute("aria-label", "Remove image"); panel.append(preview, remove); });
        upload.addEventListener("click", () => fileInput.click()); option.append(upload, fileInput); menu.append(option); panel.append(menu);
      }, 120);
    });
  });
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 3000 });
  expect(result).toMatchObject({ ok: true, previewWidth: 1, previewHeight: 1 });
  expect(await page.locator("input[type=file]").getAttribute("data-delivered")).toBe("true");
});

test("production Vids file-input upload binds exact bytes and leaves prompt, settings, Generate and timeline untouched", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`
    <input id="unrelated-file" type="file">
    <div role="textbox" aria-label="Document content" contenteditable="true">Canvas content stays.</div>
    <button id="generate" aria-label="Generate">Generate</button>
    <button id="upscale">Upscale</button>
    <button id="timeline">Insert in timeline</button>
    <aside role="complementary" aria-label="AI video clip">
      <button role="tab" aria-label="Animate" aria-selected="true">Animate</button>
      <section role="tabpanel" aria-label="Animate">
        <button aria-label="Add image">Add image</button>
        <input id="vids-file" type="file" accept="image/png, image/jpeg" style="display:none">
        <div role="textbox" contenteditable="true" aria-label="Add your image, then describe what should happen in your video.">Keep this exact prompt.</div>
      </section>
    </aside>
  `);
  await page.evaluate(() => {
    const panel = document.querySelector("[role=tabpanel]")!;
    const input = panel.querySelector<HTMLInputElement>("input[type=file]")!;
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      await new Promise((resolve) => setTimeout(resolve, 150));
      const image = document.createElement("img");
      image.alt = "Uploaded image preview";
      image.style.width = "100px";
      image.style.height = "100px";
      image.src = URL.createObjectURL(file);
      const remove = document.createElement("button");
      remove.setAttribute("aria-label", "Remove image");
      remove.textContent = "Remove image";
      panel.append(image, remove);
    });
    for (const id of ["generate", "upscale", "timeline"]) document.getElementById(id)!.addEventListener("click", () => { (window as unknown as Record<string, number>)[`${id}Clicks`] = ((window as unknown as Record<string, number>)[`${id}Clicks`] ?? 0) + 1; });
  });
  const before = await page.evaluate(() => ({ prompt: document.querySelector("[aria-label='Add your image, then describe what should happen in your video.']")?.textContent, settings: [...document.querySelectorAll("[role=tab]")].map((tab) => tab.getAttribute("aria-selected")), canvas: document.querySelector("[aria-label='Document content']")?.textContent }));
  expect(await page.evaluate(inspectVidsAiComposerInPage)).toMatchObject({ state: "ready", fileInputCount: 1, previewCount: 0 });
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 3000 });
  expect(result).toMatchObject({ ok: true, submitted: true, previewLoaded: true, previewWidth: 1, previewHeight: 1, removalControlPresent: true });
  const after = await page.evaluate(async () => {
    const file = document.querySelector<HTMLInputElement>("[role=tabpanel] input[type=file]")?.files?.[0];
    return {
      fileName: file?.name,
      mimeType: file?.type,
      fileBytes: file ? [...new Uint8Array(await file.arrayBuffer())] : [],
      prompt: document.querySelector("[aria-label='Add your image, then describe what should happen in your video.']")?.textContent,
      settings: [...document.querySelectorAll("[role=tab]")].map((tab) => tab.getAttribute("aria-selected")),
      canvas: document.querySelector("[aria-label='Document content']")?.textContent,
      otherFileCount: document.querySelectorAll("#unrelated-file").length,
      generationClicks: (window as unknown as Record<string, number>).generateClicks ?? 0,
      upscaleClicks: (window as unknown as Record<string, number>).upscaleClicks ?? 0,
      timelineClicks: (window as unknown as Record<string, number>).timelineClicks ?? 0,
    };
  });
  expect(after.fileBytes).toEqual([...bytes]);
  expect(after.mimeType).toBe("image/png");
  expect(after.prompt).toBe(before.prompt);
  expect(after.settings).toEqual(before.settings);
  expect(after.canvas).toBe(before.canvas);
  expect(after.otherFileCount).toBe(1);
  expect(after.generationClicks).toBe(0);
  expect(after.upscaleClicks).toBe(0);
  expect(after.timelineClicks).toBe(0);
  expect(await page.locator("[role=tabpanel] img[alt='Uploaded image preview']").count()).toBe(1);
  expect(await page.locator("[role=tabpanel] button[aria-label='Remove image']").count()).toBe(1);
  expect(await page.evaluate(async () => {
    const file = document.querySelector<HTMLInputElement>("[role=tabpanel] input[type=file]")?.files?.[0];
    return file ? [...new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))].map((value) => value.toString(16).padStart(2, "0")).join("") : "";
  })).toBe(sha256);
});

test("an existing unbound preview is left untouched", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button aria-label="Add image">Add image</button><input type="file" accept="image/png, image/jpeg"><img alt="Uploaded image preview" width="10" height="10" src="data:image/png;base64,${pngBase64}"><button aria-label="Remove image">Remove image</button></section></aside>`);
  const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
  expect(result).toMatchObject({ ok: false, reason: "existing_preview_unbound" });
  expect(await page.locator("[role=tabpanel] img[alt='Uploaded image preview']").count()).toBe(1);
  expect(await page.locator("[role=tabpanel] button[aria-label='Remove image']").count()).toBe(1);
  expect(await page.locator("[role=tabpanel] input[type=file]").evaluate((input: HTMLInputElement) => input.files?.length)).toBe(0);
});

test("production upload waits for failures and rejects ambiguous preview state", async ({ page }) => {
  for (const mode of ["error", "ambiguous"] as const) {
    await page.goto("http://127.0.0.1:5173/");
    await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button aria-label="Add image">Add image</button><input type="file" accept="image/png, image/jpeg"></section></aside>`);
    await page.evaluate(({ currentMode, encodedPng }) => {
      const panel = document.querySelector("[role=tabpanel]")!;
      const input = panel.querySelector<HTMLInputElement>("input[type=file]")!;
      input.addEventListener("change", () => setTimeout(() => {
        if (currentMode === "error") {
          const alert = document.createElement("div");
          alert.setAttribute("role", "alert");
          alert.textContent = "Upload failed";
          panel.append(alert);
          return;
        }
        for (let index = 0; index < 2; index++) {
          const image = document.createElement("img");
          image.alt = "Uploaded image preview";
          image.style.width = "10px";
          image.style.height = "10px";
          image.src = `data:image/png;base64,${encodedPng}`;
          panel.append(image);
        }
      }, 25));
    }, { currentMode: mode, encodedPng: pngBase64 });
    const result = await page.evaluate(uploadVidsReferenceInPage, { base64: pngBase64, mimeType: "image/png", byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 });
    expect(result).toMatchObject({ ok: false, submitted: true, reason: mode === "error" ? "upload_error" : "preview_ambiguous" });
  }
});

test("production upload rejects unsupported MIME, wrong dimensions and oversized media before file selection", async ({ page }) => {
  await page.goto("http://127.0.0.1:5173/");
  await page.setContent(`<aside role="complementary" aria-label="AI video clip"><button role="tab" aria-label="Animate" aria-selected="true">Animate</button><section role="tabpanel" aria-label="Animate"><button aria-label="Add image">Add image</button><input type="file" accept="image/png, image/jpeg"></section></aside>`);
  const base = { base64: pngBase64, mimeType: "image/png" as const, byteSize: bytes.length, width: 1, height: 1, sha256, timeoutMs: 1000 };
  const wrongMime = await page.evaluate(uploadVidsReferenceInPage, { ...base, mimeType: "image/jpeg" as const });
  expect(wrongMime).toMatchObject({ ok: false, reason: "reference_format_invalid" });
  const wrongDimensions = await page.evaluate(uploadVidsReferenceInPage, { ...base, width: 2 });
  expect(wrongDimensions).toMatchObject({ ok: false, reason: "reference_dimensions_mismatch" });
  const oversized = await page.evaluate(uploadVidsReferenceInPage, { ...base, byteSize: 12 * 1024 * 1024 + 1 });
  expect(oversized).toMatchObject({ ok: false, reason: "reference_payload_invalid" });
  expect(await page.locator("[role=tabpanel] input[type=file]").evaluate((input: HTMLInputElement) => input.files?.length)).toBe(0);
  expect(await page.locator("[role=tabpanel] img").count()).toBe(0);
});
