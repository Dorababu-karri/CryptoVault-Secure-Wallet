import fs from 'fs';
import os from 'os';
import path from 'path';
import { runMigrations } from '../src/db/migrationRunner';
import type { MigrationClient } from '../src/db/migrationRunner';

interface MockDbState {
  migrationsTableCreated: boolean;
  committedFilenames: string[];
  committedStatements: string[];
}

function createMockClientFactory(
  state: MockDbState,
  options?: { failOnSqlMatch?: string; failOnHistoryInsert?: boolean }
) {
  let getClientCalls = 0;
  let releaseCalls = 0;
  const queryLog: string[] = [];

  const getClient = async (): Promise<MigrationClient> => {
    getClientCalls++;
    let inTransaction = false;
    let pendingStatements: string[] = [];
    let pendingFilenames: string[] = [];

    return {
      query: async (text: string, params?: unknown[]) => {
        const trimmed = text.trim();
        queryLog.push(trimmed);

        if (trimmed.startsWith('CREATE TABLE IF NOT EXISTS schema_migrations')) {
          state.migrationsTableCreated = true;
          return { rows: [] };
        }

        if (trimmed === 'SELECT filename FROM schema_migrations') {
          return {
            rows: state.committedFilenames.map((filename) => ({ filename })),
          };
        }

        if (trimmed === 'BEGIN') {
          inTransaction = true;
          pendingStatements = [];
          pendingFilenames = [];
          return { rows: [] };
        }

        if (trimmed === 'COMMIT') {
          if (!inTransaction) throw new Error('COMMIT outside transaction');
          state.committedStatements.push(...pendingStatements);
          state.committedFilenames.push(...pendingFilenames);
          inTransaction = false;
          pendingStatements = [];
          pendingFilenames = [];
          return { rows: [] };
        }

        if (trimmed === 'ROLLBACK') {
          inTransaction = false;
          pendingStatements = [];
          pendingFilenames = [];
          return { rows: [] };
        }

        if (trimmed.startsWith('INSERT INTO schema_migrations')) {
          if (options?.failOnHistoryInsert) {
            throw new Error('Simulated history insert failure');
          }
          const filename = String(params?.[0] ?? '');
          if (inTransaction) {
            pendingFilenames.push(filename);
          } else {
            state.committedFilenames.push(filename);
          }
          return { rows: [] };
        }

        if (options?.failOnSqlMatch && trimmed.includes(options.failOnSqlMatch)) {
          throw new Error(`Simulated SQL failure on: ${options.failOnSqlMatch}`);
        }

        if (inTransaction) {
          pendingStatements.push(trimmed);
        } else {
          state.committedStatements.push(trimmed);
        }
        return { rows: [] };
      },
      release: () => {
        releaseCalls++;
      },
    };
  };

  return {
    getClient,
    getCounts: () => ({ getClientCalls, releaseCalls }),
    getQueryLog: () => queryLog,
  };
}

const silentLogger = {
  log: () => {},
  error: () => {},
};

async function runTests() {
  console.log('=== MIGRATION TESTS ===');
  let passed = 0;
  let total = 0;

  const assert = (condition: boolean, testName: string) => {
    total++;
    if (condition) {
      console.log(`✅ ${testName}`);
      passed++;
    } else {
      console.error(`❌ ${testName}`);
    }
  };

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cryptovault-migrations-'));

  try {
    // Test 1: Real repository migrations run once in order, record history, and skip on rerun
    const realMigrationsDir = path.join(__dirname, '../migrations');
    const state1: MockDbState = {
      migrationsTableCreated: false,
      committedFilenames: [],
      committedStatements: [],
    };
    const mock1 = createMockClientFactory(state1);

    const firstRun = await runMigrations({
      getClient: mock1.getClient,
      migrationsDir: realMigrationsDir,
      logger: silentLogger,
    });

    const expectedMigrations = [
      '001_create_users_table.sql',
      '002_add_wallet_address.sql',
      '003_create_orders_table.sql',
      '004_add_order_signatures.sql',
      '005_add_settlement_tracking.sql',
      '006_align_onchain_order_format.sql',
    ].join(',');

    assert(
      state1.migrationsTableCreated &&
        firstRun.applied.join(',') === expectedMigrations &&
        firstRun.skipped.length === 0,
      'Applies real migrations 001 through 006 in order and records them in schema_migrations'
    );
    assert(
      mock1.getCounts().getClientCalls === 1 && mock1.getCounts().releaseCalls === 1,
      'Uses a single pg client and releases it after completion'
    );

    const secondRun = await runMigrations({
      getClient: mock1.getClient,
      migrationsDir: realMigrationsDir,
      logger: silentLogger,
    });

    assert(
      secondRun.applied.length === 0 &&
        secondRun.skipped.join(',') === expectedMigrations,
      'Skips previously applied migrations on subsequent runs'
    );

    // Verify 002 SQL properties directly
    const migration002 = fs.readFileSync(
      path.join(realMigrationsDir, '002_add_wallet_address.sql'),
      'utf8'
    );
    assert(
      /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+wallet_address/i.test(migration002) &&
        /UNIQUE/i.test(migration002) &&
        !/wallet_address[^;]*NOT\s+NULL/i.test(migration002),
      '002_add_wallet_address.sql adds nullable wallet_address column with UNIQUE constraint'
    );

    // Test 2: Failed SQL migration rolls back atomically and halts later migrations
    fs.writeFileSync(path.join(tempDir, '001_init.sql'), 'CREATE TABLE t1 (id INT);');
    fs.writeFileSync(path.join(tempDir, '002_broken.sql'), 'BROKEN SQL STATEMENT;');
    fs.writeFileSync(path.join(tempDir, '003_after.sql'), 'CREATE TABLE t3 (id INT);');

    const state2: MockDbState = {
      migrationsTableCreated: false,
      committedFilenames: [],
      committedStatements: [],
    };
    const mock2 = createMockClientFactory(state2, { failOnSqlMatch: 'BROKEN SQL' });

    let failedAsExpected = false;
    try {
      await runMigrations({
        getClient: mock2.getClient,
        migrationsDir: tempDir,
        logger: silentLogger,
      });
    } catch {
      failedAsExpected = true;
    }

    assert(failedAsExpected, 'Throws when a migration SQL statement fails');
    assert(
      state2.committedFilenames.join(',') === '001_init.sql' &&
        state2.committedStatements.length === 1 &&
        mock2.getQueryLog().includes('ROLLBACK'),
      'Rolls back failed 002 migration, keeps 001 committed, and never runs 003'
    );
    assert(
      mock2.getCounts().releaseCalls === 1,
      'Releases pg client in finally block even when migration fails'
    );

    // Test 3: Failure when inserting into schema_migrations rolls back the SQL migration too
    fs.writeFileSync(path.join(tempDir, '002_broken.sql'), 'CREATE TABLE t2 (id INT);');
    const state3: MockDbState = {
      migrationsTableCreated: false,
      committedFilenames: [],
      committedStatements: [],
    };
    const mock3 = createMockClientFactory(state3, { failOnHistoryInsert: true });

    let historyInsertFailed = false;
    try {
      await runMigrations({
        getClient: mock3.getClient,
        migrationsDir: tempDir,
        logger: silentLogger,
      });
    } catch {
      historyInsertFailed = true;
    }

    assert(
      historyInsertFailed &&
        state3.committedStatements.length === 0 &&
        state3.committedFilenames.length === 0 &&
        mock3.getQueryLog().includes('ROLLBACK'),
      'Rolls back SQL changes if recording into schema_migrations fails inside the transaction'
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
