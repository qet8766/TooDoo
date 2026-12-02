import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import type { SyncStatusPayload } from '@shared/ipc';
import { createSyncRunner } from '@shared/sync-runner';
import { createSyncTransport } from '@shared/sync-transport';
import { resolveConflict } from '@shared/sync-state';
import { repository } from './repository';
import { getClient, getUserId } from './supabase';
import { version } from '../../package.json';

let snapshot: SyncStatusPayload = { status: 'offline' };
const listeners = new Set<
  (
    status: SyncStatusPayload['status'],
    reason?: SyncStatusPayload['reason'],
  ) => void
>();
let runner: ReturnType<typeof createSyncRunner> | undefined;
let cleanup: (() => void) | undefined;
export const getSyncStatus = () => snapshot.status;
export const getSyncReason = () => snapshot.reason;
export const getDirtyCount = () => repository.snapshot().outbox.length;
export const getConflicts = () => repository.snapshot().conflicts;
export const onSyncStatusChanged = (
  fn: (
    status: SyncStatusPayload['status'],
    reason?: SyncStatusPayload['reason'],
  ) => void,
) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const syncNow = async () => {
  await runner?.sync();
};
export const resolveSyncConflict = async (
  id: string,
  choice: 'local' | 'remote',
) => {
  await repository.transaction(state =>
    resolveConflict(state, id, choice, repository.storage.newId),
  );
  await syncNow();
};
export const initSync = () => {
  cleanup?.();
  runner = createSyncRunner({
    repository,
    transport: createSyncTransport(getClient, { platform: 'android', version }),
    userId: getUserId,
    online: async () => !!(await NetInfo.fetch()).isConnected,
    status: value => {
      snapshot = value;
      listeners.forEach(fn => fn(value.status, value.reason));
    },
  });
  const app = AppState.addEventListener('change', state => {
    if (state === 'active') void syncNow();
  });
  const net = NetInfo.addEventListener(state => {
    if (state.isConnected) void syncNow();
  });
  const timer = setInterval(() => {
    if (AppState.currentState === 'active') void syncNow();
  }, 30_000);
  cleanup = () => {
    app.remove();
    net();
    clearInterval(timer);
  };
  void syncNow();
};
export const teardownSync = () => {
  cleanup?.();
  cleanup = undefined;
};
