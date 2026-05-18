import { computed, ref } from 'vue'
import { diaryCards as seededCards, sessionMessages as seededMessages } from '../mock-data'
import type {
  AudioAttachment,
  DiaryCard,
  DiaryEntry,
  DiaryEntrySpatial,
  ImageAttachment,
  SessionMessage,
  SessionState,
  TranscriptSource,
} from '../types'

const ENTRIES_STORAGE_KEY = 'auradiary.entries.v1'
const SESSION_STORAGE_KEY = 'auradiary.session.v1'
const TODAY_SESSION_STORAGE_KEY = 'auradiary.session.today.v1'
const SESSION_SOURCE_STORAGE_KEY = 'auradiary.session.source.v1'
const todayDateKey = () => {
  const date = new Date()
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

const accentPalette = ['#8bb6ff', '#ffd2a1', '#bde8b2', '#f2e7c8', '#d4c2ff', '#9ed0ff']
const subtitlePalette = [
  '记忆切片',
  '夜间记录',
  '存档回声',
  '花园回响',
  '轻声回看',
  '夜色漂流',
]
const legacySubtitleMap: Record<string, string> = {
  'Memory Fragment': '记忆切片',
  'Night Register': '夜间记录',
  'Archive Bloom': '存档回声',
  'Garden Echo': '花园回响',
  'Soft Recall': '轻声回看',
  'Evening Drift': '夜色漂流',
  'Today Memory Cluster': '今日记忆簇',
  'Archive Fragment': '存档切片',
  'Morning Drift': '晨间漂流',
  'Nocturne Trace': '夜曲痕迹',
  'Salt Air Archive': '海风存档',
}

const fallbackTimestamp = new Date(2026, 3, 1, 20).toISOString()
const seededDateLabelById = new Map(seededCards.map((card) => [card.id, card.date]))
const seededCardById = new Map(seededCards.map((card) => [card.id, card]))
const fallbackSession = (): SessionState => ({
  messages: starterMessages(),
  attachment: null,
  audio: null,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const safeJsonParse = <T>(raw: string | null, fallback: T): T => {
  if (!raw) return fallback

  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

const sanitizeAudio = (audio: AudioAttachment | null | undefined) => {
  if (!audio) return null

  if (audio.url) {
    return {
      ...audio,
      dataUrl: undefined,
    }
  }

  return audio
}

const sanitizeImage = (image: ImageAttachment | null | undefined) => {
  if (!image) return null

  if (image.url) {
    return {
      ...image,
      dataUrl: undefined,
    }
  }

  return image
}

const sanitizeEntryForPersistence = (entry: DiaryEntry): DiaryEntry => ({
  ...entry,
  media: {
    ...entry.media,
    image: sanitizeImage(entry.media.image),
    audio: sanitizeAudio(entry.media.audio),
  },
})

const sanitizeSessionForPersistence = (session: SessionState): SessionState => ({
  ...session,
  attachment: sanitizeImage(session.attachment),
  audio: sanitizeAudio(session.audio),
})

const normalizeAttachment = <T extends ImageAttachment | AudioAttachment>(
  value: unknown,
  fallbackName: string,
): T | null => {
  if (!isRecord(value)) return null

  const dataUrl = typeof value.dataUrl === 'string' ? value.dataUrl : undefined
  const url = typeof value.url === 'string' ? value.url : undefined
  if (!dataUrl && !url) return null

  return {
    id: typeof value.id === 'string' ? value.id : crypto.randomUUID(),
    name: typeof value.name === 'string' ? value.name : fallbackName,
    mimeType: typeof value.mimeType === 'string' ? value.mimeType : 'application/octet-stream',
    dataUrl,
    url,
    ...(typeof value.durationMs === 'number' ? { durationMs: value.durationMs } : {}),
  } as T
}

const normalizeMessage = (value: unknown): SessionMessage | null => {
  if (!isRecord(value)) return null
  const role = value.role === 'user' || value.role === 'assistant' ? value.role : null
  const content = typeof value.content === 'string' ? value.content.trim() : ''
  if (!role || !content) return null

  return {
    id: typeof value.id === 'string' ? value.id : crypto.randomUUID(),
    role,
    content,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : undefined,
  }
}

const normalizeSessionState = (value: unknown): SessionState => {
  if (!isRecord(value)) return fallbackSession()

  const messages = Array.isArray(value.messages)
    ? value.messages.map(normalizeMessage).filter((message): message is SessionMessage => Boolean(message))
    : []

  return {
    messages: messages.length ? messages : starterMessages(),
    attachment: normalizeAttachment<ImageAttachment>(value.attachment, 'image'),
    audio: normalizeAttachment<AudioAttachment>(value.audio, 'audio'),
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const sentimentLabel = (value: number) => `情绪值 ${value >= 0 ? '+' : ''}${value.toFixed(2)}`

const parseSentiment = (label: string) => {
  const match = label.match(/[+-]?\d+(?:\.\d+)?/)
  return match ? Number.parseFloat(match[0]) : 0
}

const localizeSubtitle = (value: string) => legacySubtitleMap[value] ?? value

const localizeMood = (value: string) => {
  if (value.startsWith('情绪值')) return value
  if (value.startsWith('Sentiment')) {
    return value.replace(/^Sentiment\s*/, '情绪值 ')
  }

  return value
}

const localizeTranscript = (value: string) =>
  value
    .replace(/^user\s*[:：]\s*/gim, '你：')
    .replace(/^assistant\s*[:：]\s*/gim, '回声：')

const normalizeEntry = (value: unknown, index: number): DiaryEntry | null => {
  if (!isRecord(value)) return null

  const id = typeof value.id === 'string' && value.id ? value.id : crypto.randomUUID()
  const timestamp =
    typeof value.timestamp === 'string' && !Number.isNaN(Date.parse(value.timestamp))
      ? value.timestamp
      : fallbackTimestamp
  const content = isRecord(value.content) ? value.content : {}
  const media = isRecord(value.media) ? value.media : {}
  const spatial = isRecord(value.spatial) ? value.spatial : {}
  const summary = typeof content.summary === 'string' ? content.summary : ''
  const title = typeof value.title === 'string' && value.title ? value.title : '未命名记忆'
  const messages = Array.isArray(value.messages)
    ? value.messages.map(normalizeMessage).filter((message): message is SessionMessage => Boolean(message))
    : []

  return {
    id,
    timestamp,
    title,
    subtitle: typeof value.subtitle === 'string' ? value.subtitle : '记忆切片',
    mood: typeof value.mood === 'string' ? value.mood : sentimentLabel(0),
    accent: typeof value.accent === 'string' ? value.accent : accentPalette[index % accentPalette.length] ?? '#8bb6ff',
    content: {
      transcript:
        typeof content.transcript === 'string'
          ? content.transcript
          : messages.map((message) => `${message.role === 'user' ? '你' : '回声'}：${message.content}`).join('\n'),
      summary,
      keywords: Array.isArray(content.keywords)
        ? content.keywords.filter((item): item is string => typeof item === 'string').slice(0, 5)
        : [],
      sentiment: typeof content.sentiment === 'number' ? content.sentiment : parseSentiment(String(value.mood ?? '')),
      transcriptSource:
        content.transcriptSource === 'browser' || content.transcriptSource === 'server'
          ? content.transcriptSource
          : 'unavailable',
    },
    media: {
      image: normalizeAttachment<ImageAttachment>(media.image, `${id}.jpg`),
      audio: normalizeAttachment<AudioAttachment>(media.audio, `${id}.webm`),
    },
    spatial: {
      x: typeof spatial.x === 'number' ? spatial.x : createSpatialFromSeed(id, index).x,
      y: typeof spatial.y === 'number' ? spatial.y : createSpatialFromSeed(id, index).y,
      size: typeof spatial.size === 'number' ? spatial.size : createSpatialFromSeed(id, index).size,
      angleX: typeof spatial.angleX === 'number' ? spatial.angleX : createSpatialFromSeed(id, index).angleX,
      angleY: typeof spatial.angleY === 'number' ? spatial.angleY : createSpatialFromSeed(id, index).angleY,
    },
    messages: messages.length
      ? messages
      : [
          {
            id: `${id}-fallback-message`,
            role: 'assistant',
            content: summary || title,
            createdAt: timestamp,
          },
        ],
  }
}

const migrateEntry = (entry: DiaryEntry): DiaryEntry => {
  const seededCard = seededCardById.get(entry.id)
  const shouldMigrateSeedTimestamp = seededCard?.title === entry.title

  return {
    ...entry,
    timestamp: shouldMigrateSeedTimestamp
      ? parseDateLabel(seededDateLabelById.get(entry.id) ?? '')
      : entry.timestamp,
    subtitle: localizeSubtitle(entry.subtitle),
    mood: localizeMood(entry.mood),
    content: {
      ...entry.content,
      transcript: localizeTranscript(entry.content.transcript),
    },
  }
}

const formatCardDate = (timestamp: string) => {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '未标记日期'
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

const hashString = (value: string) => {
  let hash = 0

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(index)
    hash |= 0
  }

  return Math.abs(hash)
}

const createSpatialFromSeed = (seed: string, index: number): DiaryEntrySpatial => {
  const hash = hashString(`${seed}-${index}`)
  const cluster = index % 6
  const baseX = [20, 44, 73, 26, 58, 82][cluster] ?? 50
  const baseY = [34, 31, 39, 66, 66, 62][cluster] ?? 50
  const offsetX = ((hash % 11) - 5) * 1.4
  const offsetY = (((hash >> 3) % 11) - 5) * 1.1

  return {
    x: clamp(baseX + offsetX, 14, 86),
    y: clamp(baseY + offsetY, 22, 78),
    size: clamp(0.68 + ((hash % 19) / 100) + (5 - cluster) * 0.018, 0.68, 1.02),
    angleX: ((hash % 25) - 12),
    angleY: ((((hash >> 5) % 29) - 14)),
  }
}

const parseDateLabel = (label: string) => {
  const [rawMonth, rawDay] = label.split('/').map((item) => item.trim())
  const month = Number.parseInt(rawMonth ?? '', 10)
  const day = Number.parseInt(rawDay ?? '', 10)

  if (!month || !day) return fallbackTimestamp

  return new Date(2026, month - 1, day, 20).toISOString()
}

const starterMessages = () =>
  seededMessages
    .filter((message) => message.role === 'assistant')
    .slice(0, 1)
    .map((message) => ({
      ...message,
      createdAt: new Date().toISOString(),
    }))

const seededEntries = (): DiaryEntry[] =>
  seededCards.map((card, index) => ({
    id: card.id,
    timestamp: parseDateLabel(card.date),
    title: card.title,
    subtitle: card.subtitle,
    mood: card.mood,
    accent: card.accent,
    content: {
      transcript: card.summary,
      summary: card.summary,
      keywords: [...card.keywords],
      sentiment: parseSentiment(card.mood),
      transcriptSource: 'unavailable',
    },
    media: {
      image: card.image
        ? {
            id: `${card.id}-image`,
            name: `${card.id}.jpg`,
            mimeType: 'image/jpeg',
            url: card.image,
          }
        : null,
    },
    spatial: {
      x: card.x,
      y: card.y,
      size: card.size,
      angleX: card.angleX,
      angleY: card.angleY,
    },
    messages: [
      {
        id: `${card.id}-m1`,
        role: 'assistant',
        content: card.summary,
        createdAt: parseDateLabel(card.date),
      },
    ],
  }))

const persistEntries = (entries: DiaryEntry[]) => {
  try {
    localStorage.setItem(
      ENTRIES_STORAGE_KEY,
      JSON.stringify(entries.map((entry) => sanitizeEntryForPersistence(entry))),
    )
  } catch (error) {
    console.warn('Failed to persist diary entries', error)
  }
}

const persistSession = (session: SessionState) => {
  try {
    localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify(sanitizeSessionForPersistence(session)),
    )
  } catch (error) {
    console.warn('Failed to persist session state', error)
  }
}

const persistTodaySession = (session: SessionState) => {
  try {
    localStorage.setItem(
      TODAY_SESSION_STORAGE_KEY,
      JSON.stringify({
        dateKey: todayDateKey(),
        session: sanitizeSessionForPersistence(session),
      }),
    )
  } catch (error) {
    console.warn('Failed to persist today session state', error)
  }
}

const persistSessionSource = (source: 'today' | 'entry') => {
  try {
    localStorage.setItem(SESSION_SOURCE_STORAGE_KEY, source)
  } catch (error) {
    console.warn('Failed to persist session source', error)
  }
}

const loadEntries = () => {
  if (typeof window === 'undefined') return seededEntries()
  const rawEntries = safeJsonParse<unknown>(localStorage.getItem(ENTRIES_STORAGE_KEY), seededEntries())
  const entries = Array.isArray(rawEntries) ? rawEntries : seededEntries()
  const migrated = entries
    .map((entry, index) => normalizeEntry(entry, index))
    .filter((entry): entry is DiaryEntry => Boolean(entry))
    .map(migrateEntry)

  persistEntries(migrated)
  return migrated
}

const loadSession = () => {
  if (typeof window === 'undefined') {
    return {
      ...fallbackSession(),
    } satisfies SessionState
  }

  return normalizeSessionState(safeJsonParse<unknown>(localStorage.getItem(SESSION_STORAGE_KEY), fallbackSession()))
}

const loadTodaySession = () => {
  if (typeof window === 'undefined') {
    return {
      ...fallbackSession(),
    } satisfies SessionState
  }

  const raw = safeJsonParse<unknown>(localStorage.getItem(TODAY_SESSION_STORAGE_KEY), null)
  if (!isRecord(raw)) return fallbackSession()

  if (typeof raw.dateKey === 'string' && raw.dateKey === todayDateKey() && 'session' in raw) {
    return normalizeSessionState(raw.session)
  }

  return fallbackSession()
}

const loadSessionSource = () => {
  if (typeof window === 'undefined') return 'today' as const
  return localStorage.getItem(SESSION_SOURCE_STORAGE_KEY) === 'entry' ? 'entry' : 'today'
}

const diaryEntries = ref<DiaryEntry[]>(loadEntries())
const sessionState = ref<SessionState>(loadSession())
const todaySessionState = ref<SessionState>(loadTodaySession())
const gardenFocusEntryId = ref('')
const sessionSource = ref<'today' | 'entry'>(loadSessionSource())

const cloneMessages = (messages: SessionMessage[]) => messages.map((message) => ({ ...message }))
const cloneSessionState = (session: SessionState): SessionState => ({
  messages: cloneMessages(session.messages),
  attachment: session.attachment ? { ...session.attachment } : null,
  audio: session.audio ? { ...session.audio } : null,
})

const syncTodaySessionSnapshot = (session: SessionState) => {
  todaySessionState.value = cloneSessionState(session)
  persistTodaySession(todaySessionState.value)
}

const updateSessionState = (session: SessionState, syncToday = sessionSource.value === 'today') => {
  sessionState.value = cloneSessionState(session)
  persistSession(sessionState.value)

  if (syncToday) {
    syncTodaySessionSnapshot(sessionState.value)
  }

  persistSessionSource(sessionSource.value)
}

const gardenCards = computed<DiaryCard[]>(() =>
  diaryEntries.value
    .slice()
    .sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp))
    .map((entry) => ({
      id: entry.id,
      date: formatCardDate(entry.timestamp),
      title: entry.title,
      subtitle: localizeSubtitle(entry.subtitle),
      summary: entry.content.summary,
      keywords: entry.content.keywords,
      mood: localizeMood(entry.mood),
      image: entry.media.image?.url || entry.media.image?.dataUrl,
      accent: entry.accent,
      x: entry.spatial.x,
      y: entry.spatial.y,
      size: entry.spatial.size,
      angleX: entry.spatial.angleX,
      angleY: entry.spatial.angleY,
      timestamp: entry.timestamp,
    })),
)

const setSessionMessages = (messages: SessionMessage[]) => {
  updateSessionState({
    ...sessionState.value,
    messages: cloneMessages(messages),
  })
}

const setSessionAttachment = (attachment: ImageAttachment | null) => {
  updateSessionState({
    ...sessionState.value,
    attachment,
  })
}

const setSessionAudio = (audio: AudioAttachment | null) => {
  updateSessionState({
    ...sessionState.value,
    audio,
  })
}

const resetSession = () => {
  sessionSource.value = 'today'
  updateSessionState({
    messages: starterMessages(),
    attachment: null,
    audio: null,
  }, true)
}

const appendAssistantMessage = (content: string) => {
  const nextMessages = [
    ...sessionState.value.messages,
    {
      id: crypto.randomUUID(),
      role: 'assistant' as const,
      content,
      createdAt: new Date().toISOString(),
    },
  ]
  setSessionMessages(nextMessages)
}

const createEntryFromComposition = (input: {
  title: string
  summary: string
  keywords: string[]
  sentiment: number
  transcriptSource?: TranscriptSource
  messages: SessionMessage[]
  image: ImageAttachment | null
  audio: AudioAttachment | null
}) => {
  const timestamp = new Date().toISOString()
  const index = diaryEntries.value.length
  const id = crypto.randomUUID()
  const accent = accentPalette[index % accentPalette.length] ?? '#8bb6ff'

  const entry: DiaryEntry = {
    id,
    timestamp,
    title: input.title,
    subtitle: subtitlePalette[index % subtitlePalette.length] ?? '记忆切片',
    mood: sentimentLabel(input.sentiment),
    accent,
    content: {
      transcript: input.messages
        .map((message) => `${message.role === 'user' ? '你' : '回声'}：${message.content}`)
        .join('\n'),
      summary: input.summary,
      keywords: input.keywords,
      sentiment: input.sentiment,
      transcriptSource: input.transcriptSource ?? 'unavailable',
    },
    media: {
      image: input.image,
      audio: input.audio,
    },
    spatial: createSpatialFromSeed(id, index),
    messages: cloneMessages(input.messages),
  }

  diaryEntries.value = [entry, ...diaryEntries.value]
  persistEntries(diaryEntries.value)
  return entry
}

const updateEntryTranscript = (
  entryId: string,
  transcript: string,
  transcriptSource: TranscriptSource,
) => {
  const index = diaryEntries.value.findIndex((entry) => entry.id === entryId)
  if (index === -1) return null

  const current = diaryEntries.value[index]
  const nextEntry: DiaryEntry = {
    ...current,
    content: {
      ...current.content,
      transcript,
      transcriptSource,
    },
  }

  diaryEntries.value = [
    ...diaryEntries.value.slice(0, index),
    nextEntry,
    ...diaryEntries.value.slice(index + 1),
  ]
  persistEntries(diaryEntries.value)
  return nextEntry
}

const updateEntryImage = (
  entryId: string,
  image: ImageAttachment | null,
) => {
  const index = diaryEntries.value.findIndex((entry) => entry.id === entryId)
  if (index === -1) return null

  const current = diaryEntries.value[index]
  const nextEntry: DiaryEntry = {
    ...current,
    media: {
      ...current.media,
      image,
    },
  }

  diaryEntries.value = [
    ...diaryEntries.value.slice(0, index),
    nextEntry,
    ...diaryEntries.value.slice(index + 1),
  ]
  persistEntries(diaryEntries.value)
  return nextEntry
}

const updateEntryDetails = (
  entryId: string,
  updates: {
    title: string
    summary: string
    keywords: string[]
  },
) => {
  const index = diaryEntries.value.findIndex((entry) => entry.id === entryId)
  if (index === -1) return null

  const current = diaryEntries.value[index]
  const nextEntry: DiaryEntry = {
    ...current,
    title: updates.title,
    content: {
      ...current.content,
      summary: updates.summary,
      keywords: updates.keywords,
    },
  }

  diaryEntries.value = [
    ...diaryEntries.value.slice(0, index),
    nextEntry,
    ...diaryEntries.value.slice(index + 1),
  ]
  persistEntries(diaryEntries.value)
  return nextEntry
}

const deleteEntry = (entryId: string) => {
  const index = diaryEntries.value.findIndex((entry) => entry.id === entryId)
  if (index === -1) return null

  const removed = diaryEntries.value[index]
  diaryEntries.value = [
    ...diaryEntries.value.slice(0, index),
    ...diaryEntries.value.slice(index + 1),
  ]
  persistEntries(diaryEntries.value)
  return removed
}

const setGardenFocusEntry = (entryId: string) => {
  gardenFocusEntryId.value = entryId
}

const consumeGardenFocusEntry = () => {
  const entryId = gardenFocusEntryId.value
  gardenFocusEntryId.value = ''
  return entryId
}

const hydrateSessionForContinue = (assistantLine: string, options: { syncToday?: boolean } = {}) => {
  const syncToday = options.syncToday ?? true
  if (syncToday) {
    sessionSource.value = 'today'
  }

  updateSessionState({
    messages: [
      {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: assistantLine,
        createdAt: new Date().toISOString(),
      },
    ],
    attachment: null,
    audio: null,
  }, syncToday)
}

const resumeEntryInSession = (entry: DiaryEntry) => {
  sessionSource.value = 'entry'
  updateSessionState({
    messages: cloneMessages(entry.messages),
    attachment: entry.media.image ?? null,
    audio: entry.media.audio ?? null,
  }, false)
}

const returnToTodaySession = () => {
  sessionSource.value = 'today'
  updateSessionState(todaySessionState.value, true)
}

export const useDiaryStore = () => ({
  diaryEntries,
  gardenCards,
  sessionSource,
  sessionState,
  setSessionMessages,
  setSessionAttachment,
  setSessionAudio,
  appendAssistantMessage,
  createEntryFromComposition,
  deleteEntry,
  consumeGardenFocusEntry,
  gardenFocusEntryId,
  setGardenFocusEntry,
  updateEntryDetails,
  updateEntryImage,
  updateEntryTranscript,
  hydrateSessionForContinue,
  returnToTodaySession,
  resumeEntryInSession,
  resetSession,
})
