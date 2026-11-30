<script setup>
import {
  ArrowLeft, ArrowRight, Box, DataAnalysis, Document, House,
  OfficeBuilding, Refresh, Tools, TrendCharts, Van
} from '@element-plus/icons-vue'

defineProps({
  activePage: { type: String, default: '项目信息' },
  navigation: { type: Array, default: () => [] },
  collapsed: { type: Boolean, default: false }
})

const emit = defineEmits(['navigate', 'toggle', 'exit'])

const icons = [House, Document, Box, Van, Tools, Refresh, DataAnalysis, TrendCharts]
const labels = { '首页': '项目概览', '回收碳计算': '回收减碳', '碳排放分析': '排放分析' }
</script>

<template>
  <aside class="sidebar" :class="{ 'sidebar-collapsed': collapsed }">
    <a
      class="brand"
      href="#"
      aria-label="碳建智算平台首页"
      title="碳建智算平台首页"
      @click.prevent="emit('navigate', '首页')"
    >
      <span class="brand-mark" aria-hidden="true"><OfficeBuilding class="brand-icon" /></span>
      <span class="brand-copy"><strong>碳建智算平台</strong></span>
    </a>

    <nav class="sidebar-nav" aria-label="主导航">
      <button
        v-for="(item, index) in navigation"
        :key="item"
        class="nav-item"
        :class="{ active: activePage === item }"
        :aria-label="labels[item] || item"
        :title="labels[item] || item"
        :aria-current="activePage === item ? 'page' : undefined"
        @click="emit('navigate', item)"
      >
        <span class="nav-icon" aria-hidden="true"><component :is="icons[index]" /></span>
        <span>{{ labels[item] || item }}</span>
      </button>
    </nav>

    <a class="project-directory-link" href="/projects" title="返回我的项目" aria-label="返回我的项目" @click.prevent="emit('exit')">
      <ArrowLeft class="directory-icon" aria-hidden="true" /><span class="project-directory-label">返回我的项目</span>
    </a>

  </aside>

  <button
    class="sidebar-toggle"
    :class="{ 'sidebar-toggle-collapsed': collapsed }"
    type="button"
    :aria-label="collapsed ? '展开导航栏' : '隐藏导航栏'"
    :title="collapsed ? '展开导航栏' : '隐藏导航栏'"
    @click="emit('toggle')"
  >
    <span class="sidebar-toggle-icon" aria-hidden="true"><component :is="collapsed ? ArrowRight : ArrowLeft" /></span>
  </button>
</template>

<style scoped>
.brand-icon { width: 20px; height: 20px; }
/* Only positioning lives here; surface, colour and size come from workspace tokens. */
.sidebar-toggle {
  position: fixed !important;
  left: 212px !important;
  top: 42% !important;
  bottom: auto !important;
  z-index: 1001 !important;
  margin: 0 !important;
  pointer-events: auto;
}
.sidebar-toggle.sidebar-toggle-collapsed { left: 14px !important; top: 42% !important; bottom: auto !important; }
.sidebar-toggle-icon { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
.nav-icon svg, .sidebar-toggle-icon svg { width: 1em; height: 1em; }
.directory-icon { width: 16px; height: 16px; flex-shrink: 0; }
.sidebar-collapsed .project-directory-link {
  position: fixed;
  top: 12px;
  left: 14px;
  z-index: 6;
  margin: 0;
}
@media (max-width: 1000px) {
  .sidebar-toggle:not(.sidebar-toggle-collapsed) { left: 180px !important; }
}
@media (max-width: 760px) {
  .sidebar-collapsed .project-directory-link { top: 9px; left: 8px; }
  .sidebar-toggle:not(.sidebar-toggle-collapsed) { left: 50px !important; }
}
@media (max-width: 520px) {
  .sidebar-toggle:not(.sidebar-toggle-collapsed) { left: 42px !important; }
}
</style>
