import { Suspense, lazy, useMemo, useState } from 'react'
import type { Book, Status } from '../types'
import { useLibrary } from '../state/library'
import { Book3D, Cover, bookDims } from './BookArt'
import { greeting, relTime, useMedia } from '../lib/hooks'
import { ChevronRight, Heart, Plus } from './Icons'
import type { Filters } from '../lib/filters'
import { staleBook, weeksSince } from '../lib/books'
import { TbrNext } from './TbrNext'
import { StreakWidget } from './Streak'
import { genreOf } from '../lib/genres'
import type { HomeSection, ShelfPrefs } from '../types'
import { LoansSection } from './Loans'
import { TeaserSkeleton } from './Skeleton'
import { WhenVisible } from './WhenVisible'
import { EmptyArt } from './EmptyArt'
import { Carousel, PillTabs } from './Carousel'

// the suggestions catalogue is loaded after the shelf is on screen
const RecsTeaser = lazy(() => import('./Recs').then((m) => ({ default: m.RecsTeaser })))

export interface OpenOrigin {
  rect: DOMRect
  /** sheet: from the carousel cover — the page grows out of it */
  pose: 'spine' | 'tilt' | 'flat' | 'sheet'
}

interface Props {
  visible: Book[]
  filters: Filters
  setFilters: (f: Filters) => void
  selectedId?: string
  onOpen: (b: Book, origin: OpenOrigin) => void
  onAdd: () => void
  onCollection: () => void
  onStart: (b: Book) => void
  onTbr: () => void
  onDrop: (b: Book) => void
  onRecs: () => void
  onYear: () => void
  onGoals: () => void
  /** open the reader straight away (the ▶ on the carousel) */
  onRead?: (b: Book) => void
}

export function Library({ visible: all, filters, setFilters, selectedId, onOpen, onAdd, onCollection, onStart, onTbr, onDrop, onRecs, onYear, onGoals, onRead }: Props) {
  const { books: allBooks, settings, updateSettings, patchBook, setStatus, addToTbr, notify } = useLibrary()
  // abandoned books live in the collection, not on the shelf
  const books = useMemo(() => allBooks.filter((b) => b.status !== 'abandonado'), [allBooks])
  const visible = useMemo(() => all.filter((b) => b.status !== 'abandonado'), [all])
  const stale = useMemo(() => staleBook(books), [books])
  const small = useMedia('(max-width: 640px)')

  const reading = useMemo(
    () => books
      .filter((b) => b.status === 'leyendo' || (b.progress && b.status === 'pendiente' && b.format !== 'fisico'))
      .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
      .slice(0, 4),
    [books],
  )
  const finished = books.filter((b) => b.status === 'terminado').length
  const filtering = filters.q || filters.status !== 'todos' || filters.category || filters.author || filters.fav || filters.shelf || filters.loaned

  // paper books get their own bookcase; books read in another app (Kindle…) stay with the digital ones
  const isPaper = (b: Book) => b.format === 'fisico' && !b.app
  const shelfPrefs = settings.shelf ?? { group: 'categoria', sort: 'reciente', decor: ['planta', 'pila'] }
  const custom = settings.customShelves ?? []
  const group = (list: Book[]) => groupBooks(list, shelfPrefs, custom)
  const digitalShelves = useMemo(() => group(visible.filter((b) => !isPaper(b))), [visible, shelfPrefs, custom]) // eslint-disable-line react-hooks/exhaustive-deps
  const paperShelves = useMemo(() => group(visible.filter(isPaper)), [visible, shelfPrefs, custom]) // eslint-disable-line react-hooks/exhaustive-deps
  const nDigital = digitalShelves.reduce((n, [, l]) => n + l.length, 0)
  const nPaper = paperShelves.reduce((n, [, l]) => n + l.length, 0)
  const view = shelfPrefs.view ?? 'carrusel'
  const setView = (v: 'carrusel' | 'cuadricula') => updateSettings({ shelf: { ...shelfPrefs, view: v } })
  // the carousel shows one collection at a time: digital books, or the paper ones
  const [kind, setKind] = useState<'digital' | 'papel'>('digital')
  const shownKind = nDigital === 0 ? 'papel' : nPaper === 0 ? 'digital' : kind
  const row = useMemo(() => {
    const gs = shownKind === 'papel' ? paperShelves : digitalShelves
    const list: Book[] = []
    const groups: { name: string; start: number }[] = []
    for (const [name, l] of gs) { if (name) groups.push({ name, start: list.length }); list.push(...l) }
    return { books: list, groups }
  }, [shownKind, paperShelves, digitalShelves])

  const name = settings.readerName.trim()
  const lead = reading[0]
  // the carousel opens on the book just closed, or the one being read
  const focusId = selectedId ?? lead?.id
  const order: HomeSection[] = settings.home?.order ?? ['racha', 'mesa', 'prestados', 'siguiente', 'parati', 'resumen']
  const hidden = new Set(settings.home?.hidden ?? [])

  return (
    <>
      <section className="welcome">
        <div>
          <div className="eyebrow">{new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          <h1><span className="mk">{greeting()}</span>{name ? <>, <em>{name}</em></> : null}.</h1>
          <span className="hand-note" aria-hidden>{books.length ? '¿qué leemos hoy?' : '¡tu primera página te espera!'}</span>
          <p>
            {books.length === 0
              ? 'Tu biblioteca está vacía. Añade un EPUB o un PDF, o escanea un libro de papel, y aparecerá en la estantería.'
              : lead
                ? <>Tienes <em>{lead.title}</em> {lead.progress?.page ? <>abierto por la página {lead.progress.page}</> : 'entre manos'}. Desliza los lomos para hojear otro.</>
                : window.matchMedia?.('(hover: none)').matches
                  ? 'Desliza la fila de lomos y toca la portada para abrir el libro.'
                  : 'Arrastra la fila de lomos o usa las flechas; haz clic en la portada para abrirla.'}
          </p>
        </div>
        {!hidden.has('resumen') && <div className="stats" aria-label="Resumen de la biblioteca">
          <div className="stat"><b>{books.length}</b><span>libros</span></div>
          <div className="stat"><b>{reading.length}</b><span>en curso</span></div>
          <div className="stat"><b>{finished}</b><span>terminados</span></div>
        </div>}
      </section>

      {stale && !filtering && (
        <div className="nudge fade-up" role="status">
          <p>Hace {weeksSince(stale)} semanas que no abres <em>{stale.title}</em>. ¿Cómo va?</p>
          <div className="nudge-acts">
            <button className="chip" onClick={() => { patchBook(stale.id, { nudgeAfter: Date.now() + 21 * 86400000 }); notify('Perfecto, sigue en tu mesa') }}>Lo sigo leyendo</button>
            <button className="chip" onClick={() => { setStatus(stale.id, 'pendiente'); addToTbr(stale.id, 'start'); notify('En pausa: quedó primero en «Por leer»') }}>Pausarlo</button>
            <button className="chip" onClick={() => onDrop(stale)}>Dejarlo</button>
          </div>
        </div>
      )}

      {!filtering && order.filter((sec) => !hidden.has(sec)).map((sec) => {
        if (sec === 'racha') return books.length > 0 ? <StreakWidget key="racha" onYear={onYear} onGoals={onGoals} /> : null
        if (sec === 'siguiente') return books.length > 0 ? <section key="siguiente" aria-label="Siguiente lectura"><TbrNext onStart={onStart} onOpen={onTbr} /></section> : null
        if (sec === 'parati') return <WhenVisible key="parati" placeholder={<TeaserSkeleton />}><Suspense fallback={<TeaserSkeleton />}><RecsTeaser onOpen={onRecs} /></Suspense></WhenVisible>
        if (sec === 'prestados') return <LoansSection key="prestados" onOpen={onOpen} small={small} />
        if (sec === 'mesa' && reading.length > 0) return (
          <div key="mesa">
          <section aria-labelledby="desk-h">
                    <div className="section-head">
                      <h2 id="desk-h">Sobre la <i>mesa</i></h2>
                      <span className="eyebrow">Lectura actual</span>
                    </div>
                    <div className="desk">
                      {reading.map((b) => {
                        const dims = bookDims(b, small ? 130 : 160)
                        const pct = Math.round((b.progress?.percent ?? 0) * 100)
                        return (
                          <button
                            key={b.id}
                            className="desk-item"
                            data-book-id={b.id}
                            onClick={(e) => onOpen(b, { rect: (e.currentTarget.querySelector('.desk-book') as HTMLElement).getBoundingClientRect(), pose: 'tilt' })}
                            aria-label={`Continuar leyendo ${b.title}, ${pct}% leído`}
                          >
                            <div className="desk-book" style={{ width: dims.w, height: dims.h, visibility: selectedId === b.id ? 'hidden' : undefined }}>
                              <Book3D book={b} dims={dims} />
                            </div>
                            <div className="desk-meta">
                              <h3>{b.title}</h3>
                              <div className="by">{b.author}</div>
                              <div className="meter" aria-hidden><i style={{ width: `${pct}%` }} /></div>
                              <div className="pct"><span>{pct}%</span><span>{b.lastOpenedAt ? relTime(b.lastOpenedAt) : ''}</span></div>
                              <span className="go">Continuar <ChevronRight size={14} /></span>
                            </div>
                          </button>
                        )
                      })}
                      <div className="desk-ledge" />
                    </div>
                  </section>
          </div>
        )
        return null
      })}

      <section aria-labelledby="shelves-h" className="shelf-section">
        <div className="section-head">
          <h2 id="shelves-h">
            {filtering ? <>Resultados <i>({visible.length})</i></> : <>La <i>estantería</i></>}
          </h2>
          <div className="head-acts">
            {books.length > 0 && (
              <div className="view-switch" role="radiogroup" aria-label="Cómo ver la estantería">
                <button role="radio" aria-checked={view === 'carrusel'} onClick={() => setView('carrusel')} aria-label="Fila de lomos" title="Fila de lomos"><SpinesIcon /></button>
                <button role="radio" aria-checked={view === 'cuadricula'} onClick={() => setView('cuadricula')} aria-label="Cuadrícula de portadas" title="Cuadrícula de portadas"><GridIcon /></button>
              </div>
            )}
            <button className="chip" onClick={onCollection}>Ver colección completa <ChevronRight size={14} /></button>
          </div>
        </div>
        {books.length > 0 && <FilterBar filters={filters} setFilters={setFilters} />}

        {books.length === 0 ? (
          <div className="shelf-empty">
            <GhostRow />
            <div className="empty-state">
              <h3>Los estantes esperan su primer libro</h3>
              <p>Sube un EPUB o un PDF, o escanea el código de barras de un libro de papel. Leeremos su título, autor y portada para colocarlo en su sitio.</p>
              <p className="empty-tip">Tus libros se guardan solo en este dispositivo. ¿No tienes un EPUB a mano? Hay clásicos gratuitos y legales en <a href="https://www.gutenberg.org/browse/languages/es" target="_blank" rel="noopener noreferrer">Project Gutenberg</a>.</p>
              <button className="btn btn-gold" onClick={onAdd}><Plus size={16} /> Añadir libro</button>
            </div>
          </div>
        ) : visible.length === 0 ? (
          <div className="shelf-empty">
            <div className="empty-state">
              <EmptyArt kind="search" />
              <h3>Ningún libro coincide</h3>
              <p>Prueba con otra palabra o quita algún filtro.</p>
              <button className="btn" onClick={() => setFilters({ q: '', status: 'todos', category: '', author: '', fav: false, shelf: undefined })}>Quitar filtros</button>
            </div>
          </div>
        ) : (
          <>
            {nDigital > 0 && nPaper > 0 && (
              <div className="shelf-switch" role="radiogroup" aria-label="Qué libros ver">
                <button role="radio" aria-checked={kind === 'digital'} className="box sc" onClick={() => setKind('digital')}>Digitales <span>{nDigital}</span></button>
                <button role="radio" aria-checked={kind === 'papel'} className="box sc" onClick={() => setKind('papel')}>Físicos <span>{nPaper}</span></button>
              </div>
            )}
            {view === 'cuadricula' ? (
              <CoverGrid key={shownKind} books={row.books} groups={row.groups} onOpen={onOpen} />
            ) : (
            <Carousel
              key={shownKind}
              label={shownKind === 'papel' ? 'Libros físicos' : 'Libros digitales'}
              books={row.books}
              groups={row.groups}
              focusId={focusId}
              onOpen={onOpen}
              onRead={onRead}
            />
            )}
          </>
        )}
      </section>
    </>
  )
}


const hueOf = (hex: string) => {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  if (!d) return 400 + max // greys after the colours, light to dark
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (h * 60 + 360) % 360
}

/** Shelves grouped and ordered the way the reader chose (Preferencias → Estantería). */
function groupBooks(list: Book[], prefs: ShelfPrefs, custom: string[]): [string, Book[]][] {
  const keyOf = (b: Book): string => {
    switch (prefs.group) {
      case 'genero': return genreOf(b)
      case 'autor': return (b.author || 'Autor desconocido').split(/,| y /)[0].trim()
      case 'estante': return b.shelves?.find((x) => custom.includes(x)) ?? 'Sin estante'
      case 'ninguno': return ''
      default: return b.category || 'Sin categoría'
    }
  }
  const sorters: Record<ShelfPrefs['sort'], (a: Book, b: Book) => number> = {
    titulo: (a, b) => a.title.localeCompare(b.title, 'es'),
    autor: (a, b) => a.author.localeCompare(b.author, 'es') || a.title.localeCompare(b.title, 'es'),
    reciente: (a, b) => b.addedAt - a.addedAt,
    color: (a, b) => hueOf(a.palette.bg) - hueOf(b.palette.bg),
    altura: (a, b) => b.heightRatio - a.heightRatio,
  }
  const m = new Map<string, Book[]>()
  for (const b of list) { const k = keyOf(b); m.set(k, [...(m.get(k) ?? []), b]) }
  const groups = [...m.entries()].map(([k, l]) => [k, l.sort(sorters[prefs.sort])] as [string, Book[]])
  if (prefs.group === 'estante') return groups.sort((a, b) => (custom.indexOf(a[0]) + 1 || 999) - (custom.indexOf(b[0]) + 1 || 999))
  return groups.sort((a, b) => a[0].localeCompare(b[0], 'es'))
}

export function FilterBar({ filters, setFilters, withDropped }: { filters: Filters; setFilters: (f: Filters) => void; withDropped?: boolean }) {
  const { books: every, settings } = useLibrary()
  const custom = settings.customShelves ?? []
  const books = withDropped ? every : every.filter((b) => b.status !== 'abandonado')
  const categories = [...new Set(books.map((b) => b.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'))
  const authors = [...new Set(books.map((b) => b.author).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'))
  const count = (s: Status) => books.filter((b) => b.status === s).length
  const loaned = every.filter((b) => b.loan).length
  const opts: { v: Filters['status']; l: string; n?: number }[] = [
    { v: 'todos', l: 'Todos', n: books.length },
    { v: 'leyendo', l: 'Leyendo', n: count('leyendo') },
    { v: 'pendiente', l: 'Pendientes', n: count('pendiente') },
    { v: 'terminado', l: 'Terminados', n: count('terminado') },
    ...(withDropped && count('abandonado') ? [{ v: 'abandonado' as const, l: 'Abandonados', n: count('abandonado') }] : []),
  ]
  return (
    <div className="filters" role="group" aria-label="Filtros">
      <PillTabs label="Estado de lectura" items={opts.map((o) => `${o.l} ${o.n ?? ''}`.trim())} active={Math.max(0, opts.findIndex((o) => o.v === filters.status))} onPick={(i) => setFilters({ ...filters, status: opts[i].v })} />
      <button className="chip" aria-pressed={filters.fav} onClick={() => setFilters({ ...filters, fav: !filters.fav })}>
        <Heart size={13} filled={filters.fav} /> Favoritos
      </button>
      {(loaned > 0 || filters.loaned) && (
        <button className="chip" aria-pressed={!!filters.loaned} onClick={() => setFilters({ ...filters, loaned: !filters.loaned })}>
          Prestados <span className="n">{loaned}</span>
        </button>
      )}
      <span className="sep hide-sm" />
      <label className="sr-only" htmlFor="f-cat">Género o categoría</label>
      <select id="f-cat" className="select" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })}>
        <option value="">Todos los géneros</option>
        {categories.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <label className="sr-only" htmlFor="f-author">Autor</label>
      <select id="f-author" className="select" value={filters.author} onChange={(e) => setFilters({ ...filters, author: e.target.value })}>
        <option value="">Todos los autores</option>
        {authors.map((a) => <option key={a} value={a}>{a}</option>)}
      </select>
      {custom.length > 0 && (
        <>
          <label className="sr-only" htmlFor="f-shelf">Mis estantes</label>
          <select id="f-shelf" className="select" value={filters.shelf ?? ''} onChange={(e) => setFilters({ ...filters, shelf: e.target.value || undefined })}>
            <option value="">Todos mis estantes</option>
            {custom.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </>
      )}
    </div>
  )
}

const SpinesIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M4 5h3v14H4zM9 5h3v14H9z" /><path d="m14.5 6.5 5-1.2 2.6 12.4-5 1.1z" /></svg>
const GridIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden><rect x="4" y="4" width="6.5" height="7" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="7" rx="1.5" /><rect x="4" y="13" width="6.5" height="7" rx="1.5" /><rect x="13.5" y="13" width="6.5" height="7" rx="1.5" /></svg>

/** An empty row of spines, drawn in outline, waiting for books. */
function GhostRow() {
  const hs = [74, 88, 66, 92, 80, 70, 86]
  return (
    <div className="ghost-row" aria-hidden>
      {hs.map((h, i) => <i key={i} style={{ height: `${h}%`, width: 18 + ((i * 7) % 14) }} />)}
      <b />
    </div>
  )
}

/** The library as a grid of covers, in the same sections as the carousel. */
function CoverGrid({ books, groups, onOpen }: { books: Book[]; groups: { name: string; start: number }[]; onOpen: Props['onOpen'] }) {
  const parts = groups.length > 1 ? groups.map((g, i) => ({ name: g.name, list: books.slice(g.start, groups[i + 1]?.start ?? books.length) })) : [{ name: '', list: books }]
  return (
    <div className="cover-grid-wrap">
      {parts.map((p) => (
        <section key={p.name || 'all'} className="cg-part" aria-label={p.name || 'Libros'}>
          {p.name && <h3 className="cg-head">{p.name} <span>{p.list.length}</span></h3>}
          <ul className="cover-grid" role="list">
            {p.list.map((b) => {
              const pct = b.status === 'leyendo' && b.progress ? Math.round(b.progress.percent * 100) : null
              return (
                <li key={b.id}>
                  <button
                    className="cg-item"
                    onClick={(e) => onOpen(b, { rect: (e.currentTarget.querySelector('.cg-cover') as HTMLElement).getBoundingClientRect(), pose: 'flat' })}
                    aria-label={`${b.title}, de ${b.author || 'autor desconocido'}. Abrir vista previa`}
                  >
                    <span className={`cg-cover coll-cover shelf-book${b.loan ? ' loaned' : ''}`} data-book-id={b.id}>
                      <Cover book={b} />
                      {b.favorite && <Heart className="cg-fav" size={14} filled />}
                      {pct != null && <span className="cg-meter"><i style={{ width: `${pct}%` }} /></span>}
                    </span>
                    <b>{b.title}</b>
                    <span>{b.author || 'Autor desconocido'}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
