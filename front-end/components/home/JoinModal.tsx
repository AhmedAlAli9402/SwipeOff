import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { sharedStyles } from '@/components/home/styles';
import { TEXT_PRIMARY, TEXT_MUTED } from '@/components/home/theme';

type JoinModalProps = {
  visible: boolean;
  joinCode: string;
  joinName: string;
  onChangeCode: (code: string) => void;
  onChangeName: (name: string) => void;
  onRequestClose: () => void;
  onJoin: () => void;
  isJoining: boolean;
  error: string | null;
};

export function JoinModal({
  visible,
  joinCode,
  joinName,
  onChangeCode,
  onChangeName,
  onRequestClose,
  onJoin,
  isJoining,
  error,
}: JoinModalProps) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onRequestClose}>
      <View style={sharedStyles.modalBackdrop}>
        <View style={sharedStyles.modalCard}>
          <Text style={sharedStyles.modalTitle}>Join with Code</Text>
          <Text style={styles.modalSubtitle}>Enter the invite code to hop into a Group Swipeoff.</Text>
          <TextInput
            value={joinCode}
            onChangeText={onChangeCode}
            autoCorrect={false}
            autoCapitalize="none"
            placeholder="Invite code"
            placeholderTextColor="rgba(255,255,255,0.45)"
            style={sharedStyles.modalInput}
          />
          <TextInput
            value={joinName}
            onChangeText={onChangeName}
            placeholder="Your display name"
            placeholderTextColor="rgba(255,255,255,0.45)"
            style={sharedStyles.modalInput}
          />
          {error ? <Text style={sharedStyles.errorText}>{error}</Text> : null}
          <TouchableOpacity style={[sharedStyles.modalButton, sharedStyles.modalButtonPrimary]} onPress={onJoin} disabled={isJoining}>
            {isJoining ? (
              <ActivityIndicator color={TEXT_PRIMARY} />
            ) : (
              <Text style={sharedStyles.modalButtonText}>Join</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity style={[sharedStyles.modalButton, sharedStyles.modalButtonSecondary, { marginTop: 16 }]} onPress={onRequestClose} disabled={isJoining}>
            <Text style={sharedStyles.modalButtonTextSecondary}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalSubtitle: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    color: TEXT_MUTED,
    textAlign: 'center',
    marginBottom: 20,
  },
});
