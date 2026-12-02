import { describe, it, expect, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { SyncRepository } from '@shared/sync-repository'
import { createSyncRunner, type SyncTransport } from '@shared/sync-runner'
import { emptySyncState, receiveRows, resolveConflict, type Row, type SyncState } from '@shared/sync-state'
import type { SyncStatusPayload } from '@shared/ipc'
import { UpdateRequiredError } from '@shared/releases'

const row = (title = 'Cloud', revision = 1): Row => ({
  id: 'task-1',
  user_id: 'user-1',
  title,
  description: null,
  category: 'hot',
  is_done: false,
  sort_order: 'a0',
  scheduled_date: null,
  scheduled_time: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  deleted_at: null,
  revision,
})
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
function harness(initial: SyncState | null = null) {
  let disk = initial
  const write = vi.fn((state: SyncState) => {
    disk = clone(state)
    return Promise.resolve()
  })
  const repository = new SyncRepository({ read: () => Promise.resolve(clone(disk)), write, newId: randomUUID })
  const transport: SyncTransport = {
    apply: vi.fn<SyncTransport['apply']>((op) =>
      Promise.resolve({ status: 'applied', row: { ...op.row, revision: op.baseRevision + 1 } }),
    ),
    pull: vi.fn(() => Promise.resolve({ tasks: [], project_notes: [], notes: [] })),
  }
  const status = vi.fn<(value: SyncStatusPayload) => void>()
  const online = vi.fn(() => Promise.resolve(true))
  const runner = createSyncRunner({ repository, transport, userId: () => 'user-1', online, status })
  // Tests explicitly choose when to run the network.
  repository.onMutation = () => {}
  return { repository, write, disk: () => disk, transport, status, online, runner }
}
const seeded = () => receiveRows(emptySyncState(), { tasks: [row()], project_notes: [], notes: [] })

describe('durable revision sync', () => {
  it('retains saved edits when the server requires an update', async () => {
    const h = harness(seeded())
    await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Pending update' }))
    const before = clone(h.repository.snapshot())
    h.transport.checkVersion = vi.fn().mockRejectedValue(new UpdateRequiredError('1.0.0'))
    await h.runner.sync()
    expect(h.status).toHaveBeenLastCalledWith({ status: 'update-required', minimumVersion: '1.0.0' })
    expect(h.transport.apply).not.toHaveBeenCalled()
    expect(h.transport.pull).not.toHaveBeenCalled()
    expect(h.repository.snapshot().outbox).toEqual(before.outbox)
    const upgraded = harness(h.disk())
    await upgraded.runner.sync()
    expect(upgraded.transport.apply).toHaveBeenCalledWith(before.outbox[0])
    expect(upgraded.repository.snapshot().outbox).toHaveLength(0)
  })
  it('detects required updates even with no pending edits', async () => {
    const h = harness(seeded())
    h.transport.checkVersion = vi.fn().mockRejectedValue(new UpdateRequiredError('1.0.0'))
    await h.runner.sync()
    expect(h.status).toHaveBeenLastCalledWith({ status: 'update-required', minimumVersion: '1.0.0' })
    expect(h.transport.pull).not.toHaveBeenCalled()
  })
  it('finishes accepted disk writes before quitting and refuses later edits', async () => {
    const h = harness(seeded())
    let release!: () => void
    const pendingWrite = new Promise<void>((resolve) => {
      release = resolve
    })
    h.write.mockImplementationOnce(async () => {
      await pendingWrite
    })
    const saving = h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Save before restart' }))
    let finished = false
    const quit = h.repository.prepareForQuit().then(() => {
      finished = true
    })
    await Promise.resolve()
    expect(finished).toBe(false)
    const refused = await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Too late' }))
    expect(refused.success).toBe(false)
    release()
    await saving
    await quit
    expect(h.repository.data().tasks[0].title).toBe('Save before restart')
    expect(h.repository.snapshot().outbox).toHaveLength(1)
    h.repository.cancelQuit()
    expect(
      (await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Restart cancelled' }))).success,
    ).toBe(true)
  })
  it('never uploads downloaded records after a restart (original data-loss regression)', async () => {
    const first = harness()
    vi.mocked(first.transport.pull).mockResolvedValue({ tasks: [row('Yesterday', 5)], project_notes: [], notes: [] })
    await first.runner.sync()
    const restarted = harness(first.disk())
    vi.mocked(restarted.transport.pull).mockResolvedValue({
      tasks: [row('Newer other computer edit', 6)],
      project_notes: [],
      notes: [],
    })
    await restarted.runner.sync()
    expect(restarted.transport.apply).not.toHaveBeenCalled()
    expect(restarted.repository.data().tasks[0].title).toBe('Newer other computer edit')
    expect(restarted.status).toHaveBeenLastCalledWith({ status: 'synced' })
  })

  it('commits offline edits and upload IDs together, surviving restarts', async () => {
    const h = harness(seeded())
    h.online.mockResolvedValue(false)
    await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Offline edit' }))
    await h.runner.sync()
    expect(h.status).toHaveBeenLastCalledWith({ status: 'offline' })
    const savedOperation = h.disk()!.outbox[0]
    const restarted = harness(h.disk())
    await restarted.runner.sync()
    expect(restarted.transport.apply).toHaveBeenCalledWith(savedOperation)
    expect(restarted.repository.snapshot().outbox).toHaveLength(0)
  })

  it('does not publish an edit when the atomic disk write fails', async () => {
    const h = harness(seeded())
    h.write.mockRejectedValue(new Error('Disk full'))
    const result = await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Unsaved' }))
    expect(result.success).toBe(false)
    expect(h.repository.data().tasks[0].title).toBe('Cloud')
    expect(h.repository.snapshot().outbox).toHaveLength(0)
  })

  it('retains the operation ID when a response is lost', async () => {
    const h = harness(seeded())
    await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Pending' }))
    const op = h.repository.snapshot().outbox[0]
    vi.mocked(h.transport.apply).mockRejectedValueOnce(new Error('network response lost'))
    await h.runner.sync()
    expect(h.repository.snapshot().outbox[0]).toEqual(op)
    await h.runner.sync()
    expect(h.transport.apply).toHaveBeenNthCalledWith(2, op)
  })

  it('retains conflicts and later local edits, without silently reporting synced', async () => {
    const h = harness(seeded())
    await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'My first edit' }))
    await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'My final edit' }))
    vi.mocked(h.transport.apply).mockResolvedValue({ status: 'conflict', row: row('Other computer', 2) })
    vi.mocked(h.transport.pull).mockResolvedValue({ tasks: [row('Other computer', 2)], project_notes: [], notes: [] })
    await h.runner.sync()
    expect(h.transport.apply).toHaveBeenCalledTimes(1)
    expect(h.repository.data().tasks[0].title).toBe('My final edit')
    expect(h.repository.snapshot().conflicts[0].local.title).toBe('My final edit')
    expect(h.status).toHaveBeenLastCalledWith({ status: 'conflict' })
    expect(h.disk()!.outbox).toHaveLength(2)
  })

  it('resolves to cloud only on explicit choice', async () => {
    const h = harness(seeded())
    await h.repository.mutate((m) => m.tasks.deleteTask('task-1'))
    vi.mocked(h.transport.apply).mockResolvedValue({ status: 'conflict', row: row('Keep cloud', 2) })
    await h.runner.sync()
    const id = h.repository.snapshot().conflicts[0].operationId
    await h.repository.transaction((s) => resolveConflict(s, id, 'remote', randomUUID))
    expect(h.repository.data().tasks[0].title).toBe('Keep cloud')
    expect(h.repository.data().tasks[0].deletedAt).toBeUndefined()
    expect(h.repository.snapshot().outbox).toHaveLength(0)
  })

  it('uses a new operation ID and the displayed cloud revision for local conflict resolution', async () => {
    const h = harness(seeded())
    await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Local' }))
    vi.mocked(h.transport.apply).mockResolvedValue({ status: 'conflict', row: row('Conflict', 2) })
    vi.mocked(h.transport.pull).mockResolvedValue({
      tasks: [row('Even newer unseen change', 3)],
      project_notes: [],
      notes: [],
    })
    await h.runner.sync()
    const id = h.repository.snapshot().conflicts[0].operationId
    await h.repository.transaction((s) => resolveConflict(s, id, 'local', randomUUID))
    expect(h.repository.snapshot().outbox[0]).toMatchObject({ baseRevision: 2, row: { title: 'Local' } })
    expect(h.repository.snapshot().outbox[0].id).not.toBe(id)
  })

  it('keeps an edit made while its predecessor is in flight', async () => {
    const h = harness(seeded())
    await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'First' }))
    let release!: () => void
    const paused = new Promise<void>((resolve) => {
      release = resolve
    })
    let entered!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    vi.mocked(h.transport.apply).mockImplementationOnce(async (op) => {
      entered()
      await paused
      return { status: 'applied', row: { ...op.row, revision: 2 } }
    })
    const run = h.runner.sync()
    await started
    await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Second' }))
    release()
    await run
    expect(h.repository.data().tasks[0].title).toBe('Second')
    expect(h.repository.snapshot().outbox[0].baseRevision).toBe(2)
    expect(h.status).toHaveBeenLastCalledWith({ status: 'pending' })
    await h.runner.sync()
    expect(h.repository.snapshot().outbox).toHaveLength(0)
  })

  it('leaves status as error when download fails after successful uploads', async () => {
    const h = harness(seeded())
    await h.repository.mutate((m) => m.tasks.updateTask({ id: 'task-1', title: 'Saved remotely' }))
    vi.mocked(h.transport.pull).mockRejectedValue(new Error('network unavailable'))
    await h.runner.sync()
    expect(h.repository.snapshot().outbox).toHaveLength(0)
    expect(h.status).toHaveBeenLastCalledWith({ status: 'error', reason: 'network' })
  })

  it('syncs project notes independently without re-uploading their parent', async () => {
    const h = harness(seeded())
    await h.repository.mutate((m) => m.tasks.addProjectNote({ id: 'pn', taskId: 'task-1', content: 'Note only' }))
    expect(h.repository.snapshot().outbox.map((op) => op.table)).toEqual(['project_notes'])
  })

  it('serializes simultaneous local task and note commits', async () => {
    const h = harness()
    await Promise.all([
      h.repository.mutate((m) => m.tasks.addTask({ id: 't', title: 'Task', category: 'warm' })),
      h.repository.mutate((m) => m.notes.addNote({ id: 'n', title: 'Note', content: 'Text' })),
    ])
    expect(h.disk()!.outbox).toHaveLength(2)
    expect(h.repository.data().tasks).toHaveLength(1)
    expect(h.repository.data().notes).toHaveLength(1)
  })

  it('refuses a corrupt outbox instead of starting empty', async () => {
    const repository = new SyncRepository({
      read: () => Promise.resolve({ format: 1 }),
      write: vi.fn(),
      newId: randomUUID,
    })
    await expect(repository.load()).rejects.toThrow('Cannot read sync data')
  })

  it('ignores device clock order when receiving server revisions', async () => {
    const h = harness(seeded())
    vi.mocked(h.transport.pull).mockResolvedValue({
      tasks: [{ ...row('New server revision', 2), updated_at: '2000-01-01T00:00:00Z' }],
      project_notes: [],
      notes: [],
    })
    await h.runner.sync()
    expect(h.repository.data().tasks[0].title).toBe('New server revision')
  })
})
