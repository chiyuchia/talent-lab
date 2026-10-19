import { databaseConfig } from '../src/server/db-client';
import { initializeSchema } from '../src/server/schema';

const environment = process.argv.slice(2).find(arg => arg.startsWith('--environment='))?.split('=')[1];
if (!environment || !['development', 'production'].includes(environment)) {
  throw new Error('Select the target explicitly: --environment=development or --environment=production');
}
const config = databaseConfig();
if (environment !== config.environment) throw new Error('Requested environment does not match APP_ENV');
console.log(`Applying D1 migrations to ${environment} via ${new URL(config.endpoint).host}`);
await initializeSchema();
console.log('D1 migrations completed.');
