<script setup lang="ts">
import MemoryParticleLayer from './MemoryParticleLayer.vue'

withDefaults(
  defineProps<{
    image: string
    accent: string
    variant?: 'card' | 'focus'
    shape?: 'arch' | 'shard' | 'veil' | 'petal'
  }>(),
  {
    variant: 'card',
    shape: 'arch',
  },
)
</script>

<template>
  <div
    class="memory-image-shell"
    :class="[`is-${variant}`, `shape-${shape}`]"
    :style="{
      '--memory-image': `url(${image})`,
      '--memory-accent': accent,
    }"
  >
    <div class="memory-image-bloom"></div>
    <div class="memory-image-backdrop"></div>
    <div class="memory-image-aura">
      <MemoryParticleLayer
        :image="image"
        :accent="accent"
        variant="aura"
      />
    </div>
    <div class="memory-image-frame">
      <div class="memory-image-layer"></div>
      <MemoryParticleLayer
        :image="image"
        :accent="accent"
        :variant="variant"
      />
      <div class="memory-image-tint"></div>
      <div class="memory-image-grain"></div>
      <div class="memory-image-vignette"></div>
      <div class="memory-image-edge"></div>
    </div>
  </div>
</template>
