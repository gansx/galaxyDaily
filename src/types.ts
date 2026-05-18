export type ViewMode = 'session' | 'garden'

export type MessageRole = 'user' | 'assistant'
export type TranscriptSource = 'browser' | 'server' | 'unavailable'

export interface SessionMessage {
  id: string
  role: MessageRole
  content: string
  createdAt?: string
}

export interface ImageAttachment {
  id: string
  name: string
  mimeType: string
  dataUrl?: string
  url?: string
}

export interface AudioAttachment {
  id: string
  name: string
  mimeType: string
  dataUrl?: string
  url?: string
  durationMs?: number
}

export interface DiaryContent {
  transcript: string
  summary: string
  keywords: string[]
  sentiment: number
  transcriptSource?: TranscriptSource
}

export interface DiaryEntrySpatial {
  x: number
  y: number
  size: number
  angleX: number
  angleY: number
}

export interface DiaryEntry {
  id: string
  timestamp: string
  title: string
  subtitle: string
  mood: string
  accent: string
  content: DiaryContent
  media: {
    image?: ImageAttachment | null
    audio?: AudioAttachment | null
  }
  spatial: DiaryEntrySpatial
  messages: SessionMessage[]
}

export interface SessionState {
  messages: SessionMessage[]
  attachment: ImageAttachment | null
  audio: AudioAttachment | null
}

export interface DiaryCard {
  id: string
  date: string
  title: string
  subtitle: string
  summary: string
  keywords: string[]
  mood: string
  image?: string
  accent: string
  angleX: number
  angleY: number
  x: number
  y: number
  size: number
  timestamp?: string
}
