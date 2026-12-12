// Node 22+. Both PUTs create or update real records. Reuse your IDs on retries.
// Set PULSE to the trusted API base (including /api/partner/v1) and PULSE_KEY
// in the server environment. Run with your own location, email and table:
// LOCATION_ID=demo-001 LOCATION_NAME='Test Café 130' OWNER_EMAIL=... \
// TABLE_ID=table-1 TABLE_NAME='Table 1' node examples/partner.mjs

const required = (name) => {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Set ${name}`)
  return value
}

const externalId = (name) => {
  const id = required(name)
  if (!/^[a-zA-Z0-9.:_-]{1,100}$/.test(id) || id === '.' || id === '..') {
    throw new Error(`Invalid ${name}. Use a stable ID such as demo-001.`)
  }
  return id
}

const base = new URL(required('PULSE'))
const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
if (base.protocol !== 'https:' && !(local && base.protocol === 'http:')) {
  throw new Error('Use HTTPS or a local Pulse server.')
}
const key = required('PULSE_KEY')
const account = `/accounts/${externalId('LOCATION_ID')}`
const spot = `${account}/spots/${externalId('TABLE_ID')}`
const location = {
  name: required('LOCATION_NAME'),
  email: required('OWNER_EMAIL'),
}
const table = { name: required('TABLE_NAME') }

const request = async (path, data) => {
  const response = await fetch(base.href.replace(/\/$/, '') + path, {
    method: data ? 'PUT' : 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      ...(data && { 'Content-Type': 'application/json' }),
    },
    body: JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    const retry = response.headers.get('retry-after')
    throw new Error(
      `${response.status} ${path} ${result?.error?.code ?? response.statusText}` +
        (retry ? ` (retry after ${retry}s)` : ''),
    )
  }
  return response.json()
}

const partner = await request('/me')
console.log('Shared pulses remaining', partner.pulses_remaining)
await request(account, location)
const result = await request(spot, table)
console.log('Table feedback link', new URL(result.feedback_url, base).href)
