jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {
    fetch: jest.fn(async () => ({ isConnected: true })),
    addEventListener: jest.fn(() => jest.fn()),
  },
}));
jest.mock('../data/supabase', () => ({
  getUserId: jest.fn(() => 'user'),
  getClient: jest.fn(),
}));
jest.mock('@shared/sync-transport', () => ({
  createSyncTransport: jest.fn(() => ({
    apply: jest.fn(),
    pull: jest.fn(async () => ({ tasks: [], project_notes: [], notes: [] })),
  })),
}));
import NetInfo from '@react-native-community/netinfo';
import { emptySyncState } from '@shared/sync-state';
import { repository } from '../data/repository';
import {
  initSync,
  teardownSync,
  syncNow,
  getSyncStatus,
  getDirtyCount,
} from '../data/sync';
import { useTaskStore } from '../stores/taskStore';

describe('mobile sync integration', () => {
  beforeEach(async () => {
    await repository.transaction(() => emptySyncState());
    await useTaskStore.getState().init();
    (NetInfo.fetch as jest.Mock).mockResolvedValue({ isConnected: true });
    initSync();
    await syncNow();
  });
  afterEach(() => {
    teardownSync();
  });
  it('initializes only after stores load, then downloads', () => {
    expect(getSyncStatus()).toBe('synced');
  });
  it('keeps an offline edit in the durable shared queue', async () => {
    (NetInfo.fetch as jest.Mock).mockResolvedValue({ isConnected: false });
    await useTaskStore
      .getState()
      .addTask({ title: 'Offline', category: 'warm' });
    await syncNow();
    expect(getDirtyCount()).toBe(1);
    expect(getSyncStatus()).toBe('offline');
  });
});
