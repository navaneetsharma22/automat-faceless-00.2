import { prepareVidsReferenceRepresentation } from "../../../src/platforms/vids/referenceRepresentation";

self.onmessage = async (event: MessageEvent<{ bytes: ArrayBuffer; mimeType: "image/webp"; width: number; height: number; sha256: string }>) => {
  const { bytes: sourceBytes, ...metadata } = event.data;
  const result = await prepareVidsReferenceRepresentation({ bytes: new Uint8Array(sourceBytes), byteSize: sourceBytes.byteLength, ...metadata });
  if (!result.ok) { self.postMessage({ ok: false, reason: result.reason }); return; }
  const { bytes, ...representationMetadata } = result.representation;
  self.postMessage({ ok: true, metadata: representationMetadata, bytes: bytes.buffer }, [bytes.buffer]);
};
