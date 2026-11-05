import { expect, test, type APIRequestContext } from '@playwright/test'

import { ADMIN_TOKEN, DASHBOARD_PORT, FAKE_API_PORT, LOGIN } from '../playwright.config'

type Upstream = { method: string; path: string; search: string; authorization: string | null }

async function upstreamRequests(request: APIRequestContext): Promise<Upstream[]> {
  const res = await request.get(`http://127.0.0.1:${FAKE_API_PORT}/__requests`)
  return res.json()
}

test('every page and the admin API need the dashboard login', async ({ request }) => {
  // Plain fetch: Playwright's request contexts carry the credentials that
  // playwright.config sets, even ones created inside a test.
  const get = (path: string, auth?: string) =>
    fetch(`http://127.0.0.1:${DASHBOARD_PORT}${path}`, {
      headers: auth ? { Authorization: `Basic ${Buffer.from(auth).toString('base64')}` } : {},
    })
  const statsCalls = async () => (await upstreamRequests(request)).filter(r => r.path === '/admin/stats').length
  const before = await statsCalls()
  for (const path of ['/', '/restaurants', '/api/admin/stats']) {
    expect((await get(path)).status, `${path} without login`).toBe(401)
    expect((await get(path, `${LOGIN.username}:wrong`)).status, `${path} with a wrong password`).toBe(401)
  }
  expect((await get('/api/admin/stats', `${LOGIN.username}:${LOGIN.password}`)).status).toBe(200)
  expect(await statsCalls(), 'only the request with the login may reach the API').toBe(before + 1)
})

test('the home page shows the API stats', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('1,556').first()).toBeVisible()
  await expect(page.getByText('Photos needing a refresh')).toBeVisible()
})

test('restaurant list and search go through the server, which adds the admin token', async ({ page, request }) => {
  const seenByBrowser: string[] = []
  page.on('request', req => seenByBrowser.push(req.url() + JSON.stringify(req.headers())))
  page.on('response', async res => {
    if (res.url().includes('/api/admin/')) seenByBrowser.push(await res.text().catch(() => ''))
  })

  await page.goto('/restaurants')
  await expect(page.getByRole('cell', { name: 'Pizza Place', exact: true })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Sushi Bar', exact: true })).toBeVisible()

  await page.getByPlaceholder('Search by name…').fill('sushi')
  await page.getByPlaceholder('Search by name…').press('Enter')
  await expect(page.getByRole('cell', { name: 'Pizza Place', exact: true })).toBeHidden()
  await expect(page.getByRole('cell', { name: 'Sushi Bar', exact: true })).toBeVisible()

  const upstream = await upstreamRequests(request)
  const search = upstream.find(r => r.path === '/admin/restaurants' && r.search.includes('search=sushi'))
  expect(search?.authorization).toBe(`Bearer ${ADMIN_TOKEN}`)
  expect(seenByBrowser.join('\n')).not.toContain(ADMIN_TOKEN)
})

test('deleting a restaurant asks first, then calls the API', async ({ page, request }) => {
  await page.goto('/restaurants')
  const row = page.getByRole('row', { name: /Pizza Place/ })
  await expect(row).toBeVisible()

  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'Delete Pizza Place' }).click()
  await expect(row).toBeVisible()
  let deletes = (await upstreamRequests(request)).filter(r => r.method === 'DELETE')
  expect(deletes).toHaveLength(0)

  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Delete Pizza Place' }).click()
  await expect(row).toBeHidden()
  deletes = (await upstreamRequests(request)).filter(r => r.method === 'DELETE')
  expect(deletes.map(r => r.path)).toEqual(['/admin/restaurants/r1'])
})
