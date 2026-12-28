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

/** The catalogues answer from here, never from the network. */
async function mockCatalogs(page: Page) {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort())
  await page.route(/googleapis\.com\/books/, (r) => r.fulfill({ json: { totalItems: 0 } }))
  await page.route(/openlibrary\.org/, (r) => r.fulfill({ json: r.request().url().includes('api/books') ? {} : { docs: [] } }))
  await page.route(/archive\.org|graphql\.anilist|api\.jikan|covers\.openlibrary/, (r) => r.fulfill({ status: 404, body: '' }))
  await page.route(/itunes\.apple\.com/, (r) => {
    const cb = new URL(r.request().url()).searchParams.get('callback')
    return r.fulfill({ body: `${cb}({"results":[]})`, contentType: 'text/javascript' })
  })
}

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/net::|Failed to load resource/.test(m.text())) errors.push(m.text()) })
  return errors
}

test.beforeEach(async ({ page }) => { await mockCatalogs(page) })

test('la app abre vacía, sin errores y sin barra de búsqueda en el inicio', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('/')
  await expect(page.getByText('Los estantes esperan su primer libro')).toBeVisible()
  await expect(page.locator('.ghost-row')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'pastel')
  await expect(page.locator('header #q')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('añadir un libro de papel a mano, prestarlo y devolverlo', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Añadir libro' }).first().click()
  await page.getByRole('radio', { name: 'Libro de papel' }).click()
  await page.fill('#bf-title', 'Rayuela')
  await page.fill('#bf-author', 'Julio Cortázar')
  await page.locator('button[type=submit]').click()
  await expect(page.locator('.shelf-book').first()).toBeVisible()
  await openCover(page)
  await page.getByRole('button', { name: 'Prestar', exact: true }).click()
  await page.fill('#ln-to', 'Ana')
  await page.getByRole('button', { name: 'Prestar', exact: true }).last().click()
  await expect(page.locator('.loan-card')).toContainText('Prestado a Ana')
  await expect(page.locator('.modal')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.stage')).toHaveCount(0)
  await expect(page.locator('.shelf-book.loaned')).toHaveCount(1)
  await expect(page.locator('.loan-item')).toContainText('Ana')

  await page.locator('.loan-item').getByRole('button', { name: 'Devuelto' }).click()
  await expect(page.locator('.loan-item')).toHaveCount(0)
  await expect(page.locator('.shelf-book.loaned')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('las secciones abren y la colección tiene su buscador', async ({ page, isMobile }) => {
  const errors = watchErrors(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Añadir libro' }).first().click()
  await page.getByRole('radio', { name: 'Libro de papel' }).click()
  await page.fill('#bf-title', 'Pedro Páramo'); await page.fill('#bf-author', 'Juan Rulfo')
  await page.locator('button[type=submit]').click()
  await expect(page.locator('.shelf-book')).toHaveCount(1)

  const open = async (name: string, desk: string) => {
    if (isMobile) {
      const tab = page.locator('.tabbar button', { hasText: name })
      if (await tab.count()) await tab.click()
      else { await page.locator('.tabbar button', { hasText: 'Más' }).click(); await page.getByRole('menuitem', { name }).click() }
    } else await page.getByRole('button', { name: desk, exact: true }).first().click()
  }
  for (const [name, desk, heading] of [
    ['Para ti', 'Libros que pueden gustarte', 'Libros que pueden gustarte'],
    ['Por leer', 'Por leer', 'Por leer'],
    ['Wishlist', 'Wishlist', 'Wishlist'],
    ['Historial de lectura', 'Historial de lectura', 'Historial de lectura'],
    ['Colección completa', 'Colección completa', 'Colección completa'],
  ]) {
    await open(name, desk)
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
  }
  await page.fill('#q', 'páramo')
  await expect(page.locator('.coll-item')).toHaveCount(1)
  await page.fill('#q', 'zzz')
  await expect(page.getByText('Ningún libro coincide')).toBeVisible()
  expect(errors).toEqual([])
})

test('PDF escaneado: recorta márgenes, separa hojas dobles y se puede ampliar', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Añadir libro' }).first().click()
  await page.setInputFiles('#bf-file', 'tests/fixtures/escaneado.pdf')
  await expect(page.locator('#bf-title')).not.toHaveValue('')
  await page.fill('#bf-title', 'Escaneado'); await page.fill('#bf-author', 'Anónimo')
  await page.locator('button[type=submit]').click()
  await openCover(page)
  await page.locator('.preview .btn-gold').first().click()
  // 2 scanned sheets, the second one a two-page spread → 3 pages
  await expect(page.locator('.reader-bar .ttl span')).toHaveText('PDF · 3 páginas', { timeout: 15000 })
  await expect(page.locator('.pdf-page.fitted img').first()).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: 'Ampliar la página' }).first().click()
  await expect(page.locator('.pz-page')).toHaveText('Página 1 de 3')
  await page.getByRole('button', { name: 'Acercar' }).click()
  await expect(page.locator('.pz-scale')).not.toHaveText('100%')
  await page.locator('.pz-nav.next').click()
  await expect(page.locator('.pz-page')).toHaveText('Página 2 de 3')
  await page.getByRole('button', { name: 'Cerrar la vista ampliada' }).click()
  await expect(page.locator('.pdf-zoom')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('el carrusel de lomos: flechas, títulos que se deslizan y ficha que nace de la portada', async ({ page }) => {
  const errors = watchErrors(page)
  await page.goto('/')
  for (const t of ['Alfa', 'Beta', 'Gamma']) {
    await page.getByRole('button', { name: 'Añadir libro' }).first().click()
    await page.getByRole('radio', { name: 'Libro de papel' }).click()
    await page.fill('#bf-title', t); await page.fill('#bf-author', 'Autora')
    await page.locator('button[type=submit]').click()
    await expect(page.locator('.modal')).toHaveCount(0)
  }
  await expect(page.locator('.tape')).toHaveCount(3)
  const title = page.locator('.car-cap .t > span').last()
  const first = await title.textContent()
  await page.getByRole('button', { name: 'Libro siguiente' }).click()
  await expect(title).not.toHaveText(first ?? '')
  await expect(page.locator('.car-count')).toHaveText('02 / 03')
  // keyboard on the focused book
  await page.locator('.tape[tabindex="0"]').focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.car-count')).toHaveText('03 / 03')
  // the cover opens the preview sheet, Escape folds it back
  const shown = await page.locator('.car-cap .t > span').last().textContent()
  await openCover(page)
  await expect(page.locator('.stage.from-cover')).toBeVisible()
  await expect(page.locator('.preview h2')).toHaveText(shown ?? '')
  await expect(page.locator('.preview.shown')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.stage')).toHaveCount(0)
  // status tabs filter the row
  await page.getByRole('tab', { name: /Terminados/ }).click()
  await expect(page.getByText('Ningún libro coincide')).toBeVisible()
  await page.getByRole('tab', { name: /Todos/ }).click()
  await expect(page.locator('.tape')).toHaveCount(3)
  // the grid of covers, remembered as a preference
  await page.getByRole('radio', { name: 'Cuadrícula de portadas' }).click()
  await expect(page.locator('.cg-item')).toHaveCount(3)
  await page.locator('.cg-item').first().click()
  await expect(page.locator('.preview.shown')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.stage')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.cg-item')).toHaveCount(3)
  expect(errors).toEqual([])
})
