const { app, BrowserWindow, clipboard, ipcMain, Menu, net, protocol, session } = require('electron')
const { execFile } = require('node:child_process')
const { resolve, dirname, sep } = require('node:path')
const { pathToFileURL } = require('node:url')
const { promisify } = require('node:util')

const origin = 'snap://studio'
const outputTitle = 'SNAP//REALITY — OBS OUTPUT'
const studioUrl = origin + '/index.html'
const project = dirname(__dirname)
const development = !app.isPackaged && process.argv.includes('--snap-dev')
const devRoot = slot => resolve(project, '.local', 'electron-dev', slot)
let devSlot = 'a'
let root = development ? devRoot(devSlot) : resolve(project, 'dist')
let rebuilding = false
let output
let control
let state = null
let sequence = 0
let handPreview = false

protocol.registerSchemesAsPrivileged([{
  scheme: 'snap',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}])

function windowFor(role, options) {
  const win = new BrowserWindow({
    ...options,
    show: false,
    backgroundColor: '#000000',
    webPreferences: {
      preload: resolve(__dirname, 'preload.cjs'),
      additionalArguments: development && role === 'control' ? ['--snap-control', '--snap-dev-controls'] : [`--snap-${role}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: role !== 'output',
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.on('page-title-updated', event => event.preventDefault())
  win.once('ready-to-show', () => win.show())
  win.loadURL(studioUrl).catch(error => console.error('Could not load the studio:', error))
  return win
}

function showControl() {
  if (control && !control.isDestroyed()) {
    control.show()
    control.focus()
    return
  }
  control = windowFor('control', { width: 760, height: 770, minWidth: 520, minHeight: 550, title: 'SNAP//REALITY' })
  control.on('closed', () => {
    control = null
    if (handPreview && output) output.webContents.send('snap:apply', { action: 'hand-preview', value: false }, ++sequence)
    handPreview = false
  })
}

function createWindows() {
  output = windowFor('output', { width: 1280, height: 720, useContentSize: true, title: outputTitle })
  output.setAspectRatio(16 / 9)
  output.on('closed', () => {
    output = null
    handPreview = false
    control?.webContents.send('snap:hand', null)
    state = { ready: false, playable: false, available: false, camera: 'demo', devices: [], status: 'Output closed. Restart SNAP//REALITY to reopen it.' }
    control?.webContents.send('snap:state', state)
  })
  showControl()
}

function from(event, win) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === studioUrl
}

async function rebuildStudio(event) {
  if (!development || !from(event, control)) return 'Rebuilding is available from the local test launcher.'
  if (rebuilding) return 'A rebuild is already running.'
  const recording = () => state?.metrics?.recording && state.metrics.recording !== 'idle'
  if (recording()) return 'Stop and save your recording before reloading.'
  const node = process.env.npm_node_execpath
  if (!node) return 'Launch with npm run electron:dev to enable rebuilding.'
  const next = devSlot === 'a' ? 'b' : 'a'
  rebuilding = true
  try {
    const { stdout, stderr } = await promisify(execFile)(node, [resolve(project, 'scripts', 'build-electron-dev.mjs'), next],
      { cwd: project, windowsHide: true })
    if (stdout) console.log(stdout)
    if (stderr) console.error(stderr)
    if (recording()) return 'Build complete. Stop and save your recording before reloading.'
    const windows = [output, control].filter(win => win && !win.isDestroyed())
    state = null
    handPreview = false
    devSlot = next
    root = devRoot(next)
    for (const win of windows) {
      win.loadURL(studioUrl).catch(error => console.error('Could not reload the studio:', error))
    }
    return null
  } catch (error) {
    console.error(error.stderr || error.message)
    return 'Build failed. The current app is still running. See the terminal for details.'
  } finally {
    rebuilding = false
  }
}

function accepted(command) {
  if (!command || typeof command !== 'object') return false
  switch (command.action) {
    case 'start': return typeof command.device === 'string' && command.device.length <= 256
    case 'stop': case 'next': case 'previous': case 'still': case 'record': case 'pause': case 'mic': case 'save-effects': return true
    case 'effect': case 'background': return Number.isInteger(command.value) && command.value >= 0 && command.value <= 20
    case 'scope': case 'detection': return Number.isInteger(command.value) && command.value >= 0 && command.value <= 3
    case 'cooldown': return Number.isInteger(command.value) && command.value >= 250 && command.value <= 1500
    case 'profile': return [0, 1, 2].includes(command.level) && typeof command.locked === 'boolean'
    case 'strength': case 'amount': case 'sensitivity': case 'mic-sensitivity':
      return Number.isFinite(command.value) && command.value >= 0 && command.value <= 1
    case 'mirror': case 'cover': case 'tracking': case 'hand-preview': return typeof command.value === 'boolean'
    case 'rotation': {
      const value = command.value
      return value && Array.isArray(value.ids) && value.ids.length > 0 && value.ids.length <= 21 &&
        value.ids.every(id => Number.isInteger(id) && id >= 0 && id <= 20) && typeof value.shuffle === 'boolean'
    }
    case 'transition': {
      const value = command.value
      return value && Number.isInteger(value.style) && value.style >= -2 && value.style <= 10 &&
        Number.isInteger(value.duration) && value.duration >= 120 && value.duration <= 650 &&
        Number.isFinite(value.strength) && value.strength >= 0 && value.strength <= 1 &&
        typeof value.reducedFlash === 'boolean' && typeof value.eased === 'boolean'
    }
    default: return false
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  protocol.handle('snap', async request => {
    const url = new URL(request.url)
    if (url.hostname !== 'studio' || request.method !== 'GET') return new Response(null, { status: 404 })
    const decoded = decodeURIComponent(url.pathname)
    const target = resolve(root, '.' + decoded)
    if (!target.startsWith(root + sep)) return new Response(null, { status: 404 })
    const response = await net.fetch(pathToFileURL(target).href).catch(() => new Response(null, { status: 404 }))
    const headers = new Headers(response.headers)
    if (development) headers.set('Cache-Control', 'no-store')
    headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    return new Response(response.body, { status: response.status, headers })
  })
  const localOutput = (contents, url) => !!output && !output.isDestroyed() &&
    contents === output.webContents && (url === origin || url === origin + '/' || url === studioUrl)
  const isInput = type => type === 'audio' || type === 'video'
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    localOutput(contents, requestingOrigin) && permission === 'media' && isInput(details.mediaType))
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(localOutput(contents, details.requestingUrl) && permission === 'media' &&
      details.isMainFrame && details.mediaTypes?.length === 1 && isInput(details.mediaTypes[0]))
  })
  ipcMain.on('snap:publish', (event, payload) => {
    if (!from(event, output)) return
    state = payload
    control?.webContents.send('snap:state', state)
  })
  ipcMain.on('snap:hand', (event, payload) => {
    if (handPreview && from(event, output)) control?.webContents.send('snap:hand', payload)
  })
  ipcMain.handle('snap:command', (event, command) => {
    if (!from(event, control) || !output || !accepted(command)) return false
    const mediaCommand = command.action === 'start' || command.action === 'stop'
    if (!(mediaCommand ? state?.playable : state?.ready)) return false
    if (command.action === 'hand-preview') handPreview = command.value
    output.webContents.send('snap:apply', command, ++sequence)
    return true
  })
  ipcMain.handle('snap:read', event => from(event, control) ? state : null)
  if (development) ipcMain.handle('snap:rebuild', rebuildStudio)
  ipcMain.handle('snap:controls', event => { if (from(event, output)) showControl() })
  ipcMain.handle('snap:show', event => {
    if (from(event, control) && output) { output.show(); output.focus() }
  })
  ipcMain.handle('snap:copy-title', event => {
    if (from(event, control)) clipboard.writeText(outputTitle)
  })
  createWindows()
})

app.on('window-all-closed', () => app.quit())
