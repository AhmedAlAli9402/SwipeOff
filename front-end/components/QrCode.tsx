import { create } from 'qrcode';
import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

type Props = {
  value: string;
  size: number;
  accessibilityLabel?: string;
};

// Quiet zone around the code, in modules, as the QR spec asks for.
const QUIET_ZONE = 4;

// Draws the invite QR code on the device. It used to be an <Image> from
// api.qrserver.com: every invite link, which carries the room's join code, was
// sent to a third party, and the code did not show at all when that service
// was slow, down or blocked.
//
// Plain Views rather than SVG, so no native module is needed. Each row is
// drawn as runs of dark modules, a few hundred views for an invite URL.
export const QrCode = memo(function QrCode({ value, size, accessibilityLabel }: Props) {
  const { rows, count } = useMemo(() => {
    const { modules } = create(value, { errorCorrectionLevel: 'M' });
    const n = modules.size;
    const out: { start: number; length: number }[][] = [];
    for (let r = 0; r < n; r++) {
      const runs: { start: number; length: number }[] = [];
      for (let c = 0; c < n; c++) {
        if (!modules.get(r, c)) continue;
        const last = runs[runs.length - 1];
        if (last && last.start + last.length === c) {
          last.length += 1;
        } else {
          runs.push({ start: c, length: 1 });
        }
      }
      out.push(runs);
    }
    return { rows: out, count: n };
  }, [value]);

  const cell = size / (count + QUIET_ZONE * 2);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      style={[styles.frame, { width: size, height: size }]}
    >
      {rows.map((runs, r) =>
        runs.map((run) => (
          <View
            key={`${r}-${run.start}`}
            style={[
              styles.module,
              {
                top: (r + QUIET_ZONE) * cell,
                left: (run.start + QUIET_ZONE) * cell,
                width: run.length * cell,
                height: cell,
              },
            ]}
          />
        )),
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  frame: {
    backgroundColor: '#FFFFFF',
  },
  module: {
    position: 'absolute',
    backgroundColor: '#000000',
  },
});
