import { getToken } from 'next-auth/jwt';
import { NextResponse, type NextRequest } from 'next/server';
import { accountDestination } from '@/lib/accountDestination';

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname === '/dashboard') return NextResponse.redirect(new URL('/', request.url));
  const token = await getToken({ req: request });
  const destination = accountDestination(request.nextUrl.searchParams.get('callbackUrl'));
  const onboarded = token?.isOnboarded && token.schoolName;
  const dashboard = pathname.startsWith('/dashboard') || pathname.startsWith('/toolkit') || pathname.startsWith('/create');
  const auth = pathname === '/auth';

  if (!token && !auth) {
    const url = new URL('/auth', request.url);
    url.searchParams.set('callbackUrl', dashboard ? pathname + search : destination);
    return NextResponse.redirect(url);
  }

  if (token && auth) return NextResponse.redirect(new URL(destination, request.url));
  if (pathname === '/onboarding' && onboarded) return NextResponse.redirect(new URL(destination, request.url));
  if (dashboard && !onboarded) {
    const url = new URL('/onboarding', request.url);
    url.searchParams.set('callbackUrl', pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/toolkit/:path*', '/create', '/onboarding', '/auth'],
};
