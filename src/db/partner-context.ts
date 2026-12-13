import { AsyncLocalStorage } from 'node:async_hooks'
import { sql } from 'drizzle-orm'
import { db as live } from '@/db/index'

type Transaction = Parameters<Parameters<typeof live.transaction>[0]>[0]
const sandbox = new AsyncLocalStorage<Transaction>()
export const testingPartner = () => !!sandbox.getStore()

// SET LOCAL is reverted on commit or rollback, including with pooled connections.
// Deliberately omit public so a missing test table can never resolve to live data.
export const inSandbox = <T>(work: () => Promise<T>) =>
  live.transaction(async (tx) => {
    await tx.execute(
      sql`set local search_path = pg_catalog, pulse_test, pg_temp`,
    )
    return sandbox.run(tx, work)
  })

// Resolve at query time so v1 handlers can share serializers and SQL across modes.
export const db = new Proxy(live, {
  get(target, property) {
    const connection = sandbox.getStore() ?? target
    const value = Reflect.get(connection, property)
    return typeof value === 'function' ? value.bind(connection) : value
  },
})
