import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import type { Book } from '../../types'
import type { ReaderSource } from '../../lib/source'
import type { PageRef, TextBox } from './pagination'
import { useLibrary } from '../../state/library'
import { sentences, speakOne, spanishVoices, voiceLabel, type Sentence } from '../../lib/speech'
import { Close, Pause, Play, SkipBack, SkipForward, Timer, Headphones } from '../Icons'
import { haptic } from '../../lib/haptics'

/**
 * Listen to the book with the device's voices, like an audiobook.
 * EPUB: paragraph by paragraph, the sentence being read is highlighted and the pages turn on their own.
 * PDF: page by page; scanned pages are read with OCR first.
 */

interface Props {
  book: Book
  src: ReaderSource
  pages: PageRef[]
  blockPage: number[][] | null
  box: TextBox
  currentPage: number
  spread: boolean
  flipping: boolean
  go: (dir: 1 | -1) => void
  jumpToPage: (p: number) => void
  onClose: () => void
}

type Unit = { c: number; b: number; raw: string }
type Spoken = { u: number; s: number; sent: Sentence }

const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]
const SLEEP = [0, 10, 15, 30, 45, 60, -1] // minutes; -1 = end of chapter

/** A DOM range for characters [start, end) of an element's text. */
function rangeFor(el: Element, start: number, end: number): Range | null {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let pos = 0
  const r = document.createRange()
  let started = false
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const len = n.data.length
    if (!started && start < pos + len) { r.setStart(n, start - pos); started = true }
    if (started && end <= pos + len) { r.setEnd(n, end - pos); return r }
    pos += len
  }
  return started ? r : null
}

const cleanPdf = (t: string) => t.replace(/(\p{L})[-\u00AD]\s*\n\s*(\p{Ll})/gu, '$1$2').replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim()

export function ReadAloud({ book, src, pages, blockPage, box, currentPage, spread, flipping, go, jumpToPage, onClose }: Props) {
  const { settings, updateSettings, notify } = useLibrary()
  const isPdf = src.kind === 'pdf'
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  useEffect(() => { spanishVoices().then(setVoices) }, [])
  const rate = settings.tts?.rate ?? 1
  const voice = voices.find((v) => v.voiceURI === settings.tts?.voice) ?? voices[0]
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [spoken, setSpoken] = useState<Spoken | null>(null)
  const [pop, setPop] = useState(false)
  const [sleep, setSleep] = useState<{ min: number; until?: number; chapter?: number } | null>(null)
  const [, tick] = useState(0)

  // ---- the book as a list of readable units ----
  const flow = useMemo(() => {
    if (src.kind !== 'flow') return null
    const units: Unit[] = []
    const start: number[] = []
    src.chapters.forEach((ch, c) => {
      start[c] = units.length
      const t = document.createElement('template')
      t.innerHTML = ch.html
      t.content.querySelectorAll<HTMLElement>('[data-b]').forEach((el) => units.push({ c, b: Number(el.dataset.b), raw: el.textContent ?? '' }))
    })
    return { units, start }
  }, [src])

  const pdfText = useRef(new Map<number, Promise<string>>())
  const textOf = useCallback((u: number): Promise<string | null> => {
    if (flow) return Promise.resolve(flow.units[u]?.raw ?? null)
    if (src.kind !== 'pdf') return Promise.resolve(null)
    const ref = pages[u]
    if (!ref || ref.t !== 'pdf') return Promise.resolve(null)
    let p = pdfText.current.get(u)
    if (!p) {
      p = (async () => {
        if (!src.scanned) {
          const page = await src.doc.getPage(ref.i + 1)
          const half = page.getViewport({ scale: 1 }).width / 2
          const tc = await page.getTextContent()
          let out = ''
          for (const it of tc.items) {
            if (!('str' in it)) continue
            if (ref.h != null && (it.transform[4] < half) !== (ref.h === 0)) continue
            out += it.str + (it.hasEOL ? '\n' : ' ')
          }
          return cleanPdf(out)
        }
        const [{ renderPdfPage }, { readText }] = await Promise.all([import('../../lib/pdf'), import('../../lib/ocr')])
        const { blob } = await renderPdfPage(src.doc, ref.i, 1600, { half: ref.h })
        if (!blob) return ''
        return cleanPdf(await readText(blob))
      })()
      p.catch(() => pdfText.current.delete(u))
      pdfText.current.set(u, p)
    }
    return p
  }, [flow, src, pages])

  const unitCount = flow ? flow.units.length : pages.length
  const chapterOf = (u: number) => (flow ? flow.units[u]?.c ?? -1 : -1)

  // first unit on a page (where listening starts)
  const unitAtPage = useCallback((page: number): number => {
    const ref = pages[page]
    if (!ref) return 0
    if (!flow) return ref.t === 'pdf' ? page : Math.max(0, pages.findIndex((p) => p.t === 'pdf'))
    if (ref.t !== 'flow') {
      const next = pages.slice(page).find((p) => p.t === 'flow') as Extract<PageRef, { t: 'flow' }> | undefined
      return next ? flow.start[next.c] : 0
    }
    const bp = blockPage?.[ref.c] ?? []
    const first = flow.start[ref.c]
    const end = flow.start[ref.c + 1] ?? flow.units.length
    // the first paragraph that starts on this page; if the page only continues one, that one
    for (let u = first; u < end; u++) {
      const at = bp[flow.units[u].b] ?? 0
      if (at === ref.k) return u
      if (at > ref.k) return Math.max(first, u - 1)
    }
    return Math.max(first, end - 1)
  }, [pages, flow, blockPage])

  const visible = useCallback((p: number) => p === currentPage || (spread && p === currentPage + 1), [currentPage, spread])

  /** Which page a sentence is on: measured on the rendered chapter when it is on screen. */
  const pageOf = useCallback((u: number, sent: Sentence): number => {
    if (!flow) return u
    const { c, b } = flow.units[u]
    const start = pages.findIndex((p) => p.t === 'flow' && p.c === c)
    let k = blockPage?.[c]?.[b] ?? 0
    const fl = document.querySelector<HTMLElement>(`.reader .slot .flow[data-c="${c}"]`)
    const el = fl?.querySelector(`[data-b="${b}"]`)
    const r = el && rangeFor(el, sent.start, Math.min(sent.end, sent.start + 2))
    const rect = r?.getClientRects()[0]
    if (fl && rect) k = Math.max(0, Math.floor((rect.left - fl.getBoundingClientRect().left + 4) / (box.W + box.G)))
    return Math.max(0, start) + k
  }, [flow, pages, blockPage, box])

  // ---- playback ----
  const gen = useRef(0)
  const cancelCur = useRef<(() => void) | null>(null)
  const pos = useRef({ u: -1, s: 0 })
  const at = useRef(-1) // page of the sentence being read
  const playingRef = useRef(false)
  const live = useRef({ voice, rate, sleep, visible, pageOf, go, jumpToPage, flipping, spread, currentPage })
  live.current = { voice, rate, sleep, visible, pageOf, go, jumpToPage, flipping, spread, currentPage }

  const stop = useCallback(() => {
    gen.current++
    playingRef.current = false
    cancelCur.current?.()
    cancelCur.current = null
    setPlaying(false)
    setBusy(null)
  }, [])

  const follow = (page: number) => {
    const L = live.current
    at.current = page
    if (L.visible(page) || L.flipping) return
    if (page === L.currentPage + (L.spread ? 2 : 1)) L.go(1)
    else L.jumpToPage(page)
  }

  const run = useCallback(async () => {
    const my = ++gen.current
    playingRef.current = true
    setPlaying(true)
    let failures = 0
    while (gen.current === my) {
      const { u, s } = pos.current
      if (u >= unitCount) { stop(); setSpoken(null); notify('Fin del libro. ¡Gracias por escuchar!'); return }
      const cached = !flow && pdfText.current.has(u)
      if (!flow && !cached) setBusy(src.kind === 'pdf' && src.scanned ? 'Leyendo la página escaneada…' : 'Preparando la página…')
      const raw = await textOf(u).catch(() => '')
      if (gen.current !== my) return
      setBusy(null)
      if (raw == null) { pos.current = { u: unitCount, s: 0 }; continue }
      const ss = sentences(raw)
      if (s >= ss.length) {
        const next = u + 1
        const sl = live.current.sleep
        if (sl?.min === -1 && flow && chapterOf(next) !== sl.chapter) { pos.current = { u: next, s: 0 }; stop(); setSleep(null); notify('Fin del capítulo: lectura en pausa'); return }
        pos.current = { u: next, s: 0 }
        continue
      }
      const sent = ss[s]
      setSpoken({ u, s, sent })
      follow(live.current.pageOf(u, sent))
      if (!flow) textOf(u + 1) // read the next page while this one is spoken
      const h = speakOne(sent.text, { voice: live.current.voice, rate: live.current.rate })
      cancelCur.current = h.cancel
      const ok = await h.done
      if (gen.current !== my) return
      if (!ok && ++failures > 2) { stop(); notify('El navegador detuvo la voz. Toca reproducir para seguir.', 'error'); return }
      if (ok) failures = 0
      pos.current = { u, s: s + 1 }
      const sl = live.current.sleep
      if (sl?.until && Date.now() >= sl.until) { stop(); setSleep(null); notify('Temporizador: lectura en pausa'); return }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitCount, flow, textOf, src, stop, notify])

  const unlocked = useRef(false)
  const play = () => {
    // iOS only lets a page speak after a tap: say "nothing" right inside the tap
    if (!unlocked.current) { try { speechSynthesis.speak(new SpeechSynthesisUtterance(' ')) } catch { /* ignore */ } unlocked.current = true }
    if (pos.current.u < 0 || !visible(at.current)) pos.current = { u: unitAtPage(currentPage), s: 0 }
    haptic('tap')
    run()
  }
  const toggle = () => (playing ? stop() : play())
  const skip = (d: 1 | -1) => {
    if (pos.current.u < 0) pos.current = { u: unitAtPage(currentPage), s: 0 }
    let { u, s } = pos.current
    s += d
    if (s < 0) { u = Math.max(0, u - 1); s = 0 }
    pos.current = { u, s }
    if (playingRef.current) { cancelCur.current?.(); run() }
  }
  const restartIfPlaying = () => { if (playingRef.current) { cancelCur.current?.(); setTimeout(() => run(), 60) } }

  // starts as soon as the player opens
  useEffect(() => {
    if (flow || pages.length) play()
    return () => { gen.current++; playingRef.current = false; cancelCur.current?.(); try { speechSynthesis.cancel() } catch { /* ignore */ } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // the reader turned the page by hand: carry on from the top of that page
  useEffect(() => {
    if (!playingRef.current || at.current < 0 || visible(at.current)) return
    cancelCur.current?.()
    pos.current = { u: unitAtPage(currentPage), s: 0 }
    run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage])

  // highlight the sentence being read (CSS Custom Highlight API; the paragraph is tinted where unsupported)
  const hasHighlightApi = typeof CSS !== 'undefined' && 'highlights' in CSS
  useEffect(() => {
    if (!flow || !spoken || !hasHighlightApi) return
    const { c, b } = flow.units[spoken.u]
    const apply = () => {
      const ranges = Array.from(document.querySelectorAll(`.reader .flow[data-c="${c}"] [data-b="${b}"]`))
        .map((el) => rangeFor(el, spoken.sent.start, spoken.sent.end)).filter((r): r is Range => !!r)
      const H = (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight
      ;(CSS as unknown as { highlights: Map<string, unknown> }).highlights.set('exl-tts', new H(...ranges))
    }
    apply()
    const t1 = setTimeout(apply, 120), t2 = setTimeout(apply, 700)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [spoken, currentPage, flipping, flow, hasHighlightApi])
  useEffect(() => () => { if (hasHighlightApi) (CSS as unknown as { highlights: Map<string, unknown> }).highlights.delete('exl-tts') }, [hasHighlightApi])
  const blockCss = flow && spoken && playing
    ? `.flow[data-c="${flow.units[spoken.u].c}"] [data-b="${flow.units[spoken.u].b}"]{--tts-on:1}${hasHighlightApi ? '' : `.flow[data-c="${flow.units[spoken.u].c}"] [data-b="${flow.units[spoken.u].b}"] > .hlx{background-color:var(--tts-bg)}`}`
    : ''

  // lock screen / headphones controls where the browser supports them
  useEffect(() => {
    const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession
    if (!ms || typeof MediaMetadata === 'undefined') return
    try {
      ms.metadata = new MediaMetadata({ title: book.title, artist: book.author, album: 'Ex Libris' })
      ms.setActionHandler('play', () => play())
      ms.setActionHandler('pause', () => stop())
      ms.setActionHandler('nexttrack', () => skip(1))
      ms.setActionHandler('previoustrack', () => skip(-1))
      ms.playbackState = playing ? 'playing' : 'paused'
    } catch { /* ignore */ }
  })
  useEffect(() => () => {
    const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession
    if (!ms) return
    try { ms.metadata = null; (['play', 'pause', 'nexttrack', 'previoustrack'] as MediaSessionAction[]).forEach((a) => ms.setActionHandler(a, null)) } catch { /* ignore */ }
  }, [])

  // keyboard: L to play or pause
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey) return
      if (e.key === 'l' || e.key === 'L') { e.preventDefault(); toggle() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // sleep timer countdown
  useEffect(() => {
    if (!sleep?.until) return
    const t = setInterval(() => tick((n) => n + 1), 15000)
    return () => clearInterval(t)
  }, [sleep])

  const setRate = (r: number) => { updateSettings({ tts: { ...settings.tts, rate: r } }); restartIfPlaying() }
  const cycleRate = () => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length] ?? 1)
  const setVoice = (uri: string) => { updateSettings({ tts: { ...settings.tts, voice: uri } }); restartIfPlaying() }
  const chooseSleep = (min: number) => {
    if (!min) setSleep(null)
    else if (min === -1) setSleep({ min, chapter: chapterOf(Math.max(0, pos.current.u)) })
    else setSleep({ min, until: Date.now() + min * 60000 })
  }
  const sleepLeft = sleep?.until ? Math.max(1, Math.round((sleep.until - Date.now()) / 60000)) : null
  const quality = voice && /premium|enhanced|mejorad|neural|natural|online/i.test(voice.name)

  const caption = busy ?? (isPdf && spoken ? spoken.sent.text : null)

  return (
    <>
      {blockCss && <style>{blockCss}</style>}
      <div className="tts-bar" role="region" aria-label="Escuchar el libro">
        <button className="icon-btn" onClick={() => setPop((v) => !v)} aria-pressed={pop} aria-label="Voz y temporizador" title="Voz, velocidad y temporizador"><Headphones /></button>
        <button className="icon-btn" onClick={() => skip(-1)} aria-label="Frase anterior" title="Frase anterior"><SkipBack size={16} /></button>
        <button className="tts-play" onClick={toggle} aria-label={playing ? 'Pausar' : 'Escuchar'} title={playing ? 'Pausar (L)' : 'Escuchar (L)'}>
          {busy && playing ? <span className="tts-spin" aria-hidden /> : playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <button className="icon-btn" onClick={() => skip(1)} aria-label="Frase siguiente" title="Frase siguiente"><SkipForward size={16} /></button>
        <button className="chip tts-rate" onClick={cycleRate} aria-label={`Velocidad ${rate}×, cambiar`} title="Velocidad">{rate.toLocaleString('es')}×</button>
        <span className="tts-caption" aria-live="polite">{caption ?? (voice ? voiceLabel(voice) : 'Voz del dispositivo')}</span>
        <button className={`icon-btn tts-sleep${sleep ? ' on' : ''}`} onClick={() => setPop(true)} aria-label="Temporizador" title="Temporizador">
          <Timer size={17} />{sleep && <small>{sleep.min === -1 ? 'cap.' : `${sleepLeft}′`}</small>}
        </button>
        <button className="icon-btn" onClick={() => { stop(); onClose() }} aria-label="Cerrar el reproductor" title="Dejar de escuchar"><Close size={17} /></button>
      </div>

      <AnimatePresence>
        {pop && (
          <>
            <motion.div className="read-pop-back" onClick={() => setPop(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            <motion.div className="read-pop tts-pop" role="dialog" aria-label="Voz y temporizador" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}>
              <div className="rp-head"><b>Escuchar</b><button className="icon-btn" onClick={() => setPop(false)} aria-label="Cerrar"><Close size={16} /></button></div>
              <div className="tts-sec">
                <span className="lbl">Velocidad <b>{rate.toLocaleString('es')}×</b></span>
                <div className="seg-row" role="radiogroup" aria-label="Velocidad">
                  {RATES.map((r) => <button key={r} role="radio" aria-checked={r === rate} className="chip" onClick={() => setRate(r)}>{r.toLocaleString('es')}×</button>)}
                </div>
              </div>
              <div className="tts-sec">
                <label className="lbl" htmlFor="tts-voice">Voz</label>
                {voices.length ? (
                  <select id="tts-voice" value={voice?.voiceURI} onChange={(e) => setVoice(e.target.value)}>
                    {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{voiceLabel(v)}</option>)}
                  </select>
                ) : <p className="hint">Este navegador no ofrece voces en español.</p>}
                {!quality && (
                  <p className="hint">
                    ¿Suena robótica? En iPhone o iPad descarga una voz mejorada: <b>Ajustes → Accesibilidad → Contenido leído → Voces → Español</b> y elige una «Mejorada» o «Premium». Luego vuelve a abrir el libro.
                  </p>
                )}
              </div>
              <div className="tts-sec">
                <span className="lbl">Temporizador</span>
                <div className="seg-row" role="radiogroup" aria-label="Temporizador">
                  {SLEEP.filter((m) => m !== -1 || flow).map((m) => (
                    <button key={m} role="radio" aria-checked={(sleep?.min ?? 0) === m} className="chip" onClick={() => chooseSleep(m)}>
                      {m === 0 ? 'No' : m === -1 ? 'Fin del capítulo' : `${m} min`}
                    </button>
                  ))}
                </div>
              </div>
              <p className="hint">Mantén la pantalla encendida mientras escuchas: los navegadores pausan la voz al bloquear el teléfono.{isPdf && src.kind === 'pdf' && src.scanned ? ' En los PDF escaneados, cada página se lee primero con reconocimiento de texto (la primera vez descarga unos 6 MB).' : ''}</p>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  )
}
