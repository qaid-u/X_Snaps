import { _electron as electron, expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(import.meta.url)

test('local rebuild serves a newly added asset and keeps the OBS capture window', async () => {
  test.skip(!!process.env.SNAP_PACKAGED_EXE, 'The local test launcher is a source-only workflow.')
  execFileSync(process.execPath, ['scripts/build-electron-dev.mjs', 'a'])
  const app = await electron.launch({ executablePath: require('electron') as string,
    args: [resolve('.'), '--snap-dev', '--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader'] })
  const probe = `snap-rebuild-test-${randomUUID()}.txt`
  const path = resolve('public', probe)
  try {
    await expect.poll(() => app.windows().length).toBe(2)
    const pages = await Promise.all(app.windows().map(async page => {
      await page.waitForFunction(() => !!window.snapDesktop)
      return { page, role: await page.evaluate(() => window.snapDesktop?.role) }
    }))
    const control = pages.find(item => item.role === 'control')!.page
    const output = pages.find(item => item.role === 'output')!.page
    const outputHandle = await app.browserWindow(output)
    const nativeId = await outputHandle.evaluate(win => win.id)
    await expect(control.getByRole('status')).toHaveText('Demo ready', { timeout: 12000 })
    await control.getByRole('button', { name: 'Start camera' }).click()
    await expect(control.getByRole('status')).toHaveText('Physical camera active')
    expect(await output.evaluate(async name => (await fetch('/' + name)).status, probe)).toBe(404)
    await writeFile(path, 'Updated from the working tree', { flag: 'wx' })
    await control.getByRole('button', { name: 'Rebuild local app' }).click()
    await expect(control.getByRole('status')).toHaveText('Demo ready', { timeout: 20000 })
    expect(await output.evaluate(async name => (await fetch('/' + name)).text(), probe)).toBe('Updated from the working tree')
    expect(await outputHandle.evaluate(win => win.id)).toBe(nativeId)
    await expect(output.locator('canvas')).toHaveCount(1)
    await expect(output.getByRole('button')).toHaveCount(0)
    await expect(control.getByRole('button', { name: 'Start camera' })).toBeEnabled()
  } finally {
    await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error })
    await app.close()
  }
})
