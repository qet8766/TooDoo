export const RELEASES_URL = 'https://github.com/qet8766/TooDoo/releases/latest'
export type ClientRelease = { platform: 'windows' | 'android'; version: string }

export class UpdateRequiredError extends Error {
  readonly minimumVersion: string
  constructor(minimumVersion: string) {
    super(`TooDoo ${minimumVersion} or later is required to sync.`)
    this.name = 'UpdateRequiredError'
    this.minimumVersion = minimumVersion
  }
}

export function throwSyncError(message: string): never {
  const match = /TOODOO_UPDATE_REQUIRED:([0-9]+\.[0-9]+\.[0-9]+)/.exec(message)
  if (match) throw new UpdateRequiredError(match[1])
  throw new Error(message)
}

export type UpdateStatus = {
  phase: 'disabled' | 'idle' | 'checking' | 'downloading' | 'ready' | 'error'
  currentVersion: string
  nextVersion?: string
  minimumVersion?: string
  percent?: number
  message?: string
}
