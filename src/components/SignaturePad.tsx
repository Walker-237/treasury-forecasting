import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'

interface SignaturePadProps {
  /** Called on every stroke change with whether the pad currently has any ink. */
  onDirtyChange?: (hasInk: boolean) => void
}

export interface SignaturePadHandle {
  /**
   * Data URL of the current drawing, or null if empty. May resolve
   * asynchronously — a hardware pad (see JoyusingSignaturePad) has to round
   * -trip to the device to fetch the final image.
   */
  toDataUrl: () => string | null | Promise<string | null>
  clear: () => void
}

/**
 * A small canvas-based signature pad: draw with mouse or touch, clear, and
 * read back a PNG data URL. No external dependency — plain pointer events.
 */
export const SignaturePad = forwardRef<SignaturePadHandle, SignaturePadProps>(function SignaturePad(
  { onDirtyChange },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const hasInkRef = useRef(false)
  const lastPointRef = useRef<{ x: number; y: number } | null>(null)
  const [isEmpty, setIsEmpty] = useState(true)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ratio = window.devicePixelRatio || 1
    const rect = canvas.getBoundingClientRect()
    canvas.width = rect.width * ratio
    canvas.height = rect.height * ratio
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#111827'
  }, [])

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const startStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drawingRef.current = true
    lastPointRef.current = getPoint(e)
  }

  const moveStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx || !lastPointRef.current) return
    const point = getPoint(e)
    ctx.beginPath()
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y)
    ctx.lineTo(point.x, point.y)
    ctx.stroke()
    lastPointRef.current = point
    if (!hasInkRef.current) {
      hasInkRef.current = true
      setIsEmpty(false)
      onDirtyChange?.(true)
    }
  }

  const endStroke = () => {
    drawingRef.current = false
    lastPointRef.current = null
  }

  const clear = () => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
    hasInkRef.current = false
    setIsEmpty(true)
    onDirtyChange?.(false)
  }

  useImperativeHandle(ref, () => ({
    toDataUrl: () => (hasInkRef.current && canvasRef.current ? canvasRef.current.toDataURL('image/png') : null),
    clear,
  }))

  return (
    <div className="relative">
      <canvas
        ref={canvasRef}
        onPointerDown={startStroke}
        onPointerMove={moveStroke}
        onPointerUp={endStroke}
        onPointerLeave={endStroke}
        className="h-40 w-full touch-none rounded border border-neutral-300 bg-white"
        style={{ cursor: 'crosshair' }}
      />
      {isEmpty && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-neutral-300">
          Signez ici avec la souris ou le doigt
        </span>
      )}
    </div>
  )
})
