import { SnapDetector } from './snap'
import type { Hand } from './snap'
import { VideoInference } from './VideoInference'
import type { VisionResult } from './vision.protocol'

export class HandTracking {
  private readonly worker: VideoInference<Extract<VisionResult, { type: 'hand' }>>
  private detector = new SnapDetector()
  private latest: Hand | null = null
  private latestAt = -Infinity
  private lastRelease = -Infinity
  sensitivity = .5
  cooldown = 650

  constructor(video: HTMLVideoElement, hz: () => number, snap: (at: number) => void,
    measured: (inferenceMs: number) => void, skipped: () => void) {
    this.worker = new VideoInference('hand', video, hz, () => 480, result => {
      measured(result.inferenceMs)
      this.detector.sensitivity = this.sensitivity
      this.detector.cooldownMs = this.cooldown
      this.latest = result.hand
      this.latestAt = result.at
      if (this.detector.step(result.at, result.hand)) {
        this.lastRelease = result.at
        snap(result.at)
      }
    }, skipped)
  }

  get status() {
    if (this.worker.status === 'Off') return 'Hand tracking off'
    if (this.worker.status === 'Active') return this.fresh ? this.detector.state : 'Show thumb and middle finger'
    if (this.worker.status.startsWith('Unavailable')) return 'Hand tracking unavailable. ' + this.worker.status.slice(13)
    return this.worker.status
  }

  start() {
    if (this.worker.status === 'Active' || this.worker.status.startsWith('Loading')) return
    this.detector = new SnapDetector()
    this.clearPreview()
    this.worker.start()
  }

  private get fresh() {
    return this.worker.status === 'Active' && !!this.latest && performance.now() - this.latestAt <= 220
  }

  preview() {
    if (!this.fresh || !this.latest || this.detector.separation === null) return null
    return {
      points: this.latest.points.map(({ x, y }) => ({ x, y })),
      phase: this.detector.state,
      separation: this.detector.separation,
      contact: this.detector.contactThreshold,
      release: this.detector.releaseThreshold,
      recentRelease: performance.now() - this.lastRelease < 480,
    }
  }

  private clearPreview() {
    this.latest = null
    this.latestAt = this.lastRelease = -Infinity
  }

  frame(at: number) { this.worker.frame(at) }
  stop() {
    this.clearPreview()
    this.worker.stop()
  }
}
