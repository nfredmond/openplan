const EOCD_SIGNATURE = 0x06054b50;
/**
 * EOCD is 22 bytes plus a comment of at most 65,535. That much of the end of a
 * file is enough to tell a ZIP from another file without reading all of it.
 */
export const ZIP_DIRECTORY_TAIL_BYTES = 22 + 0xffff;

export function findEndOfCentralDirectory(view: DataView, length: number): number {
  const earliest = Math.max(0, length - ZIP_DIRECTORY_TAIL_BYTES);
  for (let offset = length - 22; offset >= earliest; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

/** Whether these bytes, a whole file or its tail, hold a ZIP directory marker. */
export function hasZipDirectory(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return findEndOfCentralDirectory(view, bytes.byteLength) >= 0;
}
