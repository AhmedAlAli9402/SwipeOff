import { act, fireEvent, render, screen } from '@testing-library/react-native';

import {
  canStart,
  DEFAULT_BATTLE_SETTINGS,
  sessionOptions,
  totalTimeText,
} from '@/components/setup/battleSettings';
import { InfoTip, InfoTipHost, tipLeft, TIP_EDGE, TIP_WIDTH } from '@/components/setup/InfoTip';
import { SegmentedToggle } from '@/components/setup/SegmentedToggle';
import type { RestaurantListItem } from '@/lib/api';

jest.mock('@expo/vector-icons', () => {
  const { createElement } = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  const MaterialCommunityIcons = ({ name }: { name: string }) => createElement(Text, null, name);
  MaterialCommunityIcons.glyphMap = {};
  return { MaterialCommunityIcons };
});

const TREN: RestaurantListItem = { id: 'r1', name: 'Tren Tren', cuisines: [] } as unknown as RestaurantListItem;

describe('totalTimeText', () => {
  it('shows minutes and seconds, leaving out a zero part', () => {
    expect(totalTimeText(10, 10)).toBe('At most 1 min 40 s in total');
    expect(totalTimeText(6, 10)).toBe('At most 1 min in total');
    expect(totalTimeText(5, 5)).toBe('At most 25 s in total');
    expect(totalTimeText(25, 60)).toBe('At most 25 min in total');
  });
});

describe('canStart', () => {
  it('needs a restaurant in Choose one mode', () => {
    const pick = { ...DEFAULT_BATTLE_SETTINGS, startMode: 'pick' as const };
    expect(canStart('restaurants', pick)).toBe(false);
    expect(canStart('restaurants', { ...pick, starterRestaurant: TREN })).toBe(true);
    expect(canStart('restaurants', DEFAULT_BATTLE_SETTINGS)).toBe(true);
  });
  it('Movies can always start', () => {
    expect(canStart('movies', { ...DEFAULT_BATTLE_SETTINGS, startMode: 'pick' })).toBe(true);
  });
});

describe('sessionOptions', () => {
  it('Random sends no starter restaurant', () => {
    expect(sessionOptions('restaurants', false, { ...DEFAULT_BATTLE_SETTINGS, timerSeconds: 20, questionCount: 15 }))
      .toEqual({ timerSeconds: 20, questionCount: 15, groupMode: false, restaurantCategory: 'all' });
  });
  it('Choose one sends the chosen restaurant and the food type', () => {
    expect(sessionOptions('restaurants', true, {
      ...DEFAULT_BATTLE_SETTINGS,
      restaurantCategory: 'dessert',
      startMode: 'pick',
      starterRestaurant: TREN,
    })).toEqual({
      timerSeconds: 10, questionCount: 10, groupMode: true, restaurantCategory: 'dessert', starterRestaurantId: 'r1',
    });
  });
  it('Movies send no restaurant fields', () => {
    expect(sessionOptions('movies', false, {
      ...DEFAULT_BATTLE_SETTINGS,
      startMode: 'pick',
      starterRestaurant: TREN,
    })).toEqual({ timerSeconds: 10, questionCount: 10, groupMode: false });
  });
  it('clamps the slider values', () => {
    const o = sessionOptions('movies', false, { ...DEFAULT_BATTLE_SETTINGS, timerSeconds: 99, questionCount: 2.6 });
    expect(o.timerSeconds).toBe(60);
    expect(o.questionCount).toBe(5);
  });
});

describe('SegmentedToggle', () => {
  const OPTIONS = [
    { value: 'random', label: 'Random', icon: 'shuffle-variant' },
    { value: 'pick', label: 'Choose one', icon: 'map-marker-radius-outline' },
  ] as const;

  it('marks the selected segment and reports a new choice', () => {
    const onChange = jest.fn();
    render(<SegmentedToggle options={OPTIONS} value="random" onChange={onChange} accessibilityLabel="First restaurant" />);
    expect(screen.getByRole('radio', { name: 'Random' }).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole('radio', { name: 'Choose one' }).props.accessibilityState.checked).toBe(false);
    fireEvent.press(screen.getByRole('radio', { name: 'Choose one' }));
    expect(onChange).toHaveBeenCalledWith('pick');
  });

  it('does not report the segment that is already selected', () => {
    const onChange = jest.fn();
    render(<SegmentedToggle options={OPTIONS} value="random" onChange={onChange} accessibilityLabel="First restaurant" />);
    fireEvent.press(screen.getByRole('radio', { name: 'Random' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('InfoTip', () => {
  it('opens and closes on press', () => {
    render(
      <InfoTipHost>
        <InfoTip label="What is the first restaurant?" text="Explanation" />
      </InfoTipHost>,
    );
    const trigger = () => screen.getByRole('button', { name: 'What is the first restaurant?' });
    expect(trigger().props.accessibilityState.expanded).toBe(false);
    act(() => fireEvent.press(trigger()));
    expect(trigger().props.accessibilityState.expanded).toBe(true);
    act(() => fireEvent.press(trigger()));
    expect(trigger().props.accessibilityState.expanded).toBe(false);
  });

  it('carries the explanation as its hint for screen readers', () => {
    render(<InfoTipHost><InfoTip label="What?" text="Because." /></InfoTipHost>);
    expect(screen.getByRole('button', { name: 'What?' }).props.accessibilityHint).toBe('Because.');
  });

  it('keeps the bubble inside the screen edges', () => {
    expect(tipLeft(200, 390)).toBe(200 - TIP_WIDTH / 2);
    expect(tipLeft(20, 390)).toBe(TIP_EDGE);
    expect(tipLeft(380, 390)).toBe(390 - TIP_EDGE - TIP_WIDTH);
  });
});
