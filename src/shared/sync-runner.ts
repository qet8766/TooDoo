import type { SyncStatusPayload } from './ipc'
import type { SyncRepository } from './sync-repository'
import { UpdateRequiredError } from './releases'
import { acceptOperation, recordConflict, receiveRows, type Operation, type Row, type Table } from './sync-state'

export type ApplyResponse = { status: 'applied' | 'conflict'; row: Row | null }
export type SyncTransport = {
  checkVersion?: () => Promise<void>
  apply: (op: Operation) => Promise<ApplyResponse>
  pull: () => Promise<Record<Table, Row[]>>
}

export const createSyncRunner = (options: {
  repository: SyncRepository
  transport: SyncTransport
  userId: () => string | null
  online: () => Promise<boolean>
  status: (status: SyncStatusPayload) => void
}) => {
  const { repository, transport, status } = options
  let running: Promise<void> | undefined
  let requested = false

  const run = async (): Promise<void> => {
    try {
      await repository.load()
      const userId = options.userId()
      if (!userId) {
        status({ status: 'auth-expired' })
        return
      }
      if (!(await options.online())) {
        status({ status: 'offline' })
        return
      }
      if (repository.snapshot().ownerId && repository.snapshot().ownerId !== userId) {
        throw new Error('This local database belongs to another account.')
      }
      if (!repository.snapshot().ownerId) await repository.transaction((state) => ({ ...state, ownerId: userId }))
      do {
        requested = false
        status({ status: 'syncing' })
        await transport.checkVersion?.()
        const operations = [...repository.snapshot().outbox]
        for (const op of operations) {
          if (options.userId() !== userId) throw new Error('Sign-in changed during sync')
          const state = repository.snapshot()
          if (!state.outbox.some((o) => o.id === op.id)) continue
          if (state.conflicts.some((c) => c.table === op.table && c.entityId === op.entityId)) continue
          const response = await transport.apply(op)
          if (response.status === 'conflict') {
            await repository.transaction((current) => recordConflict(current, op, response.row))
          } else {
            if (!response.row || response.row.id !== op.entityId || response.row.revision !== op.baseRevision + 1)
              throw new Error('Invalid sync acknowledgement')
            await repository.transaction((current) => acceptOperation(current, op.id, response.row!))
          }
        }
        const remote = await transport.pull()
        if (options.userId() !== userId) throw new Error('Sign-in changed during sync')
        await repository.transaction((state) => receiveRows(state, remote))
      } while (requested)
      const state = repository.snapshot()
      status({ status: state.conflicts.length ? 'conflict' : state.outbox.length ? 'pending' : 'synced' })
    } catch (error) {
      if (error instanceof UpdateRequiredError) {
        status({ status: 'update-required', minimumVersion: error.minimumVersion })
        return
      }
      console.warn('Sync failed:', error)
      const message = error instanceof Error ? error.message.toLowerCase() : ''
      status({
        status: 'error',
        reason: message.includes('fetch') || message.includes('network') ? 'network' : 'unknown',
      })
    }
  }

  const sync = (): Promise<void> => {
    requested = true
    running ??= run().finally(() => {
      running = undefined
    })
    return running
  }
  repository.onMutation = () => {
    status({ status: 'pending' })
    void sync()
  }
  return { sync }
}
