import { StyleSheet } from 'react-native';

import { TEXT_PRIMARY, TEXT_MUTED, ICE_ACCENT, FIRE_ACCENT } from '@/components/home/theme';

// Wheel picker geometry, shared by the pickers' layout code and styles.
export const NUMBER_PICKER_VISIBLE_ROWS = 8;
export const NUMBER_PICKER_ITEM_HEIGHT = 80;
export const NUMBER_PICKER_HIGHLIGHT_OFFSET = -8;

export const sharedStyles = StyleSheet.create({
  pickerContainer: {
    alignItems: 'center',
    width: '100%',
  },
  pickerLabel: {
    color: ICE_ACCENT,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 14,
    marginBottom: 16,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  pickerWheel: {
    width: '100%',
    maxWidth: 220,
    height: NUMBER_PICKER_VISIBLE_ROWS * NUMBER_PICKER_ITEM_HEIGHT * 1.5,
    position: 'relative',
  },
  pickerHighlight: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: (NUMBER_PICKER_VISIBLE_ROWS / 2) * NUMBER_PICKER_ITEM_HEIGHT - (NUMBER_PICKER_ITEM_HEIGHT / 2) + NUMBER_PICKER_HIGHLIGHT_OFFSET,
    height: NUMBER_PICKER_ITEM_HEIGHT,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'rgba(216,251,255,0.88)',
    backgroundColor: 'rgba(168,246,255,0.18)',
    shadowColor: ICE_ACCENT,
    shadowOpacity: 0.5,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 0 },
  },
  pickerItemSelected: {
    transform: [{ scale: 1.04 }],
  },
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
