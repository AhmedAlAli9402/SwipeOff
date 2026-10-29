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
import { sharedStyles } from '@/components/home/styles';
import { TEXT_PRIMARY, FIRE_ACCENT } from '@/components/home/theme';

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
              placeholderTextColor="rgba(255,255,255,0.45)"
              style={sharedStyles.modalInput}
            />
            <TouchableOpacity
              style={[sharedStyles.modalButton, sharedStyles.modalButtonPrimary]}
              onPress={onEnterRoom}
              disabled={joiningRoom}
            >
              {joiningRoom ? (
                <ActivityIndicator color={TEXT_PRIMARY} />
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

const styles = StyleSheet.create({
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
    borderColor: 'rgba(168,246,255,0.34)',
  },
  inviteCodeBadge: {
    alignSelf: 'center',
    backgroundColor: 'rgba(239, 85, 68, 0.22)',
    borderWidth: 1.5,
    borderColor: 'rgba(239, 85, 68, 0.55)',
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 18,
    marginBottom: 4,
    alignItems: 'center',
  },
  inviteCodeLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 11,
    color: FIRE_ACCENT,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  inviteCodeValue: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 28,
    color: FIRE_ACCENT,
    letterSpacing: 5,
    textShadowColor: 'rgba(239,85,68,0.5)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 10,
  },
  modalScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  modalDivider: {
    height: 1,
    backgroundColor: 'rgba(168,246,255,0.2)',
    marginVertical: 20,
  },
  playersHeader: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 12,
    color: 'rgba(168,246,255,0.7)',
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
    backgroundColor: 'rgba(239,85,68,0.22)',
    borderWidth: 1.5,
    borderColor: 'rgba(239,85,68,0.5)',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  playerChipText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 13,
    color: FIRE_ACCENT,
  },
  modalCancelLink: {
    alignSelf: 'center',
    marginTop: 14,
    paddingVertical: 6,
  },
  modalCancelText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: 'rgba(255,255,255,0.4)',
  },
});
