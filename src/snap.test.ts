import { describe, expect, it } from 'vitest'
import { SnapDetector, handGeometry } from './snap'
import type { Hand } from './snap'

function pose(separation: number, middle: number, side = 'Right'): Hand {
  const points = Array.from({ length: 21 }, () => ({ x: .5, y: .5, z: 0 }))
  points[0].y = .75
  points[9].y = .55
  points[5].x = .4
  points[17].x = .6
  points[12].y = .75 - middle
  points[4] = { ...points[12], x: .5 + separation }
  return { points, side, score: .96 }
}
const contact = pose(.026, .29)
const release = pose(.09, .25)

describe('snap recognizer', () => {
  it('normalizes against palm scale', () => {
    const smaller = contact.points.map(point => ({ x: point.x * .5, y: point.y * .5, z: point.z * .5 }))
    expect(handGeometry(smaller)?.separation).toBeCloseTo(handGeometry(contact.points)!.separation)
  })

  it('compensates for wide and portrait camera coordinates', () => {
    for (const aspect of [16 / 9, 9 / 16]) {
      const scaled = (hand: Hand): Hand => ({ ...hand, aspect,
        points: hand.points.map(point => ({ ...point, y: .5 + (point.y - .5) * aspect })) })
      expect(handGeometry(scaled(contact).points, aspect)?.separation).toBeCloseTo(handGeometry(contact.points)!.separation)
      const detector = new SnapDetector()
      detector.step(100, scaled(contact))
      detector.step(167, scaled(contact))
      expect(detector.step(234, scaled(release))).toBe(true)
    }
  })

  it('arms on two frames, accepts palmward release and holds cooldown', () => {
    const detector = new SnapDetector()
    expect(detector.step(100, contact)).toBe(false)
    expect(detector.step(136, contact)).toBe(false)
    expect(detector.state).toBe('Armed')
    expect(detector.step(169, release)).toBe(true)
    expect(detector.step(200, release)).toBe(false)
    expect(detector.step(500, contact)).toBe(false)
    expect(detector.step(850, release)).toBe(false)
    expect(detector.step(885, contact)).toBe(false)
    expect(detector.step(920, contact)).toBe(false)
    expect(detector.step(955, release)).toBe(true)
  })

  it('rejects loss, hand changes, stale timing and a pinch opening', () => {
    for (const rejected of [null, { ...release, side: 'Left' }, pose(.09, .33)]) {
      const detector = new SnapDetector()
      detector.step(100, contact)
      detector.step(136, contact)
      expect(detector.step(150, rejected)).toBe(false)
      expect(detector.step(149, release)).toBe(false)
    }
    const detector = new SnapDetector()
    detector.step(100, contact)
    detector.step(136, contact)
    expect(detector.step(300, release)).toBe(false)
  })

  it('rejects slow separation and same-handed tracking jumps', () => {
    const detector = new SnapDetector()
    detector.step(100, contact)
    detector.step(136, contact)
    detector.step(190, pose(.055, .28))
    expect(detector.state).toBe('Release')
    detector.step(242, pose(.07, .26))
    expect(detector.step(275, pose(.079, .24))).toBe(false)
    const jumped = { ...release, points: release.points.map(point => ({ ...point, x: point.x + .24 })) }
    detector.step(320, contact)
    detector.step(355, contact)
    expect(detector.step(390, jumped)).toBe(false)
  })

  it('tolerates a brief uncertain handedness label and requires reopening to rearm', () => {
    const detector = new SnapDetector()
    detector.step(100, contact)
    detector.step(136, { ...contact, side: 'Left', score: .51 })
    expect(detector.step(169, release)).toBe(true)
    detector.step(500, contact)
    detector.step(840, contact)
    detector.step(875, contact)
    expect(detector.state).toBe('Idle')
    expect(detector.step(910, release)).toBe(false)
    detector.step(945, contact)
    detector.step(980, contact)
    expect(detector.step(1015, release)).toBe(true)
  })
})
