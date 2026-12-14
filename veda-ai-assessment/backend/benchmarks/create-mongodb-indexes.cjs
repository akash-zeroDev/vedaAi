/**
 * Graphite MongoDB indexing experiment.
 * This script MODIFIES DATABASE INDEXES (not documents).
 * It creates two non-unique indexes, only when explicitly authorized.
 * Run from backend/ where mongoose and dotenv are installed:
 *   CONFIRM_INDEXES=YES EXPECTED_DB=test node benchmarks/create-mongodb-indexes.cjs
 * Then rerun the existing read-only MongoDB benchmark.
 */
require('dotenv').config();
const mongoose = require('mongoose');

const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
const expectedDb = process.env.EXPECTED_DB;

async function main() {
  if (process.env.CONFIRM_INDEXES !== 'YES') {
    throw new Error('No changes made. Set CONFIRM_INDEXES=YES to explicitly authorize index creation.');
  }
  if (!uri) throw new Error('Missing MONGO_URI (or MONGODB_URI) in backend/.env.');
  if (!expectedDb) throw new Error('Missing EXPECTED_DB. Example: EXPECTED_DB=test.');

  await mongoose.connect(uri, {
    maxPoolSize: 3,
    serverSelectionTimeoutMS: 12000,
    autoIndex: false,
  });
  const db = mongoose.connection.db;
  if (db.databaseName !== expectedDb) {
    throw new Error(`Database mismatch: connected to '${db.databaseName}', but EXPECTED_DB='${expectedDb}'. No indexes created.`);
  }

  const assignments = db.collection('assignments');
  const results = db.collection('results');
  console.log(`Verified database: ${db.databaseName}`);
  console.log('Before indexes:');
  console.log('assignments:', JSON.stringify((await assignments.listIndexes().toArray()).map(i => ({ name: i.name, key: i.key, unique: !!i.unique }))));
  console.log('results:', JSON.stringify((await results.listIndexes().toArray()).map(i => ({ name: i.name, key: i.key, unique: !!i.unique }))));

  console.log('Creating non-unique indexes (no document inserts/updates/deletes)...');
  const listIdx = await assignments.createIndex({ userId: 1, createdAt: -1 }, { name: 'userId_1_createdAt_-1' });
  const resultIdx = await results.createIndex({ assignmentId: 1 }, { name: 'assignmentId_1' });

  console.log('Created/verified indexes:', listIdx, resultIdx);
  console.log('After indexes:');
  console.log('assignments:', JSON.stringify((await assignments.listIndexes().toArray()).map(i => ({ name: i.name, key: i.key, unique: !!i.unique }))));
  console.log('results:', JSON.stringify((await results.listIndexes().toArray()).map(i => ({ name: i.name, key: i.key, unique: !!i.unique }))));
  console.log('Done. Now rerun your existing read-only MongoDB benchmark with BENCH_USER_ID=graphite-benchmark-user RUNS=30.');
}

main().catch(err => {
  console.error('Index operation stopped:', err.message);
  process.exitCode = 1;
}).finally(async () => {
  await mongoose.disconnect().catch(() => {});
});
