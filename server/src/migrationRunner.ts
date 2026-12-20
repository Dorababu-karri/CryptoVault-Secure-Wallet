import fs from 'fs';
import path from 'path';

export interface MigrationClient {
  query: (text: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
  release: () => void;
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export interface RunMigrationsOptions {
  getClient: () => Promise<MigrationClient>;
  migrationsDir: string;
  logger?: Pick<Console, 'log' | 'error'>;
}

const CREATE_MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id SERIAL PRIMARY KEY,
  filename TEXT NOT NULL UNIQUE,
  applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`.trim();

/**
 * Executes unapplied SQL migrations in sorted filename order.
 * Each migration SQL script and its schema_migrations insert share one
 * PostgreSQL client transaction so partial failures roll back atomically.
 */
export async function runMigrations({
  getClient,
  migrationsDir,
  logger = console,
}: RunMigrationsOptions): Promise<MigrationResult> {
  logger.log('Starting database migrations...');

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const applied: string[] = [];
  const skipped: string[] = [];
  const client = await getClient();

  try {
    await client.query(CREATE_MIGRATIONS_TABLE_SQL);

    const appliedRows = await client.query('SELECT filename FROM schema_migrations');
    const appliedSet = new Set(
      appliedRows.rows
        .map((row) => row.filename)
        .filter((filename): filename is string => typeof filename === 'string')
    );

    for (const file of files) {
      if (appliedSet.has(file)) {
        logger.log(`Skipping already applied migration: ${file}`);
        skipped.push(file);
        continue;
      }

      logger.log(`Executing migration: ${file}`);
      const filePath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(filePath, 'utf8');

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        appliedSet.add(file);
        applied.push(file);
        logger.log(`Successfully executed: ${file}`);
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve the original SQL failure when reporting the error.
        }
        throw error;
      }
    }

    logger.log('All migrations completed successfully.');
    return { applied, skipped };
  } finally {
    client.release();
  }
}
