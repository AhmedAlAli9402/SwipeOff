import { MaterialCommunityIcons } from '@expo/vector-icons';

import { Domain } from '@/lib/api';
import { PRIMARY_ACCENT, SECONDARY_ACCENT } from '@/components/home/theme';

export type MaterialCommunityIconName = keyof typeof MaterialCommunityIcons.glyphMap;

export type SelectionOption<Key extends string> = {
  key: Key;
  title: string;
  description: string;
  accent: string;
};

export const DOMAIN_CHOICES: SelectionOption<Domain>[] = [
  {
    key: 'restaurants',
    title: 'Restaurants',
    description: 'Swipe away if you would rather watch movies tonight.',
    accent: PRIMARY_ACCENT,
  },
  {
    key: 'movies',
    title: 'Movies',
    description: 'Swipe away if the plan is to pick somewhere to eat.',
    accent: SECONDARY_ACCENT,
  },
];

export const MODE_CHOICES: SelectionOption<'group' | 'solo'>[] = [
  {
    key: 'group',
    title: 'Group Swipeoff',
    description: 'Invite friends to swipe and vote together in real time.',
    accent: SECONDARY_ACCENT,
  },
  {
    key: 'solo',
    title: 'Solo Swipeoff',
    description: 'Take on the matchup yourself and decide every round.',
    accent: PRIMARY_ACCENT,
  },
];

export const ENTRY_CHOICES: SelectionOption<'create' | 'join'>[] = [
  {
    key: 'create',
    title: 'Create Swipeoff',
    description: 'Set up the matchup flow, then invite others once you are ready.',
    accent: PRIMARY_ACCENT,
  },
  {
    key: 'join',
    title: 'Join with code',
    description: 'Enter the invite code to join their Swipeoff.',
    accent: SECONDARY_ACCENT,
  },
];

export const SETUP_CHOICES: SelectionOption<'default' | 'custom'>[] = [
  {
    key: 'default',
    title: 'Default settings',
    description: 'Restaurants, 10 seconds, 10 rounds, solo Swipeoff.',
    accent: PRIMARY_ACCENT,
  },
  {
    key: 'custom',
    title: 'Custom setup',
    description: 'Pick the category, timer, rounds, and Swipeoff mode yourself.',
    accent: SECONDARY_ACCENT,
  },
];

export type RestaurantCategory = 'all' | 'dessert';
export type RestaurantStartMode = 'random' | 'pick';

export const RESTAURANT_CATEGORY_CHOICES: SelectionOption<RestaurantCategory>[] = [
  {
    key: 'all',
    title: 'All restaurants',
    description: 'Keep the starting pool broad across every restaurant.',
    accent: SECONDARY_ACCENT,
  },
  {
    key: 'dessert',
    title: 'Dessert',
    description: 'Use dessert, cafe, bakery, and sweet spots first.',
    accent: PRIMARY_ACCENT,
  },
];

export const RESTAURANT_START_CHOICES: SelectionOption<RestaurantStartMode>[] = [
  {
    key: 'random',
    title: 'Random start',
    description: 'Let Swipeoff choose the opening matchup.',
    accent: SECONDARY_ACCENT,
  },
  {
    key: 'pick',
    title: 'Pick start',
    description: 'Choose a restaurant, then start near the same ballpark.',
    accent: PRIMARY_ACCENT,
  },
];
