import { useEffect, useState } from 'react'
import type { UpdateStatus } from '@shared/releases'

export function UpdateControl({ banner = false }: { banner?: boolean }) {
  const [state, setState] = useState<UpdateStatus>()
  const [error, setError] = useState('')
  useEffect(() => {
    void window.toodoo.updates.getStatus().then(setState)
    return window.toodoo.updates.onChanged(setState)
  }, [])
  if (!state) return null
  if (banner && !state.minimumVersion && state.phase !== 'ready' && state.phase !== 'downloading') return null
  const restart = async () => {
    try {
      const result = await window.toodoo.updates.install()
      setError(result.success ? '' : result.error)
    } catch {
      setError('Unable to restart. Close and reopen TooDoo to try again.')
    }
  }
  return (
    <div className={banner ? 'update-banner no-drag' : 'update-details no-drag'} role="status">
      {!banner && <p>TooDoo {state.currentVersion}</p>}
      {state.minimumVersion && (
        <p>Update to {state.minimumVersion} or later to resume sync. Saved edits stay on this device.</p>
      )}
      {state.phase === 'downloading' && (
        <p>
          Downloading TooDoo {state.nextVersion}: {state.percent ?? 0}%
        </p>
      )}
      {state.phase === 'ready' && <p>TooDoo {state.nextVersion} is ready. It installs when you close the app.</p>}
      {state.phase === 'ready' ? (
        <button className="font-btn" onClick={() => void restart()}>
          Restart and update
        </button>
      ) : state.phase === 'disabled' ? (
        <>
          {!banner && <p>{state.message}</p>}
          <button className="font-btn" onClick={() => void window.toodoo.updates.openDownloadPage()}>
            Get Windows installer
          </button>
        </>
      ) : (
        <button
          className="font-btn"
          disabled={state.phase === 'checking' || state.phase === 'downloading'}
          onClick={() => void window.toodoo.updates.check()}
        >
          {state.phase === 'checking' ? 'Checking for updates…' : 'Check for updates'}
        </button>
      )}
      {state.phase === 'error' && <p>Update failed: {state.message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
