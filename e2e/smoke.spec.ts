import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'

// One journey through the built app with synthetic data: sign in, import,
// drag a company to another stage, log a contact, open the graph, and see a
// teammate's change arrive without reloading.

const PASSWORD = 'e2e-team-password-long'

async function signIn(page: Page, email: string) {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login/)
  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Team password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/$|\/\?/)
}

test('only @catdev.org work emails are accepted', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Work email').fill('someone@catdev.org.example.com')
  await page.getByLabel('Team password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '@catdev.org' })).toBeVisible()
  await expect(page).toHaveURL(/\/login/)
})

test('wrong password is refused', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Work email').fill('someone@catdev.org')
  await page.getByLabel('Team password').fill('not the password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Wrong password' })).toBeVisible()
  await expect(page).toHaveURL(/\/login/)
})

test('after 10 wrong passwords sign-in waits for the window to end', async ({ browser }) => {
  // A client address of its own, so the rest of the suite can still sign in.
  const client = { 'x-real-ip': '198.51.100.23' }
  const context = await browser.newContext({ extraHTTPHeaders: client })
  const wrong = await Promise.all(
    Array.from({ length: 10 }, () =>
      context.request.post('/api/login', { headers: client, data: { email: 'someone@catdev.org', password: 'not the password' } }),
    ),
  )
  expect(wrong.map((r) => r.status())).toEqual(Array(10).fill(401))
  const page = await context.newPage()
  await page.goto('/login')
  await page.getByLabel('Work email').fill('someone@catdev.org')
  await page.getByLabel('Team password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Too many attempts' })).toHaveText(
    /^Too many attempts\. Try again in \d+ minutes?\.$/,
  )
  await expect(page).toHaveURL(/\/login/)
  await context.close()
})

test('the work email is not kept in the browser', async ({ page }) => {
  // Earlier versions kept it under this key; the login page removes it.
  await page.goto('/login')
  await page.evaluate(() => localStorage.setItem('outreach.email', 'old.user@catdev.org'))
  await page.reload()
  await expect(page.getByLabel('Work email')).toHaveValue('')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('outreach.email'))).toBeNull()
  await signIn(page, 'e2e.storage@catdev.org')
  const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => (localStorage.getItem(k) ?? '').includes('@')))
  expect(kept).toEqual([])
})

test('a sign-in sent before the script runs keeps the password out of the address', async ({ browser }) => {
  // Without JavaScript the browser submits the form itself, as it would before
  // the page has loaded its script. It must post, never put fields in the URL.
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/login?next=%2Fimport')
  await page.getByLabel('Work email').fill('nojs.user@catdev.org')
  await page.getByLabel('Team password').fill(PASSWORD)
  const [sent] = await Promise.all([
    page.waitForRequest((r) => r.isNavigationRequest() && r.url().includes('/login')),
    page.getByLabel('Team password').press('Enter'),
  ])
  await page.waitForLoadState('load')
  expect(sent.method()).toBe('POST')
  expect((await sent.response())?.status()).toBe(200)
  for (const url of [sent.url(), page.url()]) {
    expect(url).not.toMatch(/password|email=/i)
    expect(new URL(url).search).toBe('?next=%2Fimport')
  }
  // The page only shows the form again; nobody is signed in.
  await expect(page.getByLabel('Team password')).toHaveValue('')
  expect((await context.cookies()).map((c) => c.name)).not.toContain('od_session')
  await context.close()
})

test('outreach journey', async ({ page, browser }) => {
  await signIn(page, 'e2e.tester@catdev.org')
  await expect(page.getByTitle('Signed in as')).toHaveText('E2e Tester')
  await expect(page.getByText('No developers yet')).toBeVisible()

  // Import the synthetic starting file.
  await page.goto('/import')
  await page.locator('input[type=file]').setInputFiles(path.join(__dirname, 'fixture.json'))
  await expect(page.getByText(/3\b/).first()).toBeVisible()
  await page.getByRole('button', { name: /^import/i }).click()
  await expect(page.getByText(/inserted/i).first()).toBeVisible()

  // Merging the same file again adds and changes nothing, and says so.
  await page.locator('input[type=file]').setInputFiles(path.join(__dirname, 'fixture.json'))
  await page.getByRole('button', { name: 'Import and merge' }).click()
  await expect(page.getByRole('columnheader', { name: 'Unchanged' })).toBeVisible()
  await expect(page.getByRole('row', { name: /^Companies\s*0\s*0\s*3$/ })).toBeVisible()

  // Add developers from a synthetic research file: one new, one already there.
  await page.locator('input[type=file]').setInputFiles(path.join(__dirname, 'research-fixture.json'))
  await expect(page.getByText('Research file', { exact: false }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Add developers' }).click()
  await expect(page.getByRole('heading', { name: /developers added/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /New developers\s*1/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /Already on the dashboard\s*1/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /Projects added\s*3/ })).toBeVisible()

  // Board shows the companies in Need to contact.
  await page.goto('/')
  const block = page.getByRole('button', { name: /Alpha Data Centres/ }).first()
  await expect(block).toBeVisible()

  // Drag Alpha to Contacted.
  const target = page.locator('[data-stage="contacted"]').first()
  const from = await block.boundingBox()
  const to = await target.boundingBox()
  if (!from || !to) throw new Error('board not laid out')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2 + 10, { steps: 5 })
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 })
  await page.mouse.up()
  await expect(target.getByRole('button', { name: /Alpha Data Centres/ })).toBeVisible()

  // A teammate in another browser sees the move without reloading.
  const other = await browser.newContext()
  const mate = await other.newPage()
  await signIn(mate, 'teammate@catdev.org')
  await expect(mate.locator('[data-stage="contacted"]').getByRole('button', { name: /Alpha Data Centres/ })).toBeVisible()

  // Open Beta, log a contact; the first outbound contact moves it to Contacted.
  await page.getByRole('button', { name: /Beta Campus/ }).first().click()
  const drawer = page.getByRole('dialog', { name: /Beta Campus/ })
  await expect(drawer).toBeVisible()
  await drawer.getByRole('tab', { name: /Outreach/ }).click()
  await drawer.getByLabel(/Summary/).fill('Introductory email about market data for Paris.')
  await drawer.getByRole('button', { name: /log contact|log a contact|save contact/i }).click()
  await expect(drawer.getByText('Introductory email about market data for Paris.')).toBeVisible()
  await expect(drawer.getByRole('combobox', { name: /stage/i }).first()).toHaveValue('contacted')

  // Deleting that contact would undo its move: the confirmation says so.
  // Cancelled, so nothing changes.
  let question = ''
  page.once('dialog', async (d) => {
    question = d.message()
    await d.dismiss()
  })
  await drawer.getByRole('button', { name: /^Delete the contact of/ }).first().click()
  await expect.poll(() => question).toContain('goes back to Need to contact')
  await expect(drawer.getByText('Introductory email about market data for Paris.')).toBeVisible()

  // The teammate sees the logged contact counted on the board.
  await expect(mate.locator('[data-stage="contacted"]').getByRole('button', { name: /Beta Campus/ })).toBeVisible({ timeout: 15_000 })

  // Deleting a person says their name also leaves the history. Cancelled.
  await drawer.getByRole('tab', { name: /People/ }).click()
  page.once('dialog', async (d) => {
    question = d.message()
    await d.dismiss()
  })
  await drawer.getByRole('button', { name: 'Delete Test Person Three' }).click()
  await expect.poll(() => question).toContain('Their name is also removed from the history. Imports do not add them back.')
  await expect(drawer.getByText('Test Person Three').first()).toBeVisible()

  // Personal contact details are refused with a readable message.
  await drawer.getByRole('button', { name: /add person/i }).first().click()
  await drawer.getByLabel(/^Name/).fill('Test Person Four')
  await drawer.getByLabel(/^Title/).fill('CEO, write to test.person@beta.example')
  await drawer.getByRole('button', { name: /^(add|save)( person)?$/i }).click()
  await expect(page.getByText(/Personal contact details are not stored/).first()).toBeVisible()

  // The person form still holds that input: Escape asks first. Kept open.
  page.once('dialog', async (d) => {
    question = d.message()
    await d.dismiss()
  })
  await page.keyboard.press('Escape')
  await expect.poll(() => question).toBe('A form in this drawer has unsaved input. Close and discard it?')
  await expect(drawer).toBeVisible()
  await expect(drawer.getByLabel(/^Name/)).toHaveValue('Test Person Four')
  // The Close button asks too; discarding closes the drawer.
  question = ''
  page.once('dialog', async (d) => {
    question = d.message()
    await d.accept()
  })
  await drawer.getByRole('button', { name: 'Close Beta Campus' }).click()
  await expect.poll(() => question).toBe('A form in this drawer has unsaved input. Close and discard it?')
  await expect(drawer).toBeHidden()

  // Add developer asks before discarding what was typed, on Cancel and on Escape.
  await page.getByRole('button', { name: 'Add developer' }).click()
  const draft = page.getByRole('dialog', { name: 'Add developer' })
  await draft.getByLabel(/^Segment/).fill('Draft only')
  question = ''
  page.once('dialog', async (d) => {
    question = d.message()
    await d.accept()
  })
  await draft.getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(() => question).toBe('This form has unsaved input. Close and discard it?')
  await expect(draft).toBeHidden()

  // Add one developer by hand; it opens in the drawer.
  await page.getByRole('button', { name: 'Add developer' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add developer' })
  await dialog.getByLabel(/^Name/).fill('Epsilon Edge')
  question = ''
  page.once('dialog', async (d) => {
    question = d.message()
    await d.dismiss()
  })
  await page.keyboard.press('Escape')
  await expect.poll(() => question).toBe('This form has unsaved input. Close and discard it?')
  await expect(dialog.getByLabel(/^Name/)).toHaveValue('Epsilon Edge')
  await dialog.getByRole('button', { name: 'Add developer' }).click()
  await expect(page.getByRole('dialog', { name: /Epsilon Edge/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-stage="need_to_contact"]').getByRole('button', { name: /Epsilon Edge/ })).toBeVisible()
  await expect(page.locator('[data-stage="need_to_contact"]').getByRole('button', { name: /Delta Hyperscale/ })).toBeVisible()

  // The same next step logged twice: deleting one copy keeps it, and the
  // confirmation says so; deleting the last copy would clear it.
  await page.locator('[data-stage="need_to_contact"]').getByRole('button', { name: /Epsilon Edge/ }).click()
  const eps = page.getByRole('dialog', { name: /Epsilon Edge/ })
  await eps.getByRole('tab', { name: /Outreach/ }).click()
  const outreach = eps.getByRole('tabpanel', { name: 'Outreach' })
  const logForm = outreach.getByRole('form', { name: 'Log a contact' })
  for (const n of [1, 2]) {
    await logForm.getByLabel(/^Direction/).selectOption('Inbound')
    await logForm.getByLabel('Next step', { exact: true }).fill('Send the sample')
    await logForm.getByLabel('Next step due', { exact: true }).fill('2026-12-30')
    await logForm.getByRole('button', { name: 'Log contact' }).click()
    await expect(outreach.getByText(`${n} contact${n === 1 ? '' : 's'} logged`)).toBeVisible()
  }
  page.once('dialog', async (d) => {
    question = d.message()
    await d.accept()
  })
  await outreach.getByRole('button', { name: /^Delete the contact of/ }).first().click()
  await expect.poll(() => question).toMatch(/\? The count of contacts goes down by one\.$/)
  await expect(outreach.getByText('1 contact logged')).toBeVisible()
  page.once('dialog', async (d) => {
    question = d.message()
    await d.dismiss()
  })
  await outreach.getByRole('button', { name: /^Delete the contact of/ }).first().click()
  await expect.poll(() => question).toContain('which this contact set, are cleared')
  await expect(outreach.getByText('1 contact logged')).toBeVisible()

  // Rename Epsilon Edge: another developer's name is refused, a new one is kept.
  await eps.getByRole('tab', { name: 'Overview' }).click()
  await eps.getByRole('button', { name: 'Edit name and research' }).click()
  const edit = eps.getByRole('form', { name: 'Edit name and research' })
  await edit.getByLabel(/^Name/).fill('Alpha Data Centres')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Alpha Data Centres is already on the board (C001).').first()).toBeVisible()
  await expect(eps.getByRole('heading', { level: 2 })).toHaveText('Epsilon Edge')
  await edit.getByLabel(/^Name/).fill('Epsilon Edge Europe')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(eps.getByRole('heading', { level: 2 })).toHaveText('Epsilon Edge Europe')
  await expect(page.locator('[data-stage="need_to_contact"]').getByRole('button', { name: /Epsilon Edge Europe/ })).toBeVisible()

  // The teammate has it open, with an owner typed but not saved, when it is
  // removed: the drawer closes and says why, sends nothing and asks nothing.
  await mate.getByRole('button', { name: /Epsilon Edge Europe/ }).first().click()
  const mateEps = mate.getByRole('dialog', { name: /Epsilon Edge Europe/ })
  await mateEps.getByLabel('Owner', { exact: true }).fill('Draft owner')
  const mateWrites: string[] = []
  mate.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/api/')) mateWrites.push(`${r.method()} ${r.url()}`)
  })
  const mateQuestions: string[] = []
  mate.on('dialog', async (d) => {
    mateQuestions.push(d.message())
    await d.dismiss()
  })

  // Remove it: the button waits for the exact name.
  await eps.getByRole('button', { name: 'Remove developer' }).click()
  const removal = eps.getByRole('form', { name: 'Remove developer' })
  await expect(removal).toContainText('and 1 logged contact.')
  await removal.getByLabel('Type Epsilon Edge Europe to confirm').fill('Epsilon Edge')
  await expect(removal.getByRole('button', { name: 'Remove developer' })).toBeDisabled()
  await removal.getByLabel('Type Epsilon Edge Europe to confirm').fill('Epsilon Edge Europe')
  await removal.getByRole('button', { name: 'Remove developer' }).click()
  await expect(eps).toBeHidden()
  await expect(page.getByRole('button', { name: /Epsilon Edge/ })).toHaveCount(0)
  // Its card has gone, so focus goes to the area it was in, not to the top of the page.
  await expect(page.locator('[data-stage="need_to_contact"]')).toBeFocused()
  await expect(mateEps).toBeHidden({ timeout: 15_000 })
  await expect(mate.getByText('Epsilon Edge Europe was removed by E2e Tester, so its drawer closed.')).toBeVisible()
  await expect(mate.locator('[data-stage="need_to_contact"]')).toBeFocused()
  await expect(mate.getByRole('button', { name: /Epsilon Edge/ })).toHaveCount(0, { timeout: 15_000 })
  expect(new URL(page.url()).searchParams.get('c')).toBeNull()
  expect(new URL(mate.url()).searchParams.get('c')).toBeNull()
  // This tab removed it: no notice about a teammate here.
  await expect(page.getByText(/so its drawer closed/)).toHaveCount(0)
  await mate.waitForTimeout(1000)
  expect(mateWrites).toEqual([])
  expect(mateQuestions).toEqual([])

  // The server checks the typed name and the id too, and only for a signed-in user.
  const wrongName = await page.request.delete('/api/companies/C001', { data: { confirm: 'alpha data centres' } })
  expect(wrongName.status()).toBe(400)
  expect(await wrongName.json()).toEqual({ error: 'To remove Alpha Data Centres, type its name exactly as shown.' })
  expect((await page.request.delete('/api/companies/not-an-id', { data: { confirm: 'x' } })).status()).toBe(404)
  const anonymous = await browser.newContext()
  expect((await anonymous.request.delete(new URL('/api/companies/C001', page.url()).toString(), { data: { confirm: 'Alpha Data Centres' } })).status()).toBe(401)
  await anonymous.close()
  await expect(page.getByRole('button', { name: /Alpha Data Centres/ }).first()).toBeVisible()

  // The Stage select saves one keyboard choice, not each arrow press.
  const patches: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH' && r.url().includes('/api/companies/')) patches.push(r.postData() ?? '')
  })
  await page.getByRole('button', { name: /Gamma Edge/ }).first().click()
  const gamma = page.getByRole('dialog', { name: /Gamma Edge/ })
  const stage = gamma.getByRole('combobox', { name: 'Stage' })
  await stage.focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await expect(stage).toHaveValue('in_conversation')
  await expect.poll(() => patches.length).toBe(1)
  await page.waitForTimeout(1000)
  expect(patches).toEqual([JSON.stringify({ stage: 'in_conversation' })])
  await gamma.getByRole('tab', { name: /History/ }).click()
  const history = gamma.getByRole('tabpanel', { name: /History/ })
  await expect(history.getByText(/moved from/)).toHaveCount(1)
  await expect(history.getByText('moved from Need to contact to In conversation')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(gamma).toBeHidden()
  // Focus returns to its card, now in the area of its new stage.
  await expect(page.locator('[data-stage="in_conversation"]').getByRole('button', { name: /Gamma Edge/ })).toBeFocused()

  // The removal is in the activity log under the developer's name.
  const views = page.getByRole('navigation', { name: 'Views' })
  await views.getByRole('button', { name: 'Activity' }).click()
  await expect(views.getByRole('button', { name: 'Activity' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText(/removed Epsilon Edge Europe \(C\d+\) with 1 logged contact$/)).toBeVisible()
  // Its earlier rows, most of which do not name it, say which developer they were about.
  const renamed = page.getByRole('listitem').filter({ hasText: 'edited name' })
  await expect(renamed).toHaveCount(1)
  await expect(renamed).toContainText(/Epsilon Edge Europe \(C\d+\), removed/)

  // Graph renders a canvas.
  await views.getByRole('button', { name: 'Graph' }).click()
  await expect(views.getByRole('button', { name: 'Graph' })).toHaveAttribute('aria-current', 'page')
  await expect(views.getByRole('button', { name: 'Board' })).not.toHaveAttribute('aria-current')
  await expect(page.locator('canvas').first()).toBeVisible()

  await other.close()
})

test('the live indicator says when the dashboard cannot reach the server', async ({ page }) => {
  await signIn(page, 'e2e.offline@catdev.org')
  const live = page.locator('.topbar').getByRole('status')
  await expect(live).toHaveText('Live')

  // Version polls fail: Offline, with the time the data was last current.
  await page.route('**/api/version', (r) => r.abort())
  await expect(live).toHaveText(/^Offline, last updated \d{2}:\d{2}$/, { timeout: 15_000 })
  await page.unroute('**/api/version')
  await expect(live).toHaveText('Live', { timeout: 20_000 })

  // The server is ahead but the state cannot be fetched: a banner says the
  // data on screen is older, and the indicator says Offline.
  await page.route('**/api/version', (r) => r.fulfill({ json: { version: 999_999_999 } }))
  await page.route('**/api/state', (r) => r.abort())
  const banner = page.getByRole('status').filter({ hasText: 'Could not refresh.' })
  await expect(banner).toHaveText(/^Could not refresh\. Showing the data from \d{2}:\d{2}\. Trying again\.$/, { timeout: 15_000 })
  await expect(live).toHaveText(/^Offline, last updated \d{2}:\d{2}$/)
  await page.unroute('**/api/state')
  await page.unroute('**/api/version')
  await expect(banner).toBeHidden({ timeout: 20_000 })
  await expect(live).toHaveText('Live', { timeout: 20_000 })
})
