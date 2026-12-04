<script setup>
import { ref, watch } from 'vue'
import { KeyRound, X } from 'lucide-vue-next'
import { apiRequest } from './api.js'

const props = defineProps({ open: Boolean })
const emit = defineEmits(['close', 'notify'])

const form = ref({ current: '', next: '', confirm: '' })
const saving = ref(false)

watch(() => props.open, open => {
  if (open) form.value = { current: '', next: '', confirm: '' }
})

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
        <div><span class="modal-kicker"><KeyRound :size="14"/>账号安全</span><h2>修改密码</h2></div>
        <button class="modal-close" aria-label="关闭" @click="emit('close')"><X :size="17"/></button>
      </header>
      <p class="modal-note">修改后请用新密码登录；当前登录状态会在下次登录时生效。</p>
      <div class="modal-form">
        <label>当前密码<input v-model="form.current" type="password" autocomplete="current-password" placeholder="请输入当前密码"/></label>
        <label>新密码<input v-model="form.next" type="password" autocomplete="new-password" placeholder="至少 8 位"/></label>
        <label>确认新密码<input v-model="form.confirm" type="password" autocomplete="new-password" placeholder="再次输入新密码"/></label>
      </div>
      <footer>
        <button class="outline-btn" @click="emit('close')">取消</button>
        <button class="primary-btn" :disabled="saving" @click="submit">{{ saving ? '保存中…' : '保存新密码' }}</button>
      </footer>
    </div>
  </div>
</template>