import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApplyResponse, SyncTransport } from './sync-runner'
import type { Row, Table } from './sync-state'
import { throwSyncError, type ClientRelease } from './releases'

export const createSyncTransport = (getClient: () => SupabaseClient, release: ClientRelease): SyncTransport => ({
  async checkVersion() {
    const { error } = await getClient().rpc('sync_check_version', {
      client_platform: release.platform,
      client_version: release.version,
    })
    if (error) throwSyncError(error.message)
  },
  async apply(op) {
    const result = await getClient().rpc('sync_apply', {
      operation_id: op.id,
      entity_table: op.table,
      entity_id: op.entityId,
      base_revision: op.baseRevision,
      payload: op.row,
      client_platform: release.platform,
      client_version: release.version,
    })
    if (result.error) throwSyncError(result.error.message)
    const data: unknown = result.data
    if (
      !data ||
      typeof data !== 'object' ||
      !('status' in data) ||
      (data.status !== 'applied' && data.status !== 'conflict')
    )
      throw new Error('Invalid sync response')
    return data as ApplyResponse
  },
  async pull() {
    const read = async (table: Table): Promise<Row[]> => {
      const rows: Row[] = []
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await getClient()
          .from(table)
          .select('*')
          .order('id')
          .range(offset, offset + 499)
        if (error) throw new Error(error.message)
        rows.push(...(data as Row[]))
        if (data.length < 500) return rows
      }
    }
    const [tasks, project_notes, notes] = await Promise.all([read('tasks'), read('project_notes'), read('notes')])
    return { tasks, project_notes, notes }
  },
})
