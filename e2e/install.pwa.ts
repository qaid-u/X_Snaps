import { expect, test } from '@playwright/test'

test('installable manifest and cached demo work offline without device permission', async ({ page, context }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('Demo ready', { timeout: 20000 })
  const manifest = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifest).toBe('/manifest.webmanifest')
  const response = await page.request.get(manifest!)
  expect(response.ok()).toBe(true)
  const definition = await response.json()
  expect(definition.display).toBe('standalone')
  expect(definition.start_url).toBe('/')
  for (const icon of definition.icons) {
    const result = await page.request.get(icon.src)
    expect(result.ok()).toBe(true)
    expect(result.headers()['content-type']).toContain('image/png')
  }
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('status').filter({ hasText: 'Demo ready' })).toBeVisible({ timeout: 20000 })
  await expect(page.getByText('Offline demo', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '02 Comic Book' }).click()
  await expect(page.getByRole('button', { name: '02 Comic Book' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Clean OBS output' }).click()
  await expect(page.getByRole('button')).toHaveCount(0)
  await expect(page.locator('canvas')).toHaveCount(1)
  expect(errors).toEqual([])
})
