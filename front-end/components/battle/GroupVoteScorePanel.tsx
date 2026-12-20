import { StyleSheet, Text, View } from 'react-native';

import { BattleSide } from '@/components/battle/theme';
import { useThemedStyles } from '@/theme/ThemeProvider';
import type { ThemeTokens } from '@/theme/tokens';

export function GroupVoteScorePanel({
  leftTitle,
  rightTitle,
  tally,
  userVoteSide,
}: {
  leftTitle: string;
  rightTitle: string;
  tally: { leftVotes: number; rightVotes: number; total: number };
  userVoteSide: BattleSide | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const userPickedLeft = userVoteSide === 'left';
  const userPickedRight = userVoteSide === 'right';
  return (
    <View style={styles.groupVotePanel}>
      <Text style={styles.groupVotePanelLabel}>Score</Text>
      <View style={styles.groupVoteEntry}>
        <Text
          style={[
            styles.groupVoteRestName,
            styles.groupVoteRestIce,
            userPickedLeft ? null : styles.groupVoteRestDim,
          ]}
          numberOfLines={2}
        >
          {leftTitle}{userPickedLeft ? ' ✓' : ''}
        </Text>
        <Text style={[styles.groupVoteCount, styles.groupVoteCountIce]}>{tally.leftVotes}</Text>
      </View>
      <View style={styles.groupVoteDivider} />
      <View style={styles.groupVoteEntry}>
        <Text
          style={[
            styles.groupVoteRestName,
            styles.groupVoteRestFire,
            userPickedRight ? null : styles.groupVoteRestDim,
          ]}
          numberOfLines={2}
        >
          {rightTitle}{userPickedRight ? ' ✓' : ''}
        </Text>
        <Text style={[styles.groupVoteCount, styles.groupVoteCountFire]}>{tally.rightVotes}</Text>
      </View>
      <Text style={styles.groupVoteHint}>{tally.total > 0 ? `${tally.total} voted` : 'Waiting for votes…'}</Text>
    </View>
  );
}

const makeStyles = (t: ThemeTokens) => StyleSheet.create({
  groupVotePanel: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
    gap: 8,
  },
  groupVotePanelLabel: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 12,
    color: t.inkMuted,
    letterSpacing: 2,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  groupVoteEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
  },
  groupVoteRestName: {
    flex: 1,
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 15,
  },
  groupVoteRestIce: {
    color: t.ice,
    textShadowColor: t.scheme === 'dark' ? 'rgba(168,246,255,0.35)' : 'transparent',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 6,
  },
  groupVoteRestFire: {
    color: t.fireText,
    textShadowColor: t.scheme === 'dark' ? 'rgba(239,85,68,0.35)' : 'transparent',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 6,
  },
  groupVoteRestDim: {
    opacity: 0.45,
  },
  groupVoteCount: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 30,
    minWidth: 36,
    textAlign: 'right',
  },
  groupVoteCountIce: {
    color: t.ice,
  },
  groupVoteCountFire: {
    color: t.fireText,
  },
  groupVoteDivider: {
    height: 1,
    backgroundColor: t.line,
    width: '100%',
  },
  groupVoteHint: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 12,
    color: t.inkMuted,
    marginTop: 4,
    letterSpacing: 0.5,
  },
});
