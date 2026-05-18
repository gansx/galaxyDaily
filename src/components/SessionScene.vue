<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useDiaryStore } from '../stores/diaryStore'
import { blobToAudioAttachment, fileToAttachment } from '../utils/image'
import type { AudioAttachment, ImageAttachment, SessionMessage, TranscriptSource } from '../types'
import FloatingInput from './FloatingInput.vue'
import ParticleCore from './ParticleCore.vue'

type SessionMode = 'idle' | 'listening' | 'processing' | 'replying'

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean
  readonly 0: {
    readonly transcript: string
  }
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number
  readonly results: ArrayLike<SpeechRecognitionResultLike>
}

interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: Event & { error?: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

const REQUEST_TIMEOUT_MS = 25000

const emit = defineEmits<{
  openGarden: []
}>()

const sessionMode = ref<SessionMode>('idle')
const audioLevel = ref(0)
const audioBands = ref<[number, number, number]>([0, 0, 0])
const waveformPhase = ref(0)
const draft = ref('')
const isSending = ref(false)
const isSaving = ref(false)
const sendError = ref('')
const saveError = ref('')
const lastSavedTitle = ref('')
const voiceTranscript = ref('')
const audioStatus = ref('')
const imageStatus = ref('')
const currentTranscriptSource = ref<TranscriptSource>('unavailable')
const fileInputRef = ref<HTMLInputElement | null>(null)

const {
  returnToTodaySession,
  sessionState,
  sessionSource,
  setSessionMessages,
  setSessionAttachment,
  setSessionAudio,
  createEntryFromComposition,
  hydrateSessionForContinue,
  setGardenFocusEntry,
} = useDiaryStore()

const createMessage = (role: SessionMessage['role'], content: string): SessionMessage => ({
  id: crypto.randomUUID(),
  role,
  content,
  createdAt: new Date().toISOString(),
})

const messages = computed(() => sessionState.value.messages)
const attachment = computed(() => sessionState.value.attachment)
const sessionAudio = computed(() => sessionState.value.audio)
const isViewingHistorySession = computed(() => sessionSource.value === 'entry')
const hasSavableConversation = computed(
  () => messages.value.some((message) => message.role === 'user') || Boolean(sessionAudio.value),
)
const speechRecognitionSupported = computed(() => {
  if (typeof window === 'undefined') return false
  return Boolean(
    (window as Window & { SpeechRecognition?: SpeechRecognitionCtor }).SpeechRecognition ||
      (window as Window & { webkitSpeechRecognition?: SpeechRecognitionCtor }).webkitSpeechRecognition,
  )
})

const latestAssistantLine = computed(() => {
  const assistant = [...messages.value].reverse().find((message) => message.role === 'assistant')
  return assistant?.content ?? ''
})

const latestExchange = computed(() => {
  let lastUserIndex = -1
  for (let index = messages.value.length - 1; index >= 0; index -= 1) {
    if (messages.value[index]?.role === 'user') {
      lastUserIndex = index
      break
    }
  }

  if (lastUserIndex === -1) {
    return {
      user: '',
      assistant: latestAssistantLine.value,
    }
  }

  const user = messages.value[lastUserIndex]?.content ?? ''
  let assistant = ''

  for (let index = messages.value.length - 1; index > lastUserIndex; index -= 1) {
    const message = messages.value[index]
    if (message?.role === 'assistant') {
      assistant = message.content
      break
    }
  }

  return {
    user,
    assistant,
  }
})

const hasLiveExchange = computed(() => Boolean(latestExchange.value.user || latestExchange.value.assistant))

const visibleMessages = computed(() => messages.value.slice(-4))

const composeSourceMessages = computed(() => {
  if (messages.value.some((message) => message.role === 'user')) {
    return messages.value
  }

  if (sessionAudio.value) {
    return [
      ...messages.value,
      createMessage('user', '一段语音已经被保存下来，但这次浏览器没有成功完成转写。请根据这段未转写的语音，生成一篇偏克制的记录。'),
    ]
  }

  return messages.value
})

const trimLine = (text: string, max = 78) =>
  text.length > max ? `${text.slice(0, max).trimEnd()}...` : text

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
    return '请求超时了，模型暂时没有回应。请再发送一次。'
  }

  if (error.name === 'NotAllowedError') {
    return '浏览器没有麦克风权限，请允许录音后再试。'
  }

  if (error.name === 'NotFoundError') {
    return '没有找到可用的麦克风。'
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

const overlayLine = computed(() => {
  if (isSending.value) {
    return '它正在把你刚写下的句子压成更清晰的一层回声。'
  }

  if (sessionMode.value === 'listening' && voiceTranscript.value) {
    return trimLine(voiceTranscript.value)
  }

  if (isSaving.value) {
    return '它们正在把这一整段对话压成一篇可以回看的日记。'
  }

  if (saveError.value) {
    return trimLine(saveError.value)
  }

  if (lastSavedTitle.value) {
    return `这一段已经被留在花园里：${lastSavedTitle.value}`
  }

  if (imageStatus.value) {
    return trimLine(imageStatus.value)
  }

  if (audioStatus.value) {
    return trimLine(audioStatus.value)
  }

  if (sendError.value) {
    return trimLine(sendError.value)
  }

  if (hasLiveExchange.value) {
    return '这一轮回声已经落下。你可以继续说，也可以把它存进花园。'
  }

  switch (sessionMode.value) {
    case 'listening':
      return '粒子正在接住你的声线，暗处开始起伏。'
    case 'processing':
      return '它们正在向中心回拢，把刚才的波动压成一颗记忆核心。'
    case 'replying':
      return '余波正在慢慢扩散，像一句回答从黑暗里浮出。'
    default:
      return '先让房间安静下来，再决定要不要开口。'
  }
})

const showWhisperLine = computed(() => {
  if (isSending.value || isSaving.value) return true
  if (sessionMode.value === 'listening' && voiceTranscript.value) return true
  if (sendError.value || saveError.value) return true
  if (imageStatus.value || audioStatus.value || lastSavedTitle.value) return true
  return !hasLiveExchange.value
})

const modeLabel = computed(() => {
  switch (sessionMode.value) {
    case 'listening':
      return '聆听中'
    case 'processing':
      return '整理中'
    case 'replying':
      return '回响中'
    default:
      return '待机'
  }
})

const modeMeta = computed(() => {
  switch (sessionMode.value) {
    case 'listening':
      return '按住说话'
    case 'processing':
      return '整理碎片'
    case 'replying':
      return '向外回响'
    default:
      return '等待第一道波动'
  }
})

const inputStatusLine = computed(() => {
  if (isSending.value) {
    return '已发送，正在等回声核心回复。'
  }

  if (sendError.value) {
    return `发送失败：${trimLine(sendError.value, 72)}`
  }

  if (saveError.value) {
    return `保存失败：${trimLine(saveError.value, 72)}`
  }

  return ''
})

const returnToTodayConversation = () => {
  if (releaseHandlerBound) {
    window.removeEventListener('pointerup', stopVoice)
    releaseHandlerBound = false
  }

  speechRecognition?.abort()
  cleanupSpeechRecognition()
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop()
  }
  resetRecorder()
  cleanupAudio()
  returnToTodaySession()
  draft.value = ''
  sendError.value = ''
  saveError.value = ''
  imageStatus.value = ''
  audioStatus.value = ''
  lastSavedTitle.value = ''
  voiceTranscript.value = ''
  currentTranscriptSource.value = 'unavailable'
  enterIdle()
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const waveformBars = computed(() => {
  const [low, mid, high] = audioBands.value
  const phase = waveformPhase.value
  const center = 6
  const oscillation = (offset: number, speed = 1) =>
    (Math.sin(phase * speed + offset) + 1) * 0.5

  let pattern: number[]

  if (sessionMode.value === 'listening') {
    const energy = clamp(audioLevel.value * 1.18, 0, 1)
    const bandPattern = [low, mid, high, mid, low, mid, high, mid, low, mid, high, mid, low]

    pattern = [0.16, 0.24, 0.34, 0.46, 0.62, 0.8, 0.96, 0.8, 0.62, 0.46, 0.34, 0.24, 0.16].map(
      (base, index) => {
        const shimmer = oscillation(index * 0.42, 1.9) * 0.16
        return clamp(base * (0.5 + energy * 0.72) + bandPattern[index] * 0.26 + shimmer, 0.08, 1)
      },
    )
  } else if (sessionMode.value === 'processing') {
    pattern = Array.from({ length: 13 }, (_, index) => {
      const distance = Math.abs(index - center) / center
      const squeeze = 1 - distance
      const breath = oscillation(index * 0.24, 1.2) * 0.08
      return clamp(0.08 + squeeze * 0.58 + breath, 0.08, 0.74)
    })
  } else if (sessionMode.value === 'replying') {
    pattern = Array.from({ length: 13 }, (_, index) => {
      const distance = Math.abs(index - center) / center
      const ripple = 1 - Math.abs(distance - 0.34) / 0.34
      const breath = oscillation(index * 0.3 + 0.8, 1.35) * 0.08
      return clamp(0.1 + Math.max(ripple, 0) * 0.44 + breath, 0.08, 0.66)
    })
  } else {
    pattern = Array.from({ length: 13 }, (_, index) => {
      const distance = Math.abs(index - center) / center
      const core = 1 - distance
      const breath = oscillation(index * 0.36, 0.78) * 0.06
      return clamp(0.05 + core * 0.24 + breath, 0.05, 0.3)
    })
  }

  return pattern.map((scale, index) => {
    const distance = Math.abs(index - center) / center
    return {
      scale,
      width: 3 + (1 - distance) * 2.4,
      opacity: clamp(0.38 + (1 - distance) * 0.52 + audioLevel.value * 0.08, 0.38, 1),
    }
  })
})

let audioContext: AudioContext | null = null
let analyser: AnalyserNode | null = null
let sourceNode: MediaStreamAudioSourceNode | null = null
let mediaStream: MediaStream | null = null
let mediaRecorder: MediaRecorder | null = null
let audioChunks: Blob[] = []
let recordingStartedAt = 0
let levelFrame = 0
let processingTimer: number | null = null
let replyingTimer: number | null = null
let waveformTimer: number | null = null
let releaseHandlerBound = false
let speechRecognition: SpeechRecognitionLike | null = null
let speechEndingPromise: Promise<void> | null = null
let speechEndingResolve: (() => void) | null = null

const supportsMediaRecorder = () =>
  typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined'

const formatAudioDuration = (audio: AudioAttachment | null) => {
  if (!audio?.durationMs) return '语音片段'

  const totalSeconds = Math.max(1, Math.round(audio.durationMs / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = `${totalSeconds % 60}`.padStart(2, '0')
  return minutes > 0 ? `${minutes}:${seconds}` : `0:${seconds}`
}

const clearModeTimers = () => {
  if (processingTimer) {
    window.clearTimeout(processingTimer)
    processingTimer = null
  }

  if (replyingTimer) {
    window.clearTimeout(replyingTimer)
    replyingTimer = null
  }
}

const stopAudioLoop = () => {
  cancelAnimationFrame(levelFrame)
  levelFrame = 0
}

const cleanupAudio = () => {
  stopAudioLoop()
  sourceNode?.disconnect()
  analyser?.disconnect()
  mediaStream?.getTracks().forEach((track) => track.stop())
  sourceNode = null
  analyser = null
  mediaStream = null
  audioLevel.value = 0
  audioBands.value = [0, 0, 0]
}

const resetRecorder = () => {
  if (mediaRecorder) {
    mediaRecorder.ondataavailable = null
    mediaRecorder.onstop = null
    mediaRecorder.onerror = null
  }

  mediaRecorder = null
  audioChunks = []
  recordingStartedAt = 0
}

const startRecording = () => {
  if (!mediaStream || !supportsMediaRecorder()) return

  try {
    resetRecorder()

    const nextRecorder = new MediaRecorder(mediaStream, {
      mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm',
    })

    audioChunks = []
    recordingStartedAt = Date.now()
    nextRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        audioChunks.push(event.data)
      }
    }

    mediaRecorder = nextRecorder
    nextRecorder.start()
  } catch {
    resetRecorder()
  }
}

const stopRecording = () =>
  new Promise<AudioAttachment | null>((resolve) => {
    if (!mediaRecorder || mediaRecorder.state === 'inactive') {
      resetRecorder()
      resolve(null)
      return
    }

    const recorder = mediaRecorder
    recorder.onstop = async () => {
      try {
        const blob = new Blob(audioChunks, {
          type: recorder.mimeType || 'audio/webm',
        })

        if (blob.size === 0) {
          resetRecorder()
          resolve(null)
          return
        }

        const attachment = await blobToAudioAttachment(blob, {
          durationMs: recordingStartedAt ? Date.now() - recordingStartedAt : undefined,
        })
        resetRecorder()
        resolve(attachment)
      } catch {
        resetRecorder()
        resolve(null)
      }
    }

    recorder.onerror = () => {
      resetRecorder()
      resolve(null)
    }

    recorder.stop()
  })

const processRecordedAudio = async (
  audio: AudioAttachment,
  browserTranscript: string,
): Promise<{
  audio: AudioAttachment
  transcript: string
  transcriptSource: string
  warning: string
}> => {
  const response = await postJson('/api/audio/process', {
      audio: {
        name: audio.name,
        mimeType: audio.mimeType,
        dataUrl: audio.dataUrl,
        durationMs: audio.durationMs,
      },
      browserTranscript,
  })

  const result = await readJsonResponse(response)

  if (!response.ok) {
    throw new Error(result?.error || '音频处理失败')
  }

  return {
    audio: {
      ...result.audio,
      dataUrl: result?.audio?.url ? undefined : audio.dataUrl,
    },
    transcript: typeof result?.transcript === 'string' ? result.transcript.trim() : '',
    transcriptSource:
      typeof result?.transcriptSource === 'string' ? result.transcriptSource : 'unavailable',
    warning: typeof result?.warning === 'string' ? result.warning : '',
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

const getSpeechRecognitionCtor = () =>
  (
    (window as Window & { SpeechRecognition?: SpeechRecognitionCtor }).SpeechRecognition ||
    (window as Window & { webkitSpeechRecognition?: SpeechRecognitionCtor }).webkitSpeechRecognition
  ) ?? null

const cleanupSpeechRecognition = () => {
  if (!speechRecognition) return
  speechRecognition.onresult = null
  speechRecognition.onerror = null
  speechRecognition.onend = null
  speechRecognition = null
}

const stopSpeechRecognition = async () => {
  if (!speechRecognition || !speechEndingPromise) return

  speechRecognition.stop()

  const timeout = new Promise<void>((resolve) => {
    window.setTimeout(resolve, 420)
  })

  await Promise.race([speechEndingPromise, timeout])
}

const beginSpeechRecognition = () => {
  const RecognitionCtor = getSpeechRecognitionCtor()
  if (!RecognitionCtor) return

  cleanupSpeechRecognition()
  voiceTranscript.value = ''

  const recognition = new RecognitionCtor()
  recognition.lang = 'zh-CN'
  recognition.interimResults = true
  recognition.continuous = true

  speechEndingPromise = new Promise<void>((resolve) => {
    speechEndingResolve = resolve
  })

  recognition.onresult = (event) => {
    let transcript = ''

    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index]
      const chunk = result?.[0]?.transcript?.trim() ?? ''

      if (chunk) {
        transcript += `${chunk} `
      }
    }

    if (transcript.trim()) {
      voiceTranscript.value = transcript.trim()
    }
  }

  recognition.onerror = (event) => {
    if (event.error && event.error !== 'no-speech' && event.error !== 'aborted') {
      sendError.value = `语音转写失败：${event.error}`
    }
  }

  recognition.onend = () => {
    const resolve = speechEndingResolve
    speechEndingResolve = null
    speechEndingPromise = null
    resolve?.()
    cleanupSpeechRecognition()
  }

  speechRecognition = recognition
  recognition.start()
}

const sampleAudio = () => {
  if (!analyser) return

  const frequencyBuffer = new Uint8Array(analyser.frequencyBinCount)
  analyser.getByteFrequencyData(frequencyBuffer)

  const timeBuffer = new Float32Array(analyser.fftSize)
  analyser.getFloatTimeDomainData(timeBuffer)

  let rmsSum = 0
  for (const sample of timeBuffer) {
    rmsSum += sample * sample
  }
  const rms = Math.sqrt(rmsSum / Math.max(timeBuffer.length, 1))

  const bucketSize = Math.max(1, Math.floor(frequencyBuffer.length / 3))
  const nextBands: [number, number, number] = [0, 0, 0]

  for (let band = 0; band < 3; band += 1) {
    let sum = 0
    let count = 0
    const start = band * bucketSize
    const end = band === 2 ? frequencyBuffer.length : start + bucketSize

    for (let index = start; index < end; index += 1) {
      sum += frequencyBuffer[index] ?? 0
      count += 1
    }

    const average = sum / Math.max(count, 1)
    nextBands[band] = Math.min(1, average / (band === 0 ? 120 : band === 1 ? 104 : 92))
  }

  const averageBand = (nextBands[0] + nextBands[1] + nextBands[2]) / 3
  const normalized = Math.min(1, Math.max(rms * 5.2, averageBand))
  audioLevel.value += (normalized - audioLevel.value) * 0.34
  audioBands.value = [
    audioBands.value[0] + (nextBands[0] - audioBands.value[0]) * 0.32,
    audioBands.value[1] + (nextBands[1] - audioBands.value[1]) * 0.34,
    audioBands.value[2] + (nextBands[2] - audioBands.value[2]) * 0.36,
  ]
  levelFrame = requestAnimationFrame(sampleAudio)
}

const enterIdle = () => {
  sessionMode.value = 'idle'
  clearModeTimers()
}

const scheduleReplyingCooldown = () => {
  clearModeTimers()
  sessionMode.value = 'replying'
  replyingTimer = window.setTimeout(() => {
    enterIdle()
  }, 1800)
}

const sendMessage = async (content: string) => {
  const normalized = content.trim()
  if (!normalized || isSending.value) return

  sendError.value = ''
  saveError.value = ''
  lastSavedTitle.value = ''

  const nextMessages = [...messages.value, createMessage('user', normalized)]
  setSessionMessages(nextMessages)
  isSending.value = true
  clearModeTimers()
  sessionMode.value = 'processing'

  try {
    const response = await postJson('/api/chat', {
      messages: nextMessages.map(({ role, content: messageContent }) => ({
        role,
        content: messageContent,
      })),
    })

    const result = await readJsonResponse(response)

    if (!response.ok) {
      throw new Error(result?.error || '对话请求失败')
    }

    const assistantContent =
      typeof result?.message?.content === 'string'
        ? result.message.content.trim()
        : ''

    if (!assistantContent) {
      throw new Error('模型没有返回内容')
    }

    setSessionMessages([...nextMessages, createMessage('assistant', assistantContent)])
    scheduleReplyingCooldown()
  } catch (error) {
    const message = readableError(error, '连接模型失败了，刚才那段话还没有被接住。')
    sendError.value = message
    setSessionMessages([...nextMessages, createMessage('assistant', `连接有点不稳。${message}`)])
    scheduleReplyingCooldown()
  } finally {
    isSending.value = false
  }
}

const startVoice = async () => {
  if (sessionMode.value === 'listening') return

  clearModeTimers()
  audioStatus.value = ''
  imageStatus.value = ''
  currentTranscriptSource.value = 'unavailable'
  sendError.value = ''
  saveError.value = ''
  lastSavedTitle.value = ''
  voiceTranscript.value = ''

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })

    audioContext = audioContext ?? new AudioContext()
    if (audioContext.state === 'suspended') {
      await audioContext.resume()
    }
    sourceNode = audioContext.createMediaStreamSource(mediaStream)
    analyser = audioContext.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.72
    sourceNode.connect(analyser)

    sessionMode.value = 'listening'

    if (!releaseHandlerBound) {
      window.addEventListener('pointerup', stopVoice)
      releaseHandlerBound = true
    }

    sampleAudio()
    startRecording()
    beginSpeechRecognition()
  } catch (error) {
    sessionMode.value = 'idle'
    sendError.value = readableError(error, '录音暂时没有启动，请再试一次。')
    resetRecorder()
    cleanupAudio()
  }
}

const stopVoice = async () => {
  if (sessionMode.value !== 'listening') return

  if (releaseHandlerBound) {
    window.removeEventListener('pointerup', stopVoice)
    releaseHandlerBound = false
  }

  sessionMode.value = 'processing'
  clearModeTimers()
  const recordedAudioPromise = stopRecording()
  await stopSpeechRecognition()
  cleanupAudio()
  const recordedAudio = await recordedAudioPromise
  const browserTranscript = voiceTranscript.value.trim()
  voiceTranscript.value = ''

  let transcript = browserTranscript

  if (recordedAudio) {
    try {
      const processedAudio = await processRecordedAudio(recordedAudio, browserTranscript)
      setSessionAudio(processedAudio.audio)
      currentTranscriptSource.value =
        processedAudio.transcriptSource === 'server'
          ? 'server'
          : processedAudio.transcriptSource === 'browser'
            ? 'browser'
            : 'unavailable'
      audioStatus.value =
        processedAudio.transcriptSource === 'server'
          ? '音频已上传，服务端完成了转写。'
          : processedAudio.transcriptSource === 'browser'
            ? '音频已上传，当前沿用了浏览器转写结果。'
            : '音频已上传，暂时还没有得到可用转写。'
      if (processedAudio.transcript) {
        transcript = processedAudio.transcript
      } else if (processedAudio.warning) {
        sendError.value = processedAudio.warning
      }
    } catch (error) {
      setSessionAudio(recordedAudio)
      currentTranscriptSource.value = browserTranscript ? 'browser' : 'unavailable'
      audioStatus.value = '录音先留在本地了，还没有完成服务端上传。'
      sendError.value = readableError(error, '音频上传失败，先把录音留在本地了。')
    }
  }

  if (transcript) {
    if (currentTranscriptSource.value === 'unavailable') {
      currentTranscriptSource.value = 'browser'
    }
    draft.value = transcript
    await sendMessage(transcript)
    draft.value = ''
    return
  }

  processingTimer = window.setTimeout(() => {
    processingTimer = null
    if (speechRecognitionSupported.value) {
      sendError.value = '刚才没有清楚地听到内容，你可以再说一次，或者直接输入。'
    } else {
      sendError.value = '当前浏览器不支持内置语音转写，请先用文字输入。'
    }
    scheduleReplyingCooldown()
  }, 460)
}

const sendDraft = async () => {
  const content = draft.value.trim()

  if (!content || isSending.value) return

  if (sessionMode.value === 'listening') {
    await stopVoice()
  }

  draft.value = ''
  await sendMessage(content)
}

const openImagePicker = () => {
  if (isSaving.value) return
  fileInputRef.value?.click()
}

const handleImageChange = async (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]

  if (!file) return

  saveError.value = ''

  try {
    const preparedAttachment = await fileToAttachment(file)
    let nextAttachment = preparedAttachment

    try {
      nextAttachment = await processImageAttachment(preparedAttachment)
      imageStatus.value = '图片已上传到服务端。'
    } catch (error) {
      imageStatus.value = '图片先留在本地了，还没有完成服务端上传。'
      saveError.value = readableError(error, '图片上传失败，先保留本地版本。')
    }

    setSessionAttachment(nextAttachment)
  } catch (error) {
    saveError.value = readableError(error, '图片暂时没有被接住，请再试一次。')
  } finally {
    input.value = ''
  }
}

const removeAttachment = () => {
  setSessionAttachment(null)
  imageStatus.value = ''
}

const removeAudio = () => {
  setSessionAudio(null)
  audioStatus.value = ''
  currentTranscriptSource.value = 'unavailable'
}

const saveCurrentEntry = async () => {
  if (!hasSavableConversation.value || isSaving.value || isSending.value) return

  saveError.value = ''
  lastSavedTitle.value = ''
  isSaving.value = true
  clearModeTimers()
  sessionMode.value = 'processing'

  try {
    const response = await postJson('/api/diary/compose', {
      messages: composeSourceMessages.value.map(({ role, content }) => ({ role, content })),
      imageAttached: Boolean(attachment.value),
    })

    const result = await readJsonResponse(response)

    if (!response.ok) {
      throw new Error(result?.error || '日记整理失败')
    }

    const entry = createEntryFromComposition({
      title: typeof result?.title === 'string' ? result.title.trim() : '未命名的夜色片段',
      summary: typeof result?.summary === 'string' ? result.summary.trim() : latestAssistantLine.value,
      keywords: Array.isArray(result?.keywords)
        ? result.keywords.filter((item: unknown) => typeof item === 'string').slice(0, 5)
        : [],
      sentiment: typeof result?.sentiment === 'number' ? result.sentiment : 0,
      transcriptSource: currentTranscriptSource.value,
      messages: composeSourceMessages.value,
      image: attachment.value as ImageAttachment | null,
      audio: sessionAudio.value as AudioAttachment | null,
    })

    lastSavedTitle.value = entry.title
    audioStatus.value = entry.media.audio?.url
      ? '这一篇已经带着服务端音频一起被留进花园。'
      : ''
    setGardenFocusEntry(entry.id)
    hydrateSessionForContinue(`我已经把《${entry.title}》留在今天的花园里了。要不要继续开一段新的对话？`, {
      syncToday: !isViewingHistorySession.value,
    })
    draft.value = ''
    currentTranscriptSource.value = 'unavailable'
    scheduleReplyingCooldown()
    emit('openGarden')
  } catch (error) {
    saveError.value = readableError(error, '保存这一段对话时出了点问题。')
    scheduleReplyingCooldown()
  } finally {
    isSaving.value = false
  }
}

onBeforeUnmount(() => {
  clearModeTimers()
  if (waveformTimer) {
    window.clearInterval(waveformTimer)
    waveformTimer = null
  }
  if (releaseHandlerBound) {
    window.removeEventListener('pointerup', stopVoice)
    releaseHandlerBound = false
  }
  speechRecognition?.abort()
  cleanupSpeechRecognition()
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop()
  }
  resetRecorder()
  cleanupAudio()
})

onMounted(() => {
  waveformTimer = window.setInterval(() => {
    waveformPhase.value += 0.24
  }, 72)
})
</script>

<template>
  <section
    class="scene scene-session"
    :class="[`is-${sessionMode}`, { 'has-live-exchange': hasLiveExchange }]"
  >
    <ParticleCore :mode="sessionMode" :audio-level="audioLevel" :audio-bands="audioBands" />

    <div class="session-hud">
      <div class="session-mini-nav">
        <span>对话</span>
        <span>记忆</span>
        <span>语音</span>
        <span>存档</span>
      </div>
      <div class="session-presence">
        <span class="session-presence-dot"></span>
        回声核心
      </div>
    </div>

    <div v-if="isViewingHistorySession" class="session-history-banner">
      <div>
        <p class="session-history-kicker">历史记忆上下文</p>
        <p class="session-history-copy">你现在接着一篇旧记忆在说话，不是今天这轮。</p>
      </div>
      <button class="session-history-button" type="button" @click="returnToTodayConversation">
        回到今天对话
      </button>
    </div>

    <div class="session-atlas">
      <p class="session-kicker">聆听场</p>
      <h1>让粒子先呼吸，再决定要不要说话。</h1>
      <p class="session-description">
        这一页不再把中间做成组件，而是让粒子场自己承担情绪和状态。
      </p>
    </div>

    <div class="session-status-panel">
      <p class="orbit-label">当前状态</p>
      <p class="orbit-line">{{ modeLabel }}</p>
      <p class="orbit-meta">{{ modeMeta }}</p>
      <p v-if="speechRecognitionSupported" class="orbit-meta">语音识别已就绪</p>
      <p v-if="supportsMediaRecorder()" class="orbit-meta">录音已就绪</p>
    </div>

    <div v-if="showWhisperLine" class="session-whisper-line">
      <p class="session-whisper-kicker">夜间记录</p>
      <p>{{ overlayLine }}</p>
    </div>

    <section
      v-if="hasLiveExchange"
      class="session-live-exchange"
      aria-live="polite"
    >
      <p class="session-kicker">当前回合</p>
      <article v-if="latestExchange.user" class="session-live-bubble role-user">
        <span>你</span>
        <p>{{ latestExchange.user }}</p>
      </article>
      <article
        v-if="latestExchange.assistant || isSending"
        class="session-live-bubble role-assistant"
      >
        <span>回声</span>
        <p>{{ latestExchange.assistant || '正在整理你的句子...' }}</p>
      </article>
      <button
        class="session-live-save"
        :disabled="!hasSavableConversation || isSaving || isSending"
        type="button"
        @click="saveCurrentEntry"
      >
        {{ isSaving ? '存入中...' : '存入花园' }}
      </button>
    </section>

    <div class="session-whisper-stack">
      <p class="session-kicker">低语碎片</p>
      <div class="whisper-column">
        <article
          v-for="message in visibleMessages"
          :key="message.id"
          class="session-whisper-card"
          :class="`role-${message.role}`"
        >
          {{ message.content }}
        </article>
      </div>
    </div>

    <div class="session-side-chips">
      <button
        class="session-chip-button"
        :disabled="!hasSavableConversation || isSaving || isSending"
        type="button"
        @click="saveCurrentEntry"
      >
        {{ isSaving ? '存入中...' : '存入花园' }}
      </button>
      <span v-if="attachment">{{ attachment.name }}</span>
      <span v-if="attachment?.url">服务端图片</span>
      <span v-if="sessionAudio">{{ formatAudioDuration(sessionAudio) }}</span>
      <span v-if="sessionAudio?.url">服务端音频</span>
      <button
        v-if="attachment"
        class="session-chip-button is-secondary"
        type="button"
        :disabled="isSaving"
        @click="removeAttachment"
      >
        移除图片
      </button>
      <button
        v-if="sessionAudio"
        class="session-chip-button is-secondary"
        type="button"
        :disabled="isSaving"
        @click="removeAudio"
      >
        移除音频
      </button>
    </div>

    <input
      ref="fileInputRef"
      class="garden-test-input"
      hidden
      type="file"
      accept="image/*"
      @change="handleImageChange"
    />

    <FloatingInput
      :draft="draft"
      :disabled="isSending || isSaving"
      :sending="isSending"
      :show-voice="false"
      @update-draft="draft = $event"
      @send="sendDraft"
      @image-pick="openImagePicker"
    />

    <Transition name="memory-caption">
      <p v-if="inputStatusLine" class="session-input-status" aria-live="polite">
        {{ inputStatusLine }}
      </p>
    </Transition>

    <div class="session-signal-dock">
      <button
        class="session-signal-wave"
        :class="`is-${sessionMode}`"
        type="button"
        aria-label="开始说话"
        :disabled="isSending || isSaving"
        @pointerdown.prevent="startVoice"
        @pointerup.prevent="stopVoice"
        @pointerleave="stopVoice"
      >
        <span class="session-signal-wave-trace" aria-hidden="true"></span>
        <span class="session-signal-wave-bars" aria-hidden="true">
          <span
            v-for="(bar, index) in waveformBars"
            :key="index"
            class="session-signal-wave-bar"
            :style="{
              '--bar-scale': `${bar.scale}`,
              '--bar-width': `${bar.width}px`,
              '--bar-opacity': `${bar.opacity}`,
            }"
          ></span>
        </span>
        <span class="session-signal-wave-readout">
          <span class="session-signal-wave-state">{{ modeLabel }}</span>
          <span class="session-signal-wave-input">{{ Math.round(audioLevel * 100) }}</span>
        </span>
      </button>
    </div>
  </section>
</template>
