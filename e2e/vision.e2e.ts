import { existsSync } from 'node:fs'
import { expect, test } from '@playwright/test'

test('local MediaPipe worker processes the existing synthetic camera stream', async ({ page }) => {
  test.skip(!existsSync('public/models/hand_landmarker.task'), 'Install the pinned model with npm run setup:models.')
  await page.goto('/?benchmark')
  await page.waitForFunction(() => !!window.snapBenchmark)
  await page.getByRole('button', { name: 'Start camera' }).click()
  await expect(page.getByRole('status')).toContainText('Physical camera active')
  await expect.poll(() => page.evaluate(() => window.snapBenchmark!.snapshot().handStatus), { timeout: 20000 })
    .toBe('Show thumb and middle finger')
  await expect.poll(() => page.evaluate(() => window.snapBenchmark!.snapshot().hand.count)).toBeGreaterThan(2)
  await page.getByRole('button', { name: 'Stop camera' }).click()
  await expect.poll(() => page.evaluate(() => window.snapBenchmark!.snapshot().handStatus)).toBe('Hand tracking off')
})

test('missing model falls back to manual switching while camera continues', async ({ page }) => {
  await page.route('**/models/hand_landmarker.task', route => route.fulfill({ status: 404 }))
  await page.goto('/?benchmark')
  await page.waitForFunction(() => !!window.snapBenchmark)
  await page.getByRole('button', { name: 'Start camera' }).click()
  await expect(page.getByRole('status')).toContainText('Physical camera active')
  await expect.poll(() => page.evaluate(() => window.snapBenchmark!.snapshot().handStatus)).toContain('Hand tracking unavailable')
  await page.getByRole('button', { name: 'Next effect' }).click()
  await expect(page.getByRole('button', { name: '01 2D / 3D Style' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Stop camera' })).toBeVisible()
})

test('studio visualizes an armed hand and accepted snap without changing clean output', async ({ page }) => {
  await page.route('**/vision/hand-worker.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      let frames = 0
      self.onmessage = ({ data }) => {
        if (data.type === 'init') return self.postMessage({ type: 'ready' })
        data.bitmap.close()
        const opened = ++frames > 14
        const points = Array.from({ length: 21 }, () => ({ x: .5, y: .5, z: 0 }))
        points[0].y = .75
        points[9].y = .55
        points[5].x = .4
        points[17].x = .6
        points[12].y = opened ? .50 : .46
        points[4] = { ...points[12], x: opened ? .59 : .526 }
        self.postMessage({ type: 'hand', at: data.at, inferenceMs: 1,
          hand: { side: 'Right', score: .96, points } })
      }
    `,
  }))
  await page.goto('/?benchmark')
  await page.waitForFunction(() => !!window.snapBenchmark)
  await page.getByRole('checkbox', { name: 'Show hand detection' }).check()
  await page.getByRole('button', { name: 'Start camera' }).click()
  const preview = page.getByLabel('Hand detection preview')
  await expect(preview).toHaveAttribute('data-phase', 'Armed')
  await expect(preview.locator('circle')).toHaveCount(21)
  await expect(preview).toHaveAttribute('data-phase', 'Snap accepted')
  await expect.poll(() => page.evaluate(() => window.snapBenchmark!.snapshot().snapCount)).toBe(1)
  await page.getByRole('checkbox', { name: 'Mirror output' }).check()
  await expect.poll(async () => Number(await preview.locator('.thumb-tip').getAttribute('cx'))).toBeCloseTo(393.6)
  await page.getByRole('button', { name: 'Clean OBS output' }).click()
  await expect(preview).toHaveCount(0)
  await expect(page.locator('canvas')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(preview).toBeVisible()
  await page.getByRole('checkbox', { name: 'Show hand detection' }).uncheck()
  await expect(preview).toHaveCount(0)
})
