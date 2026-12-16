export type Hand = { side: string; score: number; points: readonly Point[]; aspect?: number }
export type SnapPhase = 'Idle' | 'Contact' | 'Armed' | 'Release' | 'Cooldown'
type Point = { x: number; y: number; z: number }
type Geometry = { separation: number; middle: number; palm: number; centerX: number; centerY: number }

export function handGeometry(points: readonly Point[], aspect = 1): Geometry | null {
  if (points.length !== 21 || !Number.isFinite(aspect) || aspect <= 0) return null
  // MediaPipe reports x and z in image-width units and y in image-height units.
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, (a.y - b.y) / aspect, (a.z - b.z) * .6)
  const wrist = points[0]
  const knuckle = points[9]
  const palm = (distance(wrist, knuckle) + distance(points[5], points[17])) * .5
  const separation = distance(points[4], points[12]) / palm
  const middle = distance(wrist, points[12]) / palm
  if (palm < .025 || !Number.isFinite(palm + separation + middle)) return null
  return { separation, middle, palm, centerX: (wrist.x + knuckle.x) / 2, centerY: (wrist.y + knuckle.y) / (2 * aspect) }
}

export class SnapDetector {
  state: SnapPhase = 'Idle'
  separation: number | null = null
  sensitivity = .5
  cooldownMs = 650
  private lastAt = -Infinity
  private lastSnap = -Infinity
  private contactAt = 0
  private contact: Geometry | null = null
  private previous: Geometry | null = null
  private side = ''
  private mustOpen = false

  get contactThreshold() { return .19 + this.sensitivity * .13 }
  get releaseThreshold() { return this.contactThreshold + .13 }

  private resetPose() {
    this.contact = null
    this.state = 'Idle'
  }

  step(at: number, hand: Hand | null) {
    if (!Number.isFinite(at) || at <= this.lastAt) return false
    const gap = at - this.lastAt
    this.lastAt = at
    const cooling = at - this.lastSnap < this.cooldownMs
    const value = hand ? handGeometry(hand.points, hand.aspect) : null
    this.separation = value?.separation ?? null
    if (!hand || !value) {
      this.resetPose()
      this.previous = null
      this.side = ''
      if (cooling) this.state = 'Cooldown'
      return false
    }
    const side = hand.score >= .7 ? hand.side : ''
    const previous = this.previous
    const jumped = previous && (Math.hypot(value.centerX - previous.centerX, value.centerY - previous.centerY) >
      Math.max(value.palm, previous.palm) * .85 || value.palm > previous.palm * 1.65 || previous.palm > value.palm * 1.65)
    if (gap > 145 || jumped || (side && this.side && side !== this.side)) {
      this.resetPose()
      this.side = ''
    }
    if (side) this.side = side
    this.previous = value
    if (this.mustOpen && value.separation >= this.releaseThreshold) this.mustOpen = false
    if (cooling) {
      this.state = 'Cooldown'
      return false
    }
    if (this.state === 'Cooldown') this.resetPose()
    if (this.mustOpen) return false
    if (value.separation <= this.contactThreshold) {
      this.contactAt = at
      if (this.state === 'Idle' || this.state === 'Release' || !this.contact) {
        this.contact = value
        this.state = 'Contact'
      } else {
        this.contact = { ...value, separation: .65 * this.contact.separation + .35 * value.separation,
          middle: .65 * this.contact.middle + .35 * value.middle }
        this.state = 'Armed'
      }
      return false
    }
    if (this.state !== 'Armed' && this.state !== 'Release') {
      this.resetPose()
      return false
    }
    const age = at - this.contactAt
    if (!this.contact || age > 145) {
      this.resetPose()
      return false
    }
    if (value.separation < this.releaseThreshold) {
      this.state = 'Release'
      return false
    }
    const opening = value.separation - this.contact.separation
    const released = opening < 1.15 && opening * 1000 / age >= 2.65 - this.sensitivity * .9 &&
      this.contact.middle - value.middle > .095 - this.sensitivity * .06
    this.resetPose()
    if (!released) return false
    this.state = 'Cooldown'
    this.lastSnap = at
    this.mustOpen = true
    return true
  }
}
