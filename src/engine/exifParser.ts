import type { ExifData } from '../types/lightbox';

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  const max = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < max; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    if (code >= 32 && code <= 126) {
      out += String.fromCharCode(code);
    }
  }
  return out.trim();
}

function parseExifDate(raw: string): number | undefined {
  // Format: "YYYY:MM:DD HH:MM:SS"
  const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const min = Number(m[5]);
  const sec = Number(m[6]);
  const ts = new Date(year, month, day, hour, min, sec).getTime();
  return Number.isFinite(ts) ? ts : undefined;
}

function readRational(view: DataView, offset: number, littleEndian: boolean): number | undefined {
  if (offset + 8 > view.byteLength) return undefined;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  if (den === 0) return undefined;
  return num / den;
}

function formatShutter(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  if (sec >= 1) {
    return `${Number(sec.toFixed(1))}s`;
  }
  const denom = Math.round(1 / sec);
  return denom > 1 ? `1/${denom}s` : `${sec.toFixed(2)}s`;
}

function formatAperture(f: number): string {
  if (!Number.isFinite(f) || f <= 0) return '';
  const rounded = f >= 10 ? Math.round(f) : Number(f.toFixed(1));
  return `f/${rounded}`;
}

function parseIfd(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  littleEndian: boolean
): Map<number, { type: number; count: number; valueOffset: number; rawValue: number }> {
  const entries = new Map<
    number,
    { type: number; count: number; valueOffset: number; rawValue: number }
  >();
  const start = tiffStart + ifdOffset;
  if (start + 2 > view.byteLength) return entries;
  const count = view.getUint16(start, littleEndian);
  for (let i = 0; i < count; i++) {
    const entryOffset = start + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const valCount = view.getUint32(entryOffset + 4, littleEndian);
    const valueFieldOffset = entryOffset + 8;
    const rawValue = view.getUint32(valueFieldOffset, littleEndian);
    entries.set(tag, { type, count: valCount, valueOffset: valueFieldOffset, rawValue });
  }
  return entries;
}

function getStringTag(
  view: DataView,
  tiffStart: number,
  entry: { type: number; count: number; valueOffset: number; rawValue: number } | undefined
): string | undefined {
  if (!entry || entry.count === 0) return undefined;
  const offset = entry.count <= 4 ? entry.valueOffset : tiffStart + entry.rawValue;
  if (offset < 0 || offset >= view.byteLength) return undefined;
  const str = readAscii(view, offset, entry.count);
  return str || undefined;
}

function getShortOrLongTag(
  view: DataView,
  littleEndian: boolean,
  entry: { type: number; count: number; valueOffset: number; rawValue: number } | undefined
): number | undefined {
  if (!entry) return undefined;
  if (entry.type === 3) {
    return view.getUint16(entry.valueOffset, littleEndian);
  }
  if (entry.type === 4) {
    return view.getUint32(entry.valueOffset, littleEndian);
  }
  return undefined;
}

/**
 * Lightweight pure-JS JPEG APP1 EXIF parser.
 * Reads DateTimeOriginal, camera Make/Model, aperture, shutter, ISO, and focal length.
 */
export function parseExifFromBuffer(buffer: ArrayBuffer): ExifData {
  const result: ExifData = {};
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12) return result;
    // Check JPEG SOI
    if (view.getUint16(0, false) !== 0xffd8) return result;

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;

      if (marker === 0xffda || marker === 0xffd9) break; // SOS or EOI
      if ((marker & 0xff00) !== 0xff00) break;

      const segmentLength = view.getUint16(offset, false);
      if (segmentLength < 2 || offset + segmentLength > view.byteLength) break;

      if (marker === 0xffe1) {
        // APP1 segment — check for "Exif\0\0"
        const header = readAscii(view, offset + 2, 6);
        if (header === 'Exif') {
          const tiffStart = offset + 8;
          if (tiffStart + 8 <= view.byteLength) {
            const byteOrder = view.getUint16(tiffStart, false);
            const littleEndian = byteOrder === 0x4949;
            const magic = view.getUint16(tiffStart + 2, littleEndian);
            if (magic === 42) {
              const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
              const ifd0 = parseIfd(view, tiffStart, firstIfdOffset, littleEndian);

              const make = getStringTag(view, tiffStart, ifd0.get(0x010f));
              const model = getStringTag(view, tiffStart, ifd0.get(0x0110));
              if (model) {
                if (make && !model.toLowerCase().startsWith(make.toLowerCase())) {
                  result.camera = `${make} ${model}`.trim();
                } else {
                  result.camera = model;
                }
              } else if (make) {
                result.camera = make;
              }

              const fallbackDateStr = getStringTag(view, tiffStart, ifd0.get(0x0132));
              if (fallbackDateStr) {
                result.dateTimeOriginal = parseExifDate(fallbackDateStr);
              }

              const exifPointer = ifd0.get(0x8769);
              if (exifPointer) {
                const subIfd = parseIfd(view, tiffStart, exifPointer.rawValue, littleEndian);

                const dtoStr =
                  getStringTag(view, tiffStart, subIfd.get(0x9003)) ??
                  getStringTag(view, tiffStart, subIfd.get(0x9004));
                if (dtoStr) {
                  const parsed = parseExifDate(dtoStr);
                  if (parsed) result.dateTimeOriginal = parsed;
                }

                const expEntry = subIfd.get(0x829a);
                if (expEntry && expEntry.type === 5) {
                  const exp = readRational(view, tiffStart + expEntry.rawValue, littleEndian);
                  if (exp) result.shutter = formatShutter(exp);
                }

                const fEntry = subIfd.get(0x829d);
                if (fEntry && fEntry.type === 5) {
                  const fVal = readRational(view, tiffStart + fEntry.rawValue, littleEndian);
                  if (fVal) result.aperture = formatAperture(fVal);
                }

                const iso = getShortOrLongTag(view, littleEndian, subIfd.get(0x8827));
                if (iso && iso > 0 && iso < 1000000) {
                  result.iso = iso;
                }

                const focalEntry = subIfd.get(0x920a);
                if (focalEntry && focalEntry.type === 5) {
                  const fl = readRational(view, tiffStart + focalEntry.rawValue, littleEndian);
                  if (fl && fl > 0) {
                    result.focalLength = `${Math.round(fl)}mm`;
                  }
                }

                const pxW = getShortOrLongTag(view, littleEndian, subIfd.get(0xa002));
                const pxH = getShortOrLongTag(view, littleEndian, subIfd.get(0xa003));
                if (pxW && pxH) {
                  result.width = pxW;
                  result.height = pxH;
                }
              }
            }
          }
          break;
        }
      }

      offset += segmentLength;
    }
  } catch {
    // Gracefully return partial or empty EXIF
  }
  return result;
}

/**
 * Marker-aware JPEG EOI finder: walks header marker lengths until SOS (FF DA),
 * avoiding false early termination on tiny EXIF thumbnails nested inside APP1.
 */
function findJpegEnd(bytes: Uint8Array, start: number, maxLimit: number): number {
  const limit = Math.min(bytes.length, start + maxLimit);
  if (start + 4 >= limit) return -1;
  let pos = start + 2; // Skip FF D8

  // Walk JPEG header segments cleanly up to Start Of Scan (FF DA)
  while (pos + 4 < limit) {
    if (bytes[pos] !== 0xff) {
      break;
    }
    while (pos < limit && bytes[pos] === 0xff) pos++;
    if (pos >= limit) return -1;
    const marker = bytes[pos++];

    if (marker === 0xd9) {
      return pos; // Reached EOI directly
    }
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      continue;
    }
    if (pos + 2 > limit) return -1;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    if (segLen < 2) break;

    if (marker === 0xda) {
      // Entered SOS entropy-coded scan: scan forward for unescaped FF D9
      pos += segLen;
      for (let j = pos; j < limit - 1; j++) {
        if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
          return j + 2;
        }
      }
      return -1;
    }

    pos += segLen;
  }

  // Fallback linear EOI scan for non-standard camera JPEGs
  for (let j = start + 4; j < limit - 1; j++) {
    if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
      return j + 2;
    }
  }
  return -1;
}

/**
 * Attempts to extract the largest embedded JPEG preview from a RAW buffer
 * by scanning for JPEG SOI (FF D8 FF) and marker-aware EOI (FF D9) boundaries.
 */
export function extractEmbeddedJpegFromRaw(buffer: ArrayBuffer): Blob | null {
  try {
    const maxScan = Math.min(buffer.byteLength, 16 * 1024 * 1024);
    const bytes = new Uint8Array(buffer, 0, maxScan);
    let bestStart = -1;
    let bestEnd = -1;
    let bestLen = 0;

    let i = 0;
    while (i < bytes.length - 4) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
        const nextMarker = bytes[i + 3];
        if (
          nextMarker === 0xe0 ||
          nextMarker === 0xe1 ||
          nextMarker === 0xe2 ||
          nextMarker === 0xdb ||
          nextMarker === 0xc0 ||
          nextMarker === 0xc4 ||
          nextMarker === 0xfe
        ) {
          const end = findJpegEnd(bytes, i, 12 * 1024 * 1024);
          if (end > i) {
            const len = end - i;
            if (len > 2048 && len > bestLen) {
              bestStart = i;
              bestEnd = end;
              bestLen = len;
            }
            i = end;
            continue;
          }
        }
      }
      i++;
    }

    if (bestStart >= 0 && bestEnd > bestStart) {
      const slice = bytes.slice(bestStart, bestEnd);
      return new Blob([slice], { type: 'image/jpeg' });
    }
  } catch {
    return null;
  }
  return null;
}

function readAsciiBytes(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  const end = Math.min(bytes.length, offset + length);
  for (let i = offset; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/**
 * Fujifilm .RAF fast header extractor:
 * Reads only the 128-byte header to get JPEG offset (0x54) and length (0x58),
 * then slices the exact embedded JPEG bytes without loading the full RAW into RAM.
 */
async function extractJpegFromFujifilmRaf(file: File): Promise<Blob | null> {
  try {
    if (file.size < 0x60) return null;
    const headBuf = await file.slice(0, 128).arrayBuffer();
    const headBytes = new Uint8Array(headBuf);
    const magic = readAsciiBytes(headBytes, 0, 15);
    if (magic !== 'FUJIFILMCCD-RAW') return null;

    const view = new DataView(headBuf);
    const jpegOffset = view.getUint32(0x54, false);
    const jpegLength = view.getUint32(0x58, false);
    if (
      jpegOffset < 0x60 ||
      jpegLength < 2048 ||
      jpegOffset + jpegLength > file.size
    ) {
      return null;
    }

    const jpegBuf = await file.slice(jpegOffset, jpegOffset + jpegLength).arrayBuffer();
    const jpegBytes = new Uint8Array(jpegBuf);
    if (jpegBytes[0] === 0xff && jpegBytes[1] === 0xd8) {
      return new Blob([jpegBytes], { type: 'image/jpeg' });
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Canon .CR3 ISO-BMFF container extractor:
 * Walks top-level boxes via tiny header slices, locates Canon PRVW box inside
 * uuid/moov/root containers, and extracts the embedded preview JPEG directly.
 */
async function extractJpegFromCanonCr3(file: File): Promise<Blob | null> {
  try {
    if (file.size < 32) return null;
    const headBuf = await file.slice(0, 16).arrayBuffer();
    const headBytes = new Uint8Array(headBuf);
    if (readAsciiBytes(headBytes, 4, 4) !== 'ftyp') return null;

    let offset = 0;
    const fileSize = file.size;

    const parsePrvwInBytes = (bytes: Uint8Array, start: number, end: number): Blob | null => {
      // Recursively scan ISO-BMFF sub-boxes for 'PRVW'
      let cursor = start;
      while (cursor + 8 <= end) {
        const view = new DataView(bytes.buffer, bytes.byteOffset + cursor, Math.min(16, end - cursor));
        let boxSize = view.getUint32(0, false);
        const boxType = readAsciiBytes(bytes, cursor + 4, 4);
        let headerLen = 8;

        if (boxSize === 1 && cursor + 16 <= end) {
          const hi = view.getUint32(8, false);
          const lo = view.getUint32(12, false);
          boxSize = hi * 4294967296 + lo;
          headerLen = 16;
        } else if (boxSize === 0) {
          boxSize = end - cursor;
        }

        if (boxSize < headerLen || cursor + boxSize > end) break;
        const payloadStart = cursor + headerLen;
        const payloadEnd = cursor + boxSize;

        if (boxType === 'PRVW') {
          // Canon PRVW payload: 6 bytes header + width(2) + height(2) + reserved(2) + jpegSize(4) + JPEG data
          // Locate SOI FF D8 FF inside first 64 bytes of PRVW payload for maximum robustness
          const searchEnd = Math.min(payloadEnd - 4, payloadStart + 64);
          for (let k = payloadStart; k < searchEnd; k++) {
            if (bytes[k] === 0xff && bytes[k + 1] === 0xd8 && bytes[k + 2] === 0xff) {
              const jpegEnd = findJpegEnd(bytes, k, payloadEnd - k);
              const sliceEnd = jpegEnd > k ? jpegEnd : payloadEnd;
              if (sliceEnd - k > 2048) {
                return new Blob([bytes.slice(k, sliceEnd)], { type: 'image/jpeg' });
              }
            }
          }
        } else if (boxType === 'uuid' && payloadEnd - payloadStart > 24) {
          // Canon container UUID boxes store child ISO boxes after the 16-byte UUID
          const found = parsePrvwInBytes(bytes, payloadStart + 16, payloadEnd);
          if (found) return found;
        } else if (boxType === 'moov' || boxType === 'trak' || boxType === 'mdia') {
          const found = parsePrvwInBytes(bytes, payloadStart, payloadEnd);
          if (found) return found;
        }

        cursor += boxSize;
      }
      return null;
    };

    // Walk top-level ISO-BMFF boxes without reading mdat raw sensor data
    let safety = 0;
    while (offset + 8 <= fileSize && safety < 64) {
      safety++;
      const hdrBuf = await file.slice(offset, Math.min(fileSize, offset + 16)).arrayBuffer();
      const hdrBytes = new Uint8Array(hdrBuf);
      const view = new DataView(hdrBuf);
      let boxSize = view.getUint32(0, false);
      const boxType = readAsciiBytes(hdrBytes, 4, 4);
      let headerLen = 8;

      if (boxSize === 1 && hdrBuf.byteLength >= 16) {
        const hi = view.getUint32(8, false);
        const lo = view.getUint32(12, false);
        boxSize = hi * 4294967296 + lo;
        headerLen = 16;
      } else if (boxSize === 0) {
        boxSize = fileSize - offset;
      }

      if (boxSize < headerLen || offset + boxSize > fileSize) break;

      if (boxType === 'moov' || boxType === 'uuid' || boxType === 'PRVW') {
        const readCap = Math.min(boxSize, 16 * 1024 * 1024);
        const boxBuf = await file.slice(offset, offset + readCap).arrayBuffer();
        const boxBytes = new Uint8Array(boxBuf);
        const found = parsePrvwInBytes(boxBytes, 0, boxBytes.length);
        if (found) return found;
      }

      offset += boxSize;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * On-demand pure-JS RAW embedded JPEG preview extractor.
 * Never loads entire huge RAW files into memory:
 *  - Fujifilm .RAF: exact header offset (0x54 / 0x58) slice
 *  - Canon .CR3: ISO-BMFF PRVW box slice
 *  - Generic TIFF RAW (.ARW/.CR2/.NEF/.DNG/.ORF/.RW2/.PEF/.SRW/.3FR):
 *    controlled <=16MB header slice scan for the largest embedded JPEG preview.
 */
export async function extractEmbeddedJpegFromRawFile(
  file: File,
  extHint?: string
): Promise<Blob | null> {
  const ext = (extHint || file.name.split('.').pop() || '').toLowerCase();

  if (ext === 'raf') {
    const rafBlob = await extractJpegFromFujifilmRaf(file);
    if (rafBlob) return rafBlob;
  }

  if (ext === 'cr3') {
    const cr3Blob = await extractJpegFromCanonCr3(file);
    if (cr3Blob) return cr3Blob;
  }

  // Generic controlled-slice scan (<= 16 MB) to prevent browser OOM on 60-120 MB RAWs
  try {
    const sliceLimit = Math.min(file.size, 16 * 1024 * 1024);
    const sliceBuf = await file.slice(0, sliceLimit).arrayBuffer();
    return extractEmbeddedJpegFromRaw(sliceBuf);
  } catch {
    return null;
  }
}
