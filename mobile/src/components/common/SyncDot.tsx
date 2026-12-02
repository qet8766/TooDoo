import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Modal,
  ScrollView,
  Linking,
} from 'react-native';
import { RELEASES_URL } from '@shared/releases';
import { useSyncStatus, type SyncStatus } from '../../hooks/useSyncStatus';
import { getConflicts, resolveSyncConflict, syncNow } from '../../data/sync';
import { describeConflictRow } from '@shared/conflict-description';
import { colors } from '../../theme/colors';

const STATUS_COLORS: Record<SyncStatus, string> = {
  synced: colors.success,
  syncing: colors.warning,
  pending: colors.warning,
  offline: colors.textDim,
  error: colors.error,
  'auth-expired': colors.error,
  conflict: colors.error,
  'update-required': colors.error,
};
export function SyncDot() {
  const { status, dirtyCount } = useSyncStatus();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const conflicts = getConflicts();
  const resolve = async (id: string, choice: 'local' | 'remote') => {
    setBusy(true);
    setError('');
    try {
      await resolveSyncConflict(id, choice);
      setRefresh(refresh + 1);
    } catch {
      setError('Unable to save your choice. Both copies are still retained.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Pressable
        accessibilityLabel={`Sync: ${status}`}
        onPress={() => setOpen(true)}
        style={styles.wrap}
        hitSlop={12}
      >
        <View
          style={[styles.dot, { backgroundColor: STATUS_COLORS[status] }]}
        />
        {dirtyCount > 0 && <Text style={styles.count}>{dirtyCount}</Text>}
      </Pressable>
      {status === 'update-required' && (
        <Pressable
          onPress={() => {
            void Linking.openURL(RELEASES_URL).catch(() =>
              setError('Unable to open the download page.'),
            );
          }}
        >
          <Text style={styles.button}>Update to resume sync</Text>
        </Pressable>
      )}
      <Modal
        visible={open}
        onRequestClose={() => setOpen(false)}
        animationType="slide"
      >
        <ScrollView contentContainerStyle={styles.panel}>
          <Pressable onPress={() => setOpen(false)}>
            <Text style={styles.button}>Close</Text>
          </Pressable>
          <Text style={styles.text}>
            Sync: {status}. {dirtyCount} pending changes.
          </Text>
          <Pressable
            disabled={busy || status === 'syncing'}
            onPress={() => {
              void syncNow();
            }}
          >
            <Text style={styles.button}>Retry sync</Text>
          </Pressable>
          {!!error && <Text style={styles.text}>{error}</Text>}
          {status === 'update-required' && (
            <>
              <Text style={styles.text}>
                Install the latest Android APK to resume sync. Saved edits stay
                on this device. Keep the app installed when upgrading.
              </Text>
              <Pressable
                onPress={() => {
                  void Linking.openURL(RELEASES_URL).catch(() =>
                    setError('Unable to open the download page.'),
                  );
                }}
              >
                <Text style={styles.button}>Download update</Text>
              </Pressable>
            </>
          )}
          {conflicts.length > 0 && (
            <Text style={styles.text}>
              This item changed on another device. Compare both copies and
              choose which to keep.
            </Text>
          )}
          {conflicts.map(conflict => (
            <View key={conflict.operationId} style={styles.conflict}>
              <Text style={styles.text}>This device</Text>
              <Text style={styles.text}>
                {describeConflictRow(conflict.local)}
              </Text>
              <Text style={styles.text}>Cloud</Text>
              <Text style={styles.text}>
                {describeConflictRow(conflict.remote)}
              </Text>
              <Pressable
                disabled={busy}
                onPress={() => {
                  void resolve(conflict.operationId, 'local');
                }}
              >
                <Text style={styles.button}>Keep this device?s copy</Text>
              </Pressable>
              <Pressable
                disabled={busy}
                onPress={() => {
                  void resolve(conflict.operationId, 'remote');
                }}
              >
                <Text style={styles.button}>Keep cloud copy</Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </Modal>
    </>
  );
}
const styles = StyleSheet.create({
  wrap: { marginLeft: 16, flexDirection: 'row', alignItems: 'center', gap: 4 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  count: { color: colors.text, fontSize: 10 },
  panel: {
    backgroundColor: colors.bg,
    padding: 24,
    paddingTop: 48,
    flexGrow: 1,
  },
  text: { color: colors.text, marginVertical: 8 },
  button: { color: colors.accent, paddingVertical: 14 },
  conflict: { borderTopWidth: 1, borderTopColor: colors.border, marginTop: 16 },
});
