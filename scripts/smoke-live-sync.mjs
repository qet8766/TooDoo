// Read-only production health check. Start the updated desktop app first so its
// saved access token is current. This script never refreshes tokens or writes rows.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const profile = process.env.APPDATA
  ? join(process.env.APPDATA, 'toodoo')
  : join(process.env.HOME ?? '', '.config', 'toodoo')
const source = readFileSync(new URL('../src/main/db/sync/supabase.ts', import.meta.url), 'utf8')
const url = source.match(/const SUPABASE_URL = '([^']+)'/)[1]
const key = source.match(/const SUPABASE_ANON_KEY =\s*'([^']+)'/)[1]
const session = JSON.parse(readFileSync(join(profile, 'auth-session.json'), 'utf8'))
if (!session?.access_token) throw new Error('Sign in using the updated desktop app first.')
const headers = { apikey: key, Authorization: 'Bearer ' + session.access_token }

for (const table of ['tasks', 'project_notes', 'notes']) {
  const response = await fetch(url + '/rest/v1/' + table + '?select=id,revision&limit=1', {
    headers: { ...headers, Prefer: 'count=exact' },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(table + ': HTTP ' + response.status + '. Start the app to refresh its session.')
  const rows = await response.json()
  if (rows.some((row) => !Number.isSafeInteger(row.revision) || row.revision < 1))
    throw new Error('Sync v2 migration is missing.')
  console.log(table + ': OK (' + response.headers.get('content-range') + ')')
}
const state = JSON.parse(readFileSync(join(profile, 'data', 'sync-v2.json'), 'utf8'))
console.log(
  JSON.stringify({
    protocol: state.format,
    cachedRows: Object.keys(state.server).length,
    pending: state.outbox.length,
    conflicts: state.conflicts.length,
  }),
)
