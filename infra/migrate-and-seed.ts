/**
 * The one-off step of compose: pending migrations, then the seed. Both are safe to repeat.
 * The address comes as an argument: only configuration modules read the environment.
 */
import {
  createLogger,
  errorFields,
  migrateDatabase,
  openDatabase,
  seedDatabase,
} from '@kvartplata/db'

const logger = createLogger('info')

async function setUp(url: string | undefined): Promise<void> {
  if (url === undefined || url === '') throw new Error('the database address is missing')
  await migrateDatabase(url)
  const database = openDatabase(url, (error) => {
    logger.warn(errorFields(error), 'database')
  })
  try {
    await seedDatabase(database.db)
  } finally {
    await database.close()
  }
}

try {
  await setUp(process.argv[2])
  logger.info('database is migrated and seeded')
} catch (error) {
  logger.fatal(errorFields(error), 'the database could not be prepared')
  process.exitCode = 1
}
