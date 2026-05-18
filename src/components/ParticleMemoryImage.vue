<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    image: string | File | Blob
    accent?: string
    active?: boolean
  }>(),
  {
    accent: '#8bb6ff',
    active: false,
  },
)

interface ParticleSample {
  x: number
  y: number
  size: number
  alpha: number
  energy: number
  phase: number
  r: number
  g: number
  b: number
  coreR: number
  coreG: number
  coreB: number
}

interface RgbColor {
  r: number
  g: number
  b: number
}

const shellRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)

const displaySource = ref('')

const imageStyle = computed(() => ({
  '--particle-image': displaySource.value ? `url(${displaySource.value})` : 'none',
  '--particle-accent': props.accent,
}))

let frameId = 0
let time = 0
let imageElement: HTMLImageElement | null = null
let resizeObserver: ResizeObserver | null = null
let loadToken = 0
let offscreenCanvas: HTMLCanvasElement | null = null
let particles: ParticleSample[] = []
let resolvedImageSource = ''
let objectUrl: string | null = null
let lastRenderTime = 0

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

const mix = (from: number, to: number, amount: number) => from + (to - from) * amount

const mixRgb = (left: RgbColor, right: RgbColor, amount: number): RgbColor => ({
  r: Math.round(clamp(mix(left.r, right.r, amount), 0, 255)),
  g: Math.round(clamp(mix(left.g, right.g, amount), 0, 255)),
  b: Math.round(clamp(mix(left.b, right.b, amount), 0, 255)),
})

const parseHexColor = (value: string): RgbColor => {
  const normalized = value.replace('#', '')
  const expanded =
    normalized.length === 3
      ? normalized
          .split('')
          .map((char) => `${char}${char}`)
          .join('')
      : normalized

  const parsed = Number.parseInt(expanded, 16)
  if (Number.isNaN(parsed)) {
    return { r: 139, g: 182, b: 255 }
  }

  return {
    r: (parsed >> 16) & 255,
    g: (parsed >> 8) & 255,
    b: parsed & 255,
  }
}

const releaseObjectUrl = () => {
  if (!objectUrl) return
  URL.revokeObjectURL(objectUrl)
  objectUrl = null
}

const resolveImageSource = () => {
  releaseObjectUrl()

  if (typeof props.image === 'string') {
    resolvedImageSource = props.image
    displaySource.value = resolvedImageSource
    return resolvedImageSource
  }

  objectUrl = URL.createObjectURL(props.image)
  resolvedImageSource = objectUrl
  displaySource.value = resolvedImageSource
  return resolvedImageSource
}

const drawCover = (
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  width: number,
  height: number,
) => {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight)
  const drawWidth = image.naturalWidth * scale
  const drawHeight = image.naturalHeight * scale
  const offsetX = (width - drawWidth) / 2
  const offsetY = (height - drawHeight) / 2
  context.clearRect(0, 0, width, height)
  context.drawImage(image, offsetX, offsetY, drawWidth, drawHeight)
}

const createFallbackParticles = (width: number, height: number) => {
  particles = []
  const count = props.active ? 220 : 120
  const accentRgb = parseHexColor(props.accent)
  const mistRgb = { r: 238, g: 244, b: 255 }
  for (let index = 0; index < count; index += 1) {
    const angle = Math.random() * Math.PI * 2
    const radius = Math.pow(Math.random(), 1.5)
    const x = width * 0.5 + Math.cos(angle) * width * 0.36 * radius
    const y = height * 0.48 + Math.sin(angle) * height * 0.24 * radius
    const baseRgb = mixRgb(accentRgb, mistRgb, 0.34 + Math.random() * 0.22)
    const coreRgb = mixRgb(baseRgb, mistRgb, 0.42)
    particles.push({
      x,
      y,
      size: 0.8 + Math.random() * 1.8,
      alpha: 0.24 + Math.random() * 0.38,
      energy: 0.4 + Math.random() * 0.8,
      phase: Math.random() * Math.PI * 2,
      r: baseRgb.r,
      g: baseRgb.g,
      b: baseRgb.b,
      coreR: coreRgb.r,
      coreG: coreRgb.g,
      coreB: coreRgb.b,
    })
  }
}

const sampleParticles = () => {
  const shell = shellRef.value
  const canvas = canvasRef.value
  if (!shell || !canvas || !imageElement) return

  const dpr = Math.min(window.devicePixelRatio || 1, 1.12)
  const width = Math.max(220, Math.round(shell.clientWidth * dpr))
  const height = Math.max(140, Math.round(shell.clientHeight * dpr))

  canvas.width = width
  canvas.height = height

  if (!offscreenCanvas) {
    offscreenCanvas = document.createElement('canvas')
  }
  offscreenCanvas.width = width
  offscreenCanvas.height = height

  const offscreenContext = offscreenCanvas.getContext('2d', { willReadFrequently: true })
  if (!offscreenContext) {
    createFallbackParticles(width, height)
    return
  }

  drawCover(offscreenContext, imageElement, width, height)

  try {
    const imageData = offscreenContext.getImageData(0, 0, width, height)
    const data = imageData.data
    const step = props.active ? 7 : 9
    const mistRgb = { r: 238, g: 244, b: 255 }
    const coolLiftRgb = { r: 184, g: 206, b: 255 }
    const warmLiftRgb = { r: 244, g: 190, b: 130 }
    particles = []

    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const index = (y * width + x) * 4
        const alpha = data[index + 3] / 255
        if (alpha < 0.08) continue

        const r = data[index]
        const g = data[index + 1]
        const b = data[index + 2]
        const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
        const maxChannel = Math.max(r, g, b)
        const minChannel = Math.min(r, g, b)
        const saturation = maxChannel - minChannel
        const darkness = 1 - luminance / 255

        const rightIndex = x + step < width ? index + step * 4 : index
        const lowerIndex = y + step < height ? index + width * step * 4 : index
        const rightLuma =
          0.2126 * data[rightIndex] +
          0.7152 * data[rightIndex + 1] +
          0.0722 * data[rightIndex + 2]
        const lowerLuma =
          0.2126 * data[lowerIndex] +
          0.7152 * data[lowerIndex + 1] +
          0.0722 * data[lowerIndex + 2]
        const edge = Math.abs(luminance - rightLuma) + Math.abs(luminance - lowerLuma)
        const warmth = Math.max(0, r - (g + b) * 0.5) / 255
        const score =
          edge * 1.72 +
          darkness * 128 +
          saturation * 0.34 +
          warmth * 38

        const flatBrightBackground =
          luminance > 178 && edge < 26 && saturation < 42 && darkness < 0.3
        if (flatBrightBackground) continue

        const weakStructure = score < 78 && Math.random() > score / 220
        if (weakStructure) continue

        const colorLift = 24 + edge * 0.08 + warmth * 12
        const sourceRgb = {
          r: Math.round(clamp(r * 0.86 + colorLift * 0.42, 0, 255)),
          g: Math.round(clamp(g * 0.86 + colorLift * 0.36, 0, 255)),
          b: Math.round(clamp(b * 0.9 + colorLift * 0.44, 0, 255)),
        }

        const toneTarget = warmth > 0.3 ? warmLiftRgb : coolLiftRgb
        const tintAmount = warmth > 0.3 ? 0.08 : 0.12
        const tintedRgb = mixRgb(sourceRgb, toneTarget, tintAmount)
        const coreRgb = mixRgb(
          tintedRgb,
          warmth > 0.34 ? warmLiftRgb : mistRgb,
          warmth > 0.34 ? 0.18 : 0.3,
        )

        particles.push({
          x,
          y,
          size: 0.65 + darkness * 1.2 + edge / 180,
          alpha: clamp(0.16 + score / 360, 0.16, 0.78),
          energy: clamp(edge / 64 + darkness * 0.7, 0.24, 1.85),
          phase: Math.random() * Math.PI * 2,
          r: tintedRgb.r,
          g: tintedRgb.g,
          b: tintedRgb.b,
          coreR: coreRgb.r,
          coreG: coreRgb.g,
          coreB: coreRgb.b,
        })
      }
    }

    if (particles.length > 320) {
      particles = particles
        .sort(
          (left, right) =>
            right.energy * 1.4 + right.alpha * 0.6 - (left.energy * 1.4 + left.alpha * 0.6),
        )
        .slice(0, 320)
    }

    if (!particles.length) {
      createFallbackParticles(width, height)
    }
  } catch {
    createFallbackParticles(width, height)
  }
}

const renderParticles = (timestamp = 0) => {
  frameId = requestAnimationFrame(renderParticles)

  if (timestamp - lastRenderTime < 33) {
    return
  }
  lastRenderTime = timestamp

  const canvas = canvasRef.value
  if (!canvas) return

  const context = canvas.getContext('2d')
  if (!context) return

  time += 0.016
  const width = canvas.width
  const height = canvas.height
  const focus = props.active ? 1 : 0.22

  context.clearRect(0, 0, width, height)

  if (offscreenCanvas) {
    context.save()
    context.globalAlpha = props.active ? 0.08 : 0.03
    context.filter = props.active ? 'blur(5px) brightness(1.08)' : 'blur(2px) brightness(1.02)'
    context.drawImage(offscreenCanvas, 0, 0, width, height)
    context.restore()
  }

  context.globalCompositeOperation = 'screen'

  for (const particle of particles) {
    const amplitude = (1.6 + particle.energy * 2.6) * (0.4 + focus)
    const offsetX = Math.sin(time * (0.7 + particle.energy * 0.24) + particle.phase) * amplitude
    const offsetY =
      Math.cos(time * (0.54 + particle.energy * 0.18) + particle.phase * 1.3) *
      amplitude *
      0.82
    const x = particle.x + offsetX
    const y = particle.y + offsetY
    const haloSize = particle.size * (0.92 + focus * 0.92)
    const coreSize = particle.size * (0.34 + focus * 0.42)
    const alpha = particle.alpha * (0.12 + focus * 0.52)

    context.fillStyle = `rgba(${particle.r}, ${particle.g}, ${particle.b}, ${alpha * 0.34})`
    context.beginPath()
    context.arc(x, y, haloSize, 0, Math.PI * 2)
    context.fill()

    context.fillStyle = `rgba(${particle.coreR}, ${particle.coreG}, ${particle.coreB}, ${alpha})`
    context.beginPath()
    context.arc(x, y, coreSize, 0, Math.PI * 2)
    context.fill()
  }

  context.globalCompositeOperation = 'lighter'
  context.fillStyle = `rgba(132, 174, 255, ${props.active ? 0.02 : 0.01})`
  context.fillRect(0, 0, width, height)
  context.globalCompositeOperation = 'source-over'
}

const loadImage = () => {
  const currentToken = ++loadToken
  const image = new Image()
  image.crossOrigin = 'anonymous'
  image.referrerPolicy = 'no-referrer'
  image.decoding = 'async'
  image.onload = () => {
    if (currentToken !== loadToken) return
    imageElement = image
    sampleParticles()
  }
  image.onerror = () => {
    if (currentToken !== loadToken) return
    imageElement = null
    const canvas = canvasRef.value
    if (!canvas) return
    createFallbackParticles(canvas.width || 320, canvas.height || 180)
  }
  image.src = resolveImageSource()
}

onMounted(() => {
  renderParticles()
  loadImage()

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      sampleParticles()
    })
    if (shellRef.value) {
      resizeObserver.observe(shellRef.value)
    }
  } else {
    window.addEventListener('resize', sampleParticles)
  }
})

watch(
  () => props.image,
  () => {
    loadImage()
  },
)

watch(
  () => props.active,
  () => {
    sampleParticles()
  },
)

onBeforeUnmount(() => {
  cancelAnimationFrame(frameId)
  resizeObserver?.disconnect()
  window.removeEventListener('resize', sampleParticles)
  releaseObjectUrl()
})
</script>

<template>
  <div
    ref="shellRef"
    class="memory-particle-image-shell"
    :class="{ 'is-active': active }"
    :style="imageStyle"
  >
    <div class="memory-particle-image-base"></div>
    <canvas ref="canvasRef" class="memory-particle-image-canvas"></canvas>
    <div class="memory-particle-image-veil"></div>
    <div class="memory-particle-image-grain"></div>
  </div>
</template>
