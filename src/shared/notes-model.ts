import type { Note } from '@shared/types'
import type { Result } from '@shared/result'
import { ok, fail } from '@shared/result'
import { validateId, validateNoteFields } from '@shared/validation'

export const createNoteModel = (initial: Note[] = []) => {
  let cache = initial
  // --- Notes ---

  const getNotes = (): Note[] => cache.filter((n) => !n.deletedAt)

  const addNote = (p: { id: string; title: string; content: string }): Result<Note> => {
    const idErr = validateId(p.id)
    if (idErr) return fail(idErr)

    if (cache.some((n) => n.id === p.id)) return fail('Note with this ID already exists')

    const fieldRes = validateNoteFields(p)
    if (!fieldRes.success) return fieldRes

    const now = Date.now()
    const note: Note = {
      id: p.id,
      title: p.title.trim(),
      content: p.content.trim(),
      createdAt: now,
      updatedAt: now,
    }

    cache = [note, ...cache]
    return ok(note)
  }

  const updateNote = (p: { id: string; title?: string; content?: string }): Result<Note | null> => {
    const fieldRes = validateNoteFields(p)
    if (!fieldRes.success) return fieldRes

    const existing = cache.find((n) => n.id === p.id)
    if (!existing || existing.deletedAt) return ok(null)

    const updated: Note = {
      ...existing,
      title: p.title !== undefined ? p.title.trim() : existing.title,
      content: p.content !== undefined ? p.content.trim() : existing.content,
      updatedAt: Date.now(),
    }

    cache = cache.map((n) => (n.id === p.id ? updated : n))
    return ok(updated)
  }

  const deleteNote = (id: string): Result<{ id: string }> => {
    const existing = cache.find((n) => n.id === id)
    if (!existing || existing.deletedAt) return fail('Note not found')
    const now = Date.now()
    cache = cache.map((n) => (n.id === id ? { ...n, deletedAt: now, updatedAt: now } : n))
    return ok({ id })
  }

  // --- Sync Helpers ---

  const getAllNotesRaw = (): Note[] => [...cache]

  const getNoteById = (id: string): Note | undefined => cache.find((n) => n.id === id)

  const replaceCache = (rows: Note[]) => {
    cache = rows
  }
  return { getNotes, addNote, updateNote, deleteNote, getAllNotesRaw, getNoteById, replaceCache }
}
