import AsyncStorage from '@react-native-async-storage/async-storage';
import { SyncRepository } from '@shared/sync-repository';
import { newId } from '../lib/id';

const KEY = '@toodoo/sync-v2';
export const repository = new SyncRepository({
  read: async () => {
    const raw = await AsyncStorage.getItem(KEY);
    return raw === null ? null : JSON.parse(raw);
  },
  write: async state => {
    await AsyncStorage.setItem(KEY, JSON.stringify(state));
  },
  newId,
});
