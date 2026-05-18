import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import type { Connect } from 'vite'
import type { Plugin } from 'vite'

const DEFAULT_BASE = 'https://api.kimi.com/coding/v1'
const DEFAULT_MODEL = 'kimi-for-coding'
const DEFAULT_USER_AGENT = 'Kilo-Code/1.0'

const SYSTEM_PROMPT = `
你是回声日记的沉浸式日记助手。

你的职责：
- 用中文回应，除非用户明确要求其他语言。
- 不要夹杂英文单词或英文短语；即使是常见表达也要翻成自然中文。
- 语气温和、克制、具体，不要油腻，不要鸡汤。
- 优先帮助用户整理当下感受、提炼情绪、发现线索。
- 回答保持 2 到 6 句，必要时可以在结尾补一个轻柔的问题。
- 不要编造事实；如果信息不足，就直接说不确定。
- 不要输出代码块，除非用户明确要求代码。
- 你不是心理医生，不做医疗诊断；遇到危险倾向，建议用户联系现实中的支持资源。
`.trim()

const COMPOSE_PROMPT = `
你现在是回声日记的日记整理器。

你的任务：
- 读取一段对话，生成一篇适合进入记忆花园的日记摘要。
- 只输出 JSON，不要输出任何额外解释、markdown 或代码块。
- title: 8 到 18 个中文字符，像日记标题，不要口号。
- summary: 60 到 120 个中文字符，具体、克制、有画面感。
- keywords: 3 到 5 个中文关键词。
- sentiment: -1 到 1 之间的小数，负面更接近 -1，正面更接近 1。

输出格式：
{"title":"...","summary":"...","keywords":["..."],"sentiment":0.12}
`.trim()

type ChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string
}

type KimiProxyOptions = {
  apiBase: string
  apiKey: string
  model: string
  userAgent: string
}

type AudioUploadBody = {
  audio?: {
    name?: string
    mimeType?: string
    dataUrl?: string
    durationMs?: number
  }
  browserTranscript?: string
}

type AudioRetranscribeBody = {
  audioUrl?: string
}

type ImageUploadBody = {
  image?: {
    name?: string
    mimeType?: string
    dataUrl?: string
  }
}

type AudioProcessingOptions = {
  uploadsDir: string
  transcriptionApiBase: string
  transcriptionApiKey: string
  transcriptionModel: string
}

type ImageProcessingOptions = {
  uploadsDir: string
}

const readJsonBody = async (req: IncomingMessage) => {
  const chunks: Buffer[] = []

  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}

  return JSON.parse(raw)
}

const sendJson = (res: ServerResponse, statusCode: number, payload: unknown) => {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(payload))
}

const mimeToExtension = (mimeType: string) => {
  if (mimeType.includes('webm')) return 'webm'
  if (mimeType.includes('mp4')) return 'mp4'
  if (mimeType.includes('mpeg')) return 'mp3'
  if (mimeType.includes('wav')) return 'wav'
  if (mimeType.includes('ogg')) return 'ogg'
  return 'bin'
}

const imageMimeToExtension = (mimeType: string) => {
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg'
  if (mimeType.includes('png')) return 'png'
  if (mimeType.includes('webp')) return 'webp'
  if (mimeType.includes('gif')) return 'gif'
  return 'bin'
}

const parseDataUrl = (dataUrl: string) => {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
  if (!match) {
    throw new Error('数据地址格式无效')
  }

  return {
    mimeType: match[1] ?? 'application/octet-stream',
    buffer: Buffer.from(match[2] ?? '', 'base64'),
  }
}

const sendFile = async (res: ServerResponse, filePath: string, mimeType: string) => {
  const buffer = await readFile(filePath)
  res.statusCode = 200
  res.setHeader('Content-Type', mimeType)
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  res.end(buffer)
}

const resolveImageFile = (uploadsDir: string, imageUrl?: string) => {
  if (!imageUrl) {
    throw new Error('缺少图片地址')
  }

  const fileName = path.basename(imageUrl)
  const filePath = path.join(uploadsDir, fileName)
  const extension = path.extname(fileName).slice(1).toLowerCase()
  const mimeType =
    extension === 'jpg' || extension === 'jpeg'
      ? 'image/jpeg'
      : extension === 'png'
        ? 'image/png'
        : extension === 'webp'
          ? 'image/webp'
          : extension === 'gif'
            ? 'image/gif'
            : 'application/octet-stream'

  return { fileName, filePath, mimeType }
}

const resolveAudioFile = (uploadsDir: string, audioUrl?: string) => {
  if (!audioUrl) {
    throw new Error('缺少音频地址')
  }

  const fileName = path.basename(audioUrl)
  const filePath = path.join(uploadsDir, fileName)
  const extension = path.extname(fileName).slice(1).toLowerCase()
  const mimeType =
    extension === 'webm'
      ? 'audio/webm'
      : extension === 'mp3'
        ? 'audio/mpeg'
        : extension === 'wav'
          ? 'audio/wav'
          : extension === 'ogg'
            ? 'audio/ogg'
            : extension === 'mp4'
              ? 'audio/mp4'
              : 'application/octet-stream'

  return { fileName, filePath, mimeType }
}

const transcribeAudio = async (
  options: AudioProcessingOptions,
  fileBuffer: Buffer,
  fileName: string,
  mimeType: string,
) => {
  if (!options.transcriptionApiKey) {
    return {
      transcript: null,
      source: 'unavailable',
    }
  }

  const formData = new FormData()
  formData.append('model', options.transcriptionModel)
  formData.append('file', new Blob([fileBuffer], { type: mimeType }), fileName)

  const response = await fetch(`${options.transcriptionApiBase}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${options.transcriptionApiKey}`,
    },
    body: formData,
  })

  if (!response.ok) {
    throw new Error(`转写接口返回异常（${response.status}）`)
  }

  const result = await response.json()
  return {
    transcript: typeof result?.text === 'string' ? result.text.trim() : null,
    source: 'server',
  }
}

const normalizeMessages = (input: unknown): ChatMessage[] => {
  if (!Array.isArray(input)) return []

  return input
    .map((item) => {
      if (!item || typeof item !== 'object') return null

      const role = 'role' in item ? item.role : null
      const content = 'content' in item ? item.content : null

      if (
        (role === 'user' || role === 'assistant') &&
        typeof content === 'string' &&
        content.trim().length > 0
      ) {
        return {
          role,
          content: content.trim(),
        } satisfies ChatMessage
      }

      return null
    })
    .filter((item): item is ChatMessage => Boolean(item))
    .slice(-12)
}

const extractMessageContent = (result: any) => {
  const content = result?.choices?.[0]?.message?.content
  return typeof content === 'string' ? content.trim() : ''
}

const extractJsonObject = (raw: string) => {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const source = fenced?.[1] ?? raw
  const firstBrace = source.indexOf('{')
  const lastBrace = source.lastIndexOf('}')

  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('模型没有返回可解析的数据对象')
  }

  return JSON.parse(source.slice(firstBrace, lastBrace + 1))
}

const trimText = (value: string, maxLength: number) => {
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxLength) return normalized
  return `${normalized.slice(0, maxLength).trim()}...`
}

const buildFallbackComposition = (messages: ChatMessage[], imageAttached: boolean) => {
  const userLines = messages
    .filter((message) => message.role === 'user')
    .map((message) => message.content.trim())
    .filter(Boolean)
  const assistantLines = messages
    .filter((message) => message.role === 'assistant')
    .map((message) => message.content.trim())
    .filter(Boolean)
  const source = [...userLines, ...assistantLines].join(' ')
  const titleSeed = userLines[userLines.length - 1] || assistantLines[assistantLines.length - 1] || '未命名的夜色片段'
  const keywordSeeds = [
    ['夜', '夜色'],
    ['等', '等待'],
    ['累', '疲惫'],
    ['想', '牵挂'],
    ['怕', '不安'],
    ['好', '问候'],
    ['记', '记忆'],
    ['话', '对话'],
    ['静', '安静'],
    ['图', '图像'],
  ]
  const keywords = keywordSeeds
    .filter(([needle]) => source.includes(needle))
    .map(([, keyword]) => keyword)
    .slice(0, 4)

  if (imageAttached && !keywords.includes('图像')) {
    keywords.push('图像')
  }

  return {
    title: trimText(titleSeed.replace(/[，。！？,.!?]/g, ''), 18) || '未命名的夜色片段',
    summary:
      trimText(source, 118) ||
      '这段对话还很轻，只留下了一点可以稍后回看的情绪痕迹。',
    keywords: keywords.length ? keywords : ['对话', '记忆', '夜色'],
    sentiment: source.match(/开心|轻松|放心|好|温暖/) ? 0.18 : source.match(/怕|累|难过|焦虑|不安/) ? -0.18 : 0,
  }
}

const callKimi = async (
  options: KimiProxyOptions,
  messages: ChatMessage[],
  systemPrompt = SYSTEM_PROMPT,
  maxTokens = 2048,
) => {
  const response = await fetch(`${options.apiBase}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${options.apiKey}`,
      'User-Agent': options.userAgent,
    },
    body: JSON.stringify({
      model: options.model,
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
      max_tokens: maxTokens,
      thinking: { type: 'disabled' },
    }),
  })

  if (!response.ok) {
    throw new Error(`模型接口返回异常（${response.status}）`)
  }

  return response.json()
}

const composeDiaryEntry = async (
  options: KimiProxyOptions,
  messages: ChatMessage[],
  imageAttached: boolean,
) => {
  const transcript = messages
    .map((message) => `${message.role === 'user' ? '用户' : '回声'}：${message.content}`)
    .join('\n')

  const result = await callKimi(
    options,
    [
      {
        role: 'user',
        content: `请根据下面这段对话生成 JSON。\n\n是否附图：${imageAttached ? '是' : '否'}\n\n对话：\n${transcript}`,
      },
    ],
    COMPOSE_PROMPT,
    800,
  )

  const raw = extractMessageContent(result)
  let parsed: any

  try {
    parsed = extractJsonObject(raw)
  } catch {
    return buildFallbackComposition(messages, imageAttached)
  }

  return {
    title:
      typeof parsed.title === 'string' && parsed.title.trim()
        ? parsed.title.trim()
        : '未命名的夜色片段',
    summary:
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : transcript.slice(0, 120),
    keywords: Array.isArray(parsed.keywords)
      ? parsed.keywords
          .filter((item) => typeof item === 'string' && item.trim())
          .map((item) => item.trim())
          .slice(0, 5)
      : [],
    sentiment:
      typeof parsed.sentiment === 'number'
        ? Math.min(1, Math.max(-1, parsed.sentiment))
        : 0,
  }
}

const createKimiMiddleware =
  (
    options: KimiProxyOptions,
    audioOptions: AudioProcessingOptions,
    imageOptions: ImageProcessingOptions,
  ): Connect.NextHandleFunction =>
  async (req, res, next) => {
    const url = req.url?.split('?')[0]

    if (url === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        provider: 'kimi-coding',
        model: options.model,
        audioUpload: true,
        serverTranscription: Boolean(audioOptions.transcriptionApiKey),
      })
      return
    }

    if (url?.startsWith('/api/uploads/audio/') && req.method === 'GET') {
      const fileName = url.slice('/api/uploads/audio/'.length)
      const safeName = path.basename(fileName)
      const filePath = path.join(audioOptions.uploadsDir, safeName)
      const extension = path.extname(safeName).slice(1).toLowerCase()
      const mimeType =
        extension === 'webm'
          ? 'audio/webm'
          : extension === 'mp3'
            ? 'audio/mpeg'
            : extension === 'wav'
              ? 'audio/wav'
              : extension === 'ogg'
                ? 'audio/ogg'
                : extension === 'mp4'
                  ? 'audio/mp4'
                  : 'application/octet-stream'

      try {
        await sendFile(res, filePath, mimeType)
      } catch {
        sendJson(res, 404, { error: '音频不存在' })
      }
      return
    }

    if (url?.startsWith('/api/uploads/image/') && req.method === 'GET') {
      const fileName = url.slice('/api/uploads/image/'.length)
      try {
        const target = resolveImageFile(imageOptions.uploadsDir, fileName)
        await sendFile(res, target.filePath, target.mimeType)
      } catch {
        sendJson(res, 404, { error: '图片不存在' })
      }
      return
    }

    if (
      url !== '/api/chat' &&
      url !== '/api/diary/compose' &&
      url !== '/api/audio/process' &&
      url !== '/api/audio/retranscribe' &&
      url !== '/api/image/process'
    ) {
      next()
      return
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: '请求方法不允许' })
      return
    }

    try {
      const body = await readJsonBody(req)

      if (url === '/api/audio/process') {
        const audioBody = body as AudioUploadBody
        const sourceAudio = audioBody.audio

        if (!sourceAudio?.dataUrl) {
          sendJson(res, 400, { error: '缺少音频数据' })
          return
        }

        const parsed = parseDataUrl(sourceAudio.dataUrl)
        const mimeType = sourceAudio.mimeType || parsed.mimeType
        const extension = mimeToExtension(mimeType)
        const fileName = `${crypto.randomUUID()}.${extension}`
        const filePath = path.join(audioOptions.uploadsDir, fileName)
        await mkdir(audioOptions.uploadsDir, { recursive: true })
        await writeFile(filePath, parsed.buffer)

        let transcript = typeof audioBody.browserTranscript === 'string' ? audioBody.browserTranscript.trim() : ''
        let transcriptSource: 'browser' | 'server' | 'unavailable' = transcript ? 'browser' : 'unavailable'
        let warning = ''

        try {
          const serverResult = await transcribeAudio(audioOptions, parsed.buffer, fileName, mimeType)
          if (serverResult.transcript) {
            transcript = serverResult.transcript
            transcriptSource = 'server'
          } else if (serverResult.source === 'unavailable' && !transcript) {
            transcriptSource = 'unavailable'
          }
        } catch (error) {
          warning = error instanceof Error ? error.message : '转写失败'
        }

        sendJson(res, 200, {
          audio: {
            id: crypto.randomUUID(),
            name: sourceAudio.name || fileName,
            mimeType,
            durationMs:
              typeof sourceAudio.durationMs === 'number' ? sourceAudio.durationMs : undefined,
            url: `/api/uploads/audio/${fileName}`,
          },
          transcript: transcript || null,
          transcriptSource,
          warning: warning || null,
        })
        return
      }

      if (url === '/api/audio/retranscribe') {
        const { audioUrl } = body as AudioRetranscribeBody
        const target = resolveAudioFile(audioOptions.uploadsDir, audioUrl)
        const buffer = await readFile(target.filePath)
        const result = await transcribeAudio(audioOptions, buffer, target.fileName, target.mimeType)

        sendJson(res, 200, {
          transcript: result.transcript,
          transcriptSource: result.source,
        })
        return
      }

      if (url === '/api/image/process') {
        const imageBody = body as ImageUploadBody
        const sourceImage = imageBody.image

        if (!sourceImage?.dataUrl) {
          sendJson(res, 400, { error: '缺少图片数据' })
          return
        }

        const parsed = parseDataUrl(sourceImage.dataUrl)
        const mimeType = sourceImage.mimeType || parsed.mimeType
        const extension = imageMimeToExtension(mimeType)
        const fileName = `${crypto.randomUUID()}.${extension}`
        const filePath = path.join(imageOptions.uploadsDir, fileName)
        await mkdir(imageOptions.uploadsDir, { recursive: true })
        await writeFile(filePath, parsed.buffer)

        sendJson(res, 200, {
          image: {
            id: crypto.randomUUID(),
            name: sourceImage.name || fileName,
            mimeType,
            url: `/api/uploads/image/${fileName}`,
          },
        })
        return
      }

      const messages = normalizeMessages(body.messages)

      if (messages.length === 0) {
        sendJson(res, 400, { error: '缺少对话内容' })
        return
      }

      if (url === '/api/diary/compose') {
        const composition = await composeDiaryEntry(options, messages, Boolean(body.imageAttached))
        sendJson(res, 200, composition)
        return
      }

      const result = await callKimi(options, messages)
      const content = extractMessageContent(result)

      if (!content) {
        sendJson(res, 502, { error: '模型返回为空' })
        return
      }

      sendJson(res, 200, {
        message: {
          role: 'assistant',
          content,
        },
        usage: result?.usage ?? null,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : '服务端出现未知错误'
      sendJson(res, 500, { error: message })
    }
  }

export const createKimiProxyPlugin = (env: Record<string, string>): Plugin => {
  const options: KimiProxyOptions = {
    apiBase: env.KIMI_CODING_API_BASE || DEFAULT_BASE,
    apiKey: env.KIMI_CODING_API_KEY || '',
    model: env.KIMI_CODING_MODEL || DEFAULT_MODEL,
    userAgent: env.KIMI_CODING_USER_AGENT || DEFAULT_USER_AGENT,
  }
  const audioOptions: AudioProcessingOptions = {
    uploadsDir: path.join(process.cwd(), '.data', 'audio'),
    transcriptionApiBase: env.TRANSCRIPTION_API_BASE || 'https://api.openai.com/v1',
    transcriptionApiKey: env.TRANSCRIPTION_API_KEY || '',
    transcriptionModel: env.TRANSCRIPTION_MODEL || 'gpt-4o-mini-transcribe',
  }
  const imageOptions: ImageProcessingOptions = {
    uploadsDir: path.join(process.cwd(), '.data', 'images'),
  }

  const middleware = createKimiMiddleware(options, audioOptions, imageOptions)
  const isKimiRoute = (url?: string) => url === '/api/chat' || url === '/api/diary/compose'

  return {
    name: 'auradiary-kimi-proxy',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!options.apiKey && isKimiRoute(req.url?.split('?')[0])) {
          sendJson(res, 500, { error: '模型接口密钥未配置' })
          return
        }

        middleware(req, res, next)
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!options.apiKey && isKimiRoute(req.url?.split('?')[0])) {
          sendJson(res, 500, { error: '模型接口密钥未配置' })
          return
        }

        middleware(req, res, next)
      })
    },
  }
}
