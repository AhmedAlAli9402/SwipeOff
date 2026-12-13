import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { droppedSide, swipeThreshold, SwipeChoice, SwipeChoiceOption } from '@/components/setup/SwipeChoice';

// The real icon loads its font asynchronously and updates outside act().
jest.mock('@expo/vector-icons', () => {
  const { createElement } = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  const MaterialCommunityIcons = ({ name }: { name: string }) => createElement(Text, null, name);
  MaterialCommunityIcons.glyphMap = {};
  return { MaterialCommunityIcons };
});

type Key = 'restaurants' | 'movies';
const TOP: SwipeChoiceOption<Key> = { key: 'restaurants', title: 'Restaurants', description: 'Somewhere to eat', icon: 'silverware-fork-knife' };
const BOTTOM: SwipeChoiceOption<Key> = { key: 'movies', title: 'Movies', description: 'Something to watch', icon: 'movie-open-outline' };

// A responder event as PanResponder reads it: one touch moved from startY to y.
function touch(startY: number, prevY: number, y: number, prevTs: number, ts: number) {
  return {
    nativeEvent: { touches: [{ pageX: 100, pageY: y }], changedTouches: [], pageX: 100, pageY: y, timestamp: ts },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: ts,
      touchBank: [{
        touchActive: true,
        startPageX: 100,
        startPageY: startY,
        startTimeStamp: 0,
        currentPageX: 100,
        currentPageY: y,
        currentTimeStamp: ts,
        previousPageX: 100,
        previousPageY: prevY,
        previousTimeStamp: prevTs,
      }],
    },
  };
}

// Calls the stack's responder handlers the way the native responder system
// does. (fireEvent would first ask onMoveShouldSetResponder with no gesture,
// get false and drop the event.)
function swipe(dy: number) {
  const { props } = screen.getByTestId('swipe-choice-stack');
  const start = 400;
  act(() => {
    // Slow enough that only the distance, not a flick, decides.
    props.onResponderGrant(touch(start, start, start, 0, 0));
    props.onResponderMove(touch(start, start, start + dy / 2, 0, 500));
    props.onResponderMove(touch(start, start + dy / 2, start + dy, 500, 1000));
    props.onResponderRelease(touch(start, start + dy, start + dy, 1000, 1000));
  });
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

function finishAnimations() {
  act(() => {
    jest.runAllTimers();
  });
}

describe('SwipeChoice', () => {
  it('tapping a card chooses that card', () => {
    const onChoose = jest.fn();
    render(<SwipeChoice top={TOP} bottom={BOTTOM} onChoose={onChoose} />);
    fireEvent.press(screen.getByTestId('swipe-choice-movies'));
    finishAnimations();
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith('movies');
  });

  it('tapping the top card chooses it', () => {
    const onChoose = jest.fn();
    render(<SwipeChoice top={TOP} bottom={BOTTOM} onChoose={onChoose} />);
    fireEvent.press(screen.getByTestId('swipe-choice-restaurants'));
    finishAnimations();
    expect(onChoose).toHaveBeenCalledWith('restaurants');
  });

  it('swiping the top card up keeps the bottom one', () => {
    const onChoose = jest.fn();
    render(<SwipeChoice top={TOP} bottom={BOTTOM} onChoose={onChoose} />);
    swipe(-300);
    finishAnimations();
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith('movies');
  });

  it('swiping the bottom card down keeps the top one', () => {
    const onChoose = jest.fn();
    render(<SwipeChoice top={TOP} bottom={BOTTOM} onChoose={onChoose} />);
    swipe(300);
    finishAnimations();
    expect(onChoose).toHaveBeenCalledWith('restaurants');
  });

  it('a short drag chooses nothing', () => {
    const onChoose = jest.fn();
    render(<SwipeChoice top={TOP} bottom={BOTTOM} onChoose={onChoose} />);
    swipe(-40);
    finishAnimations();
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('chooses once even if tapped twice', () => {
    const onChoose = jest.fn();
    render(<SwipeChoice top={TOP} bottom={BOTTOM} onChoose={onChoose} />);
    fireEvent.press(screen.getByTestId('swipe-choice-movies'));
    fireEvent.press(screen.getByTestId('swipe-choice-restaurants'));
    finishAnimations();
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith('movies');
  });

  it('ignores taps while disabled', () => {
    const onChoose = jest.fn();
    render(<SwipeChoice top={TOP} bottom={BOTTOM} onChoose={onChoose} disabled />);
    fireEvent.press(screen.getByTestId('swipe-choice-movies'));
    finishAnimations();
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('labels each card as a button for screen readers', () => {
    render(<SwipeChoice top={TOP} bottom={BOTTOM} onChoose={jest.fn()} />);
    expect(screen.getByTestId('swipe-choice-restaurants').props.accessibilityLabel).toBe('Choose Restaurants');
    expect(screen.getByTestId('swipe-choice-movies').props.accessibilityLabel).toBe('Choose Movies');
  });
});

describe('droppedSide', () => {
  const threshold = 150;
  it('drops the top card on a long drag up and the bottom on a long drag down', () => {
    expect(droppedSide(-150, 0, threshold)).toBe('top');
    expect(droppedSide(150, 0, threshold)).toBe('bottom');
  });
  it('drops on a flick even when short', () => {
    expect(droppedSide(-20, -1.2, threshold)).toBe('top');
    expect(droppedSide(20, 1.2, threshold)).toBe('bottom');
  });
  it('keeps both on a short slow drag', () => {
    expect(droppedSide(-149, -0.2, threshold)).toBeNull();
    expect(droppedSide(0, 0, threshold)).toBeNull();
  });
  it('threshold is 18% of the screen, at most 200', () => {
    expect(swipeThreshold(800)).toBeCloseTo(144);
    expect(swipeThreshold(2000)).toBe(200);
  });
});
