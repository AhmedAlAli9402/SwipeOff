import { StyleSheet } from 'react-native';

import type { ThemeTokens } from '@/theme/tokens';

// The Join and Invite modals' shared look.
export const makeSharedStyles = (t: ThemeTokens) => StyleSheet.create({
  errorText: {
    color: t.fireText,
    fontSize: 14,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 12,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: t.scrim,
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    backgroundColor: t.surface,
    borderRadius: 26,
    paddingHorizontal: 20,
    paddingVertical: 24,
    borderWidth: 1,
    borderColor: t.line,
  },
  modalTitle: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 22,
    color: t.ink,
    textAlign: 'center',
    marginBottom: 12,
  },
  modalInput: {
    height: 48,
    borderWidth: 1,
    borderColor: t.line,
    borderRadius: 16,
    paddingHorizontal: 16,
    fontSize: 16,
    color: t.ink,
    backgroundColor: t.bg,
    marginBottom: 12,
  },
  modalButton: {
    minHeight: 48,
    paddingVertical: 12,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalButtonPrimary: {
    backgroundColor: t.fire,
  },
  modalButtonSecondary: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: t.line,
  },
  modalButtonText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 16,
    color: t.onFire,
  },
  modalButtonTextSecondary: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 16,
    color: t.ink,
  },
});
