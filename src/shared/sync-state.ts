import type { Note, Task } from './types'
import { fromNoteRow, fromProjectNoteRow, fromTaskRow, toNoteRow, toProjectNoteRow, toTaskRow } from './supabase-types'

export type Table = 'tasks' | 'project_notes' | 'notes'
export type Row = Record<string, unknown> & { id: string; revision?: number }
export type Operation = { id: string; table: Table; entityId: string; baseRevision: number; row: Row }
export type Conflict = { operationId: string; table: Table; entityId: string; local: Row; remote: Row | null }
export type SyncState = {
  format: 2
  ownerId: string | null
  server: Record<string, Row>
  outbox: Operation[]
  conflicts: Conflict[]
}

export const emptySyncState = (): SyncState => ({ format: 2, ownerId: null, server: {}, outbox: [], conflicts: [] })
export const entityKey = (table: Table, id: string): string => `${table}:${id}`

// Refuse corrupt state instead of silently losing the durable outbox.
export const parseSyncState = (raw: unknown): SyncState => {
  if (raw === null) return emptySyncState()
  const state = raw as SyncState
  const tables: string[] = ['tasks', 'project_notes', 'notes']
  if (
    !state ||
    state.format !== 2 ||
    !state.server ||
    typeof state.server !== 'object' ||
    Array.isArray(state.server) ||
    (state.ownerId !== null && typeof state.ownerId !== 'string') ||
    !Array.isArray(state.outbox) ||
    !Array.isArray(state.conflicts) ||
    Object.values(state.server).some(
      (row) => !row || typeof row.id !== 'string' || !Number.isSafeInteger(row.revision) || Number(row.revision) < 1,
    ) ||
    state.outbox.some(
      (op) =>
        !op ||
        typeof op.id !== 'string' ||
        !tables.includes(op.table) ||
        typeof op.entityId !== 'string' ||
        !Number.isSafeInteger(op.baseRevision) ||
        op.baseRevision < 0 ||
        !op.row ||
        op.row.id !== op.entityId,
    ) ||
    new Set(state.outbox.map((op) => op.id)).size !== state.outbox.length ||
    state.conflicts.some(
      (conflict) =>
        !conflict ||
        !state.outbox.some((op) => op.id === conflict.operationId) ||
        !tables.includes(conflict.table) ||
        !conflict.local ||
        conflict.local.id !== conflict.entityId,
    )
  ) {
    throw new Error('Cannot read sync data. Preserve the file and restore a backup.')
  }
  return state
}

export const visibleRows = (state: SyncState): Record<string, Row> => {
  const rows = { ...state.server }
  for (const op of state.outbox) rows[entityKey(op.table, op.entityId)] = op.row
  return rows
}

export const materialize = (state: SyncState): { tasks: Task[]; notes: Note[] } => {
  const rows = visibleRows(state)
  const tasks: Task[] = []
  const notes: Note[] = []
  const projectNotes = new Map<string, ReturnType<typeof fromProjectNoteRow>[]>()
  for (const [key, row] of Object.entries(rows)) {
    if (key.startsWith('project_notes:')) {
      const note = fromProjectNoteRow(row as unknown as Parameters<typeof fromProjectNoteRow>[0])
      projectNotes.set(note.taskId, [...(projectNotes.get(note.taskId) ?? []), note])
    }
  }
  for (const [key, row] of Object.entries(rows)) {
    if (key.startsWith('tasks:')) {
      const task = fromTaskRow(row as unknown as Parameters<typeof fromTaskRow>[0])
      tasks.push({ ...task, projectNotes: projectNotes.get(task.id) })
    } else if (key.startsWith('notes:')) {
      notes.push(fromNoteRow(row as unknown as Parameters<typeof fromNoteRow>[0]))
    }
  }
  return { tasks, notes }
}

const content = (row: Row): string =>
  JSON.stringify(
    Object.entries(row)
      .filter(([key]) => !['user_id', 'revision', 'updated_at', 'created_at'].includes(key))
      .sort(([a], [b]) => a.localeCompare(b)),
  )

// Local edits are the ONLY entry point into the outbox. Timestamps are display data.
export const stageChanges = (state: SyncState, tasks: Task[], notes: Note[], newId: () => string): SyncState => {
  const before = visibleRows(state)
  const candidates: [Table, Row][] = [
    ...tasks.map((task): [Table, Row] => ['tasks', toTaskRow(task, state.ownerId ?? '')]),
    ...tasks.flatMap((task) =>
      (task.projectNotes ?? []).map((note): [Table, Row] => [
        'project_notes',
        toProjectNoteRow(note, state.ownerId ?? ''),
      ]),
    ),
    ...notes.map((note): [Table, Row] => ['notes', toNoteRow(note, state.ownerId ?? '')]),
  ]
  const outbox = [...state.outbox]
  for (const [table, row] of candidates) {
    const key = entityKey(table, row.id)
    if (before[key] && content(before[key]) === content(row)) continue
    if (state.conflicts.some((c) => c.table === table && c.entityId === row.id)) {
      throw new Error('Resolve the sync conflict for this item before editing it.')
    }
    const previous = [...outbox].reverse().find((op) => op.table === table && op.entityId === row.id)
    const baseRevision = previous ? previous.baseRevision + 1 : Number(state.server[key]?.revision ?? 0)
    outbox.push({ id: newId(), table, entityId: row.id, baseRevision, row })
  }
  return { ...state, outbox }
}

export const acceptOperation = (state: SyncState, operationId: string, row: Row): SyncState => {
  const op = state.outbox.find((o) => o.id === operationId)
  if (!op) return state
  const key = entityKey(op.table, op.entityId)
  const current = state.server[key]
  return {
    ...state,
    server: { ...state.server, [key]: current && Number(current.revision) > Number(row.revision) ? current : row },
    outbox: state.outbox.filter((o) => o.id !== operationId),
  }
}

export const recordConflict = (state: SyncState, op: Operation, remote: Row | null): SyncState => ({
  ...state,
  conflicts: [
    ...state.conflicts.filter((c) => c.table !== op.table || c.entityId !== op.entityId),
    {
      operationId: op.id,
      table: op.table,
      entityId: op.entityId,
      local: visibleRows(state)[entityKey(op.table, op.entityId)],
      remote,
    },
  ],
})

export const receiveRows = (state: SyncState, tables: Record<Table, Row[]>): SyncState => {
  const server = { ...state.server }
  for (const table of ['tasks', 'project_notes', 'notes'] as const) {
    for (const row of tables[table]) {
      if (!Number.isSafeInteger(row.revision) || Number(row.revision) < 1)
        throw new Error('Sync v2 database migration is required.')
      const key = entityKey(table, row.id)
      if (!server[key] || Number(row.revision) >= Number(server[key].revision)) server[key] = row
    }
  }
  return { ...state, server }
}

export const resolveConflict = (
  state: SyncState,
  operationId: string,
  choice: 'local' | 'remote',
  newId: () => string,
): SyncState => {
  const conflict = state.conflicts.find((c) => c.operationId === operationId)
  if (!conflict) throw new Error('Conflict no longer exists. Refresh the list.')
  const key = entityKey(conflict.table, conflict.entityId)
  const server = { ...state.server }
  // A later pull may have received a newer version than the conflict response.
  const remote =
    server[key] && Number(server[key].revision) > Number(conflict.remote?.revision ?? 0) ? server[key] : conflict.remote
  if (remote) server[key] = remote
  else delete server[key]
  const outbox = state.outbox.filter((op) => op.table !== conflict.table || op.entityId !== conflict.entityId)
  if (choice === 'local')
    outbox.push({
      id: newId(),
      table: conflict.table,
      entityId: conflict.entityId,
      baseRevision: Number(conflict.remote?.revision ?? 0),
      row: conflict.local,
    })
  return { ...state, server, outbox, conflicts: state.conflicts.filter((c) => c !== conflict) }
}
