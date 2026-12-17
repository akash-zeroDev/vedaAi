import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/authOptions';
import { getUserAssignments } from '@/lib/assignments';

export async function GET() {
  const headers = { 'Cache-Control': 'private, no-store' };
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return Response.json({ error: 'Sign in to access your assessments.' }, { status: 401, headers });
  }

  try {
    const papers = await getUserAssignments(session.user.id);
    return Response.json(papers, { headers });
  } catch (error) {
    console.error('Error loading assignments:', error);
    return Response.json({ error: 'Failed to load assignments.' }, { status: 500, headers });
  }
}
