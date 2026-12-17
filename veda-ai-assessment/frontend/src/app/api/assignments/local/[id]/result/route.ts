import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/authOptions';
import { getUserAssignmentResult } from '@/lib/assignments';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return Response.json({ error: 'Sign in to access your assessments.' }, { status: 401, headers });
  }

  try {
    const { id } = await context.params;
    const outcome = await getUserAssignmentResult(session.user.id, id);
    return Response.json(outcome.body, { status: outcome.status, headers });
  } catch (error) {
    console.error('Error loading assignment result:', error);
    return Response.json({ error: 'Failed to load assignment result.' }, { status: 500, headers });
  }
}
