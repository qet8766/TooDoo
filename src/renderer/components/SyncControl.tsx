import { useEffect, useState } from 'react'
import type { SyncStatusPayload } from '@shared/ipc'
import type { Conflict } from '@shared/sync-state'
import { describeConflictRow } from '@shared/conflict-description'
import { UpdateControl } from './UpdateControl'

export const SyncControl = () => {
  const [status, setStatus] = useState<SyncStatusPayload>({ status: 'offline' })
  const [open, setOpen] = useState(false)
  const [conflicts, setConflicts] = useState<Conflict[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void window.toodoo.sync.getStatus().then(setStatus)
    return window.toodoo.onSyncStatusChanged(setStatus)
  }, [])
  useEffect(() => {
    if (open)
      void window.toodoo.sync
        .getConflicts()
        .then(setConflicts)
        .catch(() => setError('Unable to read conflicts'))
  }, [open, status])
  const resolve = async (id: string, choice: 'local' | 'remote') => {
    setBusy(true)
    setError('')
    try {
      const result = await window.toodoo.sync.resolve(id, choice)
      if (!result.success) setError(result.error)
      setConflicts(await window.toodoo.sync.getConflicts())
    } catch {
      setError('Unable to save your choice. Both copies are still retained.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        className="font-btn"
        onClick={() => setOpen(true)}
        title={`Sync: ${status.status}`}
        aria-label={`Sync: ${status.status}`}
      >
        <span className={`sync-dot sync-${status.status}`} />
        {status.conflictCount ? ` ${status.conflictCount}` : ''}
      </button>
      {open && (
        <div
          className="modal-backdrop no-drag"
          role="dialog"
          aria-label="Sync"
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: '#15171ef5', padding: 16, overflowY: 'auto' }}
        >
          <button className="font-btn" onClick={() => setOpen(false)}>
            Close
          </button>
          <p>
            Sync: {status.status}. {status.pendingCount ?? 0} pending changes.
          </p>
          <button
            className="font-btn"
            disabled={busy || status.status === 'syncing'}
            onClick={() => void window.toodoo.sync.retry()}
          >
            Retry sync
          </button>
          {error && <p role="alert">{error}</p>}
          <UpdateControl />
          {conflicts.length > 0 && (
            <p>This item changed on another device. Compare both copies and choose which to keep.</p>
          )}
          {conflicts.map((conflict) => (
            <div key={conflict.operationId} style={{ borderTop: '1px solid #555', marginTop: 16 }}>
              <p>This device</p>
              <pre style={{ whiteSpace: 'pre-wrap' }}>{describeConflictRow(conflict.local)}</pre>
              <p>Cloud</p>
              <pre style={{ whiteSpace: 'pre-wrap' }}>{describeConflictRow(conflict.remote)}</pre>
              <button className="font-btn" disabled={busy} onClick={() => void resolve(conflict.operationId, 'local')}>
                Keep this device’s copy
              </button>
              <button className="font-btn" disabled={busy} onClick={() => void resolve(conflict.operationId, 'remote')}>
                Keep cloud copy
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
