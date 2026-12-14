import { defineConfig, devices } from '@playwright/test'

// End-to-end smoke test against a production build using the embedded
// database in a throwaway folder. Run: npm run test:e2e
const PORT = 3100
const DB_DIR = `/tmp/outreach-e2e-${process.pid}`

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: `rm -rf ${DB_DIR} && npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      ALLOW_LOCAL_DB: '1',
      LOCAL_DB_DIR: DB_DIR,
      TEAM_PASSWORD: 'e2e-team-password-long',
      // No SESSION_SECRET: the server creates its signing key in the database,
      // as it does on Vercel unless one is set.
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
})
