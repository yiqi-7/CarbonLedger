<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'

const pad = value => String(value).padStart(2, '0')
const current = ref(new Date())
let timer = null

function tick() {
  current.value = new Date()
}

onMounted(() => {
  tick()
  timer = setInterval(tick, 1000)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})

/* 日期与时间各成一组，组内分段之间用分隔符隔开；每个数字单独成卡。
   时间只显示到分钟：仍每秒对比一次，分钟变化时才会翻页。 */
const groups = computed(() => {
  const now = current.value
  return [
    { key: 'date', separator: '-', parts: [String(now.getFullYear()), pad(now.getMonth() + 1), pad(now.getDate())] },
    { key: 'time', separator: ':', parts: [pad(now.getHours()), pad(now.getMinutes())] },
  ]
})
</script>

<template>
  <div class="flip-clock" :aria-label="`当前时间 ${current.toLocaleString('zh-CN')}`">
    <template v-for="(group, groupIndex) in groups" :key="group.key">
      <span v-if="groupIndex" class="fc-gap"></span>
      <span class="fc-group">
        <template v-for="(part, partIndex) in group.parts" :key="partIndex">
          <span v-if="partIndex" class="fc-sep" :class="group.separator === ':' ? 'is-colon' : 'is-dash'" aria-hidden="true"></span>
          <span class="fc-pair">
            <!-- key 绑定数字本身：只有变化的位才重建，从而只翻动该位 -->
            <span v-for="(digit, digitIndex) in part.split('')" :key="`${digitIndex}-${digit}`" class="fc-card">{{ digit }}</span>
          </span>
        </template>
      </span>
    </template>
  </div>
</template>

<style scoped>
.flip-clock {
  display: inline-flex;
  align-items: center;
  font-size: inherit;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.fc-group {
  display: inline-flex;
  align-items: center;
}

.fc-gap {
  width: 0.55em;
}

.fc-pair {
  display: inline-flex;
  gap: 0.08em;
  perspective: 34em;
}

/* 单张翻页卡：上下两半个色块 + 中缝，像机械翻页日历 */
.fc-card {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 0.74em;
  height: 1.26em;
  padding: 0 0.05em;
  border-radius: 0.16em;
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #e8f2fd;
  font-weight: 600;
  letter-spacing: 0;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0.07) 48.6%, rgba(255, 255, 255, 0.03) 51.4%, rgba(255, 255, 255, 0.06) 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    inset 0 -1px 0 rgba(0, 0, 0, 0.28),
    0 1px 3px rgba(0, 0, 0, 0.22);
  transform-origin: center top;
  backface-visibility: hidden;
  animation: fc-flip 340ms cubic-bezier(0.28, 0.86, 0.3, 1);
}

/* 中缝阴影：让上下两半有折页的错觉 */
.fc-card::after {
  content: '';
  position: absolute;
  left: 0.04em;
  right: 0.04em;
  top: calc(50% - 0.5px);
  height: 1px;
  background: rgba(0, 0, 0, 0.35);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.10);
  pointer-events: none;
}

.fc-sep {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0.46em;
  height: 1.24em;
}

/* 冒号：两个圆点，像机械翻页钟 */
.fc-sep.is-colon::before,
.fc-sep.is-colon::after {
  content: '';
  position: absolute;
  left: 50%;
  width: 0.11em;
  height: 0.11em;
  border-radius: 50%;
  background: #8fa9c4;
  transform: translateX(-50%);
}

.fc-sep.is-colon::before {
  top: 0.38em;
}

.fc-sep.is-colon::after {
  bottom: 0.38em;
}

/* 日期分隔：一条短横杠 */
.fc-sep.is-dash::before {
  content: '';
  width: 0.26em;
  height: 0.09em;
  border-radius: 0.02em;
  background: #8fa9c4;
}

@keyframes fc-flip {
  0% {
    transform: rotateX(-82deg);
    filter: brightness(1.45);
    opacity: 0.7;
  }
  60% {
    transform: rotateX(6deg);
    filter: brightness(1.08);
    opacity: 1;
  }
  100% {
    transform: rotateX(0deg);
    filter: brightness(1);
    opacity: 1;
  }
}

/* 尊重系统的“减少动态效果”设置：只保留静态翻页外观 */
@media (prefers-reduced-motion: reduce) {
  .fc-card {
    animation: none;
  }
}
</style>