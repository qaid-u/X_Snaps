import { _electron as electron, expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

test('native output owns camera and renderer while controls can close and reopen', async ({}, info) => {
  const packaged = process.env.SNAP_PACKAGED_EXE
  const fakeMedia = ['--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader']
  const app = await electron.launch(packaged
    ? { executablePath: resolve(packaged), args: fakeMedia }
    : { executablePath: require('electron') as string, args: [resolve('.'), ...fakeMedia] })
  try {
    const downloads = info.outputPath('downloads')
    await mkdir(downloads, { recursive: true })
    await app.evaluate(({ session }, folder) => {
      session.defaultSession.on('will-download', (_event, item) => item.setSavePath(folder + '/' + item.getFilename()))
    }, downloads)
    await expect.poll(() => app.windows().length).toBe(2)
    const pages = app.windows()
    const windows = await Promise.all(pages.map(async page => {
      await page.waitForFunction(() => !!window.snapDesktop)
      return { page, role: await page.evaluate(() => window.snapDesktop?.role) }
    }))
    const outputPage = windows.find(item => item.role === 'output')!.page
    const control = windows.find(item => item.role === 'control')!.page
    await expect(control.getByRole('status')).toHaveText('Demo ready', { timeout: 12000 })
    await expect(control.getByRole('button', { name: 'Rebuild local app' })).toHaveCount(0)
    await expect(outputPage.locator('canvas')).toHaveCount(1)
    await expect(outputPage.getByRole('button')).toHaveCount(0)
    await expect(control.locator('canvas')).toHaveCount(0)
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(window => window.getTitle())))
      .toContain('SNAP//REALITY — OBS OUTPUT')
    const invalid = await control.evaluate(async () => {
      const bridge = window.snapDesktop
      return bridge?.role === 'control' && bridge.command({ action: 'effect', value: 999 })
    })
    expect(invalid).toBe(false)
    await control.getByRole('button', { name: 'Start camera' }).click()
    await expect(control.getByRole('status')).toHaveText('Physical camera active')
    if (existsSync('public/models/hand_landmarker.task')) {
      await expect(control.getByText('Show thumb and middle finger')).toBeVisible()
    }
    await control.getByRole('button', { name: 'Next effect' }).click()
    await expect(control.getByRole('button', { name: '01 2D / 3D Style' })).toHaveAttribute('aria-pressed', 'true')
    await control.getByRole('checkbox', { name: 'Show hand detection' }).check()
    const hand = control.getByLabel('Hand detection preview')
    await expect(hand).toBeVisible()
    await expect.poll(async () => {
      await outputPage.evaluate(() => {
        const bridge = window.snapDesktop
        if (bridge?.role !== 'output') throw new Error('Missing output bridge')
        bridge.publishHand({ points: Array.from({ length: 21 }, (_, index) => ({ x: .2 + index / 60, y: .5 })),
          sourceAspect: 16 / 9, mirror: false, cover: false, phase: 'Armed', separation: .2, contact: .25, release: .38,
          recentRelease: false, confirmed: false })
      })
      return hand.locator('circle').count()
    }).toBe(21)
    await expect(outputPage.getByLabel('Hand detection preview')).toHaveCount(0)
    await control.close()
    await expect(outputPage.locator('canvas')).toHaveCount(1)
    await outputPage.keyboard.press('Space')
    const reopened = app.waitForEvent('window', { timeout: 6000 })
    await outputPage.keyboard.press('Control+Shift+O')
    const newControl = await reopened
    await expect(newControl.getByRole('checkbox', { name: 'Show hand detection' })).not.toBeChecked()
    await expect(newControl.getByRole('status')).toHaveText('Physical camera active')
    await expect(newControl.getByRole('button', { name: 'Stop camera' })).toBeVisible()
    await newControl.getByRole('button', { name: 'Save PNG' }).click()
    await expect(newControl.getByRole('status')).toHaveText('PNG ready to save.')
    await expect.poll(async () => (await readdir(downloads)).filter(name => name.endsWith('.png')).length).toBe(1)
    const filename = (await readdir(downloads)).find(name => name.endsWith('.png'))!
    await expect.poll(async () => (await readFile(resolve(downloads, filename))).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    await newControl.getByRole('combobox', { name: 'Detection mode' }).selectOption('1')
    await newControl.getByRole('button', { name: 'Enable microphone' }).click()
    await expect(newControl.getByRole('button', { name: 'Disable microphone' })).toBeVisible()
    await newControl.getByRole('button', { name: 'Disable microphone' }).click()
    await expect(newControl.getByRole('button', { name: 'Enable microphone' })).toBeVisible()
    await newControl.getByRole('button', { name: 'Stop camera' }).click()
    await expect(newControl.getByRole('status')).toContainText('Camera stopped')
  } finally {
    await app.close()
  }
})
