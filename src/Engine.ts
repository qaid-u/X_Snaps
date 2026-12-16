import {
  Camera as ClipCamera, CanvasTexture, DataTexture, LinearFilter, Mesh, PlaneGeometry, RedFormat, Scene, ShaderMaterial,
  Vector2, VideoTexture, WebGLRenderer, WebGLRenderTarget,
} from 'three'
import type { Texture } from 'three'
import { Camera } from './Camera'
import { Capture } from './Capture'
import { Microphone, SnapFusion } from './audio'
import { HandTracking } from './HandTracking'
import { VideoInference } from './VideoInference'
import type { VisionResult } from './vision.protocol'
import { effects, fragment, previewFragment, vertex } from './effects'
import { PerformanceGovernor, PerformanceMonitor, profiles } from './performance'
import { loadPlaylist, nextEffect, normalizePlaylist, savePlaylist } from './playlist'
import type { Playlist } from './playlist'
import { defaultTransition } from './transition'
import type { TransitionSettings } from './transition'

const effectSettingsKey = 'snap-reality.effect-settings.v1'

class GpuTimer {
  private readonly extension
  private pending: WebGLQuery | null = null
  private active: WebGLQuery | null = null

  constructor(private readonly gl: WebGL2RenderingContext, private readonly sample: (ms: number) => void) {
    this.extension = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  }

  begin() {
    const ext = this.extension
    if (!ext || this.gl.isContextLost()) return
    if (this.pending && this.gl.getQueryParameter(this.pending, this.gl.QUERY_RESULT_AVAILABLE)) {
      if (!this.gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        this.sample(this.gl.getQueryParameter(this.pending, this.gl.QUERY_RESULT) / 1e6)
      }
      this.gl.deleteQuery(this.pending)
      this.pending = null
    }
    if (this.pending) return
    this.active = this.gl.createQuery()
    if (this.active) this.gl.beginQuery(ext.TIME_ELAPSED_EXT, this.active)
  }

  end() {
    if (!this.extension || !this.active) return
    this.gl.endQuery(this.extension.TIME_ELAPSED_EXT)
    this.pending = this.active
    this.active = null
  }

  dispose() {
    if (this.pending) this.gl.deleteQuery(this.pending)
    this.pending = null
  }
}

export const outputTitle = 'SNAP//REALITY — OBS OUTPUT'

function makeTitle() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 144
  const context = canvas.getContext('2d')!
  context.font = 'italic 900 122px "Segoe UI", sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillStyle = '#fff'
  context.fillText('SNAP', 251, 72, 475)
  return new CanvasTexture(canvas)
}

export class Engine {
  readonly capture: Capture
  readonly camera = new Camera()
  readonly metrics = new PerformanceMonitor()
  readonly governor = new PerformanceGovernor()
  private readonly fusion = new SnapFusion()
  readonly mic = new Microphone(at => this.heardSnap(at))
  readonly hands = new HandTracking(this.camera.video, () => profiles[this.governor.level].handHz,
    at => this.sawSnap(at), ms => this.metrics.hand.add(ms), () => this.metrics.skippedInference++)
  private readonly maskWorker = new VideoInference<Extract<VisionResult, { type: 'mask' }>>('mask', this.camera.video,
    () => [7, 10, 14][this.governor.level], () => this.governor.level ? 256 : 192,
    mask => this.acceptMask(mask), () => this.metrics.skippedMasks++)
  trackingEnabled = true
  private detectionMode = 0
  private snapCount = 0
  private snappedAt = -Infinity
  onEffect?: (id: number) => void
  private readonly renderer
  private readonly geometry = new PlaneGeometry(2, 2)
  private readonly clip = new ClipCamera()
  private readonly scene = new Scene()
  private readonly videoTexture = new VideoTexture(this.camera.video)
  private readonly blank = new DataTexture()
  private readonly mask = new DataTexture(new Uint8Array([0]), 1, 1, RedFormat)
  private readonly title = makeTitle()
  private readonly history = Array.from({ length: 3 }, () => new WebGLRenderTarget(320, 180, { depthBuffer: false }))
  private readonly split = new WebGLRenderTarget(640, 360, { depthBuffer: false })
  private readonly amounts = new Map<number, number>()
  private playlist = loadPlaylist()
  private transitionSettings = { ...defaultTransition }
  private readonly uniforms = {
    live: { value: this.blank as DataTexture | VideoTexture },
    titleMap: { value: this.title }, recentFrame: { value: this.blank as Texture },
    olderFrame: { value: this.blank as Texture }, historyCount: { value: 0 },
    maskMap: { value: this.mask }, maskFresh: { value: false }, scope: { value: 0 },
    splitBackdrop: { value: this.blank as Texture },
    demo: { value: true }, mirrored: { value: false }, fit: { value: new Vector2(1, 1) },
    size: { value: new Vector2(1280, 720) }, effect: { value: 0 }, time: { value: 0 },
    strength: { value: 1 }, amount: { value: .5 }, impact: { value: 0 }, detailLevel: { value: 1 },
    transitionStyle: { value: 1 }, transitionStrength: { value: .7 },
  }
  private readonly material = new ShaderMaterial({ uniforms: this.uniforms, vertexShader: vertex, fragmentShader: fragment,
    depthTest: false, depthWrite: false })
  private readonly previewMaterial = new ShaderMaterial({ uniforms: this.uniforms, vertexShader: vertex, fragmentShader: previewFragment,
    depthTest: false, depthWrite: false })
  private readonly mesh = new Mesh(this.geometry, this.previewMaterial)
  private timer: GpuTimer
  private handle = 0
  private due = 0
  private nextQualityCheck = 0
  private historyIndex = 0
  private historyAt = -Infinity
  private maskAt = -Infinity
  private backgroundEffect = 3
  private newestVideoAt = -Infinity
  private stalled = false
  private transitionAt = -Infinity
  private lastTriggerAt = -Infinity
  private frozen = false
  private disposed = false
  private lost = false
  private shaderError = ''
  private cameraLive = false
  readonly playable: Promise<void>
  readonly ready: Promise<void>
  initialMs = 0
  warmupMs = 0
  cover = false

  constructor(readonly canvas: HTMLCanvasElement, private readonly status: (status: string) => void) {
    this.capture = new Capture(canvas, status)
    this.restoreEffects()
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' })
    this.renderer.debug.onShaderError = (gl, program, vert, frag) => {
      this.shaderError = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vert), gl.getShaderInfoLog(frag)].filter(Boolean).join(' ')
      console.error('Shader compilation failed', this.shaderError)
    }
    this.blank.image = { data: new Uint8Array([0, 0, 0, 255]), width: 1, height: 1 }
    this.blank.needsUpdate = true
    this.mask.minFilter = this.mask.magFilter = LinearFilter
    this.mask.needsUpdate = true
    this.timer = this.makeTimer()
    this.scene.add(this.mesh)
    this.applyProfile()
    canvas.addEventListener('webglcontextlost', this.onContextLost)
    canvas.addEventListener('webglcontextrestored', this.onContextRestored)
    const started = performance.now()
    this.playable = this.renderer.compileAsync(this.scene, this.clip).then(() => {
      if (this.disposed) return
      this.renderer.render(this.scene, this.clip)
      if (this.shaderError) throw new Error('Video preview shader failed. ' + this.shaderError)
      this.initialMs = performance.now() - started
      this.handle = requestAnimationFrame(this.frame)
    })
    this.ready = this.playable.then(async () => {
      // Give the browser a presentation opportunity before preparing the catalog.
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      if (this.disposed) return
      const warming = new Scene()
      warming.add(new Mesh(this.geometry, this.material))
      await this.renderer.compileAsync(warming, this.clip)
      if (this.disposed) return
      for (const target of this.history) this.renderer.initRenderTarget(target)
      this.renderer.initRenderTarget(this.split)
      this.renderer.setRenderTarget(this.history[0])
      const historyShader = this.renderer.compileAsync(warming, this.clip)
      this.renderer.setRenderTarget(null)
      await historyShader
      if (this.disposed) return
      for (let index = 0; index < effects.length; index += 4) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        if (this.disposed) return
        const priorImpact = this.uniforms.impact.value
        try {
          this.renderer.setRenderTarget(this.history[0])
          this.uniforms.impact.value = .5
          for (const effect of effects.slice(index, index + 4)) {
            this.uniforms.effect.value = effect.id
            this.uniforms.transitionStyle.value = 1 + effect.id % 10
            this.renderer.render(warming, this.clip)
          }
        } finally {
          this.uniforms.effect.value = 0
          this.uniforms.impact.value = priorImpact
          this.renderer.setRenderTarget(null)
        }
      }
      this.renderer.render(warming, this.clip)
      if (this.shaderError) throw new Error('The effects shader could not be prepared. ' + this.shaderError)
      this.mesh.material = this.material
      this.previewMaterial.dispose()
      this.warmupMs = performance.now() - started
    })
  }

  private makeTimer() {
    const gl = this.renderer.getContext()
    if (!(gl instanceof WebGL2RenderingContext)) throw new Error('WebGL 2 required.')
    return new GpuTimer(gl, ms => this.metrics.gpu.add(ms))
  }

  private onContextLost = (event: Event) => {
    event.preventDefault()
    this.lost = true
    this.status('GPU context lost. Waiting for restoration.')
  }

  private onContextRestored = () => {
    this.timer.dispose()
    this.timer = this.makeTimer()
    this.lost = false
    this.metrics.reset()
    this.status('GPU context restored.')
  }

  private applyProfile() {
    const { width, height } = profiles[this.governor.level]
    this.renderer.setSize(width, height, false)
    this.uniforms.size.value.set(width, height)
    this.uniforms.detailLevel.value = this.governor.level
    this.due = 0
    this.metrics.reset()
  }

  get effect() { return this.uniforms.effect.value }
  get effectAmount() { return this.uniforms.amount.value }

  select(id: number, at = performance.now(), cooldown = false) {
    if (this.disposed || this.lost || !this.warmupMs || !effects.some(effect => effect.id === id)) return false
    if (cooldown && at - this.lastTriggerAt < 420) return false
    this.lastTriggerAt = at
    const transition = this.transitionSettings.style
    this.uniforms.transitionStyle.value = transition === -1 ? 1 + (id - 1 + 10) % 10
      : transition === -2 ? 1 + Math.floor(Math.random() * 10) : transition
    this.transitionAt = transition !== 0 && id !== 0 ? at : -Infinity
    this.metrics.triggered(at)
    this.uniforms.effect.value = id
    this.uniforms.amount.value = this.amounts.get(id) ?? .5
    this.updateMaskWorker()
    this.onEffect?.(id)
    return true
  }

  next(step = 1, at = performance.now(), cooldown = false) {
    return this.select(nextEffect(this.playlist, this.effect, step), at, cooldown)
  }

  setMirror(value: boolean) { this.uniforms.mirrored.value = value }
  setStrength(value: number) { this.uniforms.strength.value = value }
  setPlaylist(value: Playlist) {
    this.playlist = normalizePlaylist(value)
    savePlaylist(this.playlist)
  }
  setTransition(value: TransitionSettings) { this.transitionSettings = { ...value } }
  saveEffects() {
    try {
      localStorage.setItem(effectSettingsKey, JSON.stringify({
        strength: this.uniforms.strength.value, amounts: Object.fromEntries(this.amounts),
        hand: this.hands.sensitivity, microphone: this.mic.sensitivity, cooldown: this.hands.cooldown,
      }))
    } catch { /* Keep the current settings active when storage is unavailable. */ }
  }

  private restoreEffects() {
    try {
      const values = JSON.parse(localStorage.getItem(effectSettingsKey) ?? 'null')
      if (!values || typeof values !== 'object') return
      for (const { id } of effects) {
        const value = values.amounts?.[id]
        if (Number.isFinite(value) && value >= 0 && value <= 1) this.amounts.set(id, value)
      }
      if (Number.isFinite(values.strength) && values.strength >= 0 && values.strength <= 1) this.setStrength(values.strength)
      if (Number.isFinite(values.hand) && values.hand >= 0 && values.hand <= 1) this.hands.sensitivity = values.hand
      if (Number.isFinite(values.microphone) && values.microphone >= 0 && values.microphone <= 1) this.mic.setSensitivity(values.microphone)
      if (Number.isInteger(values.cooldown) && values.cooldown >= 250 && values.cooldown <= 1500) this.hands.cooldown = values.cooldown
    } catch { /* Use defaults for unreadable preferences. */ }
  }
  record() {
    if (this.capture.state === 'idle') this.capture.start(profiles[this.governor.level].fps)
    else this.capture.stop()
  }
  setAmount(value: number) {
    if (!Number.isFinite(value)) return
    const clamped = Math.max(0, Math.min(1, value))
    this.amounts.set(this.effect, clamped)
    this.uniforms.amount.value = clamped
  }
  setScope(scope: number) {
    this.uniforms.scope.value = scope
    this.updateMaskWorker()
  }
  setBackgroundEffect(id: number) { this.backgroundEffect = id }

  private updateMaskWorker() {
    if (this.cameraLive && (this.uniforms.scope.value !== 0 || this.effect === 20)) {
      if (this.maskWorker.status === 'Off') this.maskWorker.start()
    }
    else this.stopMask()
  }

  private stopMask() {
    this.maskWorker.stop()
    this.maskAt = -Infinity
    this.uniforms.maskFresh.value = false
  }

  private acceptMask(mask: Extract<VisionResult, { type: 'mask' }>) {
    this.metrics.segmentation.add(mask.inferenceMs)
    const image = this.mask.image
    if (image.width === mask.width && image.height === mask.height && this.maskAt !== -Infinity) {
      const previous = image.data as Uint8Array
      for (let i = 0; i < mask.pixels.length; i++) mask.pixels[i] = (mask.pixels[i] * 3 + previous[i]) >> 2
    } else if (image.width !== mask.width || image.height !== mask.height) {
      this.mask.dispose()
    }
    this.mask.image = { data: mask.pixels, width: mask.width, height: mask.height }
    this.mask.needsUpdate = true
    this.maskAt = mask.at
  }
  setProfile(value: number, locked: boolean) {
    this.governor.select(value, locked)
    this.applyProfile()
  }

  async startCamera(device: string) {
    this.cameraLive = false
    this.clearHistory()
    this.hands.stop()
    this.stopMask()
    const started = await this.camera.start(device, profiles[this.governor.ceiling].fps, now => {
      this.newestVideoAt = now
      this.metrics.decoded(now)
      this.hands.frame(now)
      this.maskWorker.frame(now)
    }, () => {
      this.cameraLive = false
      this.clearHistory()
      this.hands.stop()
      this.stopMask()
      this.status('Camera disconnected. Demo is active.')
    })
    this.cameraLive = started
    this.newestVideoAt = performance.now()
    this.stalled = false
    if (started && this.trackingEnabled && this.detectionMode <= 1) this.hands.start()
    this.updateMaskWorker()
    return started
  }

  setTracking(enabled: boolean) {
    this.trackingEnabled = enabled
    if (enabled && this.cameraLive && this.detectionMode <= 1) this.hands.start()
    else this.hands.stop()
  }

  setDetectionMode(value: number) {
    if (this.detectionMode === value) return
    this.detectionMode = value
    this.fusion.clear()
    if (value === 0 || value === 3) this.mic.stop()
    this.setTracking(this.trackingEnabled)
  }

  toggleMic() {
    if (this.detectionMode !== 1 && this.detectionMode !== 2) return
    this.fusion.clear()
    if (this.mic.state === 'active') this.mic.stop()
    else void this.mic.start()
  }

  private sawSnap(at: number) {
    if (this.detectionMode === 0 || (this.detectionMode === 1 &&
      (this.mic.state !== 'active' || this.fusion.visual(at)))) this.confirmSnap()
  }

  private heardSnap(at: number) {
    if (this.detectionMode === 2 || (this.detectionMode === 1 && this.fusion.audio(at))) this.confirmSnap()
  }

  private confirmSnap() {
    const at = performance.now()
    if (at - this.snappedAt >= this.hands.cooldown && this.next(1, at, true)) {
      this.snappedAt = at
      this.snapCount++
    }
  }

  stopCamera() {
    this.cameraLive = false
    this.fusion.clear()
    this.clearHistory()
    this.hands.stop()
    this.stopMask()
    this.camera.stop()
  }

  handPreview() {
    if (!this.cameraLive || !this.camera.active) return null
    const hand = this.hands.preview()
    if (!hand) return null
    const { videoWidth, videoHeight } = this.camera.video
    return {
      ...hand,
      sourceAspect: videoWidth / videoHeight,
      mirror: this.uniforms.mirrored.value,
      cover: this.cover,
      confirmed: performance.now() - this.snappedAt < 480,
    }
  }

  snapshot() {
    const gl = this.renderer.getContext()
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      ...this.metrics.snapshot(profiles[this.governor.level].fps),
      initialMs: this.initialMs, warmupMs: this.warmupMs, effect: this.effect, width: this.canvas.width, height: this.canvas.height,
      gpuName: String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)),
      programs: this.renderer.info.programs?.length ?? 0,
      textures: this.renderer.info.memory.textures,
      profile: profiles[this.governor.level].name,
      reason: this.governor.reason,
      handStatus: this.hands.status,
      scope: this.uniforms.scope.value,
      backgroundEffect: this.backgroundEffect,
      maskFresh: this.uniforms.maskFresh.value,
      maskStatus: this.maskWorker.status,
      sourceWidth: this.camera.active ? this.camera.video.videoWidth : 0,
      sourceHeight: this.camera.active ? this.camera.video.videoHeight : 0,
      effectAmount: this.effectAmount,
      historyFrames: this.uniforms.historyCount.value,
      recording: this.capture.state,
      mirror: this.uniforms.mirrored.value, cover: this.cover, trackingEnabled: this.trackingEnabled,
      sensitivity: this.hands.sensitivity, selectedProfile: this.governor.ceiling, locked: this.governor.locked,
      strength: this.uniforms.strength.value, transition: this.transitionSettings, playlist: this.playlist,
      detectionMode: this.detectionMode, snapCount: this.snapCount, cooldown: this.hands.cooldown,
      micState: this.mic.state, micMessage: this.mic.message, micLevel: this.mic.level, micSensitivity: this.mic.sensitivity,
    }
  }

  // The benchmark uses deterministic timestamps when checking pixel identity.
  sampleAt(time: number, impact = 0) {
    this.uniforms.time.value = time
    this.uniforms.impact.value = impact
    this.renderCurrent()
    const gl = this.renderer.getContext()
    const pixels = new Uint8Array(this.canvas.width * this.canvas.height * 4)
    gl.readPixels(0, 0, this.canvas.width, this.canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    let hash = 2166136261
    for (let i = 0; i < pixels.length; i += 16) hash = Math.imul(hash ^ pixels[i], 16777619)
    return hash >>> 0
  }

  private clearHistory() {
    this.historyAt = -Infinity
    this.uniforms.historyCount.value = 0
    this.uniforms.recentFrame.value = this.blank
    this.uniforms.olderFrame.value = this.blank
  }

  private updateHistory(now: number) {
    const temporal = (id: number) => id === 10 || id === 15
    const active = temporal(this.effect) || (this.uniforms.scope.value === 3 && temporal(this.backgroundEffect))
    if (!active || now - this.historyAt < (this.governor.level === 0 ? 150 : 100)) return
    if (now - this.historyAt > 450) this.clearHistory()
    const effect = this.effect
    const impact = this.uniforms.impact.value
    this.uniforms.effect.value = 0
    this.uniforms.impact.value = 0
    const target = this.history[this.historyIndex]
    this.renderer.setRenderTarget(target)
    try {
      this.renderer.render(this.scene, this.clip)
    } finally {
      this.renderer.setRenderTarget(null)
      this.uniforms.effect.value = effect
      this.uniforms.impact.value = impact
    }
    this.uniforms.olderFrame.value = this.uniforms.recentFrame.value
    this.uniforms.recentFrame.value = target.texture
    this.uniforms.historyCount.value = Math.min(2, this.uniforms.historyCount.value + 1)
    this.historyIndex = (this.historyIndex + 1) % this.history.length
    this.historyAt = now
  }

  private renderCurrent() {
    const u = this.uniforms
    if (this.warmupMs && this.effect !== 0 && u.scope.value === 3 && (u.demo.value || u.maskFresh.value)) {
      const prior = { effect: this.effect, strength: u.strength.value, impact: u.impact.value, amount: this.effectAmount }
      try {
        u.splitBackdrop.value = this.blank
        u.effect.value = this.backgroundEffect
        u.scope.value = 0
        u.strength.value = 1
        u.impact.value = 0
        u.amount.value = this.amounts.get(this.backgroundEffect) ?? .5
        this.renderer.setRenderTarget(this.split)
        this.renderer.render(this.scene, this.clip)
      } finally {
        this.renderer.setRenderTarget(null)
        u.effect.value = prior.effect
        u.scope.value = 3
        u.strength.value = prior.strength
        u.impact.value = prior.impact
        u.amount.value = prior.amount
      }
      u.splitBackdrop.value = this.split.texture
    }
    this.renderer.render(this.scene, this.clip)
  }

  private frame = (now: number) => {
    this.handle = requestAnimationFrame(this.frame)
    if (this.lost || this.frozen) return
    const { fps } = profiles[this.governor.level]
    if (now + .5 < this.due) return
    const interval = 1000 / fps
    this.due = this.due ? Math.max(this.due + interval, now + interval * .75) : now + interval
    const began = performance.now()
    const input = this.cameraLive && this.camera.active
    const live = input && now - this.newestVideoAt < 1500
    if (input && this.stalled !== !live) {
      this.stalled = !live
      this.clearHistory()
      this.status(live ? 'Physical camera active' : 'Camera stalled. Demo is active while waiting for frames.')
    }
    this.uniforms.demo.value = !live
    this.uniforms.maskFresh.value = live && now - this.maskAt < 500
    this.uniforms.live.value = live ? this.videoTexture : this.blank
    if (live) {
      const ratio = (this.canvas.width / this.canvas.height) / (this.camera.video.videoWidth / this.camera.video.videoHeight)
      this.uniforms.fit.value.set(this.cover ? Math.min(1, ratio) : Math.max(1, ratio),
        this.cover ? Math.min(1, 1 / ratio) : Math.max(1, 1 / ratio))
    }
    this.uniforms.time.value = now / 1000
    const { duration, strength, reducedFlash, eased } = this.transitionSettings
    const remaining = Math.max(0, Math.min(1, 1 - (now - this.transitionAt) / duration))
    this.uniforms.impact.value = eased ? remaining * remaining : remaining
    this.uniforms.transitionStrength.value = reducedFlash ? strength * .5 : strength
    this.timer.begin()
    try {
      this.renderCurrent()
      this.capture.drawn()
      this.updateHistory(now)
    } catch (error) {
      this.frozen = true
      this.stopCamera()
      this.status('Rendering stopped. Reload to recover. ' + String(error))
    } finally {
      this.timer.end()
    }
    this.metrics.drawn(performance.now(), performance.now() - began)
    if (now >= this.nextQualityCheck && this.metrics.render.count >= fps * 2) {
      this.nextQualityCheck = now + 1000
      if (this.governor.observe(this.metrics.render.slowRatio(1500 / fps), this.metrics.gpu.summary().p95)) this.applyProfile()
    }
  }

  dispose() {
    this.disposed = true
    this.stopCamera()
    this.mic.stop()
    this.capture.dispose()
    cancelAnimationFrame(this.handle)
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored)
    this.timer.dispose()
    this.videoTexture.dispose()
    this.blank.dispose()
    this.title.dispose()
    this.mask.dispose()
    this.split.dispose()
    for (const target of this.history) target.dispose()
    this.geometry.dispose()
    this.material.dispose()
    this.previewMaterial.dispose()
    this.renderer.dispose()
  }
}
