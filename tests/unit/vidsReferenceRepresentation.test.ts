import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256Bytes } from "../../src/domain/media/references";
import { prepareVidsReferenceRepresentation, type VidsReferenceMimeType } from "../../src/platforms/vids/referenceRepresentation";

const pngBytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOo1nX+DwAD/QHrf7yFWAAAAABJRU5ErkJggg=="), (value) => value.charCodeAt(0));
const jpegBytes = Uint8Array.from(atob("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAH/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAEFAqf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/AX//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/AX//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAY/Al//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/IT//2gAMAwEAAgADAAAAE//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8BP//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8BP//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEABj8CP//Z"), (value) => value.charCodeAt(0));
const webpBytes = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x04, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const conversionPng = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

function installDecode(width: number, height: number) {
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width, height, close: vi.fn() })));
}
function installCanvas() {
  class CanvasMock {
    width: number; height: number;
    constructor(width: number, height: number) { this.width = width; this.height = height; }
    getContext() { return { drawImage: vi.fn() }; }
    async convertToBlob(options: { type: string }) { return new Blob([conversionPng], { type: options.type }); }
  }
  vi.stubGlobal("OffscreenCanvas", CanvasMock);
}
async function prepare(bytes: Uint8Array, mimeType: VidsReferenceMimeType, width: number, height: number) {
  return prepareVidsReferenceRepresentation({ bytes, mimeType, byteSize: bytes.length, width, height, sha256: await sha256Bytes(bytes) });
}

afterEach(() => vi.unstubAllGlobals());

describe("Vids upload image preparation", () => {
  it.each([
    ["portrait PNG 1080x1920", pngBytes, "image/png", 1080, 1920],
    ["portrait JPEG 1080x1920", jpegBytes, "image/jpeg", 1080, 1920],
    ["landscape PNG 1920x1080", pngBytes, "image/png", 1920, 1080],
    ["landscape JPEG 1920x1080", jpegBytes, "image/jpeg", 1920, 1080],
  ] as const)("keeps decoded dimensions and exact supported bytes for %s", async (_name, bytes, mimeType, width, height) => {
    installDecode(width, height);
    const result = await prepare(bytes, mimeType, width, height);
    expect(result).toMatchObject({ ok: true, representation: { kind: "original", mimeType, byteSize: bytes.length, width, height, bytes } });
  });

  it.each([[1080, 1920], [1920, 1080]] as const)("converts WebP to a separately hashed PNG without changing %sx%s orientation", async (width, height) => {
    installDecode(width, height);
    installCanvas();
    const result = await prepare(webpBytes, "image/webp", width, height);
    expect(result).toMatchObject({ ok: true, representation: { kind: "converted", sourceMimeType: "image/webp", sourceByteSize: webpBytes.length, mimeType: "image/png", width, height, byteSize: conversionPng.length } });
    if (result.ok) {
      expect(result.representation.sha256).toBe(await sha256Bytes(conversionPng));
      expect(result.representation.sha256).not.toBe(result.representation.sourceSha256);
      expect(result.representation.sourceSha256).toBe(await sha256Bytes(webpBytes));
    }
  });

  it("rejects corrupt bytes and MIME/signature mismatches before conversion", async () => {
    installDecode(1, 1);
    installCanvas();
    expect(await prepare(Uint8Array.from([1, 2, 3]), "image/webp", 1, 1)).toMatchObject({ ok: false, reason: "reference_mime_signature_mismatch" });
    expect(await prepare(pngBytes, "image/jpeg", 1, 1)).toMatchObject({ ok: false, reason: "reference_mime_signature_mismatch" });
  });

  it("rejects decoded metadata mismatch, oversized bytes and excessive pixels before upload", async () => {
    installDecode(1920, 1080);
    expect(await prepare(pngBytes, "image/png", 1080, 1920)).toMatchObject({ ok: false, reason: "reference_dimensions_mismatch" });
    const digest = await sha256Bytes(pngBytes);
    expect(await prepareVidsReferenceRepresentation({ bytes: pngBytes, mimeType: "image/png", byteSize: 12 * 1024 * 1024 + 1, width: 1, height: 1, sha256: digest })).toMatchObject({ ok: false, reason: "reference_format_or_limits_unsupported" });
    expect(await prepare(pngBytes, "image/png", 10_000, 5_000)).toMatchObject({ ok: false, reason: "reference_format_or_limits_unsupported" });
  });

  it("rejects corrupt bytes even when MIME and dimensions claim a valid PNG", async () => {
    installDecode(1, 1);
    const wrongDigest = await sha256Bytes(pngBytes);
    expect(await prepareVidsReferenceRepresentation({ bytes: Uint8Array.from([1, 2, 3]), mimeType: "image/png", byteSize: 3, width: 1, height: 1, sha256: wrongDigest })).toMatchObject({ ok: false, reason: "reference_bytes_integrity_failed" });
    expect(wrongDigest).toHaveLength(64);
  });
});
