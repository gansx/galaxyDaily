<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { gsap } from 'gsap'
import AppBackdrop from './components/AppBackdrop.vue'
import SessionScene from './components/SessionScene.vue'
import GardenScene from './components/GardenScene.vue'
import type { ViewMode } from './types'

const resolveInitialView = (): ViewMode => {
  const params = new URLSearchParams(window.location.search)
  const value = params.get('view')
  return value === 'garden' ? 'garden' : 'session'
}

const view = ref<ViewMode>(resolveInitialView())
const shellRef = ref<HTMLElement | null>(null)

const syncBodyScrollState = (nextView: ViewMode) => {
  document.body.classList.toggle('is-garden-view', nextView === 'garden')
}

const goToSession = () => {
  view.value = 'session'
}

const goToGarden = () => {
  view.value = 'garden'
}

onMounted(() => {
  syncBodyScrollState(view.value)

  if (!shellRef.value) return

  gsap.fromTo(
    shellRef.value.querySelectorAll('.scene'),
    { opacity: 0, y: 24 },
    {
      opacity: 1,
      y: 0,
      duration: 1.2,
      stagger: 0.12,
      ease: 'power3.out',
      clearProps: 'transform',
    },
  )
})

onBeforeUnmount(() => {
  document.body.classList.remove('is-garden-view')
})

watch(view, (nextView) => {
  syncBodyScrollState(nextView)

  const url = new URL(window.location.href)
  url.searchParams.set('view', nextView)
  window.history.replaceState({}, '', url)
})
</script>

<template>
  <div
    ref="shellRef"
    class="app-shell"
    :class="{ 'app-shell-scrollable': view === 'garden' }"
  >
    <AppBackdrop />

    <div class="app-topbar">
      <button class="brand-pill" type="button">
        <span class="brand-dot"></span>
        回声日记
      </button>
      <nav class="top-nav">
        <button
          class="top-nav-item"
          :class="{ 'is-active': view === 'session' }"
          type="button"
          @click="view = 'session'"
        >
          对话
        </button>
        <button
          class="top-nav-item"
          :class="{ 'is-active': view === 'garden' }"
          type="button"
          @click="view = 'garden'"
        >
          花园
        </button>
      </nav>
      <div class="top-meta">
        <span>语音日记原型</span>
        <span class="top-meta-separator"></span>
        <span>2026年4月</span>
      </div>
    </div>

    <main class="app-main" :class="{ 'app-main-scrollable': view === 'garden' }">
      <Transition name="scene-fade" mode="out-in">
        <SessionScene v-if="view === 'session'" key="session" @open-garden="goToGarden" />
        <GardenScene v-else key="garden" @resume-session="goToSession" />
      </Transition>
    </main>
  </div>
</template>
