import { create } from 'zustand';
import type { Note } from '@shared/types';
import type { Models } from '@shared/sync-repository';
import { repository } from '../data/repository';
import { newId } from '../lib/id';

let unsubscribe: (() => void) | undefined;
const createNoteState = (set: (state: { notes: Note[] }) => void) => ({
  notes: [] as Note[],
  init: async () => {
    await repository.load();
    const refresh = () => set({ notes: repository.data().notes });
    unsubscribe?.();
    unsubscribe = repository.subscribe(refresh);
    refresh();
  },
  addNote: (p: Omit<Parameters<Models['notes']['addNote']>[0], 'id'>) =>
    repository.mutate(m => m.notes.addNote({ ...p, id: newId() })),
  updateNote: (p: Parameters<Models['notes']['updateNote']>[0]) =>
    repository.mutate(m => m.notes.updateNote(p)),
  deleteNote: async (id: string) => {
    const result = await repository.mutate(m => m.notes.deleteNote(id));
    if (!result.success) throw new Error(result.error);
  },
});

export const useNoteStore =
  create<ReturnType<typeof createNoteState>>(createNoteState);
