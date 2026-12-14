import { createHmac, timingSafeEqual } from 'node:crypto';

export const assignmentRoom = (userId: string) => `assignments:user:${userId}`;

export function verifyAssignmentAccess(token?: string): string | null {
  const secret = process.env.ASSIGNMENTS_API_SECRET;
  if (!secret || secret.length < 32 || !token || token.length > 2048) return null;

  const [claims, signature, extra] = token.split('.');
  if (!claims || !signature || extra !== undefined || !/^[\w-]{43}$/.test(signature)) return null;
  const expected = createHmac('sha256', secret).update(claims).digest('base64url');
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;

  try {
    const { sub, aud, exp } = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    if (aud !== 'graphite-assignments' || typeof sub !== 'string' || !sub.trim() ||
      sub.length > 256 || !Number.isSafeInteger(exp) || exp <= now) return null;
    return sub;
  } catch {
    return null;
  }
}
