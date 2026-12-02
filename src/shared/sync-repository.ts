import { createTaskModel } from './tasks-model'
import { createNoteModel } from './notes-model'
import { fail, type Result } from './result'
import { emptySyncState, materialize, parseSyncState, stageChanges, type SyncState } from './sync-state'

export type Models = { tasks: ReturnType<typeof createTaskModel>; notes: ReturnType<typeof createNoteModel> }
export type Storage = { read: () => Promise<unknown>; write: (state: SyncState) => Promise<void>; newId: () => string }

/** One atomic document holds the server cache AND all unsent edits. */
export class SyncRepository {
  private state = emptySyncState()
  private loading?: Promise<void>
  private chain: Promise<unknown> = Promise.resolve()
  private closing = false
  private listeners = new Set<() => void>()
  onMutation: () => void = () => {}
  readonly storage: Storage

  constructor(storage: Storage) {
    this.storage = storage
  }

  load(): Promise<void> {
    this.loading ??= this.storage.read().then((raw) => {
      this.state = parseSyncState(raw)
    })
    return this.loading
  }

  snapshot(): SyncState {
    return this.state
  }
  data() {
    return materialize(this.state)
  }
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('TooDoo is restarting. Please reopen it to save changes.'))
    const run = this.chain.then(async () => {
      await this.load()
      return fn()
    })
    this.chain = run.catch(() => {})
    return run
  }

  /** Finish accepted disk writes before an update replaces the process. */
  async prepareForQuit(): Promise<void> {
    this.closing = true
    await this.chain
  }

  cancelQuit(): void {
    this.closing = false
  }

  private async commit(next: SyncState): Promise<void> {
    await this.storage.write(next)
    this.state = next
    for (const listener of this.listeners) listener()
  }

  transaction(update: (state: SyncState) => SyncState): Promise<void> {
    return this.serialize(async () => {
      await this.commit(update(this.state))
    })
  }

  mutate<T>(edit: (models: Models) => Result<T>): Promise<Result<T>> {
    return this.serialize(async () => {
      const data = this.data()
      const tasks = createTaskModel(data.tasks)
      const notes = createNoteModel(data.notes)
      const result = edit({ tasks, notes })
      if (!result.success) return result
      const next = stageChanges(this.state, tasks.getAllTasksRaw(), notes.getAllNotesRaw(), this.storage.newId)
      if (next.outbox.length !== this.state.outbox.length) {
        await this.commit(next)
        this.onMutation()
      }
      return result
    }).catch((error) => fail(error instanceof Error ? error.message : 'Unable to save changes'))
  }
}
