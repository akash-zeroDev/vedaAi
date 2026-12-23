'use client';

import posthog from 'posthog-js';

export function captureEvent(event: string, properties?: Record<string, unknown>) {
  if (typeof window === 'undefined' || !posthog.__loaded) return;
  posthog.capture(event, properties);
}

export function resetAnalytics() {
  if (typeof window === 'undefined' || !posthog.__loaded) return;
  posthog.reset();
}
