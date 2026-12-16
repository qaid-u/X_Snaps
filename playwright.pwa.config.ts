import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.pwa.ts',
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: process.env.SNAP_WEB_URL || 'http://127.0.0.1:4174',
    channel: 'chrome',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  ...(!process.env.SNAP_WEB_URL && { webServer: {
    command: 'npm run preview -- --port 4174 --strictPort',
    url: 'http://127.0.0.1:4174',
  } }),
})
