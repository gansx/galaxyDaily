import type { DiaryCard, SessionMessage } from './types'

export const sessionMessages: SessionMessage[] = [
  {
    id: 'm1',
    role: 'assistant',
    content: '夜色已经准备好了。你可以说话，也可以慢慢输入今天的心事。',
  },
  {
    id: 'm2',
    role: 'user',
    content: '今天见了很久没见的人，表面平静，其实后劲很大。',
  },
  {
    id: 'm3',
    role: 'assistant',
    content: '我会把这段波动留在今天的页面里。你想补一张照片，还是继续说下去？',
  },
]

export const diaryCards: DiaryCard[] = [
  {
    id: 'd1',
    date: '04 / 13',
    title: '潮湿的傍晚，旧事回声',
    subtitle: '今日记忆簇',
    summary:
      '见到旧人之后，那些原以为已经放下的细节又在身体里缓慢回潮。整篇日记保留了克制与余震并存的呼吸感。',
    keywords: ['重逢', '余震', '散步'],
    mood: '情绪值 +0.28',
    image:
      'https://images.unsplash.com/photo-1516589178581-6cd7833ae3b2?auto=format&fit=crop&w=1200&q=80',
    accent: '#8bb6ff',
    angleX: -9,
    angleY: -12,
    x: 20,
    y: 34,
    size: 0.96,
  },
  {
    id: 'd2',
    date: '04 / 11',
    title: '楼道灯影与未完成的句子',
    subtitle: '存档切片',
    summary:
      '夜里回家时拍下楼道的光线，系统把它和上周的计划联系在一起，像一条还未收束的线。',
    keywords: ['计划', '灯影', '延迟'],
    mood: '情绪值 -0.06',
    image:
      'https://images.unsplash.com/photo-1515263487990-61b07816b324?auto=format&fit=crop&w=1200&q=80',
    accent: '#ffd2a1',
    angleX: 7,
    angleY: 11,
    x: 44,
    y: 31,
    size: 0.88,
  },
  {
    id: 'd3',
    date: '04 / 09',
    title: '雨将落下之前',
    subtitle: '花园回响',
    summary:
      '在真正下雨前，空气就已经把答案告诉你。那天的语音里有很多停顿，像被风拽住的枝叶。',
    keywords: ['等待', '风', '雨前'],
    mood: '情绪值 +0.11',
    image:
      'https://images.unsplash.com/photo-1511300636408-a63a89df3482?auto=format&fit=crop&w=1200&q=80',
    accent: '#bde8b2',
    angleX: -7,
    angleY: 14,
    x: 73,
    y: 39,
    size: 0.8,
  },
  {
    id: 'd4',
    date: '04 / 06',
    title: '周一清晨的空旷',
    subtitle: '晨间漂流',
    summary:
      '一句很短的话，被记录成一张很安静的卡片。日记内容不多，但留下的留白很多。',
    keywords: ['清晨', '留白', '轻微希望'],
    mood: '情绪值 +0.41',
    image:
      'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1200&q=80',
    accent: '#f2e7c8',
    angleX: 12,
    angleY: -7,
    x: 26,
    y: 66,
    size: 0.74,
  },
  {
    id: 'd5',
    date: '04 / 04',
    title: '静夜里被忘记的楼梯',
    subtitle: '夜曲痕迹',
    summary:
      '凌晨回家时，楼梯间的金属扶手反出一线冷光。那一刻没有明确的情绪，只有一种被时间轻轻碰到的感觉。',
    keywords: ['深夜', '楼梯', '金属'],
    mood: '情绪值 -0.12',
    image:
      'https://images.unsplash.com/photo-1500534314209-a25ddb2bd429?auto=format&fit=crop&w=1200&q=80',
    accent: '#d4c2ff',
    angleX: -5,
    angleY: -14,
    x: 58,
    y: 66,
    size: 0.7,
  },
  {
    id: 'd6',
    date: '04 / 02',
    title: '海风吹过之前',
    subtitle: '海风存档',
    summary:
      '那天其实什么都没有发生，只是站在风里太久了。系统把这段沉默理解成一篇很轻、很长的日记。',
    keywords: ['海风', '停留', '沉默'],
    mood: '情绪值 +0.22',
    image:
      'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1200&q=80',
    accent: '#9ed0ff',
    angleX: 8,
    angleY: 9,
    x: 82,
    y: 62,
    size: 0.68,
  },
]
