import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { expect, it } from 'vitest'
import spec from '../public/partner-v1.json'

it('provisions a stable table link and reads a simulated note without live credentials', async () => {
  const server = spawn(
    process.execPath,
    ['public/partner-sandbox.mjs', '--ephemeral'],
    { env: { NODE_ENV: 'test' } },
  )
  try {
    const [line] = await once(server.stdout, 'data')
    const base = line.toString().trim().split(' ').at(-1)
    const headers = {
      Authorization: 'Bearer pk_test_local',
      'Content-Type': 'application/json',
    }
    const put = (path: string, body: object) =>
      fetch(base + path, { method: 'PUT', headers, body: JSON.stringify(body) })
    expect((await fetch(base + '/me')).status).toBe(401)
    const me = async () => (await fetch(base + '/me', { headers })).json()
    const initial = await me()
    const account = '/accounts/demo-001'
    const spot = account + '/spots/table-1'
    const input = { name: 'Test Café 130', email: 'demo@example.test' }
    expect((await put(spot, { name: 'Table 1' })).status).toBe(404)
    expect(
      (await put(account, { ...input, email: 'demo@example.com' })).status,
    ).toBe(422)
    const created = await put(account, input)
    expect(created.status).toBe(201)
    const location = await created.json()
    expect((await put(account, input)).status).toBe(200)
    expect(
      (await put(account, { ...input, email: 'other@example.test' })).status,
    ).toBe(409)
    const table = await put(spot, { name: 'Table 1' })
    expect(table.status).toBe(201)
    const first = await table.json()
    const renamed = await put(spot, { name: 'Table 2' })
    expect(renamed.status).toBe(200)
    expect(await renamed.json()).toEqual({ ...first, name: 'Table 2' })
    const url = first.feedback_url
    expect(new URL(url).origin).toBe(new URL(base).origin)
    for (const link of [url, location.feedback_url]) {
      const sent = await fetch(link, {
        method: 'POST',
        headers: { origin: new URL(base).origin },
      })
      expect(sent.ok).toBe(true)
    }
    const page = await (
      await fetch(base + '/feedback?account=demo-001', { headers })
    ).json()
    expect(page.data).toMatchObject([
      { account: { id: location.id }, spot: { id: first.id }, status: 'ready' },
      { account: { id: location.id }, spot: null },
    ])
    const note = page.data[0]
    expect(
      await (await fetch(base + '/feedback/' + note.id, { headers })).json(),
    ).toEqual(note)
    expect((await me()).pulses_remaining).toBe(initial.pulses_remaining - 2)
    const schemas = spec.components.schemas
    for (const [body, schema] of [
      [initial, schemas.Partner],
      [location, schemas.Account],
      [first, schemas.Spot],
      [note, schemas.Feedback],
      [page, schemas.FeedbackListResponse],
    ] as const) {
      expect(Object.keys(body).sort()).toEqual([...schema.required].sort())
    }
  } finally {
    server.kill()
  }
})
