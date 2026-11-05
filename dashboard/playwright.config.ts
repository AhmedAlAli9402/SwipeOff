import { defineConfig, devices } from '@playwright/test'

// End-to-end tests of the built dashboard against e2e/fake-api.mjs, a stand-in
// for the Go API. Run `npm run build` first; `npm run test:e2e` serves the
// build with test credentials.

export const DASHBOARD_PORT = 18190
export const FAKE_API_PORT = 18191
export const LOGIN = { username: 'e2e-admin', password: 'e2e-password' }
export const ADMIN_TOKEN = 'e2e-admin-token-never-in-the-browser'

export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${DASHBOARD_PORT}`,
    httpCredentials: LOGIN,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node e2e/fake-api.mjs',
      url: `http://127.0.0.1:${FAKE_API_PORT}/__health`,
      env: { FAKE_API_PORT: String(FAKE_API_PORT) },
      reuseExistingServer: false,
    },
    {
      command: `npx next start -H 127.0.0.1 -p ${DASHBOARD_PORT}`,
      // Any response means it is up; without credentials that is a 401.
      url: `http://127.0.0.1:${DASHBOARD_PORT}/`,
      ignoreHTTPSErrors: true,
      env: {
        DASHBOARD_USER: LOGIN.username,
        DASHBOARD_PASSWORD: LOGIN.password,
        ADMIN_TOKEN,
        API_URL: `http://127.0.0.1:${FAKE_API_PORT}`,
      },
      reuseExistingServer: false,
    },
  ],
})
