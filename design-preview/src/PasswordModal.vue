<script setup>
import { ref, watch } from 'vue'
import { Eye, EyeOff, X } from 'lucide-vue-next'
import { apiRequest } from './api.js'

const props = defineProps({ open: Boolean })
const emit = defineEmits(['close', 'notify'])

const form = ref({ current: '', next: '', confirm: '' })
const saving = ref(false)
/* 每个密码框独立控制明文/密文，避免一次性把全部密码显出来 */
const visible = ref({ current: false, next: false, confirm: false })

const fields = [
  { key: 'current', label: '当前密码', placeholder: '请输入当前密码', autocomplete: 'current-password' },
  { key: 'next', label: '新密码', placeholder: '至少 8 位', autocomplete: 'new-password' },
  { key: 'confirm', label: '确认新密码', placeholder: '再次输入新密码', autocomplete: 'new-password' },
]

watch(() => props.open, open => {
  if (open) {
    form.value = { current: '', next: '', confirm: '' }
    visible.value = { current: false, next: false, confirm: false }
  }
})

function toggle(key) {
  visible.value[key] = !visible.value[key]
}

async function submit() {
  const value = form.value
  if (!value.current) return emit('notify', '请输入当前密码')
  if (String(value.next || '').length < 8) return emit('notify', '新密码至少 8 位')
  if (value.next !== value.confirm) return emit('notify', '两次输入的新密码不一致')
  saving.value = true
  try {
    await apiRequest('/auth/password', {
      method: 'PATCH',
      body: { currentPassword: value.current, newPassword: value.next },
    })
    emit('close')
    emit('notify', '密码已修改')
  } catch (error) {
    emit('notify', error.message)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="open" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card">
      <header>
        <div><h2>修改密码</h2></div>
        <button class="modal-close" aria-label="关闭" @click="emit('close')"><X :size="17"/></button>
      </header>
      <div class="modal-form">
        <label v-for="field in fields" :key="field.key">
          {{ field.label }}
          <span class="pwd-field">
            <input
              v-model="form[field.key]"
              :type="visible[field.key] ? 'text' : 'password'"
              :autocomplete="field.autocomplete"
              :placeholder="field.placeholder"/>
            <button
              type="button"
              class="pwd-toggle"
              :aria-label="visible[field.key] ? '隐藏密码' : '显示密码'"
              :title="visible[field.key] ? '隐藏密码' : '显示密码'"
              @click="toggle(field.key)">
              <component :is="visible[field.key] ? EyeOff : Eye" :size="16"/>
            </button>
          </span>
        </label>
      </div>
      <footer>
        <button class="outline-btn" @click="emit('close')">取消</button>
        <button class="primary-btn" :disabled="saving" @click="submit">{{ saving ? '保存中…' : '保存新密码' }}</button>
      </footer>
    </div>
  </div>
</template>