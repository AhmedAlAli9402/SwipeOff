import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useEffect, useState } from 'react';

import { QrCode } from '@/components/QrCode';
import { getSessionMembers, SessionMember } from '@/lib/api';
import { makeSharedStyles } from '@/components/home/styles';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import type { ThemeTokens } from '@/theme/tokens';

export function InviteModal({
  visible,
  sessionId,
  onRequestClose,
  inviteCode,
  inviteUrl,
  hostName,
  setHostName,
  joiningRoom,
  onShareLink,
  onEnterRoom,
}: {
  visible: boolean;
  sessionId: string;
  onRequestClose: () => void;
  inviteCode: string;
  inviteUrl: string;
  hostName: string;
  setHostName: (name: string) => void;
  joiningRoom: boolean;
  onShareLink: () => Promise<void> | void;
  onEnterRoom: () => Promise<void> | void;
}) {
  const theme = useTheme();
  const sharedStyles = useThemedStyles(makeSharedStyles);
  const styles = useThemedStyles(makeStyles);
  const [members, setMembers] = useState<SessionMember[]>([]);

  useEffect(() => {
    if (!visible || !sessionId) {
      setMembers([]);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const list = await getSessionMembers(sessionId);
      if (!cancelled) setMembers(list);
    };
    poll();
    const id = setInterval(poll, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [visible, sessionId]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onRequestClose}>
      <View style={sharedStyles.modalBackdrop}>
        <ScrollView
          contentContainerStyle={styles.modalScrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={sharedStyles.modalCard}>
            <Text style={sharedStyles.modalTitle}>Group Swipeoff Ready</Text>

            <View style={styles.qrContainer}>
              {inviteUrl ? (
                <View style={styles.qrImage}>
                  <QrCode value={inviteUrl} size={198} accessibilityLabel="QR code for the invite link" />
                </View>
              ) : null}
            </View>
            {inviteCode ? (
              <View style={styles.inviteCodeBadge}>
                <Text style={styles.inviteCodeLabel}>Code</Text>
                <Text style={styles.inviteCodeValue}>{inviteCode}</Text>
              </View>
            ) : null}
            <TouchableOpacity
              style={[sharedStyles.modalButton, sharedStyles.modalButtonSecondary, { marginTop: 16 }]}
              onPress={onShareLink}
            >
              <Text style={sharedStyles.modalButtonTextSecondary}>Share invite</Text>
            </TouchableOpacity>

            <View style={styles.modalDivider} />

            <Text style={styles.playersHeader}>
              {members.length === 0 ? 'Waiting for players…' : `${members.length} player${members.length === 1 ? '' : 's'} joined`}
            </Text>
            {members.length > 0 ? (
              <View style={styles.playerChips}>
                {members.map((m, i) => (
                  <View key={m.id ?? i} style={styles.playerChip}>
                    <Text style={styles.playerChipText}>{m.displayName ?? ''}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            <View style={styles.modalDivider} />

            <TextInput
              value={hostName}
              onChangeText={setHostName}
              placeholder="Your display name"
              placeholderTextColor={theme.inkSubtle}
              style={sharedStyles.modalInput}
            />
            <TouchableOpacity
              style={[sharedStyles.modalButton, sharedStyles.modalButtonPrimary]}
              onPress={onEnterRoom}
              disabled={joiningRoom}
            >
              {joiningRoom ? (
                <ActivityIndicator color={theme.onFire} />
              ) : (
                <Text style={sharedStyles.modalButtonText}>Enter room</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.modalCancelLink}
              onPress={onRequestClose}
              disabled={joiningRoom}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  qrContainer: {
    alignItems: 'center',
    marginBottom: 20,
  },
  qrImage: {
    width: 200,
    height: 200,
    overflow: 'hidden',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.line,
  },
  inviteCodeBadge: {
    alignSelf: 'center',
    backgroundColor: t.fireTint,
    borderWidth: 1.5,
    borderColor: t.fire,
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 18,
    marginBottom: 4,
    alignItems: 'center',
  },
  inviteCodeLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 11,
    color: t.fireText,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  inviteCodeValue: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 28,
    color: t.fireText,
    letterSpacing: 5,
    textShadowColor: t.scheme === 'dark' ? 'rgba(239,85,68,0.5)' : 'transparent',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 10,
  },
  modalScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  modalDivider: {
    height: 1,
    backgroundColor: t.line,
    marginVertical: 20,
  },
  playersHeader: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 12,
    color: t.inkMuted,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
    marginBottom: 10,
  },
  playerChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  playerChip: {
    backgroundColor: t.fireTint,
    borderWidth: 1.5,
    borderColor: t.fire,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  playerChipText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 13,
    color: t.fireText,
  },
  modalCancelLink: {
    alignSelf: 'center',
    marginTop: 14,
    paddingVertical: 6,
  },
  modalCancelText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: t.inkMuted,
  },
});
