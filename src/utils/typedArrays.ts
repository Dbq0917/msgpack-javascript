function isArrayBufferLike(buffer: unknown): buffer is ArrayBufferLike {
  return (
    buffer instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && buffer instanceof SharedArrayBuffer)
  );
}

export function ensureUint8Array(
  buffer: ArrayLike<number> | Uint8Array<ArrayBufferLike> | ArrayBufferView | ArrayBufferLike,
): Uint8Array<ArrayBufferLike> {
  if (buffer instanceof Uint8Array) {
    return buffer;
  } else if (ArrayBuffer.isView(buffer)) {
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  } else if (isArrayBufferLike(buffer)) {
    return new Uint8Array(buffer);
  } else {
    // ArrayLike<number>
    return Uint8Array.from(buffer);
  }
}

/**
 * Returns a copy when a small typed-array view keeps a much larger backing
 * buffer alive. Large views are returned unchanged to preserve zero-copy
 * decoding for genuinely large binaries.
 */
export function detachOversizedBackingBuffer(bytes: Uint8Array<ArrayBufferLike>): Uint8Array<ArrayBufferLike> {
  if (bytes.byteLength === 0 || bytes.buffer.byteLength <= bytes.byteLength * 4) {
    return bytes;
  }
  return bytes.slice();
}
