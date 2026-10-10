import fs from 'fs';
import path from 'path';
import { query } from '../src/db';

async function runMigrations() {
  console.log('Starting database migrations...');
  
  const migrationsDir = path.join(__dirname, '../migrations');
  const files = fs.readdirSync(migrationsDir).sort();

  for (const file of files) {
    if (file.endsWith('.sql')) {
      console.log(`Executing migration: ${file}`);
      const filePath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(filePath, 'utf8');
      
      try {
        await query(sql);
        console.log(`Successfully executed: ${file}`);
      } catch (error) {
        console.error(`Error executing migration ${file}:`, error);
        process.exit(1);
      }
    }
  }

  console.log('All migrations completed successfully.');
  process.exit(0);
}

runMigrations();
