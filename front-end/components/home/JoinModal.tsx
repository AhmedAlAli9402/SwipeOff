import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { makeSharedStyles } from '@/components/home/styles';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import type { ThemeTokens } from '@/theme/tokens';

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
  const theme = useTheme();
  const sharedStyles = useThemedStyles(makeSharedStyles);
  const styles = useThemedStyles(makeStyles);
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
            placeholderTextColor={theme.inkSubtle}
            style={sharedStyles.modalInput}
          />
          <TextInput
            value={joinName}
            onChangeText={onChangeName}
            placeholder="Your display name"
            placeholderTextColor={theme.inkSubtle}
            style={sharedStyles.modalInput}
          />
          {error ? <Text style={sharedStyles.errorText}>{error}</Text> : null}
          <TouchableOpacity style={[sharedStyles.modalButton, sharedStyles.modalButtonPrimary]} onPress={onJoin} disabled={isJoining}>
            {isJoining ? (
              <ActivityIndicator color={theme.onFire} />
            ) : (
              <Text style={sharedStyles.modalButtonText}>Join</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity style={[sharedStyles.modalButton, sharedStyles.modalButtonSecondary, { marginTop: 12 }]} onPress={onRequestClose} disabled={isJoining}>
            <Text style={sharedStyles.modalButtonTextSecondary}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  modalSubtitle: {
    fontSize: 14,
    lineHeight: 20,
    color: t.inkMuted,
    textAlign: 'center',
    marginBottom: 20,
  },
});
