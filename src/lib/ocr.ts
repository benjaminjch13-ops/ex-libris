import type { Worker } from 'tesseract.js'

/**
 * Reads the text of a photo or a scanned page (Spanish model, works offline once downloaded).
 * The PWA serves the engine from its own /ocr/ folder; the single-file preview uses the public CDN.
 */
function paths() {
  const local = document.querySelector<HTMLMetaElement>('meta[name="exl-ocr"]')?.content
  if (local) return { workerPath: `${local}worker.min.js`, corePath: local, langPath: local.replace(/\/$/, '') }
  return {
    workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/worker.min.js',
    corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0',
    langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/spa@1.0.0/4.0.0_best_int',
  }
}

let workerP: Promise<Worker> | null = null
let progressCb: ((p: number, status: string) => void) | null = null

function worker(): Promise<Worker> {
  if (!workerP) {
    workerP = import('tesseract.js').then(({ createWorker }) =>
      createWorker('spa', 1, {
        ...paths(),
        logger: (m: { status: string; progress: number }) => progressCb?.(m.progress, m.status),
      }),
    )
    workerP.catch(() => { workerP = null })
  }
  return workerP
}

export const ocrReady = () => workerP !== null

/** Text of an image. `onProgress` gets 0–1 and a short status while the engine loads and reads. */
export async function readText(img: Blob | HTMLCanvasElement, onProgress?: (p: number, status: string) => void): Promise<string> {
  progressCb = onProgress ?? null
  try {
    const w = await worker()
    const { data } = await w.recognize(img)
    return data.text ?? ''
  } finally {
    progressCb = null
  }
}

/** Phone photos are large; a page reads just as well at ~1600px and several times faster. */
export async function shrinkPhoto(file: Blob, max = 1800): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions)
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
    if (k === 1) { bmp.close(); return file }
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
    const g = c.getContext('2d')!
    g.drawImage(bmp, 0, 0, c.width, c.height)
    bmp.close()
    return await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? file), 'image/jpeg', 0.9))
  } catch {
    return file
  }
}
