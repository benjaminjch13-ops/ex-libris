import { useEffect, useRef, useState } from 'react'
import { Modal } from './Modal'
import { Cover } from './BookArt'
import { Camera, BookOpen } from './Icons'
import { useLibrary } from '../state/library'
import { findPage, searchable, type FindResult, type Found } from '../lib/findpage'
import { readText, shrinkPhoto } from '../lib/ocr'
import { haptic } from '../lib/haptics'
import type { ReaderJump } from './reader/Reader'
import type { Book } from '../types'

type Step =
  | { s: 'pick' }
  | { s: 'ocr'; p: number; status: string }
  | { s: 'index'; done: number; total: number }
  | { s: 'done'; r: FindResult }
  | { s: 'error'; msg: string }

/**
 * Photograph a page of a book you own as EPUB or PDF and the reader opens right there,
 * so you can switch from paper to screen (or to listening) without hunting for the page.
 */
export function PageFinder({ file, onClose, onOpen }: { file?: File; onClose: () => void; onOpen: (b: Book, jump: ReaderJump) => void }) {
  const { books } = useLibrary()
  const [step, setStep] = useState<Step>({ s: 'pick' })
  const [shot, setShot] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const count = books.filter(searchable).length

  const run = async (f: File) => {
    setShot((u) => { if (u) URL.revokeObjectURL(u); return URL.createObjectURL(f) })
    try {
      setStep({ s: 'ocr', p: 0, status: 'Preparando la foto…' })
      const img = await shrinkPhoto(f)
      const text = await readText(img, (p, status) => setStep({ s: 'ocr', p, status: /recogniz/i.test(status) ? 'Leyendo el texto de la foto…' : 'Descargando el lector de páginas (solo la primera vez)…' }))
      setStep({ s: 'index', done: 0, total: count })
      const r = await findPage(text, books, (done, total) => setStep({ s: 'index', done, total }))
      setStep({ s: 'done', r })
      if (r.best && r.best.score >= 0.3) { haptic('success'); setTimeout(() => onOpen(r.best!.book, r.best!.where), 650) }
    } catch {
      setStep({ s: 'error', msg: 'No pudimos leer la foto. Revisa tu conexión la primera vez (se descarga el lector) e inténtalo de nuevo.' })
    }
  }
  useEffect(() => { if (file) run(file) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot) }, [shot])

  const again = () => input.current?.click()
  const pickFile = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run(f) }

  const result = (f: Found, main: boolean) => (
    <button key={f.book.id} className={`finder-hit${main ? ' main' : ''}`} onClick={() => onOpen(f.book, f.where)}>
      <Cover book={f.book} className="finder-cover" />
      <span className="finder-meta">
        <b>{f.book.title}</b>
        <span>{f.book.author}</span>
        <em>{f.label}</em>
      </span>
      {main && <span className="btn btn-gold small-btn"><BookOpen size={14} /> Abrir aquí</span>}
    </button>
  )

  const busy = step.s === 'ocr' || step.s === 'index'
  return (
    <Modal title="Abrir por foto" narrow onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Cerrar</button>
        {!busy && <button className="btn btn-gold" onClick={again}><Camera size={16} /> {step.s === 'pick' ? 'Tomar foto' : 'Otra foto'}</button>}
      </>
    }>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={pickFile} />
      <div className="page-finder">
        {shot && <img className="finder-shot" src={shot} alt="Tu foto de la página" />}
        {step.s === 'pick' && (
          <div className="finder-intro">
            <p>Toma una foto de la página de tu libro en papel y te abrimos su versión digital justo ahí, para seguir leyendo o escuchando.</p>
            <p className="hint">Funciona con tus {count} {count === 1 ? 'libro' : 'libros'} EPUB y PDF con texto. Consejo: buena luz, la página recta y que se vean varias líneas completas.</p>
          </div>
        )}
        {step.s === 'ocr' && <Progress label={step.status} p={step.p} />}
        {step.s === 'index' && <Progress label={step.total > 1 ? `Buscando en tu biblioteca… ${step.done} de ${step.total}` : 'Buscando en tu biblioteca…'} p={step.total ? step.done / step.total : 0} hint={step.done < step.total ? 'La primera búsqueda prepara el texto de cada libro; las siguientes son al instante.' : undefined} />}
        {step.s === 'error' && <p className="finder-msg" role="alert">{step.msg}</p>}
        {step.s === 'done' && (
          step.r.best ? (
            <div className="finder-results" role="status">
              <p className="finder-msg">{step.r.best.score >= 0.3 ? '¡La encontramos! Abriendo…' : 'Creemos que es esta página:'}</p>
              {result(step.r.best, true)}
              {step.r.others.length > 0 && <><p className="hint">¿No es? También se parece a:</p>{step.r.others.map((o) => result(o, false))}</>}
            </div>
          ) : (
            <div className="finder-results" role="status">
              <p className="finder-msg">{step.r.words < 12 ? 'No se distingue bien el texto de la foto.' : 'No encontramos esa página en tu biblioteca.'}</p>
              <p className="hint">
                {step.r.words < 12 ? 'Acércate un poco, con buena luz y sin reflejos, y que la página salga recta.' : `Buscamos en ${step.r.searched} ${step.r.searched === 1 ? 'libro' : 'libros'}. El libro tiene que estar en tu biblioteca como EPUB o PDF con texto.`}
                {step.r.scannedOnly > 0 && ` ${step.r.scannedOnly === 1 ? 'Un PDF es escaneado' : `${step.r.scannedOnly} PDF son escaneados`} y no tiene texto en el que buscar.`}
              </p>
            </div>
          )
        )}
      </div>
    </Modal>
  )
}

function Progress({ label, p, hint }: { label: string; p: number; hint?: string }) {
  return (
    <div className="finder-progress" role="status">
      <span>{label}</span>
      <div className="fp-bar"><i style={{ width: `${Math.round(Math.min(1, Math.max(0.04, p)) * 100)}%` }} /></div>
      {hint && <p className="hint">{hint}</p>}
    </div>
  )
}
