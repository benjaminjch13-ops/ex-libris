import type { Book } from '../types'
import { store } from './db'
import { blockTexts } from './source'

/**
 * "Photograph a page, open the book there": the photo's text (OCR) is matched against the text
 * of every EPUB and digital PDF in the library. Each book's text is extracted once and kept
 * in IndexedDB, so later searches are instant.
 *
 * Matching works on runs of three consecutive words (shingles), which survives OCR typos,
 * hyphenation and line breaks: a photographed page shares dozens of runs with its paragraph.
 */

export type Where = { chapter: number; block: number } | { pdfPage: number }
export interface Found { book: Book; where: Where; score: number; snippet: string; label: string }

interface TextIndex { v: 1; size: number; kind: 'epub' | 'pdf'; units: string[]; at: { c: number; b: number }[] | null; empty?: boolean }

const V = 1

export function normalize(t: string): string {
  return t
    .toLowerCase()
    .normalize('NFD').replace(/\p{M}+/gu, '')
    .replace(/(\p{L})-\s*\n\s*(\p{L})/gu, '$1$2') // words split at the end of a line
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

const words = (t: string) => t.split(' ').filter((w) => w.length > 1 || /\d/.test(w))

export const searchable = (b: Book) => b.format === 'epub' || b.format === 'pdf'

async function buildIndex(book: Book): Promise<TextIndex | null> {
  const s = await store()
  const file = await s.getFile(book.id)
  if (!file) return null
  const key = `txt:${book.id}`
  const cached = await s.getSetting<TextIndex>(key).catch(() => undefined)
  if (cached && cached.v === V && cached.size === file.size) return cached
  let idx: TextIndex
  if (book.format === 'epub') {
    const { parseEpub } = await import('./epub')
    const parsed = await parseEpub(file)
    parsed.urls.forEach((u) => URL.revokeObjectURL(u))
    const units: string[] = []
    const at: { c: number; b: number }[] = []
    parsed.chapters.forEach((ch, c) => blockTexts(ch.html).forEach((t, b) => { const n = normalize(t); if (n) { units.push(n); at.push({ c, b }) } }))
    idx = { v: V, size: file.size, kind: 'epub', units, at }
  } else {
    const { openPdf } = await import('./pdf')
    const doc = await openPdf(file)
    const units: string[] = []
    let chars = 0
    try {
      for (let i = 0; i < doc.numPages; i++) {
        const tc = await (await doc.getPage(i + 1)).getTextContent()
        const t = normalize(tc.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join(''))
        units.push(t)
        chars += t.length
      }
    } finally { doc.destroy() }
    // a scanned PDF has (almost) no text layer: nothing to match against
    idx = { v: V, size: file.size, kind: 'pdf', units, at: null, empty: chars < 30 * Math.max(1, doc.numPages) }
  }
  await s.setSetting(key, idx).catch(() => {})
  return idx
}

/** Prepares (or refreshes) the text of every searchable book; `onProgress(done, total)`. */
async function indexes(books: Book[], onProgress?: (done: number, total: number) => void) {
  const out: { book: Book; idx: TextIndex }[] = []
  let done = 0
  for (const b of books) {
    try { const idx = await buildIndex(b); if (idx) out.push({ book: b, idx }) } catch { /* unreadable file: skip */ }
    onProgress?.(++done, books.length)
  }
  return out
}

function shingles(ws: string[]): Set<string> {
  const s = new Set<string>()
  for (let i = 0; i + 2 < ws.length; i++) s.add(`${ws[i]} ${ws[i + 1]} ${ws[i + 2]}`)
  return s
}

/** Scores every unit of a book: how many of the photo's word runs it contains. */
function hits(units: string[], q: Set<string>): Int32Array {
  const h = new Int32Array(units.length)
  units.forEach((u, i) => {
    const ws = words(u)
    let n = 0
    for (let j = 0; j + 2 < ws.length; j++) if (q.has(`${ws[j]} ${ws[j + 1]} ${ws[j + 2]}`)) n++
    h[i] = n
  })
  return h
}

export interface FindResult { best: Found | null; others: Found[]; scannedOnly: number; searched: number; words: number }

export async function findPage(ocrText: string, books: Book[], onProgress?: (done: number, total: number) => void): Promise<FindResult> {
  const qWords = words(normalize(ocrText))
  const q = shingles(qWords)
  const candidates = books.filter(searchable)
    // the books being read are the likeliest ones
    .sort((a, b) => Number(b.status === 'leyendo') - Number(a.status === 'leyendo') || (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
  const all = await indexes(candidates, onProgress)
  const scannedOnly = all.filter((x) => x.idx.empty).length
  const results: Found[] = []
  if (q.size >= 3) {
    for (const { book, idx } of all) {
      if (idx.empty) continue
      const h = hits(idx.units, q)
      // a photo covers a page: several paragraphs of an EPUB, one page (or two facing ones) of a PDF
      const win = idx.kind === 'epub' ? 10 : 2
      let best = -1, bestSum = 0, sum = 0
      for (let i = 0; i < h.length; i++) {
        sum += h[i] - (i >= win ? h[i - win] : 0)
        if (sum > bestSum) { bestSum = sum; best = i }
      }
      if (best < 0) continue
      // where the photo starts: the first unit of the winning window with a real share of the matches
      // (common phrases also match here and there, so a stray hit or two does not count)
      const from = Math.max(0, best - win + 1)
      let peak = 0
      for (let i = from; i <= best; i++) peak = Math.max(peak, h[i])
      let first = from
      while (first < best && h[first] < Math.max(2, peak * 0.3)) first++
      const score = Math.min(1, bestSum / q.size)
      const where: Where = idx.kind === 'epub' ? { chapter: idx.at![first].c, block: idx.at![first].b } : { pdfPage: first }
      const label = idx.kind === 'pdf' ? `Página ${first + 1} de ${idx.units.length}` : `Hacia el ${Math.max(1, Math.round((first / idx.units.length) * 100))} % del libro`
      results.push({ book, where, score, label, snippet: idx.units[first].slice(0, 140) })
    }
  }
  results.sort((a, b) => b.score - a.score)
  const ok = results.filter((r) => r.score >= 0.12 && r.score * q.size >= 3)
  return { best: ok[0] ?? null, others: ok.slice(1, 3), scannedOnly, searched: all.length, words: qWords.length }
}

/** Drop a book's cached text (when it is deleted or its file replaced). */
export async function forgetText(id: string) {
  const s = await store()
  await s.setSetting(`txt:${id}`, undefined).catch(() => {})
}
