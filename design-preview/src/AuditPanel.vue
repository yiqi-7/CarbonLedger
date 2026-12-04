<script setup>
import { computed, onMounted, ref } from 'vue'
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-vue-next'
import { apiRequest } from './api.js'

const emit = defineEmits(['notify'])

const ACTION_LABELS = {
  LOGIN_SUCCESS: '登录成功',
  LOGIN_FAILED: '登录失败',
  LOGIN_BLOCKED: '登录被拦截',
  PASSWORD_CHANGED: '修改密码',
  PROJECT_CREATED: '创建项目',
  PROJECT_UPDATED: '更新项目',
  PROJECT_DELETED: '删除项目',
  PROJECT_MEMBER_ADDED: '添加成员',
  PROJECT_MEMBER_UPDATED: '调整成员',
  PROJECT_MEMBER_REMOVED: '移除成员',
  RECORD_CREATED: '新增记录',
  RECORD_UPDATED: '修改记录',
  RECORD_DELETED: '删除记录',
  REPORT_EXPORTED: '导出报告',
  USER_APPROVED: '通过账号',
  USER_REJECTED: '拒绝账号',
}

const PAGE_SIZES = [20, 50, 100]

const logs = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(PAGE_SIZES[0])
const total = ref(0)
const pageCount = ref(1)

async function load(target = page.value) {
  loading.value = true
  try {
    const query = `?page=${target}&pageSize=${pageSize.value}`
    const result = await apiRequest(`/admin/audit-logs${query}`)
    logs.value = result.items ?? []
    total.value = result.total ?? 0
    pageCount.value = Math.max(1, result.pageCount ?? Math.ceil(total.value / pageSize.value))
    page.value = result.page ?? target
  } catch (error) {
    emit('notify', error.message)
  } finally {
    loading.value = false
  }
}

function goTo(target) {
  const next = Math.min(Math.max(1, target), pageCount.value)
  if (next === page.value) return
  page.value = next
  load(next)
}

function changePageSize(event) {
  pageSize.value = Number(event.target.value)
  page.value = 1
  load(1)
}

/* 页码按钮：页数多时只显示首尾与当前页附近，中间用省略号 */
const pageButtons = computed(() => {
  const last = pageCount.value
  const current = page.value
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1)
  const numbers = new Set([1, last, current, current - 1, current + 1])
  const list = [...numbers].filter(n => n >= 1 && n <= last).sort((a, b) => a - b)
  const result = []
  list.forEach((n, index) => {
    if (index > 0 && n - list[index - 1] > 1) result.push(`gap-${n}`)
    result.push(n)
  })
  return result
})

const rangeText = computed(() => {
  if (!total.value) return '暂无记录'
  const start = (page.value - 1) * pageSize.value + 1
  const end = Math.min(page.value * pageSize.value, total.value)
  return `第 ${start}–${end} 条 / 共 ${total.value} 条`
})

const rows = computed(() => logs.value.map(log => ({
  id: log.id,
  time: log.createdAt ? new Date(log.createdAt).toLocaleString('zh-CN', { hour12: false }) : '—',
  actor: log.actor ? `${log.actor.displayName || log.actor.username}` : (log.userId ? `#${log.userId}` : '系统'),
  action: ACTION_LABELS[log.action] || log.action,
  target: log.targetType ? `${log.targetType} ${log.targetId || ''}`.trim() : '—',
  detail: log.detail || '—',
})))

onMounted(() => load(1))
defineExpose({ load })
</script>

<template>
  <section class="admin-panel">
    <header class="admin-panel-head">
      <h2>操作日志</h2>
      <div class="title-actions">
        <button class="outline-btn" type="button" :disabled="loading" @click="load(page)">
          <RefreshCw :size="15"/>{{ loading ? '读取中…' : '刷新' }}
        </button>
      </div>
    </header>
    <p v-if="!rows.length" class="modal-note">{{ loading ? '正在读取…' : '暂无操作日志' }}</p>
    <template v-else>
      <div class="table-wrap">
        <table class="admin-table">
          <thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>说明</th></tr></thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td class="tabular-nums">{{ row.time }}</td>
              <td>{{ row.actor }}</td>
              <td>{{ row.action }}</td>
              <td class="tabular-nums">{{ row.target }}</td>
              <td>{{ row.detail }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="table-pager">
        <span class="pager-range">{{ rangeText }}</span>
        <label class="pager-size">每页
          <select :value="pageSize" :disabled="loading" @change="changePageSize">
            <option v-for="size in PAGE_SIZES" :key="size" :value="size">{{ size }} 条</option>
          </select>
        </label>
        <div class="pager-pages">
          <button type="button" class="pager-btn" :disabled="page <= 1 || loading" @click="goTo(page - 1)">
            <ChevronLeft :size="15"/>
          </button>
          <template v-for="item in pageButtons" :key="item">
            <span v-if="typeof item === 'string'" class="pager-gap">…</span>
            <button v-else type="button" class="pager-btn" :class="{ active: item === page }" :disabled="loading" @click="goTo(item)">{{ item }}</button>
          </template>
          <button type="button" class="pager-btn" :disabled="page >= pageCount || loading" @click="goTo(page + 1)">
            <ChevronRight :size="15"/>
          </button>
        </div>
      </div>
    </template>
  </section>
</template>