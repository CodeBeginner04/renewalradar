import 'dotenv/config';
import { migrate, pool } from './db.js';

async function main() {
  try {
    console.log('Starting RenewalRadar database migration...');

    await migrate();

    console.log('Database migration completed successfully.');
  } catch (error) {
    console.error('Database migration failed:', error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

await main();
