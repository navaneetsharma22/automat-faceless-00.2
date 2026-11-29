import { MAX_REFERENCE_CAPTURE_BYTES, MAX_REFERENCE_CAPTURE_PIXELS, sha256Bytes } from "../../domain/media/references";

export type VidsReferenceMimeType = "image/png" | "image/jpeg" | "image/webp" | "image/avif" | "image/gif";
export type VidsUploadRepresentation = {
  kind: "original" | "converted";
  sourceMimeType: VidsReferenceMimeType;
  sourceSha256: string;
  sourceByteSize: number;
  mimeType: "image/png" | "image/jpeg";
  sha256: string;
  byteSize: number;
  width: number;
  height: number;
  bytes: Uint8Array;
};

export type VidsReferencePreparationError =
  | "reference_format_or_limits_unsupported"
  | "reference_bytes_integrity_failed"
  | "reference_mime_signature_mismatch"
  | "reference_decode_failed"
  | "reference_dimensions_mismatch"
  | "vids_image_conversion_unavailable"
  | "vids_image_conversion_failed"
  | "vids_upload_representation_too_large";

function signatureMatches(bytes: Uint8Array, mimeType: VidsReferenceMimeType): boolean {
  if (mimeType === "image/png") return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/webp") return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
  if (mimeType === "image/gif") return bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(String.fromCharCode(...bytes.subarray(0, 6)));
  return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp" && /^(?:avif|avis)$/.test(String.fromCharCode(...bytes.subarray(8, 12)));
}

/**
 * Prepares a verified Vids file. PNG/JPEG retain exact saved bytes. Other
 * captured formats are decoded using their embedded orientation and re-encoded
 * as PNG, preserving the decoded pixel dimensions and aspect ratio. This is
 * Vids-specific; the saved assignment and Flow byte path are never changed.
 */
export async function prepareVidsReferenceRepresentation(input: {
  bytes: Uint8Array;
  mimeType: VidsReferenceMimeType;
  byteSize: number;
  width: number;
  height: number;
  sha256: string;
}): Promise<{ ok: true; representation: VidsUploadRepresentation } | { ok: false; reason: VidsReferencePreparationError }> {
  if (input.byteSize < 1 || input.byteSize > MAX_REFERENCE_CAPTURE_BYTES || input.width < 1 || input.height < 1 || input.width * input.height > MAX_REFERENCE_CAPTURE_PIXELS || input.bytes.byteLength !== input.byteSize)
    return { ok: false, reason: "reference_format_or_limits_unsupported" };
  if (await sha256Bytes(input.bytes) !== input.sha256) return { ok: false, reason: "reference_bytes_integrity_failed" };
  if (!signatureMatches(input.bytes, input.mimeType)) return { ok: false, reason: "reference_mime_signature_mismatch" };

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([input.bytes.slice().buffer as ArrayBuffer], { type: input.mimeType }), { imageOrientation: "from-image" });
  } catch {
    return { ok: false, reason: "reference_decode_failed" };
  }
  const dimensionsMatch = bitmap.width === input.width && bitmap.height === input.height && bitmap.width * bitmap.height <= MAX_REFERENCE_CAPTURE_PIXELS;
  if (!dimensionsMatch) {
    bitmap.close();
    return { ok: false, reason: "reference_dimensions_mismatch" };
  }
  const width = bitmap.width;
  const height = bitmap.height;

  if (input.mimeType === "image/png" || input.mimeType === "image/jpeg") {
    bitmap.close();
    return { ok: true, representation: { kind: "original", sourceMimeType: input.mimeType, sourceSha256: input.sha256, sourceByteSize: input.byteSize,
      mimeType: input.mimeType, sha256: input.sha256, byteSize: input.byteSize, width, height, bytes: input.bytes.slice() } };
  }

  try {
    if (typeof OffscreenCanvas === "undefined") return { ok: false, reason: "vids_image_conversion_unavailable" };
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) return { ok: false, reason: "vids_image_conversion_unavailable" };
    context.drawImage(bitmap, 0, 0);
    // Animate accepts PNG/JPEG. WebP specifically remains PNG so its verified
    // upload representation has an unambiguous format and preserves pixels.
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const mimeType = "image/png" as const;
    if (blob.size < 1 || blob.size > MAX_REFERENCE_CAPTURE_BYTES || blob.type !== mimeType)
      return { ok: false, reason: "vids_upload_representation_too_large" };
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const sha256 = await sha256Bytes(bytes);
    if (bytes.byteLength !== blob.size || !signatureMatches(bytes, mimeType) || sha256 === input.sha256) return { ok: false, reason: "vids_image_conversion_failed" };
    let encodedBitmap: ImageBitmap;
    try { encodedBitmap = await createImageBitmap(new Blob([bytes.slice().buffer as ArrayBuffer], { type: mimeType }), { imageOrientation: "from-image" }); }
    catch { return { ok: false, reason: "vids_image_conversion_failed" }; }
    const outputMatches = encodedBitmap.width === width && encodedBitmap.height === height && encodedBitmap.width * encodedBitmap.height <= MAX_REFERENCE_CAPTURE_PIXELS;
    encodedBitmap.close();
    if (!outputMatches) return { ok: false, reason: "vids_image_conversion_failed" };
    return { ok: true, representation: { kind: "converted", sourceMimeType: input.mimeType, sourceSha256: input.sha256, sourceByteSize: input.byteSize,
      mimeType, sha256, byteSize: bytes.byteLength, width, height, bytes } };
  } catch {
    return { ok: false, reason: "vids_image_conversion_failed" };
  } finally {
    bitmap.close();
  }
}
