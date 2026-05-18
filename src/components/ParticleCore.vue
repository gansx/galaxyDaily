<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import * as THREE from 'three'
import { gsap } from 'gsap'

type SessionMode = 'idle' | 'listening' | 'processing' | 'replying'

const props = withDefaults(
  defineProps<{
    mode?: SessionMode
    audioLevel?: number
    audioBands?: [number, number, number]
  }>(),
  {
    mode: 'idle',
    audioLevel: 0,
    audioBands: () => [0, 0, 0] as [number, number, number],
  },
)

const canvasRef = ref<HTMLCanvasElement | null>(null)
const webglUnavailable = ref(false)

let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let fieldGroup: THREE.Group | null = null
let innerGlow: THREE.Sprite | null = null
let outerGlow: THREE.Sprite | null = null
let ambientVeil: THREE.Points | null = null
let farDust: THREE.Points | null = null
let frameId = 0
let time = 0
let pointerX = 0
let pointerY = 0
let spriteTexture: THREE.CanvasTexture | null = null
let handleResize: (() => void) | null = null
let handlePointerMove: ((event: PointerEvent) => void) | null = null

const materials: THREE.Material[] = []
const geometries: THREE.BufferGeometry[] = []

interface ParticleLayer {
  mesh: THREE.Points
  base: Float32Array
  phase: number
  motion: number
  amplitude: number
  depth: number
  baseOpacity: number
  baseSize: number
  bandIndex: 0 | 1 | 2
}

const fieldLayers: ParticleLayer[] = []

const registerGeometry = (geometry: THREE.BufferGeometry) => {
  geometries.push(geometry)
  return geometry
}

const registerMaterial = <T extends THREE.Material>(material: T) => {
  materials.push(material)
  return material
}

const canCreateWebGLContext = () => {
  try {
    const probe = document.createElement('canvas')
    return Boolean(
      probe.getContext('webgl2') ??
        probe.getContext('webgl') ??
        probe.getContext('experimental-webgl'),
    )
  } catch {
    return false
  }
}

const randomNormal = () => {
  let u = 0
  let v = 0

  while (u === 0) u = Math.random()
  while (v === 0) v = Math.random()

  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

const createSpriteTexture = () => {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) return null

  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.14, 'rgba(244,248,255,0.98)')
  gradient.addColorStop(0.42, 'rgba(178,205,255,0.46)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')

  context.fillStyle = gradient
  context.fillRect(0, 0, size, size)

  const texture = new THREE.CanvasTexture(canvas)
  texture.needsUpdate = true
  return texture
}

const buildClusterGeometry = (
  count: number,
  radiusX: number,
  radiusY: number,
  radiusZ: number,
  spread = 0.18,
) => {
  const positions = new Float32Array(count * 3)

  for (let index = 0; index < count; index += 1) {
    const i3 = index * 3
    const theta = Math.random() * Math.PI * 2
    const phi = Math.acos(1 - 2 * Math.random())
    const radius = Math.pow(Math.random(), 1.8)

    positions[i3] =
      Math.sin(phi) * Math.cos(theta) * radiusX * radius + randomNormal() * spread
    positions[i3 + 1] =
      Math.cos(phi) * radiusY * radius + randomNormal() * spread * 0.84
    positions[i3 + 2] =
      Math.sin(phi) * Math.sin(theta) * radiusZ * radius + randomNormal() * spread
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  return {
    geometry,
    base: positions.slice(),
  }
}

const buildShellGeometry = (
  count: number,
  radiusX: number,
  radiusY: number,
  radiusZ: number,
  thickness = 0.26,
) => {
  const positions = new Float32Array(count * 3)

  for (let index = 0; index < count; index += 1) {
    const i3 = index * 3
    const theta = Math.random() * Math.PI * 2
    const phi = Math.acos(1 - 2 * Math.random())
    const shell = 0.78 + Math.random() * thickness

    positions[i3] =
      Math.sin(phi) * Math.cos(theta) * radiusX * shell + randomNormal() * 0.08
    positions[i3 + 1] =
      Math.cos(phi) * radiusY * shell + randomNormal() * 0.06
    positions[i3 + 2] =
      Math.sin(phi) * Math.sin(theta) * radiusZ * shell + randomNormal() * 0.08
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  return {
    geometry,
    base: positions.slice(),
  }
}

const buildDustGeometry = (count: number, innerRadius: number, outerRadius: number) => {
  const positions = new Float32Array(count * 3)

  for (let index = 0; index < count; index += 1) {
    const i3 = index * 3
    const radius = innerRadius + Math.random() * (outerRadius - innerRadius)
    const theta = Math.random() * Math.PI * 2
    const phi = Math.acos(1 - 2 * Math.random())

    positions[i3] = radius * Math.sin(phi) * Math.cos(theta)
    positions[i3 + 1] = radius * Math.cos(phi) * 0.72
    positions[i3 + 2] = radius * Math.sin(phi) * Math.sin(theta)
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  return geometry
}

const animateLayer = (
  layer: ParticleLayer,
  energy: number,
  contract: number,
  replyWave: number,
  bandValue: number,
) => {
  const positions = layer.mesh.geometry.getAttribute('position') as THREE.BufferAttribute
  const array = positions.array as Float32Array

  for (let index = 0; index < positions.count; index += 1) {
    const i3 = index * 3
    const bx = layer.base[i3]
    const by = layer.base[i3 + 1]
    const bz = layer.base[i3 + 2]
    const radial = Math.sqrt(bx * bx + by * by + bz * bz)
    const bandBoost = bandValue * (0.12 + layer.bandIndex * 0.04)
    const normalScale =
      1 +
      energy * 0.06 +
      bandBoost -
      contract * (0.08 + radial * 0.015) +
      replyWave * (0.12 + radial * 0.02)
    const drift =
      Math.sin(time * layer.motion + bx * 1.1 + layer.phase) *
        layer.amplitude *
        (0.8 + energy + bandValue * 0.8) +
      Math.cos(time * (layer.motion * 0.76) + by * 1.5 - layer.phase) *
        layer.amplitude *
        0.58
    const curl =
      Math.sin(time * 0.5 + bz * 1.8 + layer.phase) *
      layer.amplitude *
      (0.72 + energy * 0.4 + bandValue * 0.5)

    array[i3] = bx * normalScale + drift + pointerX * layer.depth
    array[i3 + 1] = by * normalScale + curl - pointerY * layer.depth * 0.72
    array[i3 + 2] = bz * normalScale + drift * 0.26 + replyWave * radial * 0.08
  }

  positions.needsUpdate = true
}

onMounted(() => {
  const canvas = canvasRef.value
  if (!canvas) return

  if (!canCreateWebGLContext()) {
    webglUnavailable.value = true
    return
  }

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.7))
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    renderer.setClearColor(0x000000, 0)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 0.94
  } catch (error) {
    webglUnavailable.value = true
    renderer = null
    console.warn('Session WebGL disabled, falling back to static background.', error)
    return
  }

  scene = new THREE.Scene()
  scene.fog = new THREE.FogExp2('#020303', 0.026)

  camera = new THREE.PerspectiveCamera(34, canvas.clientWidth / canvas.clientHeight, 0.1, 100)
  camera.position.set(0, 0.12, 9.2)

  spriteTexture = createSpriteTexture()
  if (!spriteTexture) return

  fieldGroup = new THREE.Group()
  fieldGroup.position.set(0, 0.08, 0)

  const layerConfigs: Array<{
    build: { geometry: THREE.BufferGeometry; base: Float32Array }
    color: string
    size: number
    opacity: number
    phase: number
    motion: number
    amplitude: number
    depth: number
    bandIndex: 0 | 1 | 2
  }> = [
    {
      build: buildClusterGeometry(2600, 1.24, 1.52, 1.24, 0.08),
      color: '#f3f7ff',
      size: 0.11,
      opacity: 0.22,
      phase: 0.2,
      motion: 0.84,
      amplitude: 0.014,
      depth: 0.08,
      bandIndex: 1,
    },
    {
      build: buildShellGeometry(3400, 2.18, 2.72, 2.18, 0.34),
      color: '#9eb6ff',
      size: 0.094,
      opacity: 0.18,
      phase: 1.4,
      motion: 0.58,
      amplitude: 0.022,
      depth: 0.16,
      bandIndex: 2,
    },
    {
      build: buildShellGeometry(2400, 2.88, 3.48, 2.88, 0.44),
      color: '#5f7bc9',
      size: 0.078,
      opacity: 0.1,
      phase: 2.8,
      motion: 0.44,
      amplitude: 0.028,
      depth: 0.22,
      bandIndex: 0,
    },
  ]

  for (const config of layerConfigs) {
    const mesh = new THREE.Points(
      registerGeometry(config.build.geometry),
      registerMaterial(
        new THREE.PointsMaterial({
          color: config.color,
          size: config.size,
          map: spriteTexture,
          transparent: true,
          opacity: config.opacity,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          sizeAttenuation: true,
        }),
      ),
    )

    fieldGroup.add(mesh)
    fieldLayers.push({
      mesh,
      base: config.build.base,
      phase: config.phase,
      motion: config.motion,
      amplitude: config.amplitude,
      depth: config.depth,
      baseOpacity: config.opacity,
      baseSize: config.size,
      bandIndex: config.bandIndex,
    })
  }

  innerGlow = new THREE.Sprite(
    registerMaterial(
      new THREE.SpriteMaterial({
        map: spriteTexture,
        color: '#dce9ff',
        opacity: 0.2,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    ),
  )
  innerGlow.scale.set(8.8, 9.2, 1)
  fieldGroup.add(innerGlow)

  outerGlow = new THREE.Sprite(
    registerMaterial(
      new THREE.SpriteMaterial({
        map: spriteTexture,
        color: '#6080d8',
        opacity: 0.14,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    ),
  )
  outerGlow.scale.set(14.8, 15.4, 1)
  fieldGroup.add(outerGlow)

  ambientVeil = new THREE.Points(
    registerGeometry(buildDustGeometry(2200, 4.8, 9.8)),
    registerMaterial(
      new THREE.PointsMaterial({
        color: '#4f67ad',
        size: 0.036,
        map: spriteTexture,
        transparent: true,
        opacity: 0.06,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      }),
    ),
  )
  scene.add(ambientVeil)

  farDust = new THREE.Points(
    registerGeometry(buildDustGeometry(3000, 8.6, 20)),
    registerMaterial(
      new THREE.PointsMaterial({
        color: '#9aa7d0',
        size: 0.04,
        map: spriteTexture,
        transparent: true,
        opacity: 0.07,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      }),
    ),
  )
  farDust.scale.set(1.6, 1.14, 1.34)
  scene.add(farDust)
  scene.add(fieldGroup)

  gsap.to(camera.position, {
    z: 7.9,
    duration: 3.4,
    ease: 'power3.out',
  })

  handleResize = () => {
    if (!canvas || !renderer || !camera) return
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }

  handlePointerMove = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect()
    pointerX = (event.clientX - rect.left) / rect.width - 0.5
    pointerY = (event.clientY - rect.top) / rect.height - 0.5
  }

  const render = () => {
    frameId = requestAnimationFrame(render)
    time += 0.0048

    if (!renderer || !scene || !camera || !fieldGroup) return

    const level = THREE.MathUtils.clamp(props.audioLevel, 0, 1)
    const [low, mid, high] = props.audioBands
    const energy =
      props.mode === 'listening'
        ? 0.52 + level * 1.62
        : props.mode === 'processing'
          ? 0.64
          : props.mode === 'replying'
            ? 0.54
            : 0.2
    const contract = props.mode === 'processing' ? 0.88 : props.mode === 'listening' ? -0.18 : 0
    const replyWave =
      props.mode === 'replying' ? 0.4 + Math.sin(time * 2.4) * 0.18 : props.mode === 'listening' ? level * 0.12 : 0

    fieldGroup.position.x += (pointerX * 0.18 - fieldGroup.position.x) * 0.03
    fieldGroup.position.y += (0.08 - pointerY * 0.14 - fieldGroup.position.y) * 0.028
    fieldGroup.rotation.y += 0.00024 + energy * 0.00018
    fieldGroup.rotation.z = Math.sin(time * 0.24) * 0.024 + pointerX * 0.04
    fieldGroup.scale.setScalar(
      1.28 +
        Math.sin(time * 0.74) * 0.012 +
        (props.mode === 'listening' ? level * 0.2 + low * 0.08 : 0) -
        (props.mode === 'processing' ? 0.08 : 0) +
        (props.mode === 'replying' ? 0.06 : 0),
    )

    fieldLayers.forEach((layer, index) => {
      const bandValue = layer.bandIndex === 0 ? low : layer.bandIndex === 1 ? mid : high
      animateLayer(layer, energy, contract, replyWave, bandValue)
      layer.mesh.rotation.y += 0.0001 + index * 0.00005 + energy * 0.00012
      const material = layer.mesh.material as THREE.PointsMaterial
      material.opacity =
        layer.baseOpacity +
        energy * (0.06 + index * 0.04) +
        bandValue * 0.1 +
        (props.mode === 'processing' ? 0.06 : 0) +
        (props.mode === 'replying' ? 0.03 : 0)
      material.size =
        layer.baseSize +
        (props.mode === 'listening' ? level * (0.03 + index * 0.015) + bandValue * (0.04 + index * 0.02) : 0) +
        (props.mode === 'replying' ? 0.016 : 0)
    })

    if (innerGlow) {
      innerGlow.scale.set(
        4.5 + Math.sin(time * 1.12) * 0.2 + energy * 0.8,
        4.7 + Math.cos(time * 0.94) * 0.16 + energy * 0.7,
        1,
      )
      ;(innerGlow.material as THREE.SpriteMaterial).opacity =
        0.18 + energy * 0.12 + mid * 0.12 + high * 0.08 + (props.mode === 'processing' ? 0.06 : 0)
    }

    if (outerGlow) {
      outerGlow.scale.set(
        8.2 + Math.cos(time * 0.52) * 0.26 + energy * 1.2 + replyWave * 0.8,
        8.4 + Math.sin(time * 0.48) * 0.24 + energy * 1.0 + replyWave * 0.6,
        1,
      )
      ;(outerGlow.material as THREE.SpriteMaterial).opacity =
        0.14 + energy * 0.06 + low * 0.1 + (props.mode === 'replying' ? 0.06 : 0)
    }

    if (ambientVeil) {
      ambientVeil.rotation.y += 0.00008
      ambientVeil.rotation.x = Math.sin(time * 0.18) * 0.04 + pointerY * 0.04
      ;(ambientVeil.material as THREE.PointsMaterial).opacity =
        0.04 + (props.mode === 'replying' ? 0.03 : 0) + (props.mode === 'listening' ? level * 0.02 : 0)
    }

    if (farDust) {
      farDust.rotation.y -= 0.00008
      farDust.rotation.x = Math.cos(time * 0.14) * 0.03
    }

    camera.position.x += (pointerX * 0.46 - camera.position.x) * 0.022
    camera.position.y += (-pointerY * 0.22 + Math.cos(time * 0.38) * 0.02 - camera.position.y) * 0.022
    camera.position.z +=
      (7.96 - (props.mode === 'processing' ? 0.22 : 0) - (props.mode === 'replying' ? 0.06 : 0) - level * 0.14 - camera.position.z) *
      0.03
    camera.lookAt(0, 0.04, 0)

    renderer.render(scene, camera)
  }

  window.addEventListener('resize', handleResize)
  window.addEventListener('pointermove', handlePointerMove)
  handleResize()
  render()
})

onBeforeUnmount(() => {
  cancelAnimationFrame(frameId)

  if (handleResize) {
    window.removeEventListener('resize', handleResize)
  }

  if (handlePointerMove) {
    window.removeEventListener('pointermove', handlePointerMove)
  }

  spriteTexture?.dispose()
  materials.forEach((material) => material.dispose())
  geometries.forEach((geometry) => geometry.dispose())
  renderer?.dispose()
  fieldLayers.length = 0
})
</script>

<template>
  <div class="particle-core">
    <canvas ref="canvasRef" class="particle-core-canvas"></canvas>
    <p v-if="webglUnavailable" class="particle-core-fallback">当前设备未启用粒子渲染，已切换静态背景。</p>
    <div class="particle-core-haze particle-core-haze-left"></div>
    <div class="particle-core-haze particle-core-haze-right"></div>
    <div class="particle-core-vignette"></div>
  </div>
</template>
