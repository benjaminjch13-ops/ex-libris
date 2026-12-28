import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Book } from '../types'
import { STATUS_LABEL } from '../types'
import { Cover, Spine, bookDims } from './BookArt'
import { useViewport } from '../lib/hooks'
import { haptic } from '../lib/haptics'
import type { OpenOrigin } from './Library'

/**
 * The home shelf as a row of spines: the book in the middle turns to show its cover,
 * leaning a little towards you. Drag, swipe, scroll sideways or use the arrows to browse;
 * tap a spine to bring it forward and the cover to open the book.
 */

interface Props {
  books: Book[]
  /** sections of the row (by category, author…), with the index of their first book */
  groups: { name: string; start: number }[]
  focusId?: string
  onOpen: (b: Book, origin: OpenOrigin) => void
  onRead?: (b: Book) => void
  label: string
}

const ss = (x: number) => x * x * (3 - 2 * x)
const readable = (b: Book) => b.format === 'epub' || b.format === 'pdf'

export function Carousel({ books, groups, focusId, onOpen, onRead, label }: Props) {
  const vp = useViewport()
  const phone = vp.w < 768
  const H = Math.round(Math.max(180, Math.min(phone ? vp.w * 0.6 : vp.w * 0.31, vp.h * (phone ? 0.42 : 0.46), 400)))
  const dims = useMemo(() => books.map((b) => {
    const d = bookDims(b, H)
    return { ws: Math.max(Math.round(H * 0.1), d.d), D: d.w }
  }), [books, H])
  const N = books.length
  const reduce = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  const root = useRef<HTMLElement>(null)
  const shelf = useRef<HTMLDivElement>(null)
  const tapes = useRef<(HTMLDivElement | null)[]>([])
  const play = useRef<HTMLButtonElement>(null)
  const cur = useRef<HTMLDivElement>(null)

  const startAt = Math.max(0, focusId ? books.findIndex((b) => b.id === focusId) : 0)
  const st = useRef({ active: startAt, s: startAt, T: startAt, hover: -1, mx: 0, my: 0, cx: 0, cy: 0, tiltX: 0, tiltY: 0, onCover: false, inside: false, dragging: false, moved: false, dx0: 0, T0: 0, last: 0, lift: [] as number[] })
  const [active, setActive] = useState(startAt)
  const [dir, setDir] = useState(1)
  const clampT = useCallback((t: number) => Math.max(0, Math.min(N - 1, t)), [N])
  const go = useCallback((t: number) => { st.current.T = clampT(Math.round(t)) }, [clampT])

  // a book chosen elsewhere (just read, just added) comes to the front
  useEffect(() => {
    if (!focusId) return
    const i = books.findIndex((b) => b.id === focusId)
    if (i >= 0) { st.current.T = i; if (reduce) st.current.s = i }
  }, [focusId, books, reduce])
  // the list shrank (a filter): stay inside it
  useEffect(() => { const S = st.current; S.T = clampT(S.T); S.s = clampT(S.s) }, [N, clampT])

  // ---- the animation loop: positions every book from one continuous value ----
  useEffect(() => {
    let raf = 0
    const S = st.current
    S.last = performance.now()
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - S.last) / 1000); S.last = now
      const k = reduce ? 1 : 1 - Math.exp(-dt * (S.dragging ? 18 : 5.2))
      S.s += (S.T - S.s) * k
      if (Math.abs(S.T - S.s) < 1e-4) S.s = S.T
      const ai = Math.max(0, Math.min(N - 1, Math.round(S.s)))
      if (ai !== S.active) { setDir(ai > S.active ? 1 : -1); S.active = ai; setActive(ai) }

      const box = shelf.current?.getBoundingClientRect()
      const W = box?.width ?? vp.w
      const midY = box ? box.top + box.height / 2 : 0
      const midX = box ? box.left + W / 2 : W / 2
      // cumulative layout: the open book takes its cover's width, the rest their spine's
      const gap = H * 0.03
      const o = dims.map((_, i) => ss(Math.max(0, 1 - Math.abs(i - S.s))))
      const f = dims.map((d, i) => d.ws + (d.D - d.ws) * o[i] + gap * 1.6 * o[i])
      const c: number[] = []
      f.forEach((w, i) => { c[i] = i === 0 ? w / 2 : c[i - 1] + f[i - 1] / 2 + gap + w / 2 })
      const s0 = Math.max(0, Math.min(N - 1, Math.floor(S.s))), s1 = Math.min(N - 1, s0 + 1)
      const anchor = c[s0] + ((c[s1] ?? c[s0]) - c[s0]) * (S.s - s0)

      // the open cover leans towards the pointer
      const ka = 1 - Math.exp(-dt * 7)
      const D0 = dims[ai]?.D ?? H * 0.67
      S.onCover = S.inside && Math.abs(S.mx - midX) < D0 * 0.55 && Math.abs(S.my - midY) < H * 0.55 && Math.abs(S.T - S.s) < 0.3
      S.tiltY += ((S.onCover ? ((S.mx - midX) / (D0 * 0.55)) * 9 : S.inside ? ((S.mx - midX) / W) * 5 : 0) - S.tiltY) * ka
      S.tiltX += ((S.onCover ? (-(S.my - midY) / (H / 2)) * 6 : 0) - S.tiltX) * ka

      for (let i = 0; i < N; i++) {
        const el = tapes.current[i]
        if (!el) continue
        const x = c[i] - anchor
        if (Math.abs(x) > W / 2 + H) { el.style.visibility = 'hidden'; continue }
        el.style.visibility = ''
        const oi = o[i], ar = Math.abs(i - S.s)
        const want = i === S.hover && ar > 0.5 ? 1 : 0
        S.lift[i] = (S.lift[i] ?? 0) + (want - (S.lift[i] ?? 0)) * (reduce ? 1 : 1 - Math.exp(-dt * 12))
        const rotY = -90 * oi + S.tiltY * oi, rotX = S.tiltX * oi, rotZ = -4.5 * oi
        const z = oi * H * 0.2, y = -oi * H * 0.025 - S.lift[i] * H * 0.045
        el.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,${z.toFixed(2)}px) rotateZ(${rotZ}deg) rotateX(${rotX}deg) rotateY(${rotY}deg)`
        el.style.zIndex = String(Math.round(100 - ar * 4))
        el.style.setProperty('--sh-sp', (oi * 0.55).toFixed(3))
        el.style.setProperty('--sh-cv', ((1 - oi) * 0.5).toFixed(3))
      }

      // play button on the cover's lower-left corner once it has settled
      if (play.current && box) {
        const settle = ss(Math.max(0, 1 - Math.abs(S.T - S.s) * 3))
        play.current.style.left = `${W / 2 - D0 * 0.5 - 6}px`
        play.current.style.top = `${box.height / 2 + H * 0.36}px`
        play.current.style.transform = `scale(${settle})`
        play.current.style.pointerEvents = settle > 0.5 ? 'auto' : 'none'
      }
      // cursor ring (desktop): follows the pointer and says «Abrir» over the cover
      if (cur.current) {
        const kc = 1 - Math.exp(-dt * 16)
        S.cx += (S.mx - S.cx) * kc; S.cy += (S.my - S.cy) * kc
        cur.current.style.transform = `translate3d(${S.cx}px,${S.cy}px,0)`
        cur.current.classList.toggle('open', S.onCover)
        cur.current.classList.toggle('spine', !S.onCover && S.hover >= 0)
        cur.current.classList.toggle('on', S.inside)
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [N, dims, H, vp.w, reduce])

  // ---- drag, swipe, sideways scroll, keys ----
  useEffect(() => {
    const S = st.current
    const move = (e: PointerEvent) => {
      S.mx = e.clientX; S.my = e.clientY
      if (S.dragging) {
        const dx = e.clientX - S.dx0
        if (Math.abs(dx) > 6) S.moved = true
        if (S.moved) S.T = Math.max(-0.4, Math.min(N - 0.6, S.T0 - dx / (H * 0.2)))
      }
      if (cur.current) cur.current.classList.toggle('btn', !!(e.target as HTMLElement).closest?.('.car-arrow, .car-play, .pill-tabs button'))
    }
    const up = () => { if (!S.dragging) return; S.dragging = false; S.T = clampT(Math.round(S.T)); setTimeout(() => { S.moved = false }) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    const el = shelf.current
    let wt: ReturnType<typeof setTimeout>
    const wheel = (e: WheelEvent) => {
      // only sideways scrolling turns the row; vertical scrolling keeps scrolling the page
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      S.T = Math.max(-0.4, Math.min(N - 0.6, S.T + e.deltaX / (H * 0.2) * 0.5))
      clearTimeout(wt); wt = setTimeout(() => { S.T = clampT(Math.round(S.T)) }, 160)
    }
    el?.addEventListener('wheel', wheel, { passive: false })
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); el?.removeEventListener('wheel', wheel) }
  }, [N, H, clampT])

  const open = (i: number) => {
    const b = books[i]
    const face = tapes.current[i]?.querySelector<HTMLElement>('.face.cv')
    if (!b || !face) return
    haptic('tap')
    onOpen(b, { rect: face.getBoundingClientRect(), pose: 'sheet' })
  }
  const onTape = (i: number) => {
    if (st.current.moved) return
    if (Math.abs(i - st.current.s) < 0.5) open(i)
    else go(i)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); go(st.current.T + 1) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(st.current.T - 1) }
    else if (e.key === 'Home') { e.preventDefault(); go(0) }
    else if (e.key === 'End') { e.preventDefault(); go(N - 1) }
  }
  // the focused book follows the row (one tab stop, arrows move inside)
  useEffect(() => {
    if (root.current?.contains(document.activeElement) && document.activeElement?.classList.contains('tape')) tapes.current[active]?.focus({ preventScroll: true })
  }, [active])

  const b = books[active]
  const groupIdx = groups.reduce((g, x, i) => (x.start <= active ? i : g), 0)
  const meta = b ? [b.category, STATUS_LABEL[b.status], b.year && b.year > 0 ? String(b.year) : '', b.progress && b.status === 'leyendo' ? `${Math.round(b.progress.percent * 100)} %` : ''].filter(Boolean).join(' / ') : ''

  return (
    <section ref={root} className="carousel" aria-label={label} aria-roledescription="carrusel" style={{ '--H': `${H}px` } as React.CSSProperties}>
      {groups.length > 1 && (
        <PillTabs label="Secciones" items={groups.map((g) => g.name)} active={groupIdx} onPick={(i) => go(groups[i].start)} />
      )}
      <div
        ref={shelf}
        className="car-shelf"
        style={{ height: H + 90 }}
        onPointerDown={(e) => { const S = st.current; S.dragging = true; S.moved = false; S.dx0 = e.clientX; S.T0 = S.T }}
        onPointerEnter={(e) => { const S = st.current; S.inside = e.pointerType === 'mouse'; S.mx = S.cx = e.clientX; S.my = S.cy = e.clientY }}
        onPointerLeave={() => { st.current.inside = false; st.current.hover = -1 }}
      >
        <div className="car-stage">
          {books.map((bk, i) => (
            <div
              key={bk.id}
              ref={(el) => { tapes.current[i] = el }}
              role="button"
              className="tape"
              tabIndex={i === active ? 0 : -1}
              style={{ '--ws': `${dims[i].ws}px`, '--d': `${dims[i].D}px` } as React.CSSProperties}
              onPointerEnter={() => { st.current.hover = i }}
              onPointerLeave={() => { if (st.current.hover === i) st.current.hover = -1 }}
              onClick={() => onTape(i)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(i) } else onKey(e) }}
              aria-label={`${bk.title}, de ${bk.author || 'autor desconocido'}. ${STATUS_LABEL[bk.status]}${bk.loan ? `, prestado a ${bk.loan.to}` : ''}. ${i === active ? 'Abrir' : 'Traer al frente'}`}
            >
              <span className="face sp" aria-hidden><Spine book={bk} /></span>
              <span className={`face cv shelf-book${bk.loan ? ' loaned' : ''}`} data-book-id={bk.id} data-pose="sheet" aria-hidden>
                <Cover book={bk} />
                {bk.favorite && <i className="car-fav" />}
              </span>
            </div>
          ))}
        </div>
        {b && onRead && readable(b) && (
          <button ref={play} className="car-play" onClick={() => onRead(b)} aria-label={`${b.progress ? 'Seguir leyendo' : 'Empezar a leer'} ${b.title}`} title={b.progress ? 'Seguir leyendo' : 'Empezar a leer'}>
            <svg viewBox="0 0 12 12" aria-hidden><path d="M1 0l11 6-11 6z" fill="currentColor" /></svg>
          </button>
        )}
      </div>

      <div className="car-cap" aria-live="polite">
        <SwapLine className="t" text={b?.title ?? ''} dir={dir} />
        <SwapLine className="s sc" text={b?.author || 'Autor desconocido'} dir={dir} />
        <SwapLine className="y sc" text={meta} dir={dir} />
      </div>
      <button className="car-arrow l" onClick={() => go(st.current.T - 1)} disabled={active <= 0} aria-label="Libro anterior">
        <svg viewBox="0 0 18 10" aria-hidden><path d="M5 1L1 5l4 4M1 5h17" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
      </button>
      <button className="car-arrow r" onClick={() => go(st.current.T + 1)} disabled={active >= N - 1} aria-label="Libro siguiente">
        <svg viewBox="0 0 18 10" aria-hidden><path d="M13 1l4 4-4 4M17 5H0" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
      </button>
      <span className="car-count sc" aria-hidden>{String(active + 1).padStart(2, '0')} / {String(N).padStart(2, '0')}</span>
      <div ref={cur} className="car-cursor" aria-hidden><span className="ring" /><span className="dot" /><span className="txt">Abrir</span></div>
    </section>
  )
}

/** One line of text that changes by sliding through a window (the old one leaves as the new one arrives). */
export function SwapLine({ text, dir, className = '' }: { text: string; dir: number; className?: string }) {
  const el = useRef<HTMLSpanElement>(null)
  const first = useRef(true)
  useLayoutEffect(() => {
    const box = el.current
    if (!box) return
    const olds = Array.from(box.children) as HTMLElement[]
    const nu = document.createElement('span')
    nu.textContent = text
    box.appendChild(nu)
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (first.current || !olds.length || reduce || typeof nu.animate !== 'function') { olds.forEach((o) => o.remove()); first.current = false; return }
    const k: KeyframeAnimationOptions = { duration: 650, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }
    nu.animate([{ transform: `translateY(${dir * 105}%)` }, { transform: 'translateY(0)' }], k)
    olds.forEach((old) => {
      if (old.dataset.out) return
      old.dataset.out = '1'
      const from = getComputedStyle(old).transform
      old.getAnimations().forEach((a) => a.cancel())
      old.animate([{ transform: from === 'none' ? 'translateY(0)' : from }, { transform: `translateY(${-dir * 105}%)` }], k).onfinish = () => old.remove()
    })
  }, [text]) // eslint-disable-line react-hooks/exhaustive-deps
  return <span ref={el} className={`ln ${className}`} />
}

/** Joined boxed tabs with a colour block that slides to the chosen one. */
export function PillTabs({ items, active, onPick, label }: { items: string[]; active: number; onPick: (i: number) => void; label: string }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null)
  useLayoutEffect(() => {
    const btn = wrap.current?.querySelectorAll<HTMLButtonElement>('button')[active]
    if (!btn) return
    setInd({ x: btn.offsetLeft, w: btn.offsetWidth })
    const sc = wrap.current!.parentElement
    if (sc && sc.scrollWidth > sc.clientWidth) sc.scrollTo({ left: btn.offsetLeft - sc.clientWidth / 2 + btn.offsetWidth / 2, behavior: 'smooth' })
  }, [active, items])
  return (
    <div className="pill-scroll">
      <div ref={wrap} className="pill-tabs sc" role="tablist" aria-label={label}>
        {ind && <span className="ind" style={{ width: ind.w, transform: `translateX(${ind.x}px)` }} aria-hidden />}
        {items.map((t, i) => (
          <button key={t + i} role="tab" aria-selected={i === active} className={i === active ? 'on' : ''} onClick={() => onPick(i)}>{t}</button>
        ))}
      </div>
    </div>
  )
}
