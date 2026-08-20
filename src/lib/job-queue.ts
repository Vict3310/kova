/**
 * Background Job Queue (Redis-backed)
 *
 * Handles blockchain operations off the HTTP request path.
 * Jobs are enqueued via API route, processed by a worker script.
 *
 * Supported job types:
 *   - deal.create: Execute on-chain deal creation
 *   - deal.resolve: Execute on-chain dispute resolution
 *   - deal.refund: Execute on-chain refund
 *   - deal.release: Execute on-chain fund release
 *
 * Architecture:
 *   1. API route enqueues job to Redis list (jobs:queue)
 *   2. API route returns immediately with job_id
 *   3. Worker polls Redis list, processes jobs
 *   4. Job status stored in DB, updated by worker
 *   5. Frontend polls /api/jobs/:job_id for status
 *
 * Worker:
 *   npm run worker  (or run as background process via PM2/systemd)
 */

import { getRedis, acquireLock, releaseLock } from './redis';

// ── Job Types ──────────────────────────────────────────────────────────
export type JobType = 'deal.create' | 'deal.resolve' | 'deal.refund' | 'deal.release';

export interface JobPayload {
  dealId: number;
  contractAddress: string;
  chain: 'celo';
  [key: string]: unknown;
}

export interface QueueJob {
  id: string;
  type: JobType;
  payload: JobPayload;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  error?: string;
  retries: number;
  maxRetries: number;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
}

// ── Redis Keys ─────────────────────────────────────────────────────────
const QUEUE_KEY = 'jobs:queue';
const JOB_STATUS_KEY = (jobId: string) => `job:${jobId}`;

// ── Configuration ──────────────────────────────────────────────────────
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 5000; // 5 seconds between retries
const POLL_INTERVAL_MS = 2000; // Worker polls every 2 seconds
const JOB_TTL_SECONDS = 3600; // Jobs expire after 1 hour

// ── Job Queue Operations ──────────────────────────────────────────────

/**
 * Enqueue a job for background processing.
 * Returns job_id immediately.
 */
export async function enqueueJob(
  type: JobType,
  payload: JobPayload
): Promise<string> {
  const redis = getRedis();
  if (!redis) {
    throw new Error('Redis not available — job queue disabled');
  }

  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const job: QueueJob = {
    id: jobId,
    type,
    payload,
    status: 'pending',
    retries: 0,
    maxRetries: MAX_RETRIES,
    createdAt: Date.now(),
  };

  // Store job data
  await redis.set(JOB_STATUS_KEY(jobId), job, { ex: JOB_TTL_SECONDS });

  // Push to queue
  await redis.rpush(QUEUE_KEY, jobId);

  return jobId;
}

/**
 * Get job status from Redis.
 */
export async function getJobStatus(jobId: string): Promise<QueueJob | null> {
  const redis = getRedis();
  if (!redis) return null;

  try {
    const job = await redis.get<QueueJob>(JOB_STATUS_KEY(jobId));
    return job ?? null;
  } catch (error) {
    console.error(`[JobQueue] GET ${JOB_STATUS_KEY(jobId)} failed:`, error);
    return null;
  }
}

/**
 * Update job status (used by worker).
 */
async function updateJobStatus(jobId: string, updates: Partial<QueueJob>): Promise<void> {
  const redis = getRedis();
  if (!redis) return;

  try {
    const current = await redis.get<QueueJob>(JOB_STATUS_KEY(jobId));
    if (!current) return;

    const updated = { ...current, ...updates };
    await redis.set(JOB_STATUS_KEY(jobId), updated, { ex: JOB_TTL_SECONDS });
  } catch (error) {
    console.error(`[JobQueue] Update failed for ${jobId}:`, error);
  }
}

// ── Worker Functions ───────────────────────────────────────────────────

/**
 * Worker: Process jobs from the queue.
 * Call this in a loop (or use a proper job processor like BullMQ).
 *
 * Usage:
 *   import { processQueue } from '@/lib/job-queue';
 *   import { executeDealCreate, executeDisputeResolve, ... } from '@/lib/agent-wallet';
 *
 *   async function workerLoop() {
 *     while (true) {
 *       const jobId = await getNextJob();
 *       if (jobId) {
 *         await processJob(jobId, {
 *           'deal.create': executeDealCreate,
 *           'deal.resolve': executeDisputeResolve,
 *           'deal.refund': executeRefund,
 *           'deal.release': releaseFunds,
 *         });
 *       }
 *       await sleep(POLL_INTERVAL_MS);
 *     }
 *   }
 */
export async function getNextJob(): Promise<string | null> {
  const redis = getRedis();
  if (!redis) return null;

  try {
    // Blocking pop — waits for job to be available
    const jobId = await redis.lpop<string>(QUEUE_KEY);
    return jobId ?? null;
  } catch (error) {
    console.error('[JobQueue] lpop failed:', error);
    return null;
  }
}

/**
 * Process a specific job (called by worker).
 * @param jobId - The job ID to process
 * @param handlers - Map of job types to handler functions
 */
export async function processJob(
  jobId: string,
  handlers: Record<JobType, (payload: JobPayload) => Promise<string>> // Returns txHash
): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;

  // Acquire distributed lock (prevent duplicate processing)
  const lock = await acquireLock(`job:${jobId}`, 30000); // 30s timeout
  if (!lock || !lock.locked) {
    // Another worker is processing this job
    return false;
  }

  try {
    const job = await redis.get<QueueJob>(JOB_STATUS_KEY(jobId));
    if (!job) return false;

    // Skip completed/failed jobs
    if (job.status === 'completed' || job.status === 'failed') {
      return false;
    }

    // Skip retried jobs that have exceeded max retries
    if (job.retries >= job.maxRetries) {
      await updateJobStatus(jobId, { status: 'failed', error: 'Max retries exceeded' });
      return false;
    }

    // Mark as processing
    await updateJobStatus(jobId, {
      status: 'processing',
      startedAt: Date.now(),
    });

    // Execute the job handler
    const handler = handlers[job.type];
    if (!handler) {
      throw new Error(`No handler for job type: ${job.type}`);
    }

    const txHash = await handler(job.payload);

    // Mark as completed
    await updateJobStatus(jobId, {
      status: 'completed',
      completedAt: Date.now(),
    });

    // Sync txHash to database
    await syncJobToDatabase(jobId, job.type, txHash);

    return true;
  } catch (error) {
    // Mark for retry or failure
    const currentJob = await getJobStatus(jobId);
    if (!currentJob) return false;
    const retries = currentJob.retries + 1;
    const error_msg = error instanceof Error ? error.message : 'Unknown error';

    if (retries < MAX_RETRIES) {
      // Retry after delay
      setTimeout(async () => {
        const job = await getJobStatus(jobId);
        if (job && job.status === 'processing') {
          await updateJobStatus(jobId, {
            status: 'pending',
            retries,
            error: undefined,
          });
          // Re-enqueue
          const redis = getRedis();
          if (redis) await redis.rpush(QUEUE_KEY, jobId);
        }
      }, RETRY_DELAY_MS * retries); // Exponential backoff
    } else {
      await updateJobStatus(jobId, {
        status: 'failed',
        error: error_msg,
        retries,
      });
    }

    return false;
  } finally {
    await releaseLock(lock);
  }
}

/**
 * Sync job result to database.
 * Updates the deal's on-chain transaction hash.
 */
async function syncJobToDatabase(
  jobId: string,
  jobType: JobType,
  txHash: string
): Promise<void> {
  const { supabaseAdmin } = await import('./supabase');
  if (!supabaseAdmin) return;

  // Get job details to find dealId
  const job = await getJobStatus(jobId);
  if (!job?.payload.dealId) return;

  try {
    await supabaseAdmin
      .from('transaction_logs')
      .insert({
        deal_id: job.payload.dealId,
        event_type: 'on_chain_confirmed',
        description: `Job ${jobId} completed: ${txHash}`,
        metadata: {
          type: jobType,
          txHash,
          jobId,
        },
      });
  } catch (error) {
    console.error('[JobQueue] DB sync failed:', error);
    // Non-critical — job still marked as completed in Redis
  }
}

/**
 * Poll job status until complete (for API route to await).
 * Useful when you want to return job_id but also wait briefly for completion.
 */
export async function pollJobCompletion(
  jobId: string,
  timeoutMs: number = 60000
): Promise<QueueJob | null> {
  const startTime = Date.now();

  while (Date.now() - startTime < timeoutMs) {
    const job = await getJobStatus(jobId);
    if (!job) return null;

    if (job.status === 'completed' || job.status === 'failed') {
      return job;
    }

    await sleep(POLL_INTERVAL_MS);
  }

  return null; // Timeout
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
