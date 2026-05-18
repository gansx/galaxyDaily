<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    image: string
    accent: string
    variant?: 'card' | 'focus' | 'aura'
  }>(),
  {
    variant: 'card',
  },
)

const canvasRef = ref<HTMLCanvasElement | null>(null)

let frameId = 0
let resizeObserver: ResizeObserver | null = null
let loadedImage: HTMLImageElement | null = null

interface Particle {
  x: number
  y: number
  size: number
  alpha: number
  drift: number
  phase: number
  scatterX: number
  scatterY: number
  glow: number
  color: [number, number, number]
}

let particles: Particle[] = []

const hexToRgb = (hex: string): [number, number, number] => {
  const normalized = hex.replace('#', '')
  const value =
    normalized.length === 3
      ? normalized
          .split('')
          .map((char) => `${char}${char}`)
          .join('')
      : normalized

  const int = Number.parseInt(value, 16)
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255]
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`图片加载失败：${src}`))
    image.src = src
  })

const buildParticles = () => {
  const canvas = canvasRef.value
  const image = loadedImage
  if (!canvas || !image) return

  const width = Math.max(1, Math.floor(canvas.clientWidth))
  const height = Math.max(1, Math.floor(canvas.clientHeight))
  if (!width || !height) return

  const isFocus = props.variant === 'focus'
  const isAura = props.variant === 'aura'
  const sampleWidth = isFocus ? 140 : isAura ? 112 : 88
  const sampleHeight = isFocus ? 140 : isAura ? 112 : 88
  const offscreen = document.createElement('canvas')
  offscreen.width = sampleWidth
  offscreen.height = sampleHeight
  const context = offscreen.getContext('2d', { willReadFrequently: true })
  if (!context) return

  context.clearRect(0, 0, sampleWidth, sampleHeight)

  const imageRatio = image.width / image.height
  const targetRatio = sampleWidth / sampleHeight

  let drawWidth = sampleWidth
  let drawHeight = sampleHeight
  let offsetX = 0
  let offsetY = 0

  if (imageRatio > targetRatio) {
    drawHeight = sampleHeight
    drawWidth = drawHeight * imageRatio
    offsetX = (sampleWidth - drawWidth) / 2
  } else {
    drawWidth = sampleWidth
    drawHeight = drawWidth / imageRatio
    offsetY = (sampleHeight - drawHeight) / 2
  }

  context.drawImage(image, offsetX, offsetY, drawWidth, drawHeight)
  const imageData = context.getImageData(0, 0, sampleWidth, sampleHeight)
  const data = imageData.data
  const accent = hexToRgb(props.accent)
  const nextParticles: Particle[] = []
  const step = isFocus ? 2 : isAura ? 3 : 3

  for (let y = 1; y < sampleHeight - 1; y += step) {
    for (let x = 1; x < sampleWidth - 1; x += step) {
      const idx = (y * sampleWidth + x) * 4
      const alpha = data[idx + 3]
      if (alpha < 16) continue

      const r = data[idx]
      const g = data[idx + 1]
      const b = data[idx + 2]
      const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b

      const rightIdx = (y * sampleWidth + (x + 1)) * 4
      const downIdx = ((y + 1) * sampleWidth + x) * 4
      const rightLum =
        0.2126 * data[rightIdx] +
        0.7152 * data[rightIdx + 1] +
        0.0722 * data[rightIdx + 2]
      const downLum =
        0.2126 * data[downIdx] +
        0.7152 * data[downIdx + 1] +
        0.0722 * data[downIdx + 2]

      const edge = Math.abs(luminance - rightLum) + Math.abs(luminance - downLum)
      const edgeNorm = Math.min(1, edge / 140)
      const lightNorm = luminance / 255
      const probability = isAura
        ? 0.05 + edgeNorm * 0.7 + lightNorm * 0.24
        : 0.12 + edgeNorm * 0.62 + lightNorm * 0.34

      if (Math.random() > probability) continue

      const px = (x / sampleWidth) * width
      const py = (y / sampleHeight) * height
      const blend = 0.34 + edgeNorm * 0.48 + lightNorm * 0.18
      const gray = luminance * 0.76
      const color: [number, number, number] = [
        Math.min(255, gray * 0.68 + accent[0] * blend),
        Math.min(255, gray * 0.68 + accent[1] * blend),
        Math.min(255, gray * 0.72 + accent[2] * blend),
      ]
      const dirX = x / sampleWidth - 0.5
      const dirY = y / sampleHeight - 0.5
      const magnitude = Math.max(0.0001, Math.hypot(dirX, dirY))
      const normalizedX = dirX / magnitude
      const normalizedY = dirY / magnitude
      const scatterDistance = isAura
        ? (18 + edgeNorm * 36 + lightNorm * 12) * (0.48 + Math.random() * 0.82)
        : (edgeNorm * 10 + lightNorm * 4) * (0.1 + Math.random() * 0.4)

      nextParticles.push({
        x: px,
        y: py,
        size:
          (isFocus ? 1.45 : isAura ? 1.05 : 0.9) +
          edgeNorm * (isAura ? 1.2 : 1.6) +
          Math.random() * 0.9,
        alpha:
          (isAura ? 0.08 : 0.14) +
          probability * (isAura ? 0.28 : 0.42),
        drift: (isFocus ? 1.2 : isAura ? 1.5 : 0.7) + Math.random() * 1.2,
        phase: Math.random() * Math.PI * 2,
        scatterX:
          normalizedX * scatterDistance +
          (Math.random() - 0.5) * (isAura ? 10 : 3),
        scatterY:
          normalizedY * scatterDistance +
          (Math.random() - 0.5) * (isAura ? 10 : 3),
        glow: isAura ? 0.28 + edgeNorm * 0.4 : 0.08 + edgeNorm * 0.18,
        color,
      })

      if (
        isAura &&
        (edgeNorm > 0.34 || lightNorm > 0.68) &&
        Math.random() < 0.3
      ) {
        nextParticles.push({
          x: px,
          y: py,
          size: 0.8 + Math.random() * 1.3,
          alpha: 0.06 + edgeNorm * 0.12,
          drift: 1.4 + Math.random() * 1.4,
          phase: Math.random() * Math.PI * 2,
          scatterX:
            normalizedX * scatterDistance * (1.24 + Math.random() * 0.46),
          scatterY:
            normalizedY * scatterDistance * (1.24 + Math.random() * 0.46),
          glow: 0.14 + edgeNorm * 0.18,
          color,
        })
      }
    }
  }

  particles = nextParticles
}

const draw = (timestamp: number) => {
  const canvas = canvasRef.value
  if (!canvas) return

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const width = Math.max(1, Math.floor(canvas.clientWidth))
  const height = Math.max(1, Math.floor(canvas.clientHeight))
  const targetWidth = Math.floor(width * dpr)
  const targetHeight = Math.floor(height * dpr)

  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth
    canvas.height = targetHeight
    buildParticles()
  }

  const context = canvas.getContext('2d')
  if (!context) return

  context.setTransform(dpr, 0, 0, dpr, 0, 0)
  context.clearRect(0, 0, width, height)
  context.globalCompositeOperation = 'screen'

  const t = timestamp * 0.001
  const isAura = props.variant === 'aura'

  for (const particle of particles) {
    const dx = Math.sin(t * 1.6 + particle.phase) * particle.drift
    const dy = Math.cos(t * 1.2 + particle.phase) * particle.drift * 0.8
    const pulse = 0.85 + Math.sin(t * 2.2 + particle.phase) * 0.18
    const alpha = Math.max(0, Math.min(1, particle.alpha * pulse))
    const scatterPulse = isAura
      ? 0.42 + Math.sin(t * 0.78 + particle.phase) * 0.2
      : 0.12 + Math.sin(t * 0.9 + particle.phase) * 0.08
    const x = particle.x + dx + particle.scatterX * scatterPulse
    const y = particle.y + dy + particle.scatterY * scatterPulse

    if (particle.glow > 0.12) {
      context.beginPath()
      context.fillStyle = `rgba(${particle.color[0]}, ${particle.color[1]}, ${particle.color[2]}, ${alpha * particle.glow * 0.22})`
      context.arc(x, y, particle.size * (1.8 + particle.glow), 0, Math.PI * 2)
      context.fill()
    }

    context.beginPath()
    context.fillStyle = `rgba(${particle.color[0]}, ${particle.color[1]}, ${particle.color[2]}, ${alpha})`
    context.arc(x, y, particle.size * pulse, 0, Math.PI * 2)
    context.fill()
  }

  context.globalCompositeOperation = 'source-over'
  frameId = requestAnimationFrame(draw)
}

const rebuild = async () => {
  const canvas = canvasRef.value
  if (!canvas || !props.image) return

  try {
    loadedImage = await loadImage(props.image)
    buildParticles()
  } catch {
    particles = []
  }
}

onMounted(() => {
  const canvas = canvasRef.value
  if (!canvas) return

  resizeObserver = new ResizeObserver(() => {
    buildParticles()
  })
  resizeObserver.observe(canvas)
  rebuild()
  frameId = requestAnimationFrame(draw)
})

watch(
  () => [props.image, props.variant] as const,
  () => {
    rebuild()
  },
)

onBeforeUnmount(() => {
  cancelAnimationFrame(frameId)
  resizeObserver?.disconnect()
})
</script>

<template>
  <canvas
    ref="canvasRef"
    class="memory-image-particles"
    :class="`is-${variant}`"
  ></canvas>
</template>
