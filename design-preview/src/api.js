export const API_BASE = '/api'
export const TOKEN_KEY = 'carbonledger-token'

export async function apiRequest(path, options = {}) {
  const { token = localStorage.getItem(TOKEN_KEY), ...requestOptions } = options
  const headers = new Headers(requestOptions.headers || {})
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const isFormData = typeof FormData !== 'undefined' && requestOptions.body instanceof FormData
  if (requestOptions.body != null && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(`${API_BASE}${path.startsWith('/') ? path : `/${path}`}`, {
    ...requestOptions,
    headers,
    body: requestOptions.body != null && !isFormData && typeof requestOptions.body !== 'string'
      ? JSON.stringify(requestOptions.body)
      : requestOptions.body,
  })
  if (response.status === 401) {
    localStorage.removeItem(TOKEN_KEY)
    window.dispatchEvent(new CustomEvent('auth:expired'))
  }
  if (!response.ok) {
    let message = `请求失败（${response.status}）`
    try {
      const payload = await response.json()
      message = Array.isArray(payload.message) ? payload.message.join('；') : payload.message || message
    } catch {}
    throw new Error(message)
  }
  if (response.status === 204) return null
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json')) return response.json()
  return response
}
