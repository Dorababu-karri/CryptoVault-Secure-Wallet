import path from 'path';
import { getClient } from '../src/db';
import { runMigrations } from '../src/db/migrationRunner';

async function main() {
  const migrationsDir = path.join(__dirname, '../migrations');

  try {
    await runMigrations({
      getClient,
      migrationsDir,
    });
    process.exit(0);
  } catch (error) {
    console.error('Migration failed and rolled back:', error);
    process.exit(1);
  }
}

main();
