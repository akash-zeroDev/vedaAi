'use client';

import { useEffect, useRef } from 'react';
import { SessionProvider, useSession } from 'next-auth/react';
import { PostHogProvider } from '@posthog/react';
import posthog from 'posthog-js';

function PostHogIdentify() {
  const { data: session, status } = useSession();
  const lastUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!posthog.__loaded || status === 'loading') return;

    const userId = session?.user?.id ?? null;
    if (userId && lastUserIdRef.current !== userId) {
      posthog.identify(userId, {
        email: session?.user?.email ?? undefined,
        name: session?.user?.name ?? undefined,
        schoolName: session?.user?.schoolName ?? undefined,
      });
      lastUserIdRef.current = userId;
    } else if (!userId && lastUserIdRef.current) {
      posthog.reset();
      lastUserIdRef.current = null;
    }
  }, [session, status]);

  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <PostHogProvider client={posthog}>
      <SessionProvider>
        <PostHogIdentify />
        {children}
      </SessionProvider>
    </PostHogProvider>
  );
}
