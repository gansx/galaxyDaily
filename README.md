# 回声日记 AuraDiary

回声日记是一个沉浸式语音日记原型。它把日常输入、语音、图片和 AI 回应整理成可以回看的记忆卡片，并在一个带有空间感的“记忆花园”中展示。

项目适合用来体验个人情绪记录、语音日记、AI 日记摘要、记忆可视化等交互方向。当前版本是前端原型加本地 Vite 代理服务，数据默认保存在浏览器本地。

## 功能亮点

- 对话式日记：支持文字输入，并通过 Kimi 接口生成温和、克制的中文回应。
- 语音记录：支持浏览器语音识别，也可以把录音上传到本地代理后转写。
- 图片附件：可为当日记录或历史日记补充图片封面。
- AI 日记整理：把一段对话压缩成标题、摘要、关键词和情绪值。
- 记忆花园：使用 Three.js 和动效展示空间化日记卡片，支持搜索、日期筛选、详情编辑和继续对话。
- 本地持久化：会话和日记内容默认写入 `localStorage`，上传的音频/图片在开发服务中保存到 `.data/`。

## 技术栈

- Vue 3
- Vite 7
- TypeScript
- Three.js
- GSAP
- Kimi Coding API
- 可选 OpenAI 兼容音频转写接口

## 本地运行

请先安装 Node.js 20 或更新版本。

```bash
npm install
cp .env.example .env.local
npm run dev
```

启动后打开：

```text
http://localhost:5173
```

## 环境变量

`.env.example` 已列出所有可配置项。至少需要配置 Kimi 密钥，AI 对话和日记整理才能正常工作。

```ini
KIMI_CODING_API_BASE=https://api.kimi.com/coding/v1
KIMI_CODING_MODEL=kimi-for-coding
KIMI_CODING_USER_AGENT=Kilo-Code/1.0
KIMI_CODING_API_KEY=your-key-here
TRANSCRIPTION_API_BASE=https://api.openai.com/v1
TRANSCRIPTION_MODEL=gpt-4o-mini-transcribe
TRANSCRIPTION_API_KEY=
```

说明：

- `KIMI_CODING_API_KEY`：必填，用于 `/api/chat` 和 `/api/diary/compose`。
- `TRANSCRIPTION_API_KEY`：可选，填写后服务端会尝试音频转写；不填写时仍可使用浏览器端语音识别。
- `.env.local` 不会被提交，请不要把真实密钥写入 README 或公开仓库。

## 常用命令

```bash
npm run dev
npm run build
npm run preview
```

`npm run build` 会先执行 TypeScript 类型检查，再生成生产构建。

## 数据与隐私

当前项目默认是本地体验模式：

- 日记、会话和设置存储在浏览器 `localStorage`。
- 开发/预览服务收到的上传音频会保存到 `.data/audio/`。
- 开发/预览服务收到的上传图片会保存到 `.data/images/`。
- `.data/`、`.env.local`、构建产物和依赖目录已加入 `.gitignore`。

如果要部署给多人使用，建议先接入后端数据库、用户系统、对象存储和更严格的隐私策略。

## 项目结构

```text
.
├── server/              # Vite 本地代理与上传处理
├── src/
│   ├── components/      # 对话场景、记忆花园、粒子图片等组件
│   ├── stores/          # 日记与会话状态管理
│   ├── utils/           # 图片、音频附件工具
│   ├── App.vue          # 应用入口视图切换
│   └── main.ts
├── .env.example
├── vite.config.ts
└── package.json
```

## 部署建议

这个项目可以作为普通 Vite 应用部署，但需要注意：

- 纯静态托管只能展示前端，AI 对话和上传处理需要服务端代理。
- `server/kimiProxy.ts` 当前挂在 Vite dev/preview server 上，更适合原型体验。
- 生产部署建议把代理逻辑迁移到独立 Node 服务、Serverless Function 或自己的 API 服务。
- 请在服务端保存密钥，不要把任何 API Key 暴露到浏览器端。

## 贡献

欢迎提交问题、建议和改进。比较适合继续完善的方向包括：

- 多用户账号和云端同步。
- 更完整的日记导出能力。
- 更可靠的音频转写状态与失败重试。
- 移动端交互细节优化。
- 生产级后端和部署模板。

## 许可证

本项目基于 MIT License 开源，可免费学习、试用和二次开发。使用第三方模型、图片服务或云服务时，请同时遵守对应服务条款。
