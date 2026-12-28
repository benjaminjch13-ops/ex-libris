import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { animate, motion, useMotionValue, useTransform, type MotionValue } from 'motion/react'
import type { Book, Status } from '../types'
import { STATUS_LABEL } from '../types'
import { Book3D, bookDims } from './BookArt'
import type { OpenOrigin } from './Library'
import { useLibrary } from '../state/library'
import { useLiteMotion, useViewport, relTime, fmtSize } from '../lib/hooks'
import { BookOpen, ChevronLeft, Close, Edit, Heart, Timer } from './Icons'
import { Stars } from './Stars'
import { ExLibrisSeal } from './ExLibrisSeal'
import { editionLabel, isManual } from '../lib/books'
import { DROP_REASONS } from '../types'
import { LoanCard, lendable } from './Loans'
import { haptic } from '../lib/haptics'

type StagePhase = 'enter' | 'preview' | 'opening' | 'return' | 'leaving'

interface Props {
  book: Book
  origin: OpenOrigin
  initial: 'enter' | 'return'
  onRead: (fromStart: boolean) => void
  onClosed: () => void
  onEdit: () => void
  onReview: () => void
  onPage: () => void
  onDrop: () => void
  /** paper books: lend or edit the loan */
  onLend?: () => void
  /** paper books: start a timed reading session (absent while one runs for this book) */
  onTimer?: () => void
  /** a timed session for this book is running */
  timing?: boolean
}

export function TitlePage({ book }: { book: Book }) {
  const { settings } = useLibrary()
  const ex = settings.exlibris
  return (
    <div className="title-page">
      <span className="o">❦</span>
      <span className="t">{book.title}</span>
      <span className="a">{book.author}</span>
      {ex?.enabled && <div className="tp-seal"><ExLibrisSeal cfg={ex} size={120} /></div>}
    </div>
  )
}

function useGeometry() {
  const { w, h } = useViewport()
  return useMemo(() => {
    const wide = w >= 860
    if (wide) {
      const H = Math.min(h * 0.64, 520)
      const W = H * 0.67
      const cx = Math.max(w * 0.3, W / 2 + 60)
      return { wide, W, H, cx, cy: h / 2, vw: w, vh: h }
    }
    const H = Math.min(h * 0.34, 300)
    const W = H * 0.67
    return { wide, W, H, cx: w / 2, cy: 36 + H / 2 + 20, vw: w, vh: h }
  }, [w, h])
}

export function Stage({ book, origin, initial, onRead, onClosed, onEdit, onReview, onPage, onDrop, onTimer, timing, onLend }: Props) {
  const { toggleFavorite, setStatus, tbr, addToTbr, removeFromTbr, notify, settings, patchBook } = useLibrary()
  const custom = settings.customShelves ?? []
  const [shelfMenu, setShelfMenu] = useState(false)
  const manual = isManual(book)
  const tbrPos = tbr.indexOf(book.id)
  const { lite, reduce } = useLiteMotion()
  const g = useGeometry()
  const [phase, setPhase] = useState<StagePhase>(initial === 'enter' ? 'enter' : 'return')
  const fromStartRef = useRef(false)
  const [descOpen, setDescOpen] = useState(false)
  const primary = useRef<HTMLButtonElement>(null)

  // from the carousel: the page grows out of the cover and the cover appears like ink
  const sheet = origin.pose === 'sheet' && !reduce
  const { coverUrl } = useLibrary()
  const inkUrl = sheet && initial === 'enter' ? coverUrl(book) : undefined
  const [ink, setInk] = useState(!!inkUrl)
  const [bookIn, setBookIn] = useState(!(sheet && initial === 'enter'))
  const dims = useMemo(() => ({ ...bookDims(book, g.H), w: g.W, h: g.H }), [book, g.H, g.W])

  // Animated values
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const scale = useMotionValue(1)
  const rotY = useMotionValue(0)
  const rotX = useMotionValue(0)
  const open = useMotionValue(0)
  const backdrop = useMotionValue(0)
  const openVar = useTransform(open, (v) => `${v}deg`)

  const fromOrigin = (rect: DOMRect, pose: OpenOrigin['pose']) => ({
    x: rect.left + rect.width / 2 - g.cx,
    y: rect.top + rect.height / 2 - g.cy,
    scale: rect.height / g.H,
    rotY: pose === 'spine' ? 90 : pose === 'tilt' ? -18 : 0,
  })

  const openTarget = () => {
    const s = Math.min(1.3, (g.vh * 0.82) / g.H, (g.vw * 0.92) / (g.W * 2))
    // Put the spine (left edge of the scaled book) on the vertical centre line so the open spread is centred.
    return { x: g.vw / 2 - g.cx + (s * g.W) / 2, y: g.vh / 2 - g.cy, s }
  }

  useLayoutEffect(() => {
    const ctl: { stop: () => void }[] = []
    const run = (mv: MotionValue<number>, to: number | number[], o: Parameters<typeof animate>[2] = {}) => {
      const a = animate(mv, to as never, { duration: 0.8, ease: [0.22, 0.8, 0.24, 1], ...o })
      ctl.push(a)
      return a
    }
    if (initial === 'enter') {
      const o = fromOrigin(origin.rect, origin.pose)
      if (sheet) {
        backdrop.set(1)
        growSheet(origin.rect)
        // the generated covers have no picture to spread: the book simply settles in
        if (!inkUrl) setTimeout(() => setBookIn(true), 480)
        else setTimeout(() => { setBookIn(true); setTimeout(() => setInk(false), 450) }, 2100)
        setTimeout(() => setPhase('preview'), 560)
      } else if (lite) {
        scale.set(0.92); backdrop.set(0)
        run(scale, 1, { duration: 0.35 }); run(backdrop, 1, { duration: 0.3 })
        setTimeout(() => setPhase('preview'), 120)
      } else {
        x.set(o.x); y.set(o.y); scale.set(o.scale); rotY.set(o.rotY)
        run(backdrop, 1, { duration: 0.45 })
        run(x, 0, { duration: 0.85 })
        run(y, 0, { duration: 0.85 })
        run(scale, 1, { duration: 0.85 })
        run(rotY, [o.rotY, o.rotY > 0 ? 28 : -10, 0], { duration: 1.0, times: [0, 0.55, 1] })
        run(rotX, [0, 6, 0], { duration: 1.0 })
        setTimeout(() => setPhase('preview'), 520)
      }
    } else {
      // Coming back from the reader: book is open at centre, close it and fly it home.
      const t = openTarget()
      backdrop.set(1)
      if (lite) {
        setPhase('leaving')
        run(backdrop, 0, { duration: 0.3 }).then(onClosed)
      } else {
        x.set(t.x); y.set(t.y); scale.set(t.s); open.set(-178)
        ;(async () => {
          await run(open, 0, { duration: 0.7, ease: [0.4, 0, 0.2, 1] })
          await Promise.all([run(x, 0, { duration: 0.45 }), run(y, 0, { duration: 0.45 })])
          flyHome()
        })()
      }
    }
    return () => ctl.forEach((c) => c.stop())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (phase === 'preview') setTimeout(() => primary.current?.focus({ preventScroll: true }), 350)
  }, [phase])

  // phone: pull the page down from the top to put the book back
  const stageEl = useRef<HTMLDivElement>(null)
  const pull = useRef<{ y0: number; dy: number } | null>(null)
  const setPull = (dy: number, animated = false) => {
    const el = stageEl.current
    if (!el) return
    el.style.setProperty('--pull', `${dy}px`)
    el.classList.toggle('pull-back', animated)
  }
  const onTouchStart = (e: React.TouchEvent) => {
    if (g.wide || phase !== 'preview' || (stageEl.current?.scrollTop ?? 0) > 0) return
    if ((e.target as HTMLElement).closest('button, a, select, input, textarea')) return
    pull.current = { y0: e.touches[0].clientY, dy: 0 }
  }
  const onTouchMove = (e: React.TouchEvent) => {
    const p = pull.current
    if (!p) return
    const dy = e.touches[0].clientY - p.y0
    if (dy < 0 || (stageEl.current?.scrollTop ?? 0) > 0) { pull.current = null; setPull(0, true); return }
    p.dy = dy
    setPull(dy * 0.55)
    backdrop.set(Math.max(0.35, 1 - dy / 500))
  }
  const onTouchEnd = () => {
    const p = pull.current
    pull.current = null
    if (!p) return
    if (p.dy > 120) { haptic('tap'); setPull(0, true); flyHome() }
    else { setPull(0, true); animate(backdrop, 1, { duration: 0.25 }) }
  }

  /** The sheet (the whole stage) unfolds from a rectangle on screen, straightening as it grows. */
  function growSheet(r: DOMRect, back = false) {
    const el = stageEl.current
    if (!el || typeof el.animate !== 'function') return Promise.resolve()
    const vw = window.innerWidth, vh = window.innerHeight
    const small = `inset(${r.top}px ${vw - r.right}px ${vh - r.bottom}px ${r.left}px round 3px)`
    const full = 'inset(0px 0px 0px 0px round 0px)'
    el.style.transformOrigin = `${r.left + r.width / 2}px ${r.top + r.height / 2}px`
    const a = el.animate(
      back ? [{ clipPath: full, transform: 'rotate(0deg)' }, { clipPath: small, transform: 'rotate(-4.5deg)' }] : [{ clipPath: small, transform: 'rotate(-4.5deg)' }, { clipPath: full, transform: 'rotate(0deg)' }],
      { duration: back ? 850 : 1050, easing: 'cubic-bezier(.76,0,.18,1)', fill: 'both' },
    )
    return a.finished.then(() => undefined, () => undefined)
  }

  function flyHome() {
    // back into the carousel: the sheet folds into the cover it came from
    const cover = Array.from(document.querySelectorAll<HTMLElement>(`[data-pose="sheet"][data-book-id="${CSS.escape(book.id)}"]`))
      .map((el) => el.getBoundingClientRect()).find((r) => r.width > 20 && r.bottom > 0 && r.top < g.vh)
    if (cover && !reduce) {
      setPhase('leaving')
      growSheet(cover, true).then(onClosed)
      return
    }
    setPhase('leaving')
    // The same book can appear on the desk and on a shelf; fly to whichever copy is on screen.
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(`[data-book-id="${CSS.escape(book.id)}"]`)).map((el) => {
      const target = el.classList.contains('desk-item') ? el.querySelector<HTMLElement>('.desk-book') : el
      return { el, rect: target?.getBoundingClientRect() }
    })
    const hit = candidates.find((c) => c.rect && c.rect.width > 0 && c.rect.bottom > 0 && c.rect.top < g.vh)
    const el = hit?.el
    const rect = hit?.rect
    const onScreen = !!hit
    if (lite || !onScreen) {
      animate(backdrop, 0, { duration: 0.3 })
      animate(scale, 0.9, { duration: 0.3 })
      setTimeout(onClosed, 300)
      return
    }
    const o = fromOrigin(rect!, el?.classList.contains('desk-item') || el?.dataset.pose === 'face' ? 'tilt' : el?.classList.contains('coll-cover') ? 'flat' : 'spine')
    const opts = { duration: 0.75, ease: [0.5, 0, 0.2, 1] as [number, number, number, number] }
    animate(backdrop, 0, { duration: 0.6 })
    animate(x, o.x, opts)
    animate(y, o.y, opts)
    animate(scale, o.scale, opts)
    animate(rotY, o.rotY, opts).then(onClosed)
  }

  async function read(fromStart: boolean) {
    fromStartRef.current = fromStart
    setPhase('opening')
    if (lite) {
      await animate(scale, 1.05, { duration: 0.25 })
      onRead(fromStart)
      return
    }
    const t = openTarget()
    const ease = [0.45, 0, 0.2, 1] as [number, number, number, number]
    await Promise.all([
      animate(x, t.x, { duration: 0.6, ease }),
      animate(y, t.y, { duration: 0.6, ease }),
      animate(scale, t.s, { duration: 0.6, ease }),
      animate(rotX, 0, { duration: 0.3 }),
    ])
    await animate(open, -178, { duration: 0.95, ease: [0.55, 0.05, 0.25, 1] })
    onRead(fromStart)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && phase === 'preview') flyHome()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const hasReview = !!book.review && (book.review.rating > 0 || !!book.review.text || !!book.review.url)
  const hasProgress = !!book.progress && (book.progress.page ?? 0) > 1 && book.status !== 'terminado'
  const showPreview = phase === 'preview'
  const pct = Math.round((book.progress?.percent ?? 0) * 100)
  const previewStyle: React.CSSProperties = g.wide
    ? { left: g.cx + g.W / 2 + 64, top: '50%', translate: '0 -50%', width: Math.min(480, g.vw - (g.cx + g.W / 2 + 64) - 40) }
    : { left: 0, right: 0, top: g.cy + g.H / 2 + 34, paddingBottom: 'calc(40px + env(safe-area-inset-bottom, 0px))', margin: '0 auto' }

  return (
    <div ref={stageEl} className={`stage${sheet || origin.pose === 'sheet' ? ' from-cover' : ''}`} role="dialog" aria-modal="true" aria-label={`Vista previa de ${book.title}`} style={{ overflowY: g.wide ? 'hidden' : 'auto' }} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
      {!g.wide && phase === 'preview' && <span className="stage-grab" aria-hidden />}
      <motion.div className="stage-backdrop" style={{ opacity: backdrop, minHeight: g.wide ? undefined : '100%' }} onClick={() => phase === 'preview' && flyHome()} />

      <div className="stage-book" style={{ left: g.cx - g.W / 2, top: g.cy - g.H / 2, width: g.W, height: g.H }}>
        {ink && inkUrl && <InkCover url={inkUrl} w={g.W} h={g.H} />}
        <motion.div className={bookIn ? 'book-in' : 'book-wait'} style={{ x, y, scale, rotateY: rotY, rotateX: rotX, transformStyle: 'preserve-3d', width: g.W, height: g.H, transformOrigin: '50% 50%' }}>
          <motion.div style={{ '--open': openVar, transformStyle: 'preserve-3d' } as never}>
            <Book3D book={book} dims={dims} innerPage={<TitlePage book={book} />} />
          </motion.div>
          <div className="stage-shadow" />
        </motion.div>
      </div>

      {(phase === 'preview' || phase === 'enter') && (
        <motion.div
          className={`preview${showPreview ? ' shown' : ''}${sheet ? ' lines-in' : ''}`}
          style={previewStyle}
          initial={sheet ? { opacity: 1 } : { opacity: 0, x: g.wide ? 24 : 0, y: g.wide ? 0 : 16 }}
          animate={sheet ? { opacity: showPreview ? 1 : 0 } : showPreview ? { opacity: 1, x: 0, y: 0 } : { opacity: 0 }}
          transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
        >
          <div className="eyebrow cat">{book.category || 'Sin categoría'}</div>
          <h2>{book.title}</h2>
          <div className="by">de <em>{book.author || 'Autor desconocido'}</em></div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={`status-pill st-${book.status}`}>{STATUS_LABEL[book.status]}</span>
            <button className="chip" aria-pressed={book.favorite} onClick={() => toggleFavorite(book.id)}>
              <Heart size={13} filled={book.favorite} /> {book.favorite ? 'Favorito' : 'Marcar favorito'}
            </button>
          </div>
          {book.description && <p className={`desc${!g.wide && !descOpen && book.description.length > 280 ? ' clamped' : ''}`}>{book.description}</p>}
          {book.description && !g.wide && book.description.length > 280 && (
            <button className="desc-more" onClick={() => setDescOpen((v) => !v)} aria-expanded={descOpen}>{descOpen ? 'Ver menos' : 'Leer descripción completa'}</button>
          )}
          <dl className="facts">
            {book.pages ? <div><dt>Páginas</dt><dd>{book.format === 'pdf' || book.format === 'catalogo' || book.format === 'fisico' ? book.pages : `≈ ${book.pages}`}</dd></div> : null}
            {book.isbn ? <div><dt>ISBN</dt><dd>{book.isbn}</dd></div> : null}
            {book.volume ? <div><dt>Tomo</dt><dd>{book.volume}</dd></div> : null}
            {book.publisher ? <div><dt>Editorial</dt><dd>{book.publisher}</dd></div> : null}
            {book.year ? <div><dt>Publicado</dt><dd>{book.year < 0 ? `${-book.year} a. C.` : book.year}</dd></div> : null}
            <div><dt>Formato</dt><dd>{manual ? editionLabel(book) : book.format === 'demo' ? 'Edición de muestra' : book.format === 'catalogo' ? 'Sin archivo' : book.format.toUpperCase()}{book.fileSize ? ` · ${fmtSize(book.fileSize)}` : ''}</dd></div>
            <div><dt>Añadido</dt><dd>{relTime(book.addedAt)}</dd></div>
            {book.progress ? <div><dt>Progreso</dt><dd>{pct}% · pág. {book.progress.page}</dd></div> : null}
          </dl>
          {book.status === 'abandonado' && book.dropped && (
            <div className="dropped-note">
              <span className="rt-label">Lo dejaste {book.dropped.page ? `en la página ${book.dropped.page}` : ''} · {relTime(book.dropped.at)}</span>
              <span>{DROP_REASONS.find((r) => r.key === book.dropped!.reason)?.label}{book.dropped.note ? ` — “${book.dropped.note}”` : ''}</span>
            </div>
          )}
          {book.status === 'terminado' && (
            <button className="review-teaser" onClick={onReview}>
              <span className="rt-label">{hasReview ? 'Mi reseña' : 'Lo terminaste · ¿qué te pareció?'}</span>
              {book.review?.rating ? <Stars value={book.review.rating} size={18} /> : null}
              {book.review?.text ? <span className="rt-text">“{book.review.text}”</span> : null}
              {book.review?.url && !book.review.text ? <span className="rt-text">Reseña publicada en línea</span> : null}
              <span className="rt-cta">{hasReview ? 'Ver reseña, calificación y tiempo de lectura' : 'Calificar y escribir reseña'} →</span>
            </button>
          )}
          {onLend && book.loan && <LoanCard book={book} onEdit={onLend} />}
          <div className="preview-actions">
            {manual ? (
              book.status === 'leyendo' ? (
                <>
                  <button ref={primary} className="btn btn-gold" onClick={onPage}><BookOpen size={16} /> Anotar mi página</button>
                  {onTimer && <button className="btn" onClick={onTimer}><Timer size={16} /> Cronometrar lectura</button>}
                  {timing && <p className="stage-timing" style={{ flexBasis: '100%' }}><i aria-hidden />Cronometrando esta lectura · al anotar tu página se guarda el tiempo.</p>}
                </>
              ) : book.status === 'terminado' ? null : (
                <button ref={primary} className="btn btn-gold" onClick={() => { setStatus(book.id, 'leyendo'); notify(book.status === 'abandonado' ? '¡Segunda oportunidad! Anota tu página cuando quieras.' : '¡A leer! Anota tu página cuando quieras.') }}><BookOpen size={16} /> {book.status === 'abandonado' ? 'Retomarlo' : 'Empezar a leer'}</button>
              )
            ) : book.format === 'catalogo' ? (
              <button ref={primary} className="btn btn-gold" onClick={onEdit}><BookOpen size={16} /> Añadir archivo para leer</button>
            ) : hasProgress && book.status === 'abandonado' ? (
              <button ref={primary} className="btn btn-gold" onClick={() => read(false)}><BookOpen size={16} /> Retomar donde lo dejé</button>
            ) : hasProgress ? (
              <>
                <button ref={primary} className="btn btn-gold" onClick={() => read(false)}><BookOpen size={16} /> Continuar leyendo</button>
                <button className="btn" onClick={() => read(true)}>Leer desde el inicio</button>
              </>
            ) : (
              <button ref={primary} className="btn btn-gold" onClick={() => read(true)}><BookOpen size={16} /> Leer libro</button>
            )}
            <button className="btn" onClick={flyHome}><ChevronLeft size={16} /> Volver a la biblioteca</button>
          </div>
          <div className="preview-actions" style={{ marginTop: 0 }}>
            <label className="sr-only" htmlFor="pv-status">Estado de lectura</label>
            <select id="pv-status" className="select" value={book.status} onChange={(e) => (e.target.value === 'abandonado' ? onDrop() : setStatus(book.id, e.target.value as Status))}>
              <option value="pendiente">Pendiente</option>
              <option value="leyendo">Leyendo</option>
              <option value="terminado">Terminado</option>
              <option value="abandonado">Abandonado</option>
            </select>
            {(book.status === 'pendiente' || book.status === 'abandonado') && (
              <button className="chip" aria-pressed={tbrPos >= 0} onClick={() => (tbrPos >= 0 ? (removeFromTbr(book.id), notify('Quitado de «Por leer»')) : (addToTbr(book.id), notify(`En «Por leer», puesto ${tbr.length + 1}`)))}>
                {tbrPos >= 0 ? `✓ Por leer · ${tbrPos + 1}º` : '+ Por leer'}
              </button>
            )}
            <button className="chip" onClick={onEdit}><Edit size={13} /> Editar datos</button>
            {custom.length > 0 && <button className="chip" aria-expanded={shelfMenu} onClick={() => setShelfMenu((v) => !v)}>Estantes{book.shelves?.length ? ` · ${book.shelves.filter((x) => custom.includes(x)).length}` : ''}</button>}
            {book.status === 'leyendo' && <button className="chip" onClick={onDrop}>Dejar este libro</button>}
            {onLend && lendable(book) && !book.loan && <button className="chip" onClick={onLend}>Prestar</button>}
            {book.sourceUrl && <a className="chip" href={book.sourceUrl} target="_blank" rel="noopener noreferrer">Ver origen ↗</a>}
          </div>
          {shelfMenu && custom.length > 0 && (
            <div className="filters shelf-menu" role="group" aria-label="Mis estantes">
              {custom.map((c) => {
                const on = !!book.shelves?.includes(c)
                return <button key={c} className="chip" aria-pressed={on} onClick={() => { patchBook(book.id, { shelves: on ? book.shelves!.filter((x) => x !== c) : [...(book.shelves ?? []), c] }); notify(on ? `Quitado de «${c}»` : `En «${c}»`) }}>{on ? '✓ ' : '+ '}{c}</button>
              })}
            </div>
          )}
          {book.format === 'catalogo' && <p className="catalog-note">Este libro todavía no tiene archivo. Sube el EPUB o PDF para poder leerlo aquí.</p>}
        </motion.div>
      )}

      {phase === 'preview' && (
        <button className="icon-btn stage-close" onClick={flyHome} aria-label="Cerrar vista previa"><Close /></button>
      )}
    </div>
  )
}

const BLOBS: [number, number, number][] = [[0.32, 0.37, 0], [0.72, 0.67, 120], [0.53, 0.13, 220], [0.19, 0.84, 300], [0.84, 0.28, 360], [0.55, 0.96, 420], [0.49, 0.52, 180]]

/** The cover spreading in like ink: growing blots, their edges torn by turbulence. */
function InkCover({ url, w, h }: { url: string; w: number; h: number }) {
  const ref = useRef<SVGGElement>(null)
  const id = `ink${useId().replace(/[^a-z0-9]/gi, '')}`
  useEffect(() => {
    let raf = 0
    const t0 = performance.now() + 520
    const R = Math.max(w, h) * 0.8
    const tick = (now: number) => {
      const t = now - t0
      const cs = ref.current?.children
      if (cs) BLOBS.forEach(([, , delay], i) => {
        const p = Math.min(1, Math.max(0, (t - delay) / 1600))
        cs[i]?.setAttribute('r', (R * (1 - Math.pow(1 - p, 3))).toFixed(1))
      })
      if (t < 2100) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [w, h])
  return (
    <svg className="ink-cover" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <defs>
        <filter id={`${id}f`} x="-30%" y="-30%" width="160%" height="160%">
          <feTurbulence type="fractalNoise" baseFrequency={(5.2 / w).toFixed(4)} numOctaves="3" seed="7" />
          <feDisplacementMap in="SourceGraphic" scale={w * 0.25} xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" x={-w} y={-h} width={w * 3} height={h * 3}>
          <g ref={ref} filter={`url(#${id}f)`}>{BLOBS.map(([x, y], i) => <circle key={i} cx={x * w} cy={y * h} r="0" fill="#fff" />)}</g>
        </mask>
      </defs>
      <image href={url} x="0" y="0" width={w} height={h} preserveAspectRatio="xMidYMid slice" mask={`url(#${id}m)`} />
    </svg>
  )
}
