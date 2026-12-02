import type { UpdateStatus } from '@shared/releases'
import { fail, ok, type Result } from '@shared/result'

type Options = {
  version: string
  enabled: boolean
  disabledMessage?: string
  check: () => Promise<unknown>
  prepareForQuit: () => Promise<void>
  cancelQuit: () => void
  install: () => void
  changed: (state: UpdateStatus) => void
}

export class UpdateController {
  private state: UpdateStatus
  private checking?: Promise<void>
  private installing = false
  private readonly options: Options

  constructor(options: Options) {
    this.options = options
    this.state = {
      phase: options.enabled ? 'idle' : 'disabled',
      currentVersion: options.version,
      message: options.disabledMessage,
    }
  }

  snapshot = (): UpdateStatus => ({ ...this.state })

  private set(patch: Partial<UpdateStatus>): void {
    this.state = { ...this.state, ...patch }
    this.options.changed(this.snapshot())
  }

  requireVersion(minimumVersion: string): void {
    this.set({ minimumVersion })
  }

  available(version: string): void {
    this.set({ phase: 'downloading', nextVersion: version, percent: 0, message: undefined })
  }

  progress(percent: number): void {
    this.set({ phase: 'downloading', percent: Math.round(percent) })
  }

  ready(version: string): void {
    this.set({ phase: 'ready', nextVersion: version, percent: 100, message: undefined })
  }

  failed(error: Error): void {
    const failedInstall = this.installing
    if (failedInstall) {
      this.installing = false
      this.options.cancelQuit()
    }
    // A failed check must not discard a previously verified installer.
    this.set({ phase: !failedInstall && this.state.phase === 'ready' ? 'ready' : 'error', message: error.message })
  }

  check = async (): Promise<void> => {
    if (!this.options.enabled || this.state.phase === 'ready' || this.state.phase === 'downloading') return
    if (this.checking) return this.checking
    this.set({ phase: 'checking', message: undefined })
    this.checking = this.options
      .check()
      .then(() => {
        if (this.state.phase === 'checking') this.set({ phase: 'idle' })
      })
      .catch((error: unknown) => this.failed(error instanceof Error ? error : new Error('Update check failed')))
      .finally(() => {
        this.checking = undefined
      })
    return this.checking
  }

  install = async (): Promise<Result<void>> => {
    if (this.installing) return fail('Restart is already in progress.')
    if (this.state.phase !== 'ready') return fail('The update has not finished downloading.')
    this.installing = true
    try {
      await this.options.prepareForQuit()
      this.options.install()
      if (!this.installing) return fail(this.state.message ?? 'The update installer could not start.')
      return ok(undefined)
    } catch (error) {
      this.installing = false
      this.options.cancelQuit()
      return fail(error instanceof Error ? error.message : 'Unable to restart for the update.')
    }
  }
}
