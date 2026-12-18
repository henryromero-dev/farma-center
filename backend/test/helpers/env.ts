const host = process.env.TEST_DB_HOST ?? 'localhost:5433';

export const testEnv = {
  ADMIN_DATABASE_URL: `postgresql://farmacenter:farmacenter@${host}/farmacenter_test`,
  DATABASE_URL: `postgresql://farmacenter_app:farmacenter_app@${host}/farmacenter_test`,
  APP_DB_PASSWORD: 'farmacenter_app',
  JWT_SECRET: 'secret-only-for-automated-tests-0123456789',
  AUTH_RATE_LIMIT: '100000',
};
