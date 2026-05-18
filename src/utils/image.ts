import type { AudioAttachment, ImageAttachment } from '../types'

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error ?? new Error('文件读取失败'))
    reader.readAsDataURL(file)
  })

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error ?? new Error('录音读取失败'))
    reader.readAsDataURL(blob)
  })

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片加载失败'))
    image.src = src
  })

export const fileToAttachment = async (file: File): Promise<ImageAttachment> => {
  const dataUrl = await readAsDataUrl(file)

  if (!file.type.startsWith('image/')) {
    return {
      id: crypto.randomUUID(),
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      dataUrl,
    }
  }

  const image = await loadImage(dataUrl)
  const maxWidth = 1440
  const maxHeight = 1440
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1)
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const context = canvas.getContext('2d')
  if (!context) {
    return {
      id: crypto.randomUUID(),
      name: file.name,
      mimeType: file.type || 'image/jpeg',
      dataUrl,
    }
  }

  context.drawImage(image, 0, 0, width, height)
  const optimized = canvas.toDataURL('image/jpeg', 0.84)

  return {
    id: crypto.randomUUID(),
    name: file.name,
    mimeType: 'image/jpeg',
    dataUrl: optimized,
  }
}

export const blobToAudioAttachment = async (
  blob: Blob,
  options?: {
    name?: string
    durationMs?: number
  },
): Promise<AudioAttachment> => {
  const dataUrl = await blobToDataUrl(blob)

  return {
    id: crypto.randomUUID(),
    name: options?.name ?? `voice-${new Date().toISOString()}.webm`,
    mimeType: blob.type || 'audio/webm',
    dataUrl,
    durationMs: options?.durationMs,
  }
}
