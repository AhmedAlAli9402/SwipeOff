// A fixed API host for tests, so lib/api.ts does not fall back to guessing one
// (and warning) and URL expectations do not depend on the machine.
process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
