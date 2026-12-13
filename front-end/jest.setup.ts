// A fixed API host for tests, so lib/api.ts does not fall back to guessing one
// (and warning) and URL expectations do not depend on the machine.
process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';

// AsyncStorage has no native module under Jest; use its in-memory mock.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
