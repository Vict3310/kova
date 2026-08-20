// This file configures the Sentry SDK for monitoring and error tracking.
// For more information, see https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from '@sentry/nextjs';

// Determine the environment based on the VERCEL_ENV variable or NODE_ENV
const environment = process.env.VERCEL_ENV || process.env.NODE_ENV || 'development';

Sentry.init({
  dsn: process.env.SENTRY_DSN,

  // Adjust this value in production, or use tracesSampler for greater control
  tracesSampleRate: environment === 'production' ? 0.5 : 1.0,

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: environment !== 'production',

  // Define how likely Replay events are sampled based on environment
  replaysSessionSampleRate: environment === 'production' ? 0.1 : 0.5,

  // Define how likely Replay events are sampled when an error occurs
  replaysOnErrorSampleRate: 1.0,

  // Filter out sensitive data
  beforeSend(event) {
    // Filter out errors that might contain sensitive information
    if (event.request?.url?.includes('/api/paystack-webhook')) {
      // Redact sensitive payment data
      if (event.request?.data) {
        delete event.request.data;
      }
      const postData = (event.request as Record<string, unknown> | undefined)?.postData;
      if (postData) {
        delete (event.request as Record<string, unknown>).postData;
      }
    }

    // Add environment information to all events
    event.tags = {
      ...event.tags,
      environment: environment,
      version: process.env.VERCEL_GIT_COMMIT_SHA || 'unknown',
    };

    return event;
  },

  // Specify which environments to enable Sentry for
  enabled: Boolean(process.env.SENTRY_DSN) && environment !== 'development',
});

/** Initialize Sentry for client-side error tracking. Call on hydration. */
export function init(): void {
  const client = Sentry.getClient();
  if (client) return; // Already initialized
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    tracesSampleRate: environment === 'production' ? 0.5 : 1.0,
    debug: environment !== 'production',
    replaysSessionSampleRate: environment === 'production' ? 0.1 : 0.5,
    replaysOnErrorSampleRate: 1.0,
    enabled: Boolean(process.env.SENTRY_DSN) && environment !== 'development',
  });
}
