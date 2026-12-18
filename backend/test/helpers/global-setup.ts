import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { testEnv } from './env.js';

export const COVERAGE_DIR = join(import.meta.dirname, '..', '.route-coverage');

export default async function setup() {
  const url = new URL(testEnv.ADMIN_DATABASE_URL);
  url.pathname = '/farmacenter';
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  await client.query('DROP DATABASE IF EXISTS farmacenter_test WITH (FORCE)');
  await client.query('CREATE DATABASE farmacenter_test');
  await client.end();

  const { migrate } = await import('../../scripts/migrate.mjs');
  await migrate(testEnv.ADMIN_DATABASE_URL, testEnv.APP_DB_PASSWORD);

  rmSync(COVERAGE_DIR, { recursive: true, force: true });
  mkdirSync(COVERAGE_DIR);

  return () => checkRouteCoverage();
}

function checkRouteCoverage() {
  const routesFile = join(COVERAGE_DIR, 'routes.json');
  const filtered = process.argv.slice(2).some((a) => a.includes('spec') || a === '-t');
  if (!existsSync(routesFile) || filtered) return;

  const routes: string[] = JSON.parse(readFileSync(routesFile, 'utf8'));
  const hit = new Set(
    readdirSync(COVERAGE_DIR)
      .filter((f) => f.endsWith('.log'))
      .flatMap((f) => readFileSync(join(COVERAGE_DIR, f), 'utf8').split('\n')),
  );
  const missing = routes.filter((r) => !hit.has(r));
  console.log(`\nEndpoint coverage: ${routes.length - missing.length}/${routes.length}`);
  if (missing.length) {
    console.error(`No successful response in any test:\n  ${missing.join('\n  ')}`);
    process.exitCode = 1;
  }
}
