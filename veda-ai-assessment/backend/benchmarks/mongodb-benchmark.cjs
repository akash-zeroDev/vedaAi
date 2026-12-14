/**
 * Graphite MongoDB READ-ONLY benchmark (direct database connection).
 *
 * Uses Graphite's actual backend query patterns:
 *  - Assignment.find({ userId }).sort({ createdAt: -1 })
 *  - Result.findOne({ assignmentId })
 *
 * No inserts/updates/deletes, index changes, Redis operations, or Gemini requests.
 * Run from veda-ai-assessment/backend with `mongoose` and `dotenv` installed:
 *   BENCH_USER_ID=graphite-benchmark-user RUNS=30 node benchmarks/mongodb-benchmark.cjs
 *
 * Requires MONGO_URI (or MONGODB_URI) in backend/.env.
 * DB_NAME optionally overrides the database selected by the connection URI.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const fs = require('node:fs');
const { performance } = require('node:perf_hooks');

const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
const userId = process.env.BENCH_USER_ID || 'graphite-benchmark-user';
const dbName = process.env.DB_NAME;
const runs = Number(process.env.RUNS || 30);

if (!uri) {
  console.error('Missing MONGO_URI (or MONGODB_URI). Add your authorized Atlas development connection string to backend/.env.');
  process.exit(1);
}
if (!Number.isInteger(runs) || runs < 3 || runs > 100) {
  console.error('RUNS must be an integer from 3 to 100.');
  process.exit(1);
}

function percentile(xs, p) {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.ceil((p / 100) * sorted.length) - 1];
}
function stats(xs) {
  if (!xs.length) return null;
  return {
    samples: xs.length,
    p50Ms: +percentile(xs, 50).toFixed(2),
    p90Ms: +percentile(xs, 90).toFixed(2),
    p95Ms: +percentile(xs, 95).toFixed(2),
    meanMs: +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2),
  };
}
function planStages(obj, found = new Set(), depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 30) return found;
  if (typeof obj.stage === 'string') found.add(obj.stage);
  if (typeof obj.queryPlan?.stage === 'string') found.add(obj.queryPlan.stage);
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'rejectedPlans') continue;
    if (v && typeof v === 'object') {
      if (Array.isArray(v)) for (const child of v.slice(0, 30)) planStages(child, found, depth + 1);
      else planStages(v, found, depth + 1);
    }
  }
  return found;
}
async function indexInfo(collection) {
  try {
    const info = await collection.listIndexes().toArray();
    return info.map(x => ({ name: x.name, key: x.key, unique: !!x.unique }));
  } catch (e) {
    return [{ warning: `Could not read index metadata: ${e.message}` }];
  }
}
async function explainInfo(cursorFactory) {
  try {
    const plan = await cursorFactory().explain('executionStats');
    const execution = plan.executionStats || {};
    const queryPlanner = plan.queryPlanner || {};
    const winning = queryPlanner.winningPlan || {};
    return {
      stages: [...planStages(winning)],
      nReturned: execution.nReturned ?? null,
      totalDocsExamined: execution.totalDocsExamined ?? null,
      totalKeysExamined: execution.totalKeysExamined ?? null,
      executionTimeMillis: execution.executionTimeMillis ?? null,
    };
  } catch (e) {
    return { warning: `Explain unavailable: ${e.message}` };
  }
}
async function measure(label, fn, count = runs) {
  const durations = [];
  let records = 0;
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    const docs = await fn();
    durations.push(performance.now() - start);
    records = docs.length;
  }
  const output = { query: label, records, ...stats(durations) };
  console.log(`${label}: ${records} returned | P50=${output.p50Ms}ms P90=${output.p90Ms}ms P95=${output.p95Ms}ms mean=${output.meanMs}ms`);
  return output;
}

async function main() {
  await mongoose.connect(uri, {
    ...(dbName ? { dbName } : {}),
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 12000,
    autoIndex: false,
  });
  const db = mongoose.connection.db;
  console.log(`Connected to MongoDB database: ${db.databaseName}`);
  console.log(`Read-only runs per query: ${runs}; user: ${userId}`);
  console.log('No writes, no index creation, no Redis, no Gemini.\n');

  const assignments = db.collection('assignments');
  const results = db.collection('results');
  const list = () => assignments.find({ userId }).sort({ createdAt: -1 }).toArray();
  const list20 = () => assignments.find({ userId }).sort({ createdAt: -1 }).limit(20).toArray();

  // Warm connection and server-side query cache, excluded from statistics.
  const warm = await list();
  console.log(`Warm-up returned ${warm.length} assignments.`);
  if (warm.length === 0) {
    console.log('Warning: User has 0 assignments. This may be the wrong MongoDB database or BENCH_USER_ID.');
    console.log('Stopping so we do not report misleading zero-result query benchmarks.');
    return;
  }
  const sampleCompleted = warm.find(x => x.status === 'completed');
  const resultCursor = sampleCompleted ? () => results.find({ assignmentId: sampleCompleted._id }).limit(1) : null;
  if (resultCursor) await resultCursor().toArray();

  const indexes = {
    assignments: await indexInfo(assignments),
    results: await indexInfo(results),
  };
  console.log('\nExisting indexes (read from database, not assumed from source):');
  for (const [name, entries] of Object.entries(indexes)) {
    console.log(`${name}: ${JSON.stringify(entries)}`);
  }

  console.log('\nActual MongoDB query timings as observed from this Mac:');
  const metrics = [];
  metrics.push(await measure('Assignment list (all)', list));
  metrics.push(await measure('Assignment list (limit 20)', list20));
  if (resultCursor) {
    metrics.push(await measure('Result lookup by assignmentId', () => resultCursor().toArray()));
  } else {
    console.log('Skipping result lookup: no completed assignment for this user.');
  }

  console.log('\nMongoDB explain(executionStats) on the same query patterns:');
  const explains = {
    assignmentList: await explainInfo(() => assignments.find({ userId }).sort({ createdAt: -1 })),
    assignmentListLimit20: await explainInfo(() => assignments.find({ userId }).sort({ createdAt: -1 }).limit(20)),
  };
  if (resultCursor) explains.resultByAssignmentId = await explainInfo(resultCursor);
  for (const [name, entry] of Object.entries(explains)) console.log(`${name}: ${JSON.stringify(entry)}`);
  console.log('\nInterpretation: COLLSCAN = collection scan; IXSCAN = index scan. High totalDocsExamined vs nReturned suggests inefficient filtering.');
  console.log('These are direct client-to-Atlas timings; they are not deployed Express API latency.');
  console.log('No index was created or changed.');

  const outfile = `mongodb-benchmark-results-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(outfile, JSON.stringify({ database: db.databaseName, sampledAt: new Date().toISOString(), runs, benchmarkUserId: userId, indexes, metrics, explains }, null, 2));
  console.log(`\nSaved: ${outfile}`);
}

main().catch(err => {
  console.error('Benchmark failed:', err.message);
  process.exitCode = 1;
}).finally(async () => {
  await mongoose.disconnect().catch(() => {});
});
