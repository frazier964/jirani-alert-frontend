const SAME_ORIGIN_API_BASE = '/api'
const PROD_FUNCTIONS_BASE = 'https://us-central1-jiranialert.cloudfunctions.net'

export function getFunctionsBaseUrl() {
  const explicitBase = String(import.meta.env.VITE_FUNCTIONS_BASE || import.meta.env.VITE_BACKEND_URL || '').trim()
  // Browser requests use the same-origin proxy so deployment auth calls avoid CORS.
  if (typeof window !== 'undefined') return SAME_ORIGIN_API_BASE
  if (explicitBase) {
    return explicitBase
  }

  return PROD_FUNCTIONS_BASE
}
