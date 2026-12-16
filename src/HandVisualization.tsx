import { useEffect, useState } from 'react'
import type { Engine } from './Engine'

export type HandPreview = ReturnType<Engine['handPreview']>
export const handPreviewInterval = 80

const bones = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
] as const

export function HandVisualizationToggle({ enabled, disabled, change }: {
  enabled: boolean; disabled?: boolean; change: (enabled: boolean) => void
}) {
  return <label className="check"><input type="checkbox" checked={enabled} disabled={disabled}
    onChange={event => change(event.target.checked)} />Show hand detection</label>
}

export function HandVisualization({ preview, overlay = false }: { preview: HandPreview; overlay?: boolean }) {
  const width = 960
  const height = 540
  const ratio = preview ? (width / height) / preview.sourceAspect : 1
  const fitX = preview?.cover ? Math.min(1, ratio) : Math.max(1, ratio)
  const fitY = preview?.cover ? Math.min(1, 1 / ratio) : Math.max(1, 1 / ratio)
  const points = preview?.points.map(({ x, y }) => ({
    x: ((preview.mirror ? .5 - x : x - .5) / fitX + .5) * width,
    y: ((y - .5) / fitY + .5) * height,
  }))
  const phase = !preview ? 'Searching' : preview.confirmed ? 'Snap accepted' : preview.recentRelease ? 'Release detected' : preview.phase

  return <div className={overlay ? 'hand-visualization hand-overlay' : 'hand-visualization'}
    aria-label="Hand detection preview" data-phase={phase}>
    {points && <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Tracked finger landmarks">
      <g className="hand-bones">
        {bones.map(([start, end]) => <line key={`${start}-${end}`} x1={points[start].x} y1={points[start].y}
          x2={points[end].x} y2={points[end].y} />)}
      </g>
      <line className="hand-contact-line" x1={points[4].x} y1={points[4].y} x2={points[12].x} y2={points[12].y} />
      {points.map(({ x, y }, index) => <circle key={index} cx={x} cy={y} r={index === 4 || index === 12 ? 10 : 5}
        className={index === 4 ? 'thumb-tip' : index === 12 ? 'middle-tip' : 'hand-joint'} />)}
    </svg>}
    <p className="hand-readout">
      <strong>{phase}</strong>
      {preview ? <> · Thumb–middle gap {preview.separation.toFixed(2)}
        <span>Contact ≤ {preview.contact.toFixed(2)} · Release ≥ {preview.release.toFixed(2)} (palm units)</span>
      </> : <span>Start the camera and hold your hand in view.</span>}
    </p>
  </div>
}

export function BrowserHandOverlay({ read }: { read: () => HandPreview }) {
  const [preview, setPreview] = useState<HandPreview>(null)
  useEffect(() => {
    const update = () => setPreview(read())
    update()
    const timer = setInterval(update, handPreviewInterval)
    return () => clearInterval(timer)
  }, [read])
  return <HandVisualization preview={preview} overlay />
}
