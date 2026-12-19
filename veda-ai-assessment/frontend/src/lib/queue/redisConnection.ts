import Redis from 'ioredis';

const globalForRedis = globalThis as unknown as { toolkitRedis?: Redis };

export function getQueueConnection(): Redis {
  if (!globalForRedis.toolkitRedis) {
    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    const client = new Redis(redisUrl, { maxRetriesPerRequest: null });
    client.on('error', (err) => {
      console.error('Toolkit Redis Error:', err.message);
    });
    globalForRedis.toolkitRedis = client;
  }
  return globalForRedis.toolkitRedis;
}
