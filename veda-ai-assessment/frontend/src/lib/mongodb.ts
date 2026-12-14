import { MongoClient } from 'mongodb';

let client: MongoClient | undefined;

export function getMongoClient() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('Missing MONGODB_URI');
  client ??= new MongoClient(uri);
  return client;
}
