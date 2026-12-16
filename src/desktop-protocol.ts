import type { Engine } from './Engine'
import type { Playlist } from './playlist'
import type { TransitionSettings } from './transition'
import type { HandPreview } from './HandVisualization'

export type Command =
  | { action: 'start'; device: string }
  | { action: 'stop' | 'next' | 'previous' | 'still' | 'record' | 'pause' | 'mic' | 'save-effects' }
  | { action: 'effect' | 'strength' | 'amount' | 'sensitivity' | 'scope' | 'background' | 'detection' | 'mic-sensitivity' | 'cooldown'; value: number }
  | { action: 'mirror' | 'cover' | 'tracking' | 'hand-preview'; value: boolean }
  | { action: 'profile'; level: number; locked: boolean }
  | { action: 'rotation'; value: Playlist }
  | { action: 'transition'; value: TransitionSettings }

export type DesktopState = {
  ready: boolean
  playable: boolean
  camera: 'demo' | 'starting' | 'live'
  status: string
  devices: { id: string; label: string }[]
  metrics?: ReturnType<Engine['snapshot']>
  available: boolean
}

type OutputBridge = {
  role: 'output'
  onCommand(callback: (command: Command, seq: number) => void): () => void
  publish(state: DesktopState): void
  publishHand(preview: HandPreview): void
  showControls(): Promise<void>
}

type ControlBridge = {
  role: 'control'
  command(command: Command): Promise<boolean>
  read(): Promise<DesktopState | null>
  onState(callback: (state: DesktopState) => void): () => void
  onHand(callback: (preview: HandPreview) => void): () => void
  showOutput(): Promise<void>
  copyTitle(): Promise<void>
  rebuild?(): Promise<string | null>
}

declare global {
  interface Window { snapDesktop?: OutputBridge | ControlBridge }
}
