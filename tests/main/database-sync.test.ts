import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../src/main/db/store', () => ({
  readJsonFile: vi.fn(() => null),
  writeJsonFile: vi.fn(),
  ensureDir: vi.fn(),
  isStoreError: (v: unknown) => !!v && typeof v === 'object' && 'type' in v,
}))
vi.mock('../../src/main/broadcast', () => ({ broadcastTaskChange: vi.fn(), broadcastNotesChange: vi.fn() }))
vi.mock('../../src/main/electron', () => ({ app: { getPath: () => '/mock/userData' } }))
import { initDatabase, addTask, addNote, addProjectNote, deleteTask, getTasks, getNotes } from '@main/db/database'
import { getRepository } from '@main/db/repository'
import { writeJsonFile } from '@main/db/store'

beforeEach(async () => {
  await initDatabase()
})
describe('desktop database atomic persistence', () => {
  it('saves tasks and outbox in the same file before returning success', async () => {
    expect((await addTask({ id: 't', title: 'Task', category: 'hot' })).success).toBe(true)
    expect(writeJsonFile).toHaveBeenLastCalledWith(
      expect.stringContaining('sync-v2.json'),
      expect.objectContaining({ outbox: [expect.objectContaining({ table: 'tasks', entityId: 't' })] }),
    )
    expect(getTasks()).toHaveLength(1)
  })
  it('does not show unsaved changes on disk failure', async () => {
    vi.mocked(writeJsonFile).mockReturnValueOnce({ type: 'io_error', message: 'Disk full' })
    expect((await addTask({ id: 't', title: 'Task', category: 'hot' })).success).toBe(false)
    expect(getTasks()).toHaveLength(0)
  })
  it('persists task and project note operations in parent-first order', async () => {
    await addTask({ id: 't', title: 'Task', category: 'timed' })
    await addProjectNote({ id: 'pn', taskId: 't', content: 'Project note' })
    expect(
      getRepository()
        .snapshot()
        .outbox.map((op) => op.table),
    ).toEqual(['tasks', 'project_notes'])
  })
  it('keeps deleted rows in the outbox and hides them in UI reads', async () => {
    await addTask({ id: 't', title: 'Task', category: 'hot' })
    await deleteTask('t')
    expect(getTasks()).toHaveLength(0)
    expect(getRepository().snapshot().outbox[1].row.deleted_at).toBeTruthy()
  })
  it('saves notes through the same document', async () => {
    await addNote({ id: 'n', title: 'Note', content: 'Body' })
    expect(getNotes()).toHaveLength(1)
    expect(getRepository().snapshot().outbox[0].table).toBe('notes')
  })
})
