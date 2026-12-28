import { test, expect, type Page } from '@playwright/test'

/** The carousel turns its books in 3D, so the cover is clicked where it really is on screen. */
async function openCover(page: Page) {
  const cover = page.locator('.tape[tabindex="0"] .shelf-book')
  await cover.waitFor()
  await cover.evaluate((e) => e.closest('.carousel')?.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(500)
  const [x, y] = await cover.evaluate((e) => { const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2] })
  await page.mouse.click(x, y)
}

/** A fake device voice: records what is said and "finishes" each sentence quickly. */
async function fakeVoice(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>
    w.__spoken = [] as string[]
    class U { text: string; onend?: () => void; onerror?: () => void; voice?: unknown; lang = ''; rate = 1; constructor(t: string) { this.text = t } }
    let t: ReturnType<typeof setTimeout> | undefined
    const synth = {
      speaking: false, paused: false,
      getVoices: () => [{ name: 'Mónica (Mejorada)', lang: 'es-ES', voiceURI: 'monica', localService: true, default: true }],
      addEventListener() {}, removeEventListener() {},
      speak(u: U) { (w.__spoken as string[]).push(u.text); synth.speaking = true; t = setTimeout(() => { synth.speaking = false; u.onend?.() }, 30) },
      cancel() { clearTimeout(t); synth.speaking = false },
      pause() {}, resume() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
    w.SpeechSynthesisUtterance = U
  })
}

async function addEpub(page: Page) {
  await page.route(/fonts\.(googleapis|gstatic)\.com|googleapis\.com\/books|openlibrary\.org|archive\.org|itunes\.apple\.com/, (r) => r.fulfill({ status: 404, body: '' }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Añadir libro' }).first().click()
  await page.setInputFiles('#bf-file', 'tests/fixtures/prueba.epub')
  await expect(page.locator('#bf-title')).toHaveValue('Cuaderno de pruebas')
  await page.locator('button[type=submit]').click()
  await expect(page.locator('.shelf-book')).toHaveCount(1)
}

const folio = (page: Page) => page.locator('.slot .folio').last().textContent().then((t) => Number(t ?? 0))

test('escuchar un EPUB: lee frase a frase, resalta y pasa las páginas solo', async ({ page }) => {
  await fakeVoice(page)
  await addEpub(page)
  await openCover(page)
  await page.locator('.preview .btn-gold').first().click()
  await expect(page.getByRole('button', { name: 'Escuchar el libro' })).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.reader .slot .page').first()).toBeVisible()
  await page.getByRole('button', { name: 'Escuchar el libro' }).click()
  await expect(page.locator('.tts-bar')).toBeVisible()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.length), { timeout: 10000 }).toBeGreaterThan(8)
  const said = await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.filter((s) => s.trim()))
  expect(said[0]).toBe('Capítulo 1')
  expect(said[1]).toMatch(/^(El|Un|Aquel|Este) .+\.$/)
  // the sentence being read is highlighted
  expect(await page.evaluate(() => (CSS as unknown as { highlights: Map<string, { size: number }> }).highlights.get('exl-tts')?.size ?? 0)).toBeGreaterThan(0)
  // the pages turn by themselves
  await expect.poll(() => folio(page), { timeout: 15000 }).toBeGreaterThan(2)
  // pause stops the voice
  await page.getByRole('button', { name: 'Pausar' }).click()
  const n = await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.length)
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.length)).toBe(n)
  // speed and voice settings
  await page.getByRole('button', { name: /Velocidad 1×/ }).click()
  await expect(page.locator('.tts-rate')).toHaveText('1,25×')
  await page.getByRole('button', { name: 'Voz y temporizador' }).click()
  await expect(page.locator('#tts-voice')).toHaveValue('monica')
  await page.getByRole('radio', { name: '15 min' }).click()
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click()
  await expect(page.locator('.tts-sleep small')).toHaveText('15′')
  await page.getByRole('button', { name: 'Cerrar el reproductor' }).click()
  await expect(page.locator('.tts-bar')).toHaveCount(0)
  await expect(page.locator('.reader-foot')).toBeVisible()
})

test('abrir por foto: fotografía una página y el libro se abre ahí', async ({ page }, info) => {
  test.skip(info.project.name !== 'escritorio', 'el reconocimiento de texto es lento: una vez basta')
  test.setTimeout(120_000)
  await addEpub(page)
  await page.setInputFiles('input[type=file][capture]', 'tests/fixtures/foto-pagina.jpg')
  await expect(page.getByRole('dialog', { name: 'Abrir por foto' })).toBeVisible()
  await expect(page.locator('.reader')).toBeVisible({ timeout: 90_000 })
  await expect(page.locator('.reader .slot .flow').first()).toBeAttached({ timeout: 15000 })
  // the Quijote paragraph is on the page shown
  await expect.poll(() => page.evaluate(() => {
    for (const vp of Array.from(document.querySelectorAll('.reader .slot .page-viewport'))) {
      const v = vp.getBoundingClientRect()
      const el = Array.from(vp.querySelectorAll('[data-b]')).find((e) => e.textContent?.startsWith('En un lugar de la Mancha'))
      if (!el) continue
      if (Array.from(el.getClientRects()).some((r) => r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom)) return true
    }
    return false
  }), { timeout: 10000 }).toBe(true)
})

test('escuchar un PDF escaneado: lee cada página con reconocimiento de texto', async ({ page }, info) => {
  test.skip(info.project.name !== 'escritorio', 'el reconocimiento de texto es lento: una vez basta')
  test.setTimeout(120_000)
  await fakeVoice(page)
  await page.route(/fonts\.(googleapis|gstatic)\.com|googleapis\.com\/books|openlibrary\.org|archive\.org|itunes\.apple\.com/, (r) => r.fulfill({ status: 404, body: '' }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Añadir libro' }).first().click()
  await page.setInputFiles('#bf-file', 'tests/fixtures/escaneado.pdf')
  await expect(page.locator('#bf-title')).not.toHaveValue('')
  await page.fill('#bf-title', 'Escaneado'); await page.fill('#bf-author', 'Anónimo')
  await page.locator('button[type=submit]').click()
  await openCover(page)
  await page.locator('.preview .btn-gold').first().click()
  await expect(page.locator('.pdf-page img').first()).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: 'Escuchar el libro' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.filter((s) => /\p{L}{3}/u.test(s)).length), { timeout: 90_000 }).toBeGreaterThan(0)
  await expect(page.locator('.tts-caption')).not.toHaveText(/Leyendo la página/)
})
