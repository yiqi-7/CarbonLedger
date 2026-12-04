<script setup>
import { computed, ref, watch } from 'vue'
import {
  ArrowLeft, Calculator, Check, CheckCircle2, ChevronRight, Clock, FileText,
  LayoutGrid, Lock, LogIn, Recycle, ShieldCheck, User, UserPlus, X,
} from 'lucide-vue-next'
import { apiRequest } from './api.js'
import { useAuth } from './useAuth.js'

const props = defineProps({
  notice: { type: String, default: '' },
  error: { type: String, default: '' },
})
const emit = defineEmits(['authed'])

const { login } = useAuth()
const mode = ref('login')
const username = ref('')
const password = ref('')
const registerConfirm = ref('')
const registerForm = ref({ username: '', password: '', displayName: '', organization: '', applicationReason: '' })
const localError = ref('')
const noticeText = ref('')
const busy = ref(false)

const shownError = computed(() => localError.value || props.error)

watch(() => props.error, value => { if (value) localError.value = '' })

function switchTo(next) {
  mode.value = next
  localError.value = ''
  noticeText.value = ''
}

async function doLogin() {
  if (!username.value || !password.value) {
    localError.value = '请输入用户名和密码'
    return
  }
  localError.value = ''
  busy.value = true
  try {
    await login(username.value, password.value)
    password.value = ''
    emit('authed')
  } catch (error) {
    localError.value = error.message
  } finally {
    busy.value = false
  }
}

async function doRegister() {
  localError.value = ''
  busy.value = true
  try {
    if (registerForm.value.password !== registerConfirm.value) throw new Error('两次输入的密码不一致')
    await apiRequest('/auth/register', { method: 'POST', body: registerForm.value })
    mode.value = 'login'
    noticeText.value = '注册申请已提交，请等待管理员审批'
    registerForm.value = { username: '', password: '', displayName: '', organization: '', applicationReason: '' }
    registerConfirm.value = ''
  } catch (error) {
    localError.value = error.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="mode==='login'" class="auth-screen">
    <aside class="auth-aside">
      <div class="auth-brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div>
      <div class="auth-aside-body">
        <div class="eyebrow auth-eyebrow">CARBONLEDGER · 建筑碳数据平台</div>
        <h2>让每一栋建筑<br/>的碳账本，算得清、核得可追溯。</h2>
        <p>覆盖建材生产、运输配送、现场施工与回收处置四个生命周期阶段，形成从数据到决策、从决策到证据的管理闭环。</p>
        <div class="auth-points">
          <div><ShieldCheck :size="18"/><span>分阶段核算与台账留痕</span></div>
          <div><LayoutGrid :size="18"/><span>多项目目录统一管理</span></div>
          <div><Calculator :size="18"/><span>成本分析与核算</span></div>
        </div>
      </div>
    </aside>
    <main class="auth-main">
      <div class="auth-card">
        <div class="auth-card-head">
          <span class="auth-badge"><LogIn :size="16"/>账号登录</span>
          <h1>欢迎回到碳建智算平台</h1>
          <p class="auth-sub">使用平台账号登录，进入项目目录继续核算工作。</p>
        </div>
        <div v-if="noticeText || notice" class="auth-banner"><CheckCircle2 :size="17"/>{{noticeText || notice}}</div>
        <form class="auth-form" @submit.prevent="doLogin">
          <label class="auth-field"><span>用户名</span><span class="auth-input"><User :size="17"/><input v-model="username" placeholder="请输入用户名" autocomplete="username"/></span></label>
          <label class="auth-field"><span>密码</span><span class="auth-input"><Lock :size="17"/><input v-model="password" type="password" placeholder="请输入密码" autocomplete="current-password"/></span></label>
          <p v-if="shownError" class="auth-error"><X :size="15"/>{{shownError}}</p>
          <button type="submit" class="primary-btn auth-submit"><LogIn :size="18"/>登录</button>
        </form>
        <div class="auth-links"><span>还没有账号？</span><button type="button" @click="switchTo('register')">注册账号<ChevronRight :size="15"/></button></div>
        <div class="auth-demo"><b>账号使用说明</b><span>使用已通过审批的账号登录；首次使用请提交注册申请。</span></div>
      </div>
    </main>
  </div>
  <div v-else class="auth-screen">
    <aside class="auth-aside">
      <div class="auth-brand"><span class="brand-mark"><Recycle :size="22"/></span><span>碳建智算平台</span></div>
      <div class="auth-aside-body">
        <div class="eyebrow auth-eyebrow">ACCOUNT · 账号注册</div>
        <h2>加入团队<br/>共建可信碳数据平台。</h2>
        <p>注册后由管理员分配项目权限，按角色参与数据填报、核算复核与项目审阅。</p>
        <div class="auth-points">
          <div><Check :size="18"/><span>提交申请后等待管理员审批</span></div>
          <div><ShieldCheck :size="18"/><span>按角色控制项目访问范围</span></div>
          <div><Clock :size="18"/><span>审批结果通过站内消息通知</span></div>
        </div>
      </div>
    </aside>
    <main class="auth-main">
      <div class="auth-card">
        <div class="auth-card-head">
          <span class="auth-badge"><UserPlus :size="16"/>注册账号</span>
          <h1>创建平台账号</h1>
          <p class="auth-sub">填写账号信息并提交申请，管理员审批通过后即可登录。</p>
        </div>
        <form class="auth-form" @submit.prevent="doRegister">
          <label class="auth-field"><span>用户名</span><span class="auth-input"><User :size="17"/><input v-model="registerForm.username" required minlength="3" maxlength="50" placeholder="请输入用户名（3-50 个字符）" autocomplete="username"/></span></label>
          <label class="auth-field"><span>密码</span><span class="auth-input"><Lock :size="17"/><input v-model="registerForm.password" required minlength="6" type="password" placeholder="请输入密码（至少 6 位）" autocomplete="new-password"/></span></label>
          <label class="auth-field"><span>确认密码</span><span class="auth-input"><Lock :size="17"/><input v-model="registerConfirm" required type="password" placeholder="请再次输入密码" autocomplete="new-password"/></span></label>
          <label class="auth-field"><span>申请理由</span><span class="auth-input"><FileText :size="17"/><input v-model="registerForm.applicationReason" placeholder="请说明项目使用需求（选填）" maxlength="200"/></span></label>
          <p v-if="shownError" class="auth-error"><X :size="15"/>{{shownError}}</p>
          <button type="submit" class="primary-btn auth-submit"><UserPlus :size="18"/>提交申请</button>
        </form>
        <div class="auth-links"><span>已有账号？</span><button type="button" @click="switchTo('login')"><ArrowLeft :size="15"/>返回登录</button></div>
        <div class="auth-demo"><b>注册说明</b><span>提交后返回登录页并提示“已提交，等待管理员审批”。</span></div>
      </div>
    </main>
  </div>
</template>
