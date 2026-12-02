import { IPC, type SyncStatusPayload } from '@shared/ipc'
import { createSyncRunner } from '@shared/sync-runner'
import { createSyncTransport } from '@shared/sync-transport'
import { resolveConflict } from '@shared/sync-state'
import { ok, fail, type Result } from '@shared/result'
import { getRepository } from '../repository'
import { getClient, getUserId, isSyncDisabled } from './supabase'
import { broadcast } from '../../broadcast'
import { app, net } from '../../electron'
import { requireUpdate } from '../../updates'

let snapshot: SyncStatusPayload = { status: 'offline' }
let runner: ReturnType<typeof createSyncRunner> | undefined
let timer: ReturnType<typeof setInterval> | undefined
export const getSyncSnapshot = (): SyncStatusPayload => ({
  ...snapshot,
  pendingCount: getRepository().snapshot().outbox.length,
  conflictCount: getRepository().snapshot().conflicts.length,
})
export const getConflicts = () => getRepository().snapshot().conflicts
export const syncNow = async (): Promise<void> => {
  await runner?.sync()
}

export const resolveSyncConflict = async (id: string, choice: 'local' | 'remote'): Promise<Result<void>> => {
  if (choice !== 'local' && choice !== 'remote') return fail('Invalid conflict choice')
  try {
    const repository = getRepository()
    await repository.transaction((state) => resolveConflict(state, id, choice, repository.storage.newId))
    await syncNow()
    return ok(undefined)
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Unable to resolve conflict')
  }
}

export const initSync = (): void => {
  if (isSyncDisabled()) return
  if (timer) clearInterval(timer)
  runner = createSyncRunner({
    repository: getRepository(),
    transport: createSyncTransport(getClient, { platform: 'windows', version: app.getVersion() }),
    userId: getUserId,
    online: () => Promise.resolve(net.isOnline()),
    status: (next) => {
      snapshot = next
      if (next.status === 'update-required' && next.minimumVersion) requireUpdate(next.minimumVersion)
      broadcast(IPC.SYNC_STATUS_CHANGED, getSyncSnapshot())
    },
  })
  app.on('browser-window-focus', () => {
    void syncNow()
  })
  timer = setInterval(() => {
    void syncNow()
  }, 30_000)
  app.on('before-quit', () => {
    if (timer) clearInterval(timer)
  })
}
