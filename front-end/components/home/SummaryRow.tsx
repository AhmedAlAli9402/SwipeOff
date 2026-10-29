import { StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import { MaterialCommunityIconName } from '@/components/home/choices';
import { TEXT_SUBTLE } from '@/components/home/theme';

export function SummaryRow({
  icon,
  label,
  value,
  accent,
}: {
  icon: MaterialCommunityIconName;
  label: string;
  value: string;
  accent: string;
}) {
  return (
    <View style={styles.summaryRow}>
      <View style={[styles.summaryRowAccent, { backgroundColor: accent }]} />
      <View style={styles.summaryIconShell}>
        <MaterialCommunityIcons name={icon} size={18} color={accent} />
      </View>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={[styles.summaryValue, { color: accent }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 54,
    marginBottom: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(0,0,0,0.24)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    position: 'relative',
    overflow: 'hidden',
  },
  summaryRowAccent: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
  },
  summaryIconShell: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  summaryLabel: {
    color: TEXT_SUBTLE,
    fontSize: 15,
    fontFamily: 'FredokaOne_400Regular',
    flex: 1,
  },
  summaryValue: {
    fontSize: 16,
    fontFamily: 'FredokaOne_400Regular',
    textAlign: 'right',
    flexShrink: 1,
  },
});
