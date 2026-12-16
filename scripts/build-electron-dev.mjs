import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { build } from 'vite'

const slot = process.argv[2]
if (slot !== 'a' && slot !== 'b') throw new Error('Choose desktop test build slot a or b.')

const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
await import('./prepare-vision.mjs')
await build({ root, build: { outDir: `.local/electron-dev/${slot}` } })
