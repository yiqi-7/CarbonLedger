<script setup>
import { computed, ref, watch } from 'vue'
import { BellOff, Check, X } from 'lucide-vue-next'
import { apiRequest } from './api.js'

const props = defineProps({ open: Boolean })
const emit = defineEmits(['close', 'notify', 'unread'])

const items = ref([])
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    items.value = await apiRequest('/notifications?limit=50')
    emit('unread', items.value.filter(item => !item.readAt).length)
  } catch (error) {
    emit('notify', error.message)
  } finally {
    loading.value = false
  }
}

const unreadCount = computed(() => items.value.filter(item => !item.readAt).length)

async function markRead(item) {
  if (item.readAt) return
  try {
    await apiRequest(`/notifications/${item.id}/read`, { method: 'PATCH' })
    item.readAt = new Date().toISOString()
    emit('unread', unreadCount.value)
  } catch (error) {
    emit('notify', error.message)
  }
}

async function markAllRead() {
  if (!unreadCount.value) return
  try {
    await apiRequest('/notifications/read-all', { method: 'POST' })
    const now = new Date().toISOString()
    items.value.forEach(item => { item.readAt = item.readAt || now })
    emit('unread', 0)
    emit('notify', '通知已全部标为已读')
  } catch (error) {
    emit('notify', error.message)
  }
}

const timeText = value => (value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '')

watch(() => props.open, open => { if (open) load() })
</script>

<template>
  <div v-if="open" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card modal-card-wide">
      <header>
        <div><h2>通知</h2></div>
        <button class="modal-close" aria-label="关闭" @click="emit('close')"><X :size="17"/></button>
      </header>
      <div class="notif-toolbar">
        <span>{{ unreadCount ? `${unreadCount} 条未读` : '没有未读通知' }}</span>
        <button class="outline-btn" type="button" :disabled="!unreadCount" @click="markAllRead">
          <Check :size="15"/>全部已读
        </button>
      </div>
      <p v-if="!items.length" class="notif-empty">
        <BellOff :size="18"/>{{ loading ? '正在读取…' : '暂无通知' }}
      </p>
      <ul v-else class="notif-list">
        <li v-for="item in items" :key="item.id" :class="{ unread: !item.readAt }" @click="markRead(item)">
          <div class="notif-head">
            <b>{{ item.title }}</b>
            <small>{{ timeText(item.createdAt) }}</small>
          </div>
          <p>{{ item.content }}</p>
          <span v-if="!item.readAt" class="notif-dot" aria-label="未读"></span>
        </li>
      </ul>
      <footer>
        <button class="outline-btn" @click="emit('close')">关闭</button>
      </footer>
    </div>
  </div>
</template>