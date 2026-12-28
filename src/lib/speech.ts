/**
 * Read-aloud with the voices already installed on the device (Web Speech API): free, offline,
 * and on iPhone the same voices Siri and "Leer en voz alta" use.
 * Text is spoken one sentence at a time: browsers cut very long utterances, and short ones
 * let the reader highlight and follow what is being said.
 */

export const supportsSpeech = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

const QUALITY = /premium|enhanced|mejorad|neural|natural|online/i

/** Spanish voices, the better-sounding ones first (iOS "Mejorada/Premium", Edge/Chrome "Natural"/"Online"). */
export function spanishVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!supportsSpeech()) return Promise.resolve([])
  const pick = () => {
    const all = speechSynthesis.getVoices()
    const es = all.filter((v) => v.lang?.toLowerCase().startsWith('es'))
    const rank = (v: SpeechSynthesisVoice) => (QUALITY.test(v.name) ? 0 : 2) + (v.localService ? 0 : 0.5) + (/es[-_](mx|us|419)/i.test(v.lang) ? 0 : 0.1)
    return (es.length ? es : all).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  }
  const now = pick()
  if (now.length) return Promise.resolve(now)
  // voices load asynchronously the first time (Chrome, Safari)
  return new Promise((res) => {
    const done = () => { speechSynthesis.removeEventListener('voiceschanged', done); res(pick()) }
    speechSynthesis.addEventListener('voiceschanged', done)
    setTimeout(done, 1500)
  })
}

export function voiceLabel(v: SpeechSynthesisVoice) {
  const region: Record<string, string> = { es: '', 'es-es': 'España', 'es-mx': 'México', 'es-us': 'EE. UU.', 'es-419': 'Latinoamérica', 'es-ar': 'Argentina', 'es-co': 'Colombia', 'es-cl': 'Chile' }
  const r = region[v.lang.toLowerCase().replace('_', '-')] ?? v.lang
  const name = v.name.replace(/\s*\((.*?)\)\s*/g, ' ').replace(/Microsoft |Google /, '').trim()
  return r ? `${name} · ${r}` : name
}

export interface Sentence { text: string; start: number; end: number }

const MAX = 260

/** Splits a paragraph into sentences, keeping the character offsets so each one can be highlighted. */
export function sentences(raw: string): Sentence[] {
  const out: Sentence[] = []
  const push = (start: number, end: number) => {
    // trim, keeping offsets exact
    while (start < end && /\s/.test(raw[start])) start++
    while (end > start && /\s/.test(raw[end - 1])) end--
    if (end > start && /[\p{L}\p{N}]/u.test(raw.slice(start, end))) out.push({ text: raw.slice(start, end).replace(/\s+/g, ' '), start, end })
  }
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => { segment: (s: string) => Iterable<{ index: number; segment: string }> } }).Segmenter
  const parts: [number, number][] = []
  if (Seg) {
    for (const s of new Seg('es', { granularity: 'sentence' }).segment(raw)) parts.push([s.index, s.index + s.segment.length])
  } else {
    const re = /[^.!?…]+(?:[.!?…]+["»”’)\]]*|$)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(raw))) { if (!m[0]) { re.lastIndex++; continue } parts.push([m.index, m.index + m[0].length]) }
  }
  for (let [a, b] of parts) {
    // very long sentences are spoken in pieces, split after a comma, semicolon or dash
    while (b - a > MAX) {
      const chunk = raw.slice(a, a + MAX)
      const cut = Math.max(chunk.lastIndexOf(', '), chunk.lastIndexOf('; '), chunk.lastIndexOf(': '), chunk.lastIndexOf(' — '))
      const at = cut > 60 ? a + cut + 1 : (() => { const sp = chunk.lastIndexOf(' '); return sp > 60 ? a + sp : a + MAX })()
      push(a, at)
      a = at
    }
    push(a, b)
  }
  return out
}

export interface SpeakOpts { voice?: SpeechSynthesisVoice; rate: number }

/**
 * Speaks one sentence. Resolves true when it finished, false if it was cancelled.
 * iOS sometimes never fires `end` for a cancelled utterance, so a watchdog settles it.
 */
export function speakOne(text: string, o: SpeakOpts): { done: Promise<boolean>; cancel: () => void } {
  const u = new SpeechSynthesisUtterance(text)
  if (o.voice) { u.voice = o.voice; u.lang = o.voice.lang } else u.lang = 'es-ES'
  u.rate = o.rate
  let settle!: (v: boolean) => void
  let cancelled = false
  const done = new Promise<boolean>((res) => { settle = res })
  // generous upper bound: ~6 characters a second at 0.5×, plus a margin
  const guard = setTimeout(() => settle(!cancelled), Math.max(8000, (text.length / (6 * o.rate)) * 1000 * 2 + 4000))
  u.onend = () => { clearTimeout(guard); settle(!cancelled) }
  u.onerror = (e) => { clearTimeout(guard); settle(!cancelled && e.error !== 'interrupted' && e.error !== 'canceled') }
  speechSynthesis.speak(u)
  // Chrome on desktop stalls after ~15 s of one utterance unless nudged
  const desktopChrome = /Chrome\//.test(navigator.userAgent) && !/Mobile|Android|Edg\//.test(navigator.userAgent)
  if (desktopChrome) {
    const nudge = setInterval(() => { if (speechSynthesis.speaking && !speechSynthesis.paused) { speechSynthesis.pause(); speechSynthesis.resume() } }, 12000)
    done.finally(() => clearInterval(nudge))
  }
  return { done, cancel: () => { cancelled = true; speechSynthesis.cancel(); setTimeout(() => settle(false), 250) } }
}
