/**
 * Background Worker for Blockchain Operations
 *
 * Processes jobs from the Redis-backed job queue and executes blockchain operations.
 * Run this as a separate process (PM2, systemd, or Docker container).
 *
 * Usage:
 *   npm run worker
 *
 * For PM2:
 *   pm2 start scripts/worker.ts --name kova-worker --interpreter ts-node
 */

import { getRedis, releaseLock, acquireLock, checkRedisHealth } from '../src/lib/redis';
import {
  getNextJob,
  processJob,
  type JobType,
  type JobPayload,
} from '../src/lib/job-queue';
import {
  executeDealCreate,
  executeDisputeResolve,
  executeRefundJob as executeRefund,
  releaseFunds,
} from '../src/lib/agent-wallet';

// ── Configuration ──────────────────────────────────────────────────────
const POLL_INTERVAL_MS = 2000; // Poll every 2 seconds when queue is empty
const MAX_CONCURRENT_JOBS = 3; // Max parallel job processing
const HEALTH_CHECK_INTERVAL_MS = 60000; // Check Redis health every 60s

// ── Job Handlers ───────────────────────────────────────────────────────

const jobHandlers: Record<JobType, (payload: JobPayload) => Promise<string>> = {
  'deal.create': (payload) => executeDealCreate(payload as Parameters<typeof executeDealCreate>[0]),
  'deal.resolve': executeDisputeResolve,
  'deal.refund': executeRefund,
  'deal.release': releaseFunds,
};

// ── Worker Loop ────────────────────────────────────────────────────────

async function workerLoop(): Promise<void> {
  console.log('[Worker] Starting worker loop...');

  let jobsProcessed = 0;
  let errors = 0;

  while (true) {
    try {
      // Check Redis health periodically
      const healthy = await checkRedisHealth();
      if (!healthy) {
        console.warn('[Worker] Redis connection lost — pausing processing');
        await sleep(5000);
        continue;
      }

      // Try to get the next job from queue
      const jobId = await getNextJob();

      if (jobId) {
        console.log(`[Worker] Processing job: ${jobId}`);
        try {
          const success = await processJob(jobId, jobHandlers);
          if (success) {
            jobsProcessed++;
            console.log(`[Worker] Job ${jobId} completed successfully`);
          } else {
            console.log(`[Worker] Job ${jobId} failed or locked`);
            errors++;
          }
        } catch (error) {
          console.error(`[Worker] Job ${jobId} threw error:`, error);
          errors++;
        }
      } else {
        // Queue empty — sleep briefly before polling again
        await sleep(POLL_INTERVAL_MS);
      }
    } catch (error) {
      console.error('[Worker] Unexpected error in loop:', error);
      await sleep(5000); // Wait before retrying
    }
  }
}

// ── Health Check Endpoint (Optional HTTP Server) ───────────────────────

async function startHealthServer(port: number = 3001): Promise<void> {
  const http = await import('http');
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'healthy',
      worker: 'kova-blockchain-worker',
      timestamp: new Date().toISOString(),
    }));
  });

  server.listen(port, () => {
    console.log(`[Worker] Health check server listening on port ${port}`);
  });
}

// ── Graceful Shutdown ──────────────────────────────────────────────────

process.on('SIGTERM', async () => {
  console.log('[Worker] SIGTERM received — shutting down gracefully');
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('[Worker] SIGINT received — shutting down gracefully');
  process.exit(0);
});

// ── Entry Point ────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('[Worker] Initializing worker...');

  // Verify Redis is available
  const redis = getRedis();
  if (!redis) {
    console.error('[Worker] FATAL: Redis is not available. Cannot start worker.');
    console.error('[Worker] Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN');
    process.exit(1);
  }

  // Start health check server (optional)
  startHealthServer(3001).catch(console.error);

  // Start worker loop
  await workerLoop();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

main().catch((error) => {
  console.error('[Worker] Failed to start:', error);
  process.exit(1);
});
