import { create } from 'zustand';
import type { Task } from '@shared/types';
import type { Models } from '@shared/sync-repository';
import { repository } from '../data/repository';
import { newId } from '../lib/id';

let unsubscribe: (() => void) | undefined;
const createTaskState = (set: (state: { tasks: Task[] }) => void) => ({
  tasks: [] as Task[],
  init: async () => {
    await repository.load();
    const refresh = () => set({ tasks: repository.data().tasks });
    unsubscribe?.();
    unsubscribe = repository.subscribe(refresh);
    refresh();
  },
  addTask: (p: Omit<Parameters<Models['tasks']['addTask']>[0], 'id'>) =>
    repository.mutate(m => m.tasks.addTask({ ...p, id: newId() })),
  updateTask: (p: Parameters<Models['tasks']['updateTask']>[0]) =>
    repository.mutate(m => m.tasks.updateTask(p)),
  reorderTask: async (id: string, index: number) =>
    (await repository.mutate(m => m.tasks.reorderTask(id, index))).success,
  deleteTask: async (id: string) => {
    const result = await repository.mutate(m => m.tasks.deleteTask(id));
    if (!result.success) throw new Error(result.error);
  },
  addProjectNote: (taskId: string, content: string) =>
    repository.mutate(m =>
      m.tasks.addProjectNote({ taskId, content, id: newId() }),
    ),
  updateProjectNote: (id: string, content: string) =>
    repository.mutate(m => m.tasks.updateProjectNote({ id, content })),
  deleteProjectNote: async (id: string) => {
    const result = await repository.mutate(m => m.tasks.deleteProjectNote(id));
    if (!result.success) throw new Error(result.error);
  },
});

export const useTaskStore =
  create<ReturnType<typeof createTaskState>>(createTaskState);
