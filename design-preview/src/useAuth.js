import { ref } from 'vue'
import { apiRequest, TOKEN_KEY } from './api.js'

export function useAuth() {
  const sessionUser = ref(null)
  const sessionToken = ref(localStorage.getItem(TOKEN_KEY) || '')
  async function loadSession() {
    const token = localStorage.getItem(TOKEN_KEY)
    if (!token) {
      sessionToken.value = ''
      sessionUser.value = null
      return false
    }
    try {
      sessionUser.value = await apiRequest('/auth/me', { token })
      sessionToken.value = token
      return true
    } catch {
      sessionUser.value = null
      sessionToken.value = ''
      return false
    }
  }
  async function login(username, password) {
    const result = await apiRequest('/auth/login', { method: 'POST', body: { username: username.trim(), password } })
    sessionToken.value = result.accessToken
    localStorage.setItem(TOKEN_KEY, result.accessToken)
    sessionUser.value = result.user
    return result.user
  }
  function clearSession() {
    localStorage.removeItem(TOKEN_KEY)
    sessionToken.value = ''
    sessionUser.value = null
  }
  return { sessionUser, sessionToken, loadSession, login, clearSession }
}
