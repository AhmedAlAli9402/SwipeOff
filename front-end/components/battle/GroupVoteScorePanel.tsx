import { StyleSheet, Text, View } from 'react-native';

import { ICE_ACCENT, FIRE_ACCENT, BattleSide } from '@/components/battle/theme';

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

const styles = StyleSheet.create({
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
    color: 'rgba(255,255,255,0.45)',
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
    color: ICE_ACCENT,
    textShadowColor: 'rgba(168,246,255,0.35)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 6,
  },
  groupVoteRestFire: {
    color: FIRE_ACCENT,
    textShadowColor: 'rgba(239,85,68,0.35)',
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
    color: ICE_ACCENT,
  },
  groupVoteCountFire: {
    color: FIRE_ACCENT,
  },
  groupVoteDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
    width: '100%',
  },
  groupVoteHint: {
    fontFamily: 'FredokaOne_400Regular',
    fontSize: 12,
    color: 'rgba(255,255,255,0.4)',
    marginTop: 4,
    letterSpacing: 0.5,
  },
});
