import { getToken } from 'next-auth/jwt';
import { NextResponse, type NextRequest } from 'next/server';
import { accountDestination } from '@/lib/accountDestination';

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const token = await getToken({ req: request });
  const destination = accountDestination(request.nextUrl.searchParams.get('callbackUrl'));
  const auth = pathname === '/auth';

  if (!token && !auth) {
    const url = new URL('/auth', request.url);
    url.searchParams.set('callbackUrl', pathname + search);
    return NextResponse.redirect(url);
  }

  if (token && auth) {
    return NextResponse.redirect(new URL(destination, request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/create', '/auth'],
};
