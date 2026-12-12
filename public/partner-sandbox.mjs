// Node 22+. Local onboarding simulator. Restart to clear all data.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

const accounts = new Map()
const spots = new Map()
const notes = []
const partner = {
  id: randomUUID(),
  slug: 'sandbox',
  name: 'Test Platform 130',
  contact_email: 'demo@example.test',
  pulses_remaining: 100,
  low_balance_at: 10,
  theme: {
    default_question: null,
    default_accent: null,
    default_thank_you_message: null,
    default_summary_language: null,
  },
  badge: { mode: 'pulse', label: null, url: null, privacy_url: null },
}

const server = createServer(async (req, res) => {
  const host = '127.0.0.1:' + server.address().port
  const origin = 'http://' + host
  const send = (status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify(body))
  }
  const fail = (status, code, message) =>
    send(status, { error: { code, message } })
  const missing = () => fail(404, 'not_found', 'Unknown sandbox route or ID')
  const invalid = () =>
    fail(422, 'invalid_request', 'Use the sandbox example fields')
  if (req.headers.host !== host || !req.url.startsWith('/')) return missing()
  const url = new URL(origin + req.url)
  const path = url.pathname
  const method = req.method
  if (path.startsWith('/f/')) {
    const account = [...accounts.values()].find((a) => path === '/f/' + a.code)
    if (!account) return missing()
    const slug = url.searchParams.get('spot')
    const table = spots.get(account.external_id + '/' + slug)
    if (slug !== null && !table) return missing()
    const page = (body) => {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy':
          "default-src 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'unsafe-inline'",
      })
      res.end(
        `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pulse sandbox</title><style>body{max-width:30rem;margin:12vh auto;padding:24px;background:#faf8f1;color:#20241f;font:18px/1.5 system-ui}button{font:inherit;background:#194c37;color:white;border:0;border-radius:9px;padding:12px 18px;cursor:pointer}</style><main><strong>Pulse sandbox</strong>${body}</main></html>`,
      )
    }
    if (method === 'GET')
      return page(
        '<p>“The soup was delicious.”</p><form method="post"><button>Send sample feedback</button></form>',
      )
    if (method !== 'POST' || req.headers.origin !== origin) return missing()
    if (!partner.pulses_remaining)
      return page('<p>Restart the sandbox to reset your pulses.</p>')
    partner.pulses_remaining--
    notes.push({
      id: randomUUID(),
      created_at: new Date().toISOString(),
      account: { id: account.id, external_id: account.external_id },
      spot:
        slug === null
          ? null
          : {
              id: table.id,
              external_id: table.external_id,
              slug: table.slug,
              name: table.name,
            },
      status: 'ready',
      source: 'text',
      channel: 'qr',
      duration: null,
      has_audio: false,
      customer_name: null,
      sentiment: 'positive',
      language: 'English',
      transcript: 'The soup was delicious.',
      translation: null,
      translation_language: 'en',
      summary: 'The guest enjoyed the soup.',
      themes: ['food'],
      likes: ['delicious soup'],
      dislikes: [],
      context: null,
    })
    return page('<p>Sample sent. Read it with <code>GET /feedback</code>.</p>')
  }

  if (req.headers.authorization !== 'Bearer pk_test_local')
    return fail(401, 'unauthorized', 'Use pk_test_local only')
  const prefix = '/api/partner/v1'
  if (!path.startsWith(prefix + '/')) return missing()
  const route = path.slice(prefix.length)
  if (method === 'GET') {
    if (route === '/me') return send(200, partner)
    if (route === '/feedback') {
      const id = url.searchParams.get('account')
      if ([...url.searchParams.keys()].some((k) => k !== 'account'))
        return invalid()
      if (id !== null && !accounts.has(id)) return missing()
      return send(200, {
        data: notes.filter((n) => id === null || n.account.external_id === id),
        next_cursor: null,
      })
    }
    const note = notes.find((n) => route === '/feedback/' + n.id)
    return note ? send(200, note) : missing()
  }

  const match =
    /^\/accounts\/([\w.:-]{1,100})(?:\/spots\/([\w.:-]{1,100}))?$/.exec(route)
  if (method !== 'PUT' || !match) return missing()
  const [, id, spotId] = match
  let body
  try {
    let raw = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > 4096) return invalid()
    }
    body = JSON.parse(raw)
  } catch {
    return fail(400, 'invalid_json', 'Expected JSON')
  }
  if (
    !body ||
    typeof body.name !== 'string' ||
    Object.keys(body).some((k) => k !== 'name' && (spotId || k !== 'email'))
  )
    return invalid()
  const name = body.name.trim().replace(/\s+/g, ' ')
  if (!name || name.length > (spotId ? 60 : 100)) return invalid()
  const account = accounts.get(id)
  if (spotId) {
    if (!account) return missing()
    const key = id + '/' + spotId
    const existing = spots.get(key)
    const table = existing ?? {
      id: randomUUID(),
      external_id: spotId,
      slug: spotId,
      feedback_url: account.feedback_url + '?spot=' + spotId,
    }
    table.name = name
    spots.set(key, table)
    return send(existing ? 200 : 201, table)
  }
  if (
    typeof body.email !== 'string' ||
    !/^[^@\s]+@[^@\s]+\.test$/i.test(body.email)
  )
    return fail(422, 'invalid_request', 'Use a .test email address')
  const email = body.email.toLowerCase()
  if (account && account.email !== email)
    return fail(409, 'email_cannot_change', 'Login email cannot change')
  if (!account && [...accounts.values()].some((a) => a.email === email))
    return fail(409, 'email_in_use', 'Email already in use')
  const code = randomUUID()
  const location = account ?? {
    id: randomUUID(),
    external_id: id,
    email,
    code,
    feedback_url: origin + '/f/' + code,
    summary_language: 'en',
    email_alerts: true,
    created_at: new Date().toISOString(),
    branding: {
      question: null,
      accent: null,
      thank_you_message: null,
      google_review_url: null,
      logo_url: null,
    },
    widget: { key: null, sites: [] },
  }
  location.name = name
  accounts.set(id, location)
  return send(account ? 200 : 201, location)
})

server.listen(process.argv[2] === '--ephemeral' ? 0 : 4381, '127.0.0.1', () => {
  console.log(
    'Pulse sandbox http://127.0.0.1:' +
      server.address().port +
      '/api/partner/v1',
  )
})
