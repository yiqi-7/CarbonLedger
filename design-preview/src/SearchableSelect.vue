<script setup>
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'

/* 可搜索下拉（combobox）：输入框始终可编辑，聚焦/点击展开面板，输入按名称做子串模糊筛选。
   options 每项 { value, label, hint?, keywords? }：value 写回 modelValue，label 是名称，
   hint 显示在右侧（规格 / 类别 / 因子），keywords 是额外搜索词（默认只按 label 匹配）。
   - 键盘：↑↓ 移动高亮、Enter 选中、Esc 关闭；面板收起时 Enter/Esc 仍冒泡给外层（保存全部 / 取消草稿）。
   - 点击面板外部关闭；面板 Teleport 到 body 并用 fixed 定位，避免被 .table-wrap 的 overflow 裁掉。
   - 选中时 emit('select', option)，由父组件带出与该标准条目关联的字段。
   - allowCustom=false 表示只能选标准条目：失焦时若文本不是任何选项的 value，
     回退到最近一次确认的选项，避免留下无法提交的无效文本。 */
const props = defineProps({
  modelValue: { type: String, default: '' },
  options: { type: Array, default: () => [] },
  placeholder: { type: String, default: '' },
  ariaLabel: { type: String, default: '' },
  allowCustom: { type: Boolean, default: true },
  emptyText: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue', 'select'])

const rootEl = ref(null)
const inputEl = ref(null)
const panelEl = ref(null)
const panelId = useId()
const open = ref(false)
const highlight = ref(0)
const filterText = ref('')
const confirmedValue = ref('')
const panelStyle = ref({})
let composing = false

/* 模糊匹配：子串匹配，忽略大小写与首尾空格。
   默认只匹配 label（名称）；需要把规格一并作为搜索词时，由父组件写入 option.keywords。 */
const normalize = value => String(value ?? '').trim().toLowerCase()
const filtered = computed(() => {
  const query = normalize(filterText.value)
  if (!query) return props.options
  return props.options.filter(option => `${normalize(option.label)} ${normalize(option.keywords)}`.includes(query))
})
const emptyHint = computed(() => props.emptyText || (props.allowCustom ? '无匹配项，可直接输入' : '无匹配项，请从标准库中选择'))

function findExact(text) {
  const target = normalize(text)
  if (!target) return null
  return props.options.find(option => normalize(option.value) === target) || null
}

function positionPanel() {
  const input = inputEl.value
  if (!input) return
  const rect = input.getBoundingClientRect()
  const gap = 4
  // 表格里的输入框可能很窄，面板至少 360px 才能看清完整材料名，但不超过视口
  const width = Math.min(Math.max(rect.width, 360), 520, Math.max(200, window.innerWidth - 16))
  const roomBelow = window.innerHeight - rect.bottom - gap - 8
  const roomAbove = rect.top - gap - 8
  const openUp = roomBelow < 160 && roomAbove > roomBelow
  panelStyle.value = {
    left: `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`,
    top: openUp ? 'auto' : `${rect.bottom + gap}px`,
    bottom: openUp ? `${window.innerHeight - rect.top + gap}px` : 'auto',
    width: `${width}px`,
    maxHeight: `${Math.min(280, Math.max(120, openUp ? roomAbove : roomBelow))}px`,
  }
}

function onViewportChange(event) {
  if (event?.type === 'scroll' && panelEl.value?.contains(event.target)) return
  positionPanel()
}

function onDocumentPointerDown(event) {
  if (rootEl.value?.contains(event.target) || panelEl.value?.contains(event.target)) return
  closePanel(true)
}

function listenViewport(on) {
  const method = on ? 'addEventListener' : 'removeEventListener'
  document[method]('pointerdown', onDocumentPointerDown, true)
  window[method]('scroll', onViewportChange, true)
  window[method]('resize', onViewportChange)
}

function openPanel(query) {
  if (props.disabled) return
  if (!open.value) {
    filterText.value = typeof query === 'string'
      ? query
      : (findExact(props.modelValue) ? '' : String(props.modelValue ?? ''))
    highlight.value = 0
    open.value = true
    listenViewport(true)
    nextTick(positionPanel)
    return
  }
  if (typeof query === 'string') {
    filterText.value = query
    highlight.value = 0
    positionPanel()
  }
}

/* 收起面板时确认文本：命中标准条目则补发一次 select（便于粘贴整名后直接生效）；
   仅允许标准条目时，未命中的文本回退到上一次确认的选项。 */
function commitText() {
  const exact = findExact(props.modelValue)
  if (exact) {
    if (exact.value !== confirmedValue.value) {
      confirmedValue.value = exact.value
      if (props.modelValue !== exact.value) emit('update:modelValue', exact.value)
      emit('select', exact)
    }
    return
  }
  if (props.allowCustom) return
  if (props.modelValue !== confirmedValue.value) emit('update:modelValue', confirmedValue.value)
}

function closePanel(commit = true) {
  if (!open.value) return
  open.value = false
  listenViewport(false)
  filterText.value = ''
  if (commit) commitText()
}

function selectOption(option) {
  if (!option) return
  confirmedValue.value = option.value
  if (props.modelValue !== option.value) emit('update:modelValue', option.value)
  emit('select', option)
  closePanel(false)
}

function scrollHighlightIntoView() {
  nextTick(() => {
    panelEl.value?.querySelector('.searchable-option.is-active')?.scrollIntoView({ block: 'nearest' })
  })
}

function onFocus() {
  openPanel()
}

function onClick() {
  openPanel()
}

function onInput(event) {
  const value = String(event?.target?.value ?? '')
  emit('update:modelValue', value)
  if (composing) return
  openPanel(value)
}

function onCompositionStart() {
  composing = true
}

function onCompositionEnd(event) {
  composing = false
  onInput(event)
}

function onBlur() {
  closePanel(true)
}

function onKeydown(event) {
  if (props.disabled || event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!open.value) {
      openPanel()
      return
    }
    const total = filtered.value.length
    if (!total) return
    const step = event.key === 'ArrowDown' ? 1 : -1
    highlight.value = (highlight.value + step + total) % total
    scrollHighlightIntoView()
    return
  }
  if (event.key === 'Enter') {
    if (open.value && filtered.value.length) {
      event.preventDefault()
      event.stopPropagation()
      selectOption(filtered.value[highlight.value] || filtered.value[0])
      return
    }
    // 无匹配项：只收起面板，Enter 继续冒泡给外层（保存全部）
    if (open.value) closePanel(true)
    return
  }
  if (event.key === 'Escape') {
    if (!open.value) return
    event.stopPropagation()
    closePanel(true)
    return
  }
  if (event.key === 'Tab') closePanel(true)
}

watch(() => props.disabled, value => { if (value) closePanel(true) })
watch(filtered, list => { if (highlight.value >= list.length) highlight.value = 0 })

onBeforeUnmount(() => {
  listenViewport(false)
})
</script>

<template>
  <div ref="rootEl" class="searchable-select">
    <input
      ref="inputEl"
      class="searchable-input"
      type="text"
      autocomplete="off"
      spellcheck="false"
      role="combobox"
      aria-autocomplete="list"
      :value="modelValue"
      :title="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :aria-label="ariaLabel || placeholder"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="panelId"
      @input="onInput"
      @focus="onFocus"
      @click="onClick"
      @keydown="onKeydown"
      @blur="onBlur"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
    />
    <Teleport to="body">
      <div v-if="open" :id="panelId" ref="panelEl" class="searchable-panel" role="listbox" :style="panelStyle">
        <button
          v-for="(option, index) in filtered"
          :key="`${option.value}-${index}`"
          class="searchable-option"
          :class="{ 'is-active': index === highlight }"
          type="button"
          role="option"
          :aria-selected="index === highlight ? 'true' : 'false'"
          @mousedown.prevent
          @mouseenter="highlight = index"
          @click="selectOption(option)"
        >
          <span class="searchable-label">{{ option.label }}</span>
          <small v-if="option.hint" class="searchable-hint">{{ option.hint }}</small>
        </button>
        <p v-if="!filtered.length" class="searchable-empty">{{ emptyHint }}</p>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* 输入框沿用草稿行 .cell-input 的尺寸与边框，避免表格里出现两种控件风格 */
.searchable-select { position: relative; width: 100%; min-width: 88px; }
.searchable-input {
  display: block; width: 100%; height: 34px; box-sizing: border-box;
  padding: 0 8px; font-size: 13px; color: #1f3b57;
  border: 1px solid #cbddec; border-radius: 6px; background: #fff;
  font-family: inherit;
}
.searchable-input:focus { outline: none; border-color: #6fb2ee; box-shadow: 0 0 0 2px #6fb2ee33; }
.searchable-input:disabled { color: #8294aa; background: #f2f6fa; cursor: not-allowed; }
/* 面板 Teleport 到 body 且 fixed 定位：不参与表格布局，也不会被 .table-wrap 的 overflow 裁剪 */
.searchable-panel {
  position: fixed; z-index: 60; box-sizing: border-box; overflow-y: auto;
  padding: 4px; background: #fff; border: 1px solid #dbe6f2; border-radius: 6px;
  box-shadow: 0 10px 24px #1b31451f, 0 2px 6px #1b31450f;
}
.searchable-option {
  display: flex; width: 100%; align-items: baseline; gap: 8px;
  padding: 7px 9px; border: 0; border-radius: 4px; background: none;
  color: #1f3b57; font-family: inherit; font-size: 13px; line-height: 1.45;
  text-align: left; cursor: pointer;
}
.searchable-option.is-active { background: #eaf3fd; }
.searchable-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.searchable-hint { flex: 0 0 auto; margin-left: auto; color: #7d93aa; font-size: 12px; white-space: nowrap; }
.searchable-empty { margin: 0; padding: 10px 8px; color: #8294aa; font-size: 12.5px; text-align: center; white-space: nowrap; }
</style>