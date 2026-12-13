import { StyleSheet } from 'react-native';

import { TEXT_PRIMARY, TEXT_MUTED, ICE_ACCENT, FIRE_ACCENT } from '@/components/home/theme';

export const sharedStyles = StyleSheet.create({
  errorText: {
    color: FIRE_ACCENT,
    fontSize: 14,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'center',
    marginTop: 16,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: 'rgba(10,28,44,0.98)',
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 32,
    minHeight: 390,
    borderWidth: 1.5,
    borderColor: 'rgba(168,246,255,0.38)',
  },
  modalTitle: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 22,
    color: ICE_ACCENT,
    textAlign: 'center',
    marginBottom: 12,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: 'rgba(168,246,255,0.24)',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 16,
    color: TEXT_PRIMARY,
    backgroundColor: 'rgba(255,255,255,0.05)',
    marginBottom: 16,
  },
  modalButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalButtonPrimary: {
    backgroundColor: FIRE_ACCENT,
    marginLeft: 12,
  },
  modalButtonSecondary: {
    backgroundColor: 'rgba(168,246,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(168,246,255,0.28)',
  },
  modalButtonText: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
    color: TEXT_PRIMARY,
  },
  modalButtonTextSecondary: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
    color: TEXT_MUTED,
  },
});
