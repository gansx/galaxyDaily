<script setup lang="ts">
withDefaults(
  defineProps<{
    draft: string
    listening?: boolean
    disabled?: boolean
    sending?: boolean
    showVoice?: boolean
  }>(),
  {
    listening: false,
    disabled: false,
    sending: false,
    showVoice: true,
  },
)

defineEmits<{
  updateDraft: [value: string]
  voiceStart: []
  voiceEnd: []
  send: []
  imagePick: []
}>()
</script>

<template>
  <div class="floating-input-shell">
    <div class="floating-input-field">
      <button class="tool-button" :disabled="disabled" type="button" aria-label="上传图片" @click="$emit('imagePick')">
        <span class="tool-icon">+</span>
      </button>
      <textarea
        :value="draft"
        class="floating-textarea"
        :disabled="disabled"
        rows="2"
        placeholder="写下今天的感受，或按住麦克风说话。"
        @input="$emit('updateDraft', ($event.target as HTMLTextAreaElement).value)"
        @keydown.enter.exact.prevent="$emit('send')"
      ></textarea>
      <div class="input-actions">
        <button
          v-if="showVoice"
          class="tool-button"
          :class="{ 'is-listening': listening }"
          :disabled="disabled"
          type="button"
          aria-label="语音输入"
          @pointerdown.prevent="$emit('voiceStart')"
          @pointerup.prevent="$emit('voiceEnd')"
          @pointerleave="$emit('voiceEnd')"
        >
          <span class="mic-ring"></span>
        </button>
        <button class="send-button" :disabled="disabled" type="button" @click="$emit('send')">
          {{ sending ? '发送中...' : '发送' }}
        </button>
      </div>
    </div>
  </div>
</template>
