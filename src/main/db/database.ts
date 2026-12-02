import path from 'node:path'
import type { Models } from '@shared/sync-repository'
import { app } from '../electron'
import { broadcastTaskChange, broadcastNotesChange } from '../broadcast'
import { getRepository, initRepository } from './repository'

export const initDatabase = async (): Promise<void> => {
  const repository = await initRepository(path.join(app.getPath('userData'), 'data'))
  repository.subscribe(() => {
    broadcastTaskChange()
    broadcastNotesChange()
  })
}
export const getTasks = () =>
  getRepository()
    .data()
    .tasks.filter((t) => !t.deletedAt)
    .map((t) => ({ ...t, projectNotes: t.projectNotes?.filter((n) => !n.deletedAt) }))
export const getNotes = () =>
  getRepository()
    .data()
    .notes.filter((n) => !n.deletedAt)
export const addTask = (p: Parameters<Models['tasks']['addTask']>[0]) =>
  getRepository().mutate((m) => m.tasks.addTask(p))
export const updateTask = (p: Parameters<Models['tasks']['updateTask']>[0]) =>
  getRepository().mutate((m) => m.tasks.updateTask(p))
export const deleteTask = (id: string) => getRepository().mutate((m) => m.tasks.deleteTask(id))
export const reorderTask = (id: string, index: number) => getRepository().mutate((m) => m.tasks.reorderTask(id, index))
export const addProjectNote = (p: Parameters<Models['tasks']['addProjectNote']>[0]) =>
  getRepository().mutate((m) => m.tasks.addProjectNote(p))
export const updateProjectNote = (p: Parameters<Models['tasks']['updateProjectNote']>[0]) =>
  getRepository().mutate((m) => m.tasks.updateProjectNote(p))
export const deleteProjectNote = (id: string) => getRepository().mutate((m) => m.tasks.deleteProjectNote(id))
export const addNote = (p: Parameters<Models['notes']['addNote']>[0]) =>
  getRepository().mutate((m) => m.notes.addNote(p))
export const updateNote = (p: Parameters<Models['notes']['updateNote']>[0]) =>
  getRepository().mutate((m) => m.notes.updateNote(p))
export const deleteNote = (id: string) => getRepository().mutate((m) => m.notes.deleteNote(id))
