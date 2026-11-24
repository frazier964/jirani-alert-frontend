import { getFunctionsBaseUrl } from './backendBase'

const BACKEND_URL = getFunctionsBaseUrl()

export async function submitSupportRequest(payload) {
  if (!BACKEND_URL) throw new Error('Support service is not configured.')

  let response
  try {
    response = await fetch(`${BACKEND_URL}/submitSupportRequest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch (error) {
    throw new Error(`Unable to reach support. Check your connection and try again. ${error?.message || ''}`.trim(), { cause: error })
  }

  const responseText = await response.text()
  let data
  try {
    data = responseText ? JSON.parse(responseText) : {}
  } catch {
    data = { error: responseText.slice(0, 300) }
  }
  if (!response.ok) throw new Error(data.error || `Support service returned HTTP ${response.status}`)
  if (!data.ticketId) throw new Error('The support service did not confirm that your request was saved.')
  return data
}
