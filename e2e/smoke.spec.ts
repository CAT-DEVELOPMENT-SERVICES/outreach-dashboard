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
  await expect.poll(() => question).toContain('Their name is also removed from the history.')
  await expect(drawer.getByText('Test Person Three').first()).toBeVisible()

  // Personal contact details are refused with a readable message.
  await drawer.getByRole('button', { name: /add person/i }).first().click()
  await drawer.getByLabel(/^Name/).fill('Test Person Four')
  await drawer.getByLabel(/^Title/).fill('CEO, write to test.person@beta.example')
  await drawer.getByRole('button', { name: /^(add|save)( person)?$/i }).click()
  await expect(page.getByText(/Personal contact details are not stored/).first()).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()

  // Add one developer by hand; it opens in the drawer.
  await page.getByRole('button', { name: 'Add developer' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add developer' })
  await dialog.getByLabel(/^Name/).fill('Epsilon Edge')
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
  await page.keyboard.press('Escape')
  await expect(eps).toBeHidden()

  // Graph renders a canvas.
  await page.getByRole('tab', { name: 'Graph' }).click()
  await expect(page.locator('canvas').first()).toBeVisible()

  await other.close()
})
