export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export async function readUploadBytes(request: Request, limit = MAX_UPLOAD_BYTES) {
  if (!request.body || Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function imageUploadType(bytes: Uint8Array) {
  const matches = (offset: number, signature: number[]) =>
    signature.every((value, index) => bytes[offset + index] === value);

  if (bytes.length >= 45 && matches(0, [137, 80, 78, 71, 13, 10, 26, 10]) &&
    matches(8, [0, 0, 0, 13, 73, 72, 68, 82]) &&
    matches(bytes.length - 12, [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130])) {
    return { mime: "image/png", ext: "png" } as const;
  }
  if (bytes.length >= 16 && matches(0, [255, 216, 255]) && matches(bytes.length - 2, [255, 217])) {
    return { mime: "image/jpeg", ext: "jpg" } as const;
  }
  if (bytes.length >= 20 && matches(0, [82, 73, 70, 70]) && matches(8, [87, 69, 66, 80, 86, 80, 56]) &&
    [32, 76, 88].includes(bytes[15]) &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) === bytes.length - 8) {
    return { mime: "image/webp", ext: "webp" } as const;
  }
  return null;
}

export function matchesUploadType(request: Request, detectedMime: string) {
  const declared = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  return !declared || declared === "application/octet-stream" || declared === detectedMime;
}
