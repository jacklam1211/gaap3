import type { ReceiptChunkPayload } from '@shared/types';

const MAX_CHUNK_CHARS = 45_000;
const MAX_CHUNKS = 4;
const TARGET_MAX_BYTES = 130_000;

export interface CompressedReceiptResult {
  payload: ReceiptChunkPayload;
  previewDataUrl: string;
  kb: number;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image'));
    };
    img.src = url;
  });
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number,
): string {
  return canvas.toDataURL(mimeType, quality);
}

function splitIntoChunks(base64: string): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < base64.length; i += MAX_CHUNK_CHARS) {
    chunks.push(base64.slice(i, i + MAX_CHUNK_CHARS));
  }
  return chunks;
}

/**
 * Compresses a receipt image on an offscreen canvas so it stays <= 130 KB
 * and fits within 4 x 45,000-character cells in Google Sheets.
 */
export async function compressReceiptImage(file: File): Promise<CompressedReceiptResult> {
  const img = await loadImageFromFile(file);

  const dimensionSteps = [1000, 800, 640];
  const qualitySteps = [0.78, 0.65, 0.52, 0.4];

  let chosenDataUrl = '';
  let chosenMime: 'image/webp' | 'image/jpeg' = 'image/webp';
  let chosenBytes = 0;

  for (const maxDim of dimensionSteps) {
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(img, 0, 0, width, height);

    for (const q of qualitySteps) {
      let dataUrl = encodeCanvas(canvas, 'image/webp', q);
      let mime: 'image/webp' | 'image/jpeg' = 'image/webp';
      if (!dataUrl.startsWith('data:image/webp')) {
        dataUrl = encodeCanvas(canvas, 'image/jpeg', q);
        mime = 'image/jpeg';
      }

      const base64 = dataUrl.split(',')[1] ?? '';
      const approxBytes = Math.floor((base64.length * 3) / 4);
      const chunks = splitIntoChunks(base64);

      chosenDataUrl = dataUrl;
      chosenMime = mime;
      chosenBytes = approxBytes;

      if (approxBytes <= TARGET_MAX_BYTES && chunks.length <= MAX_CHUNKS) {
        return {
          payload: {
            mimeType: mime,
            byteSize: approxBytes,
            chunks,
          },
          previewDataUrl: dataUrl,
          kb: Math.max(1, Math.round(approxBytes / 1024)),
        };
      }
    }
  }

  const finalBase64 = chosenDataUrl.split(',')[1] ?? '';
  const finalChunks = splitIntoChunks(finalBase64);
  if (finalChunks.length > MAX_CHUNKS) {
    throw new Error('Image is still too large to store in Sheets after compression');
  }

  return {
    payload: {
      mimeType: chosenMime,
      byteSize: chosenBytes,
      chunks: finalChunks,
    },
    previewDataUrl: chosenDataUrl,
    kb: Math.max(1, Math.round(chosenBytes / 1024)),
  };
}
