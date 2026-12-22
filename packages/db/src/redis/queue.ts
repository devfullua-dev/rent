import { Queue, Worker } from 'bullmq'
import { Redis } from 'ioredis'
import { QUEUE_PREFIX } from './redis.ts'

const QUEUE_NAME = 'jobs'
const SEND_TIMEOUT_MS = 2000

export interface JobQueue {
  /** Resolves once Redis can be talked to; rejects within seconds when it cannot. */
  ready: () => Promise<void>
  /** Rejects within seconds when Redis is away. Job ids must not contain `:`. */
  add: (name: string, data: object, jobId: string) => Promise<void>
  /** Whether the job is still waiting or running somewhere. */
  holds: (jobId: string) => Promise<boolean>
  /** Creates or keeps the repeating job of this name. */
  schedule: (name: string, data: object, everyMs: number) => Promise<void>
  close: () => Promise<void>
}

async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('the queue does not answer'))
    }, SEND_TIMEOUT_MS)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

const jobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 500 },
  // The state of a job lives in PostgreSQL; Redis keeps nothing that has to be read later.
  removeOnComplete: true,
  removeOnFail: true,
}

export function createJobQueue(url: string, onError: (error: unknown) => void): JobQueue {
  const connection = new Redis(url, { maxRetriesPerRequest: 1, connectTimeout: 1000 })
  connection.on('error', onError)
  const queue = new Queue(QUEUE_NAME, { connection, prefix: QUEUE_PREFIX })
  queue.on('error', onError)
  // Fail at once while disconnected, rather than pile commands up.
  const ready = async (): Promise<void> => {
    if (connection.status !== 'ready') await inTime(queue.waitUntilReady())
    // BullMQ resolves again from its first connection even after it was lost.
    if (connection.status !== 'ready') throw new Error('the queue is not connected')
  }
  return {
    ready,
    add: async (name, data, jobId) => {
      await ready()
      await inTime(queue.add(name, data, { ...jobOptions, jobId }))
    },
    holds: async (jobId) => {
      await ready()
      const state = await inTime(queue.getJobState(jobId))
      return state !== 'unknown' && state !== 'completed' && state !== 'failed'
    },
    schedule: async (name, data, everyMs) => {
      await ready()
      await inTime(
        queue.upsertJobScheduler(name, { every: everyMs }, { name, data, opts: jobOptions }),
      )
    },
    close: async () => {
      if (connection.status === 'ready') await inTime(queue.close()).catch(onError)
      connection.disconnect()
    },
  }
}

export interface JobRun {
  name: string
  data: unknown
  id: string
}

export interface JobWorker {
  close: () => Promise<void>
}

export function createJobWorker(
  url: string,
  handle: (job: JobRun) => Promise<void>,
  onError: (error: unknown) => void,
  concurrency = 4,
): JobWorker {
  const connection = new Redis(url, { maxRetriesPerRequest: null })
  connection.on('error', onError)
  const worker = new Worker(
    QUEUE_NAME,
    async (job) => handle({ name: job.name, data: job.data, id: job.id ?? '' }),
    { connection, prefix: QUEUE_PREFIX, concurrency },
  )
  worker.on('error', onError)
  return {
    close: async () => {
      // With Redis away there is nothing to wait for; the running jobs are sent again later.
      await worker.close(connection.status !== 'ready')
      connection.disconnect()
    },
  }
}
