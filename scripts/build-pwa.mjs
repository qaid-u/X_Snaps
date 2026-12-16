import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'

await mkdir('dist/notices', { recursive: true })
await copyFile('LICENSE-THIRD-PARTY.md', 'dist/notices/third-party.md')
await copyFile('docs/licenses/MediaPipe-Apache-2.0.txt', 'dist/notices/MediaPipe-Apache-2.0.txt')
for (const [name, path] of [['react', 'react/LICENSE'], ['react-dom', 'react-dom/LICENSE'], ['three', 'three/LICENSE']]) {
  await copyFile('node_modules/' + path, 'dist/notices/' + name + '.txt')
}

const entries = await readdir('dist', { recursive: true, withFileTypes: true })
const files = entries.filter(entry => entry.isFile()).map(entry =>
  (entry.parentPath + '/' + entry.name).replaceAll('\\', '/').replace(/^dist\//, ''))
  .filter(name => name !== 'sw.js').sort()
const hash = createHash('sha256')
for (const name of files) hash.update(name).update(await readFile('dist/' + name))
const core = files.filter(name => !name.startsWith('models/') && !name.startsWith('vision/'))
const template = await readFile('scripts/service-worker.js', 'utf8')
const source = template.replace('__BUILD_ID__', hash.digest('hex').slice(0, 16))
  .replace('__CORE_FILES__', JSON.stringify(core.map(name => '/' + name)))
  .replace('__RUNTIME_FILES__', JSON.stringify(files.filter(name => name.startsWith('models/') || name.startsWith('vision/')).map(name => '/' + name)))
await writeFile('dist/sw.js', source)
globalThis.console.log('Generated PWA service worker with ' + core.length + ' offline demo assets.')
