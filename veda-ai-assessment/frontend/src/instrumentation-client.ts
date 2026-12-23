import posthog from 'posthog-js';

const token =
  process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN ||
  process.env.NEXT_PUBLIC_POSTHOG_KEY;

const configuredHost = process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com';
const uiHost = configuredHost.includes('eu.')
  ? 'https://eu.posthog.com'
  : 'https://us.posthog.com';

if (token) {
  posthog.init(token, {
    api_host: '/ingest',
    ui_host: uiHost,
    defaults: '2026-08-30',
    capture_exceptions: true,
    disable_session_recording: false,
    session_recording: {
      maskAllInputs: true,
    },
    debug: process.env.NODE_ENV === 'development',
  });
}
