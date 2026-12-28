const EOCD_SIGNATURE = 0x06054b50;
/** EOCD is 22 bytes plus a comment of at most 65,535. */
const MAX_EOCD_SEARCH = 22 + 0xffff;

export function findEndOfCentralDirectory(view: DataView, length: number): number {
  const earliest = Math.max(0, length - MAX_EOCD_SEARCH);
  for (let offset = length - 22; offset >= earliest; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}
