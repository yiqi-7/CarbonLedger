<script setup>
import { computed, onMounted, ref } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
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

const logs = ref([])
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    logs.value = await apiRequest('/admin/audit-logs?limit=200')
  } catch (error) {
    emit('notify', error.message)
  } finally {
    loading.value = false
  }
}

const rows = computed(() => logs.value.map(log => ({
  id: log.id,
  time: log.createdAt ? new Date(log.createdAt).toLocaleString('zh-CN', { hour12: false }) : '—',
  actor: log.actor ? `${log.actor.displayName || log.actor.username}` : (log.userId ? `#${log.userId}` : '系统'),
  action: ACTION_LABELS[log.action] || log.action,
  target: log.targetType ? `${log.targetType} ${log.targetId || ''}`.trim() : '—',
  detail: log.detail || '—',
})))

onMounted(load)
defineExpose({ load })
</script>

<template>
  <section class="admin-panel">
    <header class="admin-panel-head">
      <h2>操作日志</h2>
      <div class="title-actions">
        <button class="outline-btn" type="button" :disabled="loading" @click="load">
          <RefreshCw :size="15"/>{{ loading ? '读取中…' : '刷新' }}
        </button>
      </div>
    </header>
    <p v-if="!rows.length" class="modal-note">{{ loading ? '正在读取…' : '暂无操作日志' }}</p>
    <div v-else class="table-wrap">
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
  </section>
</template>