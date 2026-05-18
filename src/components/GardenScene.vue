<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { useDiaryStore } from '../stores/diaryStore'
import { fileToAttachment } from '../utils/image'
import type { ImageAttachment } from '../types'
import ParticleMemoryImage from './ParticleMemoryImage.vue'

const emit = defineEmits<{
  resumeSession: []
}>()

const {
  consumeGardenFocusEntry,
  deleteEntry,
  diaryEntries,
  gardenFocusEntryId,
  gardenCards,
  returnToTodaySession,
  resumeEntryInSession,
  updateEntryDetails,
  updateEntryImage,
  updateEntryTranscript,
} = useDiaryStore()

const REQUEST_TIMEOUT_MS = 25000

const activeId = ref(gardenCards.value[1]?.id ?? gardenCards.value[0]?.id ?? '')
const selectedDateKey = ref<'all' | string>('all')
const selectedKeyword = ref<'all' | string>('all')
const searchQuery = ref('')
const detailOpen = ref(false)
const calendarMonthKey = ref('')
const cosmosRef = ref<HTMLElement | null>(null)
const webglHostRef = ref<HTMLElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const pendingCoverEntryId = ref('')
const coverUpdating = ref(false)
const coverStatus = ref('')
const coverError = ref('')
const detailActionStatus = ref('')
const detailActionError = ref('')
const detailEditing = ref(false)
const entryDraftTitle = ref('')
const entryDraftSummary = ref('')
const entryDraftKeywords = ref('')
const retranscribing = ref(false)
const retranscribeError = ref('')
const spotlightEntryId = ref('')
const webglUnavailable = ref(false)

const shapes = ['shape-arch', 'shape-shard', 'shape-veil', 'shape-petal'] as const

const cards = computed(() => gardenCards.value)

const toLocalDateKey = (date: Date) => {
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

const toDateKey = (timestamp?: string) => {
  if (!timestamp) return 'unknown'

  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return 'unknown'

  return toLocalDateKey(date)
}

const toMonthKey = (timestamp?: string) => {
  const dateKey = toDateKey(timestamp)
  return dateKey === 'unknown' ? '' : dateKey.slice(0, 7)
}

const formatDateLabel = (dateKey: string) => {
  if (dateKey === 'unknown') return '未知日期'

  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
  }).format(new Date(`${dateKey}T00:00:00`))
}

const formatMonthLabel = (monthKey: string) => {
  if (!monthKey) return ''

  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'long',
  }).format(new Date(`${monthKey}-01T00:00:00`))
}

const dateGroups = computed(() => {
  const buckets = new Map<
    string,
    {
      key: string
      label: string
      count: number
    }
  >()

  matchingCards.value.forEach((card) => {
    const key = toDateKey(card.timestamp)
    const current = buckets.get(key)
    if (current) {
      current.count += 1
      return
    }

    buckets.set(key, {
      key,
      label: formatDateLabel(key),
      count: 1,
    })
  })

  return [...buckets.values()].sort((left, right) => right.key.localeCompare(left.key))
})

const filteredCards = computed(() =>
  selectedDateKey.value === 'all'
    ? matchingCards.value
    : matchingCards.value.filter((card) => toDateKey(card.timestamp) === selectedDateKey.value),
)

const activeCard = computed(
  () => filteredCards.value.find((card) => card.id === activeId.value) ?? filteredCards.value[0] ?? null,
)

const activeEntry = computed(() =>
  diaryEntries.value.find((entry) => entry.id === activeCard.value?.id) ?? null,
)

const activeDateLabel = computed(() =>
  activeCard.value?.timestamp ? formatDateLabel(toDateKey(activeCard.value.timestamp)) : '未标记日期',
)

const normalizeKeywords = (value: string) =>
  Array.from(
    new Set(
      value
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ).slice(0, 5)

const normalizeSearchTerm = (value: string) => value.trim().toLocaleLowerCase()
const normalizedSearchQuery = computed(() => normalizeSearchTerm(searchQuery.value))

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const readJsonResponse = async (response: Response): Promise<any> => {
  try {
    return await response.json()
  } catch {
    return {}
  }
}

const readableError = (error: unknown, fallback: string) => {
  if (!(error instanceof Error)) return fallback

  if (error.name === 'AbortError' || error.message === '请求超时') {
    return '请求超时了，服务端暂时没有回应。请再试一次。'
  }

  if (error.message === 'Failed to fetch') {
    return '网络请求失败，请确认本地服务还在运行。'
  }

  return error.message || fallback
}

const postJson = async (url: string, payload: unknown) => {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => {
    controller.abort(new Error('请求超时'))
  }, REQUEST_TIMEOUT_MS)

  try {
    return await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
  } finally {
    window.clearTimeout(timeoutId)
  }
}

const buildSearchExcerpt = (value: string, maxLength: number) => {
  const text = value.trim()
  if (text.length <= maxLength) return text

  const query = normalizedSearchQuery.value
  if (!query) {
    return `${text.slice(0, maxLength)}...`
  }

  const matchIndex = text.toLocaleLowerCase().indexOf(query)
  if (matchIndex === -1) {
    return `${text.slice(0, maxLength)}...`
  }

  const contextRadius = Math.max(Math.floor((maxLength - query.length) / 2), 0)
  let start = Math.max(0, matchIndex - contextRadius)
  let end = Math.min(text.length, start + maxLength)

  if (end - start < maxLength) {
    start = Math.max(0, end - maxLength)
  }

  const excerpt = text.slice(start, end).trim()
  const prefix = start > 0 ? '...' : ''
  const suffix = end < text.length ? '...' : ''
  return `${prefix}${excerpt}${suffix}`
}

const renderHighlightedText = (value: string) => {
  const text = value ?? ''
  const query = normalizedSearchQuery.value

  if (!query) {
    return escapeHtml(text)
  }

  const lowerCasedText = text.toLocaleLowerCase()
  let cursor = 0
  let html = ''

  while (cursor < text.length) {
    const matchIndex = lowerCasedText.indexOf(query, cursor)

    if (matchIndex === -1) {
      html += escapeHtml(text.slice(cursor))
      break
    }

    html += escapeHtml(text.slice(cursor, matchIndex))
    html += `<mark class="garden-search-hit">${escapeHtml(text.slice(matchIndex, matchIndex + query.length))}</mark>`
    cursor = matchIndex + query.length
  }

  return html
}

const activeExcerpt = computed(() => buildSearchExcerpt(activeCard.value?.summary ?? '', 92))

const coverActionLabel = computed(() =>
  activeEntry.value?.media.image ? '更换封面' : '添加封面',
)

const searchMatchedCards = computed(() => {
  const query = normalizedSearchQuery.value
  if (!query) return cards.value

  return cards.value.filter((card) => {
    const haystack = [
      card.title,
      card.subtitle,
      card.summary,
      card.date,
      card.mood,
      formatDateLabel(toDateKey(card.timestamp)),
      toDateKey(card.timestamp),
      ...card.keywords,
    ]
      .join('\n')
      .toLocaleLowerCase()

    return haystack.includes(query)
  })
})

const keywordOptions = computed(() => {
  const counts = new Map<string, number>()

  searchMatchedCards.value.forEach((card) => {
    card.keywords.forEach((keyword) => {
      counts.set(keyword, (counts.get(keyword) ?? 0) + 1)
    })
  })

  return [...counts.entries()]
    .map(([keyword, count]) => ({ keyword, count }))
    .sort((left, right) =>
      right.count === left.count
        ? left.keyword.localeCompare(right.keyword, 'zh-CN')
        : right.count - left.count,
    )
})

const matchingCards = computed(() =>
  selectedKeyword.value === 'all'
    ? searchMatchedCards.value
    : searchMatchedCards.value.filter((card) => card.keywords.includes(selectedKeyword.value)),
)

const matchingCardIdSet = computed(() => new Set(matchingCards.value.map((card) => card.id)))
const filteredCardIdSet = computed(() => new Set(filteredCards.value.map((card) => card.id)))

const isCardInMatching = (cardId: string) => matchingCardIdSet.value.has(cardId)
const isCardSelectable = (cardId: string) => filteredCardIdSet.value.has(cardId)

const hasActiveFilters = computed(
  () =>
    searchQuery.value.trim().length > 0 ||
    selectedKeyword.value !== 'all' ||
    selectedDateKey.value !== 'all',
)

const filterSummary = computed(() => {
  const total = cards.value.length
  const matched = matchingCards.value.length
  const visible = filteredCards.value.length

  if (!hasActiveFilters.value) {
    return `${total} 篇记忆`
  }

  if (selectedDateKey.value !== 'all') {
    return `${visible} / ${matched} 篇落在当前日期`
  }

  return `${matched} / ${total} 篇匹配当前筛选`
})

const hasPendingDetailEdits = computed(() => {
  if (!activeEntry.value) return false

  const normalizedTitle = entryDraftTitle.value.trim()
  const normalizedSummary = entryDraftSummary.value.trim()
  const normalizedKeywords = normalizeKeywords(entryDraftKeywords.value)

  return (
    normalizedTitle !== activeEntry.value.title ||
    normalizedSummary !== activeEntry.value.content.summary ||
    normalizedKeywords.join('||') !== activeEntry.value.content.keywords.join('||')
  )
})

const transcriptSourceLabel = computed(() => {
  const source = activeEntry.value?.content.transcriptSource
  if (source === 'server') return '服务端转写'
  if (source === 'browser') return '浏览器转写'
  return '暂无转写'
})

const detailCards = computed(() => {
  if (selectedDateKey.value !== 'all') {
    return filteredCards.value
  }

  return matchingCards.value
})

const detailIndex = computed(() =>
  detailCards.value.findIndex((card) => card.id === activeCard.value?.id),
)

const canGoPrev = computed(() => detailIndex.value > 0)
const canGoNext = computed(
  () => detailIndex.value !== -1 && detailIndex.value < detailCards.value.length - 1,
)

const sameDayCards = computed(() => {
  const dateKey = activeCard.value?.timestamp ? toDateKey(activeCard.value.timestamp) : ''
  if (!dateKey) return []

  return matchingCards.value.filter((card) => toDateKey(card.timestamp) === dateKey)
})

const monthKeys = computed(() => {
  const keys = new Set<string>()

  matchingCards.value.forEach((card) => {
    const monthKey = toMonthKey(card.timestamp)
    if (monthKey) {
      keys.add(monthKey)
    }
  })

  return [...keys].sort((left, right) => right.localeCompare(left))
})

const dateCountMap = computed(() => {
  const counts = new Map<string, number>()

  matchingCards.value.forEach((card) => {
    const key = toDateKey(card.timestamp)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  })

  return counts
})

const displayedMonthLabel = computed(() => formatMonthLabel(calendarMonthKey.value))

const calendarCells = computed(() => {
  if (!calendarMonthKey.value) return []

  const [year, month] = calendarMonthKey.value.split('-').map((value) => Number.parseInt(value, 10))
  if (!year || !month) return []

  const firstDay = new Date(year, month - 1, 1)
  const startOffset = (firstDay.getDay() + 6) % 7
  const daysInMonth = new Date(year, month, 0).getDate()
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7

  return Array.from({ length: totalCells }, (_, index) => {
    const dayNumber = index - startOffset + 1
    const inMonth = dayNumber >= 1 && dayNumber <= daysInMonth
    const dateKey = inMonth
      ? `${calendarMonthKey.value}-${`${dayNumber}`.padStart(2, '0')}`
      : ''

    return {
      key: dateKey || `empty-${index}`,
      label: inMonth ? `${dayNumber}` : '',
      dateKey,
      inMonth,
      count: dateKey ? dateCountMap.value.get(dateKey) ?? 0 : 0,
      isActive: dateKey !== '' && dateKey === selectedDateKey.value,
    }
  })
})

let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let ambientField: THREE.Points | null = null
let veilField: THREE.Points | null = null
let frameId = 0
let time = 0
let nodeTexture: THREE.CanvasTexture | null = null
let spotlightTimeout = 0

const materials: THREE.Material[] = []
const geometries: THREE.BufferGeometry[] = []

const pointer = { x: 0, y: 0 }
const pointerTarget = { x: 0, y: 0 }
const driftOffset = { x: 0, y: 0 }
const cardElements = new Map<string, HTMLElement>()

interface CloudRuntime {
  id: string
  position: THREE.Vector3
  mesh: THREE.Points
  glow: THREE.Sprite
  focus: number
  phase: number
  baseOpacity: number
  baseSize: number
}

const cloudRuntimes: CloudRuntime[] = []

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

const createNodeTexture = () => {
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 96
  const context = canvas.getContext('2d')
  if (!context) return null

  const gradient = context.createRadialGradient(48, 48, 0, 48, 48, 48)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.14, 'rgba(247,251,255,0.98)')
  gradient.addColorStop(0.42, 'rgba(154,188,255,0.38)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 96, 96)

  const texture = new THREE.CanvasTexture(canvas)
  texture.needsUpdate = true
  return texture
}

const toScenePosition = (xPercent: number, yPercent: number) =>
  new THREE.Vector3((xPercent - 50) * 10.4, (50 - yPercent) * 6.7, 0)

const buildAmbientGeometry = (count: number) => {
  const positions = new Float32Array(count * 3)

  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3
    positions[i3] = (Math.random() - 0.5) * 1180
    positions[i3 + 1] = (Math.random() - 0.5) * 620
    positions[i3 + 2] = (Math.random() - 0.5) * 180
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  return geometry
}

const buildVeilGeometry = (count: number) => {
  const positions = new Float32Array(count * 3)

  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3
    const radius = 120 + Math.random() * 420
    const angle = Math.random() * Math.PI * 2
    positions[i3] = Math.cos(angle) * radius * (0.82 + Math.random() * 0.34)
    positions[i3 + 1] = Math.sin(angle * 1.3) * 180 + (Math.random() - 0.5) * 220
    positions[i3 + 2] = (Math.random() - 0.5) * 120
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  return geometry
}

const buildClusterGeometry = (count: number, radiusX: number, radiusY: number) => {
  const positions = new Float32Array(count * 3)

  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3
    const angle = Math.random() * Math.PI * 2
    const radius = Math.pow(Math.random(), 1.4)
    positions[i3] = Math.cos(angle) * radiusX * radius + (Math.random() - 0.5) * 10
    positions[i3 + 1] = Math.sin(angle) * radiusY * radius + (Math.random() - 0.5) * 12
    positions[i3 + 2] = (Math.random() - 0.5) * 18
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  return geometry
}

const resizeRenderer = () => {
  const host = cosmosRef.value
  if (!host || !renderer || !camera) return

  const width = host.clientWidth
  const height = host.clientHeight

  renderer.setSize(width, height, false)
  camera.aspect = width / height
  camera.updateProjectionMatrix()
}

const handlePointerMove = (event: PointerEvent) => {
  const host = cosmosRef.value
  if (!host) return

  const rect = host.getBoundingClientRect()
  pointerTarget.x = ((event.clientX - rect.left) / rect.width - 0.5) * 2
  pointerTarget.y = ((event.clientY - rect.top) / rect.height - 0.5) * 2
}

const handlePointerLeave = () => {
  pointerTarget.x = 0
  pointerTarget.y = 0
}

const setActive = (id: string) => {
  if (!isCardSelectable(id)) return
  activeId.value = id
}

const setDateFilter = (dateKey: 'all' | string) => {
  selectedDateKey.value = dateKey
}

const setKeywordFilter = (keyword: 'all' | string) => {
  selectedKeyword.value = keyword
}

const clearFilters = () => {
  searchQuery.value = ''
  selectedKeyword.value = 'all'
  selectedDateKey.value = 'all'
}

const matchedKeywordsForCard = (card: (typeof cards.value)[number]) => {
  const query = normalizedSearchQuery.value
  if (!query) return []

  return card.keywords.filter((keyword) => normalizeSearchTerm(keyword).includes(query)).slice(0, 2)
}

const queueSpotlight = (entryId: string) => {
  spotlightEntryId.value = entryId

  if (typeof window === 'undefined') return

  window.clearTimeout(spotlightTimeout)
  spotlightTimeout = window.setTimeout(() => {
    if (spotlightEntryId.value === entryId) {
      spotlightEntryId.value = ''
    }
  }, 4200)
}

const focusGardenEntry = async (entryId: string) => {
  const targetEntry = diaryEntries.value.find((entry) => entry.id === entryId)
  if (!targetEntry) return

  searchQuery.value = ''
  selectedKeyword.value = 'all'
  selectedDateKey.value = toDateKey(targetEntry.timestamp)
  calendarMonthKey.value = toMonthKey(targetEntry.timestamp)
  activeId.value = targetEntry.id
  detailOpen.value = false
  queueSpotlight(targetEntry.id)

  await nextTick()
  cosmosRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  cardElements.get(targetEntry.id)?.focus({ preventScroll: true })
}

const consumePendingGardenFocus = async () => {
  if (!gardenFocusEntryId.value) return

  const queuedEntryId = consumeGardenFocusEntry()
  if (!queuedEntryId) return

  await focusGardenEntry(queuedEntryId)
}

const stepMonth = (direction: -1 | 1) => {
  if (!monthKeys.value.length) return

  const currentIndex = monthKeys.value.indexOf(calendarMonthKey.value)
  const safeIndex = currentIndex === -1 ? 0 : currentIndex
  const nextIndex = Math.min(
    Math.max(safeIndex + direction, 0),
    Math.max(monthKeys.value.length - 1, 0),
  )
  calendarMonthKey.value = monthKeys.value[nextIndex] ?? calendarMonthKey.value
}

const selectCalendarDay = (dateKey: string, count: number) => {
  if (!dateKey || count === 0) return
  setDateFilter(dateKey)
}

const syncDetailDrafts = (entry = activeEntry.value) => {
  entryDraftTitle.value = entry?.title ?? ''
  entryDraftSummary.value = entry?.content.summary ?? ''
  entryDraftKeywords.value = entry?.content.keywords.join(', ') ?? ''
}

const clearDetailFeedback = () => {
  detailActionStatus.value = ''
  detailActionError.value = ''
}

const openDetail = () => {
  if (!activeEntry.value) return
  detailEditing.value = false
  clearDetailFeedback()
  syncDetailDrafts(activeEntry.value)
  detailOpen.value = true
}

const closeDetail = () => {
  detailOpen.value = false
  detailEditing.value = false
  clearDetailFeedback()
  retranscribeError.value = ''
}

const focusDetailByOffset = (offset: -1 | 1) => {
  if (detailIndex.value === -1) return

  const nextCard = detailCards.value[detailIndex.value + offset]
  if (!nextCard) return

  activeId.value = nextCard.id
}

const resumeCurrentEntry = () => {
  if (!activeEntry.value) return

  resumeEntryInSession(activeEntry.value)
  emit('resumeSession')
  detailOpen.value = false
}

const goToTodaySession = () => {
  returnToTodaySession()
  emit('resumeSession')
  detailOpen.value = false
}

const startDetailEditing = () => {
  if (!activeEntry.value) return

  detailEditing.value = true
  clearDetailFeedback()
  syncDetailDrafts(activeEntry.value)
}

const cancelDetailEditing = () => {
  detailEditing.value = false
  detailActionError.value = ''
  syncDetailDrafts(activeEntry.value)
}

const saveDetailEdits = () => {
  if (!activeEntry.value) return

  const title = entryDraftTitle.value.trim()
  const summary = entryDraftSummary.value.trim()
  const keywords = normalizeKeywords(entryDraftKeywords.value)

  if (!title) {
    detailActionError.value = '标题不能为空。'
    return
  }

  if (!summary) {
    detailActionError.value = '摘要不能为空。'
    return
  }

  if (!keywords.length) {
    detailActionError.value = '至少保留一个关键词。'
    return
  }

  const updated = updateEntryDetails(activeEntry.value.id, {
    title,
    summary,
    keywords,
  })

  if (!updated) {
    detailActionError.value = '这篇记忆没有被成功更新。'
    return
  }

  detailEditing.value = false
  detailActionError.value = ''
  detailActionStatus.value = '这篇记忆已经更新。'
}

const deleteCurrentEntry = () => {
  if (!activeEntry.value) return

  const target = activeEntry.value
  const fallbackId =
    detailCards.value[detailIndex.value + 1]?.id ??
    detailCards.value[detailIndex.value - 1]?.id ??
    cards.value.find((card) => card.id !== target.id)?.id ??
    ''

  if (typeof window !== 'undefined') {
    const confirmed = window.confirm(`删除《${target.title}》？它会从花园里移除。`)
    if (!confirmed) return
  }

  const removed = deleteEntry(target.id)
  if (!removed) {
    detailActionError.value = '删除失败，请再试一次。'
    return
  }

  if (
    selectedDateKey.value !== 'all' &&
    !diaryEntries.value.some((entry) => toDateKey(entry.timestamp) === selectedDateKey.value)
  ) {
    selectedDateKey.value = 'all'
  }

  activeId.value = fallbackId
  detailEditing.value = false
  detailOpen.value = false
  coverError.value = ''
  coverStatus.value = `《${removed.title}》已从花园移除。`
}

const retranscribeCurrentEntry = async () => {
  if (!activeEntry.value?.media.audio?.url || retranscribing.value) return

  const targetEntryId = activeEntry.value.id
  const audioUrl = activeEntry.value.media.audio.url

  retranscribing.value = true
  retranscribeError.value = ''

  try {
    const response = await postJson('/api/audio/retranscribe', {
      audioUrl,
    })

    const result = await readJsonResponse(response)

    if (!response.ok) {
      throw new Error(result?.error || '重新转写失败')
    }

    if (typeof result?.transcript === 'string' && result.transcript.trim()) {
      updateEntryTranscript(
        targetEntryId,
        result.transcript.trim(),
        result?.transcriptSource === 'server' ? 'server' : 'unavailable',
      )
    } else {
      throw new Error('服务端没有返回转写内容')
    }
  } catch (error) {
    retranscribeError.value = readableError(error, '服务端转写暂时失败。')
  } finally {
    retranscribing.value = false
  }
}

const processImageAttachment = async (image: ImageAttachment): Promise<ImageAttachment> => {
  const response = await postJson('/api/image/process', {
    image: {
      name: image.name,
      mimeType: image.mimeType,
      dataUrl: image.dataUrl,
    },
  })

  const result = await readJsonResponse(response)

  if (!response.ok) {
    throw new Error(result?.error || '图片处理失败')
  }

  return {
    ...image,
    ...result.image,
    dataUrl: result?.image?.url ? undefined : image.dataUrl,
  }
}

const handleKeydown = (event: KeyboardEvent) => {
  if (!detailOpen.value) return

  if (event.key === 'Escape') {
    closeDetail()
  } else if ((event.metaKey || event.ctrlKey) && event.key === 's' && detailEditing.value) {
    event.preventDefault()
    saveDetailEdits()
  } else if (!detailEditing.value && event.key === 'ArrowLeft' && canGoPrev.value) {
    focusDetailByOffset(-1)
  } else if (!detailEditing.value && event.key === 'ArrowRight' && canGoNext.value) {
    focusDetailByOffset(1)
  }
}

const openImagePicker = (entryId?: string) => {
  if (coverUpdating.value) return

  const targetId = entryId ?? activeEntry.value?.id ?? ''
  if (!targetId) return

  pendingCoverEntryId.value = targetId
  fileInputRef.value?.click()
}

const handleImageChange = async (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] ?? null
  const targetEntryId = pendingCoverEntryId.value || activeEntry.value?.id || ''

  pendingCoverEntryId.value = ''
  input.value = ''

  if (!file || !targetEntryId) return

  coverError.value = ''
  coverStatus.value = ''
  coverUpdating.value = true

  try {
    const localAttachment = await fileToAttachment(file)
    updateEntryImage(targetEntryId, localAttachment)
    coverStatus.value = '封面已更新，正在尝试同步到服务端。'

    try {
      const uploadedAttachment = await processImageAttachment(localAttachment)
      updateEntryImage(targetEntryId, uploadedAttachment)
      coverStatus.value = '封面已更新并同步到服务端。'
    } catch (error) {
      coverStatus.value = '封面已更新，本次先保留在本地。'
      coverError.value = readableError(error, '图片上传失败，先保留本地版本。')
    }
  } catch (error) {
    coverError.value = readableError(error, '这张图片暂时没有被接住，请再试一次。')
  } finally {
    coverUpdating.value = false
  }
}

const removeActiveEntryImage = () => {
  if (!activeEntry.value || coverUpdating.value) return

  updateEntryImage(activeEntry.value.id, null)
  coverError.value = ''
  coverStatus.value = '这篇记忆的封面已移除。'
}

const imageForCard = (card: (typeof cards.value)[number]) => card.image ?? ''

const setCardElement = (id: string, element: Element | { $el?: Element } | null) => {
  const target =
    element instanceof HTMLElement
      ? element
      : element && '$el' in element
        ? element.$el
        : null

  if (!(target instanceof HTMLElement)) {
    cardElements.delete(id)
    return
  }

  cardElements.set(id, target)
}

const cardStyle = (card: (typeof cards.value)[number], index: number) => ({
  '--card-x': `${card.x}%`,
  '--card-y': `${card.y}%`,
  '--card-scale': `${0.82 + card.size * 0.24}`,
  '--card-delay': `${index * -1.9}s`,
  '--card-accent': card.accent,
})

watch(
  [matchingCards, filteredCards],
  ([nextMatchingCards, nextFilteredCards]) => {
    if (!nextMatchingCards.length) {
      activeId.value = ''
      detailOpen.value = false
      return
    }

    if (!nextFilteredCards.length) {
      activeId.value = ''
      detailOpen.value = false
      return
    }

    if (!nextFilteredCards.some((card) => card.id === activeId.value)) {
      activeId.value = nextFilteredCards[0]?.id ?? ''
    }
  },
  { immediate: true },
)

watch(keywordOptions, (options) => {
  if (selectedKeyword.value === 'all') return

  if (!options.some((option) => option.keyword === selectedKeyword.value)) {
    selectedKeyword.value = 'all'
  }
})

watch(dateCountMap, (counts) => {
  if (selectedDateKey.value === 'all') return

  if (!counts.has(selectedDateKey.value)) {
    selectedDateKey.value = 'all'
  }
})

watch(selectedDateKey, () => {
  detailOpen.value = false

  if (selectedDateKey.value !== 'all') {
    calendarMonthKey.value = selectedDateKey.value.slice(0, 7)
  }
})

watch(
  activeEntry,
  (nextEntry, previousEntry) => {
    if (!nextEntry) return

    const switchedEntry = nextEntry.id !== previousEntry?.id
    if (switchedEntry || !detailEditing.value) {
      syncDetailDrafts(nextEntry)
    }

    if (switchedEntry) {
      clearDetailFeedback()
      retranscribeError.value = ''
    }
  },
  { immediate: true },
)

watch(
  gardenFocusEntryId,
  () => {
    void consumePendingGardenFocus()
  },
  { immediate: true },
)

watch(
  monthKeys,
  (keys) => {
    if (!keys.length) {
      calendarMonthKey.value = ''
      return
    }

    if (!calendarMonthKey.value || !keys.includes(calendarMonthKey.value)) {
      calendarMonthKey.value = keys[0] ?? ''
    }
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  const host = cosmosRef.value
  const webglHost = webglHostRef.value
  if (!host || !webglHost) return

  if (!canCreateWebGLContext()) {
    webglUnavailable.value = true
    void consumePendingGardenFocus()
    return
  }

  try {
    renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8))
    renderer.setClearColor(0x000000, 0)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 0.94
    webglHost.appendChild(renderer.domElement)
  } catch (error) {
    webglUnavailable.value = true
    renderer = null
    console.warn('Garden WebGL disabled, falling back to static layout.', error)
    void consumePendingGardenFocus()
    return
  }

  scene = new THREE.Scene()
  scene.fog = new THREE.FogExp2('#020303', 0.0016)

  camera = new THREE.PerspectiveCamera(36, host.clientWidth / host.clientHeight, 1, 2400)
  camera.position.set(0, 0, 860)
  camera.lookAt(0, 0, 0)

  nodeTexture = createNodeTexture()
  if (!nodeTexture) return

  ambientField = new THREE.Points(
    registerGeometry(buildAmbientGeometry(2400)),
    registerMaterial(
      new THREE.PointsMaterial({
        color: '#93a8e0',
        size: 4.8,
        map: nodeTexture,
        transparent: true,
        opacity: 0.08,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      }),
    ),
  )
  scene.add(ambientField)

  veilField = new THREE.Points(
    registerGeometry(buildVeilGeometry(960)),
    registerMaterial(
      new THREE.PointsMaterial({
        color: '#6077c8',
        size: 5.8,
        map: nodeTexture,
        transparent: true,
        opacity: 0.05,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      }),
    ),
  )
  scene.add(veilField)

  cards.value.forEach((card, index) => {
    const position = toScenePosition(card.x, card.y)
    const mesh = new THREE.Points(
      registerGeometry(buildClusterGeometry(320, 70 + card.size * 34, 46 + card.size * 24)),
      registerMaterial(
        new THREE.PointsMaterial({
          color: card.accent,
          size: 5.2,
          map: nodeTexture,
          transparent: true,
          opacity: 0.11,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          sizeAttenuation: true,
        }),
      ),
    )
    mesh.position.copy(position)
    scene?.add(mesh)

    const glow = new THREE.Sprite(
      registerMaterial(
        new THREE.SpriteMaterial({
          map: nodeTexture,
          color: card.accent,
          opacity: 0.08,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    )
    glow.position.copy(position)
    glow.scale.set(170, 130, 1)
    scene?.add(glow)

    cloudRuntimes.push({
      id: card.id,
      position,
      mesh,
      glow,
      focus: card.id === activeId.value ? 1 : 0,
      phase: index * 0.82,
      baseOpacity: 0.11,
      baseSize: 5.2,
    })
  })

  const render = () => {
    frameId = requestAnimationFrame(render)
    time += 0.0052

    if (!renderer || !scene || !camera) return

    pointer.x += (pointerTarget.x - pointer.x) * 0.05
    pointer.y += (pointerTarget.y - pointer.y) * 0.05
    driftOffset.x += (pointer.x * -18 - driftOffset.x) * 0.08
    driftOffset.y += (pointer.y * -14 - driftOffset.y) * 0.08

    host.style.setProperty('--garden-parallax-x', `${driftOffset.x.toFixed(2)}px`)
    host.style.setProperty('--garden-parallax-y', `${driftOffset.y.toFixed(2)}px`)

    camera.position.x += (pointer.x * 34 - camera.position.x) * 0.026
    camera.position.y += (-pointer.y * 24 - camera.position.y) * 0.026
    camera.position.z += (860 + Math.sin(time * 0.42) * 6 - camera.position.z) * 0.04
    camera.lookAt(pointer.x * 12, -pointer.y * 10, 0)

    if (ambientField) {
      ambientField.rotation.z = Math.sin(time * 0.08) * 0.04
      ambientField.rotation.y = Math.cos(time * 0.11) * 0.06
      ;(ambientField.material as THREE.PointsMaterial).opacity = 0.08 + Math.sin(time * 0.4) * 0.012
    }

    if (veilField) {
      veilField.rotation.z -= 0.00024
      veilField.rotation.x = Math.sin(time * 0.2) * 0.08
      ;(veilField.material as THREE.PointsMaterial).opacity = 0.05 + Math.cos(time * 0.32) * 0.01
    }

    cloudRuntimes.forEach((runtime, index) => {
      const targetFocus = runtime.id === activeId.value ? 1 : 0
      runtime.focus += (targetFocus - runtime.focus) * 0.08

      const driftX = Math.cos(time * 0.6 + runtime.phase) * (6 + runtime.focus * 4)
      const driftY = Math.sin(time * 0.74 + runtime.phase) * (8 + runtime.focus * 6)
      const driftZ = Math.sin(time * 0.48 + runtime.phase) * 12

      runtime.mesh.position.set(
        runtime.position.x + driftX,
        runtime.position.y + driftY,
        runtime.position.z + driftZ,
      )
      runtime.glow.position.copy(runtime.mesh.position)
      runtime.mesh.scale.setScalar(1 + runtime.focus * 0.14)

      const particleMaterial = runtime.mesh.material as THREE.PointsMaterial
      particleMaterial.opacity = runtime.baseOpacity + runtime.focus * 0.22
      particleMaterial.size = runtime.baseSize + runtime.focus * 1.8

      const glowMaterial = runtime.glow.material as THREE.SpriteMaterial
      glowMaterial.opacity = 0.05 + runtime.focus * 0.2
      runtime.glow.scale.set(150 + runtime.focus * 80, 112 + runtime.focus * 56, 1)

      const cardElement = cardElements.get(runtime.id)
      if (cardElement) {
        cardElement.style.setProperty('--card-focus', runtime.focus.toFixed(3))
        cardElement.style.setProperty('--card-depth', `${runtime.focus * 18}px`)
        cardElement.style.setProperty('--card-pulse', `${runtime.focus * 0.08}`)
        cardElement.style.setProperty('--card-drift-x', `${(driftX * 0.35).toFixed(2)}px`)
        cardElement.style.setProperty('--card-drift-y', `${(driftY * 0.32).toFixed(2)}px`)
        cardElement.style.zIndex = `${10 + Math.round(runtime.focus * 10) + index}`
      }
    })

    renderer.render(scene, camera)
  }

  window.addEventListener('resize', resizeRenderer)
  resizeRenderer()
  render()
})

onBeforeUnmount(() => {
  cancelAnimationFrame(frameId)
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('resize', resizeRenderer)
  window.clearTimeout(spotlightTimeout)
  nodeTexture?.dispose()
  materials.forEach((material) => material.dispose())
  geometries.forEach((geometry) => geometry.dispose())
  renderer?.dispose()
  cloudRuntimes.length = 0
  cardElements.clear()
})
</script>

<template>
  <section class="scene scene-garden scene-garden-flat">
    <input
      ref="fileInputRef"
      class="garden-file-input"
      hidden
      type="file"
      accept="image/*"
      @change="handleImageChange"
    />

    <div class="garden-overview">
      <div class="garden-overview-copy">
        <header class="scene-header scene-header-garden">
          <div>
            <p class="eyebrow">花园</p>
            <h2 class="scene-title">记忆花园</h2>
          </div>
          <div class="garden-meta">
            <button class="garden-meta-button" type="button" @click="goToTodaySession">
              回到今天对话
            </button>
            <button
              class="garden-meta-button"
              :disabled="!activeEntry || coverUpdating"
              type="button"
              @click="openImagePicker()"
            >
              {{ coverUpdating ? '上传中...' : coverActionLabel }}
            </button>
            <span>记忆场</span>
            <span>2026年4月</span>
          </div>
        </header>

        <div class="garden-intro">
          <p>不再漫游三维空间，只保留粒子、轻漂浮和顺手的回看交互。</p>
        </div>
      </div>

      <div class="garden-overview-tools">
        <div class="garden-filter-shell">
          <div class="garden-filter-panel">
            <label class="garden-search-field">
              <span>记忆搜索</span>
              <input
                v-model="searchQuery"
                class="garden-search-input"
                type="search"
                placeholder="搜索标题、摘要、关键词或情绪"
              />
            </label>
            <div class="garden-filter-meta">
              <span class="garden-filter-summary">{{ filterSummary }}</span>
              <button
                v-if="hasActiveFilters"
                class="garden-date-pill"
                type="button"
                @click="clearFilters"
              >
                清除筛选
              </button>
            </div>
          </div>

          <div v-if="keywordOptions.length" class="garden-keyword-strip">
            <p class="garden-filter-label">关键词</p>
            <div class="garden-keyword-rail">
              <button
                class="garden-date-pill"
                :class="{ 'is-active': selectedKeyword === 'all' }"
                type="button"
                @click="setKeywordFilter('all')"
              >
                全部关键词
              </button>
              <button
                v-for="option in keywordOptions"
                :key="option.keyword"
                class="garden-date-pill"
                :class="{ 'is-active': selectedKeyword === option.keyword }"
                type="button"
                @click="setKeywordFilter(option.keyword)"
              >
                <span v-html="renderHighlightedText(option.keyword)"></span>
                <span>{{ option.count }}</span>
              </button>
            </div>
          </div>

          <p v-if="coverStatus" class="garden-feedback">{{ coverStatus }}</p>
          <p v-if="coverError" class="garden-feedback garden-feedback-error">{{ coverError }}</p>
          <p v-if="matchingCards.length === 0" class="garden-feedback">
            没有找到匹配的记忆，换个搜索词或关键词试试。
          </p>
          <p v-else-if="filteredCards.length === 0" class="garden-feedback">
            当前日期筛选下没有匹配的记忆，试试切回“全部日记”。
          </p>
        </div>
      </div>
    </div>

    <div
      ref="cosmosRef"
      class="garden-cosmos garden-cosmos-flat"
      :class="{ 'is-static-render': webglUnavailable }"
      @pointermove="handlePointerMove"
      @pointerleave="handlePointerLeave"
    >
      <div ref="webglHostRef" class="garden-webgl-stage"></div>
      <p v-if="webglUnavailable" class="garden-render-fallback">当前设备未启用粒子渲染，已切换简化展示。</p>

      <div class="garden-memory-layer">
        <button
          v-for="(card, index) in cards"
          :key="card.id"
          :ref="(element) => setCardElement(card.id, element)"
          class="garden-memory-card"
          :class="{
            'is-active': card.id === activeId,
            'is-muted':
              (activeId !== '' && card.id !== activeId) ||
              (selectedDateKey !== 'all' && toDateKey(card.timestamp) !== selectedDateKey),
            'is-spotlight': card.id === spotlightEntryId,
            [shapes[index % shapes.length]]: true,
          }"
          :style="cardStyle(card, index)"
          type="button"
          :disabled="!isCardSelectable(card.id)"
          @mouseenter="setActive(card.id)"
          @focus="setActive(card.id)"
          @click="setActive(card.id)"
        >
          <span class="garden-memory-glow"></span>
          <span class="garden-memory-shell">
            <span class="garden-memory-media">
              <span v-if="card.id === spotlightEntryId" class="garden-memory-badge">刚保存</span>
              <template v-if="card.id === activeId && imageForCard(card)">
                <ParticleMemoryImage
                  :image="imageForCard(card)"
                  :accent="card.accent"
                  :active="true"
                />
              </template>
              <template v-else-if="card.id === activeId">
                <span class="garden-memory-image garden-memory-image-empty"></span>
                <span class="garden-memory-vignette"></span>
                <span class="garden-memory-grain"></span>
              </template>
              <template v-else>
                <span
                  class="garden-memory-image"
                  :class="{ 'garden-memory-image-empty': !card.image }"
                  :style="card.image ? { '--memory-image': `url(${card.image})` } : undefined"
                ></span>
                <span class="garden-memory-vignette"></span>
                <span class="garden-memory-grain"></span>
              </template>
            </span>
            <span class="garden-memory-body">
              <span class="garden-memory-subtitle" v-html="renderHighlightedText(card.subtitle)"></span>
              <strong class="garden-memory-title" v-html="renderHighlightedText(card.title)"></strong>
              <span class="garden-memory-summary" v-html="renderHighlightedText(card.summary)"></span>
              <span v-if="matchedKeywordsForCard(card).length" class="garden-memory-tags">
                <span
                  v-for="keyword in matchedKeywordsForCard(card)"
                  :key="`${card.id}-${keyword}`"
                  class="garden-memory-tag"
                  v-html="renderHighlightedText(keyword)"
                ></span>
              </span>
              <span class="garden-memory-footer">
                <span v-html="renderHighlightedText(card.date)"></span>
                <span v-html="renderHighlightedText(card.mood)"></span>
              </span>
            </span>
          </span>
        </button>
      </div>

      <Transition name="memory-caption" mode="out-in">
        <aside
          v-if="activeCard"
          :key="activeCard.id"
          class="garden-caption garden-caption-inline"
        >
          <p class="garden-caption-date">{{ activeDateLabel }}</p>
          <p class="transcript-label" v-html="renderHighlightedText(activeCard.subtitle)"></p>
          <h3 v-html="renderHighlightedText(activeCard.title)"></h3>
          <p class="garden-caption-summary" v-html="renderHighlightedText(activeExcerpt)"></p>
          <div class="garden-keywords">
            <span
              v-for="keyword in activeCard.keywords"
              :key="keyword"
              v-html="renderHighlightedText(keyword)"
            >
            </span>
          </div>
          <button class="garden-open-button" type="button" @click="openDetail">打开记忆</button>
        </aside>
      </Transition>
    </div>

    <div class="garden-archive-strip">
      <div class="garden-calendar-panel">
        <div class="garden-calendar-header">
          <div>
            <p class="eyebrow">日历回看</p>
            <p class="garden-calendar-month">{{ displayedMonthLabel }}</p>
          </div>
          <div class="garden-calendar-controls">
            <button class="garden-date-pill" type="button" @click="stepMonth(-1)">较新</button>
            <button class="garden-date-pill" type="button" @click="stepMonth(1)">较早</button>
          </div>
        </div>
        <div class="garden-calendar-weekdays">
          <span>一</span>
          <span>二</span>
          <span>三</span>
          <span>四</span>
          <span>五</span>
          <span>六</span>
          <span>日</span>
        </div>
        <div class="garden-calendar-grid">
          <button
            v-for="cell in calendarCells"
            :key="cell.key"
            class="garden-calendar-day"
            :class="{
              'is-outside': !cell.inMonth,
              'is-has-entry': cell.count > 0,
              'is-active': cell.isActive,
            }"
            type="button"
            :disabled="!cell.inMonth"
            @click="selectCalendarDay(cell.dateKey, cell.count)"
          >
            <span>{{ cell.label }}</span>
            <small v-if="cell.count > 0">{{ cell.count }}</small>
          </button>
        </div>
      </div>

      <aside class="garden-timeline-panel">
        <div class="garden-timeline-head">
          <p class="eyebrow">日期回看</p>
          <span class="garden-filter-summary">{{ dateGroups.length }} 个日期分组</span>
        </div>
        <div class="garden-date-rail garden-timeline-list">
          <button
            class="garden-date-pill"
            :class="{ 'is-active': selectedDateKey === 'all' }"
            type="button"
            @click="setDateFilter('all')"
          >
            全部日记
          </button>
          <button
            v-for="group in dateGroups"
            :key="group.key"
            class="garden-date-pill"
            :class="{ 'is-active': selectedDateKey === group.key }"
            type="button"
            @click="setDateFilter(group.key)"
          >
            {{ group.label }}
            <span>{{ group.count }}</span>
          </button>
        </div>
      </aside>
    </div>

    <Transition name="memory-caption">
      <div v-if="detailOpen && activeEntry" class="garden-detail-overlay" @click.self="closeDetail">
        <article class="garden-detail-panel">
          <div class="garden-detail-toolbar">
            <div class="garden-detail-nav">
              <button
                class="garden-detail-close"
                type="button"
                :disabled="detailEditing || retranscribing || !canGoPrev"
                @click="focusDetailByOffset(-1)"
              >
                上一条
              </button>
              <button
                class="garden-detail-close"
                type="button"
                :disabled="detailEditing || retranscribing || !canGoNext"
                @click="focusDetailByOffset(1)"
              >
                下一条
              </button>
            </div>
            <div class="garden-detail-nav">
              <button
                v-if="!detailEditing"
                class="garden-detail-close"
                type="button"
                @click="startDetailEditing"
              >
                编辑记忆
              </button>
              <button
                v-if="detailEditing"
                class="garden-detail-close"
                type="button"
                :disabled="!hasPendingDetailEdits"
                @click="saveDetailEdits"
              >
                保存修改
              </button>
              <button
                v-if="detailEditing"
                class="garden-detail-close"
                type="button"
                @click="cancelDetailEditing"
              >
                取消编辑
              </button>
              <button
                class="garden-detail-close"
                type="button"
                :disabled="coverUpdating || retranscribing"
                @click="openImagePicker(activeEntry.id)"
              >
                {{ coverUpdating ? '封面更新中...' : '更换封面' }}
              </button>
              <button
                v-if="activeEntry.media.image"
                class="garden-detail-close"
                type="button"
                :disabled="coverUpdating"
                @click="removeActiveEntryImage"
              >
                移除封面
              </button>
              <button
                class="garden-detail-close garden-detail-close-danger"
                type="button"
                :disabled="retranscribing"
                @click="deleteCurrentEntry"
              >
                删除记忆
              </button>
              <button class="garden-detail-close" type="button" @click="resumeCurrentEntry">
                从这篇继续
              </button>
              <button class="garden-detail-close" type="button" @click="closeDetail">关闭</button>
            </div>
          </div>
          <p v-if="detailActionStatus" class="garden-feedback">{{ detailActionStatus }}</p>
          <p v-if="detailActionError" class="garden-feedback garden-feedback-error">{{ detailActionError }}</p>
          <div class="garden-detail-hero">
            <div class="garden-detail-media">
              <ParticleMemoryImage
                v-if="activeEntry.media.image?.url || activeEntry.media.image?.dataUrl"
                :image="activeEntry.media.image?.url || activeEntry.media.image?.dataUrl || ''"
                :accent="activeEntry.accent"
                :active="true"
              />
              <div v-else class="garden-detail-media garden-detail-media-empty"></div>
            </div>
            <div class="garden-detail-copy">
              <p class="garden-caption-date">{{ activeDateLabel }}</p>
              <p class="transcript-label" v-html="renderHighlightedText(activeEntry.subtitle)"></p>
              <template v-if="!detailEditing">
                <h3 v-html="renderHighlightedText(activeEntry.title)"></h3>
                <p
                  class="garden-detail-summary"
                  v-html="renderHighlightedText(activeEntry.content.summary)"
                ></p>
              </template>
              <div v-else class="garden-detail-editor">
                <label class="garden-detail-field">
                  <span>标题</span>
                  <input
                    v-model="entryDraftTitle"
                    class="garden-detail-input"
                    type="text"
                    maxlength="48"
                    placeholder="给这篇记忆一个标题"
                  />
                </label>
                <label class="garden-detail-field">
                  <span>摘要</span>
                  <textarea
                    v-model="entryDraftSummary"
                    class="garden-detail-textarea"
                    rows="5"
                    placeholder="把这段记忆压成一段更清楚的摘要"
                  ></textarea>
                </label>
                <label class="garden-detail-field">
                  <span>关键词</span>
                  <input
                    v-model="entryDraftKeywords"
                    class="garden-detail-input"
                    type="text"
                    placeholder="用逗号分隔关键词"
                  />
                </label>
                <p class="garden-detail-help">使用逗号分隔关键词，最多保留 5 个。</p>
              </div>
              <div class="garden-keywords">
                <span
                  v-for="keyword in detailEditing ? normalizeKeywords(entryDraftKeywords) : activeEntry.content.keywords"
                  :key="keyword"
                  v-html="renderHighlightedText(keyword)"
                >
                </span>
              </div>
              <div v-if="sameDayCards.length > 1" class="garden-detail-siblings">
                <button
                  v-for="card in sameDayCards"
                  :key="card.id"
                  class="garden-date-pill"
                  :class="{ 'is-active': card.id === activeEntry.id }"
                  type="button"
                  :disabled="detailEditing"
                  @click="setActive(card.id)"
                  v-html="renderHighlightedText(card.title)"
                >
                </button>
              </div>
            </div>
          </div>

          <div class="garden-detail-body">
            <section class="garden-detail-section">
              <div class="garden-detail-section-head">
                <div>
                  <p class="transcript-label">转写内容</p>
                  <p class="garden-detail-source">{{ transcriptSourceLabel }}</p>
                </div>
                <button
                  v-if="activeEntry.media.audio?.url"
                  class="garden-detail-close"
                  type="button"
                  :disabled="retranscribing"
                  @click="retranscribeCurrentEntry"
                >
                  {{ retranscribing ? '重新转写中...' : '重试服务端转写' }}
                </button>
              </div>
              <pre class="garden-detail-transcript">{{ activeEntry.content.transcript }}</pre>
              <p v-if="retranscribeError" class="garden-detail-error">{{ retranscribeError }}</p>
            </section>

            <section
              v-if="activeEntry.media.audio?.url || activeEntry.media.audio?.dataUrl"
              class="garden-detail-section"
            >
              <p class="transcript-label">语音记录</p>
              <audio
                class="garden-detail-audio"
                :src="activeEntry.media.audio.url || activeEntry.media.audio.dataUrl"
                controls
                preload="metadata"
              ></audio>
            </section>

            <section class="garden-detail-section">
              <p class="transcript-label">对话记录</p>
              <div class="whisper-column">
                <article
                  v-for="message in activeEntry.messages"
                  :key="message.id"
                  class="session-whisper-card"
                  :class="`role-${message.role}`"
                >
                  {{ message.content }}
                </article>
              </div>
            </section>
          </div>
        </article>
      </div>
    </Transition>
  </section>
</template>
