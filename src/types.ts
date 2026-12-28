export type Status = 'pendiente' | 'leyendo' | 'terminado' | 'abandonado'
/** fisico: a paper copy the reader owns; progress is entered by hand */
export type BookFormat = 'epub' | 'pdf' | 'demo' | 'catalogo' | 'fisico'

export type DropReason = 'no-engancho' | 'estilo' | 'momento' | 'lento' | 'contenido' | 'otro'

export const DROP_REASONS: { key: DropReason; label: string }[] = [
  { key: 'no-engancho', label: 'No me enganchó' },
  { key: 'estilo', label: 'No me gustó el estilo' },
  { key: 'momento', label: 'No es el momento' },
  { key: 'lento', label: 'Muy largo o lento' },
  { key: 'contenido', label: 'Contenido que no esperaba' },
  { key: 'otro', label: 'Otro motivo' },
]

export interface Palette {
  bg: string
  fg: string
  accent: string
}

export interface Progress {
  /** Flowing books: chapter index + position inside the chapter (0..1). PDF: chapter = 0, page = page index. */
  chapter: number
  ratio: number
  page: number
  total: number
  percent: number
  updatedAt: number
}

export type NoteColor = 'amarillo' | 'rosa' | 'verde' | 'azul'

export interface Note {
  id: string
  /** flowing books: chapter index (-1 = title page) + position inside the chapter (0..1) */
  chapter: number
  ratio: number
  /** PDF: page index */
  page?: number
  /** horizontal / vertical position on the page, 0..1 */
  x: number
  y: number
  text: string
  color: NoteColor
  createdAt: number
  updatedAt: number
}

export interface Highlight {
  id: string
  chapter: number
  /** index of the paragraph (block element) inside the chapter */
  block: number
  color: NoteColor
  text: string
  createdAt: number
}

export interface Book {
  id: string
  title: string
  author: string
  description: string
  category: string
  format: BookFormat
  fileName?: string
  fileSize?: number
  addedAt: number
  pages?: number
  status: Status
  favorite: boolean
  progress?: Progress
  coverBlob?: Blob
  /** photo of the real spine (paper books): painted on the shelf */
  spineBlob?: Blob
  /** width ÷ height of the real spine and cover, from the photos: the 3D book takes their shape */
  spineRatio?: number
  coverRatio?: number
  palette: Palette
  /** 0..1, varies the height of the book on the shelf */
  heightRatio: number
  lastOpenedAt?: number
  finishedAt?: number
  notes?: Note[]
  highlights?: Highlight[]
  /** first time the book was opened in the reader */
  startedAt?: number
  /** rating in half-star steps (0–5) and an optional link to a published review */
  review?: { rating: number; text: string; url?: string; updatedAt: number }
  year?: number
  genre?: string
  /** where the entry came from (an external list or catalogue) */
  sourceUrl?: string
  isbn?: string
  /** editorial / imprint */
  publisher?: string
  /** manga and comic series: which volume (tomo) this is */
  volume?: number
  /** a paper book lent to someone right now */
  loan?: Loan
  /** past loans, oldest first */
  loanLog?: (Loan & { back: number })[]
  /** bought in a reading app (Kindle, Apple Books…): tracked by hand like a paper book */
  app?: string
  /** remote cover (catalogue lookup) used when the image could not be stored locally */
  coverRemote?: string
  /** why and where the reader left the book */
  dropped?: { reason: DropReason; note?: string; at: number; page?: number; percent?: number }
  /** the reader's own shelves this book is on */
  shelves?: string[]
  /** how a PDF is shown: trim the margins, split two-page scans, extra contrast (defaults depend on whether it's scanned) */
  pdfView?: { trim?: boolean; split?: boolean; sharp?: boolean }
  /** the reader said "keep going" to the inactivity nudge; don't ask again before this */
  nudgeAfter?: number
}

export interface WishLink { url: string; store: string; price?: string }

export interface WishItem {
  id: string
  title: string
  author: string
  coverRemote?: string
  isbn?: string
  pages?: number
  year?: number
  description?: string
  genre?: string
  links: WishLink[]
  note?: string
  addedAt: number
}

export interface HistoryEntry {
  id?: number
  bookId: string
  title: string
  author: string
  type: 'sesion' | 'terminado' | 'agregado' | 'abandonado' | 'prestado' | 'devuelto'
  /** loans: who has it */
  to?: string
  at: number
  fromPage?: number
  toPage?: number
  total?: number
  minutes?: number
  seconds?: number
}

export interface Chapter {
  title: string
  html: string
  href?: string
}

export interface TocEntry {
  title: string
  level: number
  /** flow books: chapter index; pdf: page index */
  target: number
  /** optional fragment inside the chapter (unused for pagination, kept for future) */
  fragment?: string
}

export interface Settings {
  libraryName: string
  readerName: string
  fontScale: number
  night: boolean
  /** reader layout: automatic (by screen), always one page, or two facing pages */
  pageMode?: 'auto' | 'una' | 'dos'
  reading?: ReadingPrefs
  shelf?: ShelfPrefs
  /** names of the reader's own shelves (a book lists the ones it belongs to in Book.shelves) */
  customShelves?: string[]
  home?: { order: HomeSection[]; hidden: HomeSection[] }
  goals?: { yearBooks?: number; dailyMinutes?: number }
  exlibris?: ExLibris
  /** look of the app; 'auto' follows the system's light/dark setting */
  /** read-aloud: chosen device voice (its voiceURI) and speed */
  tts?: { voice?: string; rate?: number }
  theme?: 'auto' | 'nocturna' | 'pergamino' | 'gotica' | 'bosque' | 'oceano' | 'rosa' | 'estrellas' | 'montanas' | 'acogedor' | 'naturaleza' | 'lluvia' | 'cobalto' | 'pastel'
}

export interface ReadingPrefs {
  font: 'literata' | 'garamond' | 'moderna' | 'legible' | 'lexend'
  spacing: 'compacto' | 'normal' | 'amplio'
  margins: 'estrecho' | 'normal' | 'amplio'
  align: 'justificado' | 'izquierda'
  paper: 'tema' | 'crema' | 'blanco' | 'sepia' | 'gris'
}

export interface ShelfPrefs {
  group: 'categoria' | 'genero' | 'autor' | 'estante' | 'ninguno'
  sort: 'titulo' | 'autor' | 'reciente' | 'color' | 'altura'
  decor: DecorId[]
  /** home shelf: a turning row of spines, or a grid of covers */
  view?: 'carrusel' | 'cuadricula'
}
export type DecorId = 'planta' | 'gato' | 'vela' | 'globo' | 'reloj' | 'pila'

export type HomeSection = 'racha' | 'mesa' | 'prestados' | 'siguiente' | 'parati' | 'resumen'

export interface Loan {
  to: string
  at: number
  /** when it should come back (optional) */
  due?: number
  note?: string
}

export type ExMotif = 'buho' | 'llave' | 'luna' | 'rama' | 'gato' | 'pluma' | 'estrella' | 'ancla' | 'libro' | 'flor'
export interface ExLibris {
  enabled: boolean
  name: string
  motif: ExMotif
  phrase: string
  ink: string
  shape: 'ovalo' | 'escudo' | 'rect' | 'circulo'
}

export const STATUS_LABEL: Record<Status, string> = {
  pendiente: 'Pendiente',
  leyendo: 'Leyendo',
  terminado: 'Terminado',
  abandonado: 'Abandonado',
}
