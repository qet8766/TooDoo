jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
import AsyncStorage from '@react-native-async-storage/async-storage';
import { emptySyncState } from '@shared/sync-state';
import { repository } from '../data/repository';
import { useTaskStore } from '../stores/taskStore';

describe('mobile atomic mutations', () => {
  beforeEach(async () => {
    await repository.transaction(() => emptySyncState());
    await useTaskStore.getState().init();
  });
  it('persists a valid task and its pending upload together', async () => {
    const result = await useTaskStore
      .getState()
      .addTask({ title: 'Buy milk', category: 'hot' });
    expect(result.success).toBe(true);
    expect(useTaskStore.getState().tasks[0].title).toBe('Buy milk');
    const saved = JSON.parse((await AsyncStorage.getItem('@toodoo/sync-v2'))!);
    expect(saved.outbox[0].row.title).toBe('Buy milk');
  });
  it('rejects an empty title without queuing an upload', async () => {
    const result = await useTaskStore
      .getState()
      .addTask({ title: '', category: 'hot' });
    expect(result.success).toBe(false);
    expect(repository.snapshot().outbox).toHaveLength(0);
  });
  it('does not publish an edit if storage fails', async () => {
    jest
      .spyOn(AsyncStorage, 'setItem')
      .mockRejectedValueOnce(new Error('Storage full'));
    const result = await useTaskStore
      .getState()
      .addTask({ title: 'Unsaved', category: 'hot' });
    expect(result.success).toBe(false);
    expect(useTaskStore.getState().tasks).toHaveLength(0);
  });
  it('returns null when an edited task does not exist', async () => {
    expect(
      await useTaskStore.getState().updateTask({ id: 'missing', title: 'x' }),
    ).toEqual({ success: true, data: null });
  });
  it('rejects a project note without a parent', async () => {
    expect(
      (await useTaskStore.getState().addProjectNote('missing', 'Text')).success,
    ).toBe(false);
  });
});
