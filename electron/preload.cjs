const { contextBridge, ipcRenderer } = require('electron')

function listen(channel, callback) {
  const listener = (_event, ...args) => callback(...args)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

if (process.argv.includes('--snap-output')) {
  contextBridge.exposeInMainWorld('snapDesktop', {
    role: 'output',
    onCommand: callback => listen('snap:apply', callback),
    publish: state => ipcRenderer.send('snap:publish', state),
    publishHand: preview => ipcRenderer.send('snap:hand', preview),
    showControls: () => ipcRenderer.invoke('snap:controls'),
  })
} else {
  contextBridge.exposeInMainWorld('snapDesktop', {
    role: 'control',
    command: command => ipcRenderer.invoke('snap:command', command),
    read: () => ipcRenderer.invoke('snap:read'),
    onState: callback => listen('snap:state', callback),
    onHand: callback => listen('snap:hand', callback),
    showOutput: () => ipcRenderer.invoke('snap:show'),
    copyTitle: () => ipcRenderer.invoke('snap:copy-title'),
    ...(process.argv.includes('--snap-dev-controls') && { rebuild: () => ipcRenderer.invoke('snap:rebuild') }),
  })
}
