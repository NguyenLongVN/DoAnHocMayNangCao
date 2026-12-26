import { openDB, type IDBPDatabase } from 'idb';
import type { StudentStructuredAnswer } from '../types/interaction';

export interface PendingAnswerRecord {
  key: string; // `${attemptId}:${snapshotId}`
  attemptId: string;
  snapshotId: string;
  selectedOptionIds: string[];
  textAnswer: string | null;
  structuredAnswer?: StudentStructuredAnswer | null;
  clientSeq: number;
  updatedAt: string;
}

export interface PendingEventRecord {
  eventUid: string;
  attemptId: string;
  violationType: string;
  occurredAt: string;
  details?: Record<string, unknown>;
}

interface SeqStateRecord {
  attemptId: string;
  lastSeq: number;
}

const DB_NAME = 'aiclassroom_exam_offline_v1';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

// In-memory fallback when IndexedDB is unavailable in minimal headless environments/tests
const memAnswers = new Map<string, PendingAnswerRecord>();
const memEvents = new Map<string, PendingEventRecord>();
const memSeqs = new Map<string, number>();

async function getDb(): Promise<IDBPDatabase | null> {
  if (!hasIndexedDb()) return null;
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('pendingAnswers')) {
          const store = db.createObjectStore('pendingAnswers', { keyPath: 'key' });
          store.createIndex('byAttempt', 'attemptId');
        }
        if (!db.objectStoreNames.contains('pendingEvents')) {
          const store = db.createObjectStore('pendingEvents', { keyPath: 'eventUid' });
          store.createIndex('byAttempt', 'attemptId');
        }
        if (!db.objectStoreNames.contains('seqState')) {
          db.createObjectStore('seqState', { keyPath: 'attemptId' });
        }
      },
    });
  }
  return dbPromise;
}

export class ClientSeqManager {
  private seq = 0;

  constructor(private readonly attemptId: string, initialMaxSeq = 0) {
    this.seq = initialMaxSeq;
  }

  seed(maxObserved: number) {
    if (maxObserved > this.seq) {
      this.seq = maxObserved;
    }
  }

  current(): number {
    return this.seq;
  }

  async next(): Promise<number> {
    this.seq += 1;
    const db = await getDb();
    if (db) {
      const tx = db.transaction('seqState', 'readwrite');
      const existing = (await tx.store.get(this.attemptId)) as SeqStateRecord | undefined;
      if (existing && existing.lastSeq >= this.seq) this.seq = existing.lastSeq + 1;
      await tx.store.put({ attemptId: this.attemptId, lastSeq: this.seq } satisfies SeqStateRecord);
      await tx.done;
    } else {
      const prev = memSeqs.get(this.attemptId) ?? 0;
      if (prev >= this.seq) this.seq = prev + 1;
      memSeqs.set(this.attemptId, this.seq);
    }
    return this.seq;
  }
}

export async function enqueuePendingAnswer(record: Omit<PendingAnswerRecord, 'key'>): Promise<void> {
  const full: PendingAnswerRecord = {
    ...record,
    key: `${record.attemptId}:${record.snapshotId}`,
  };
  const db = await getDb();
  if (db) {
    const tx = db.transaction('pendingAnswers', 'readwrite');
    const existing = await tx.store.get(full.key);
    if (!existing || existing.clientSeq <= full.clientSeq) await tx.store.put(full);
    await tx.done;
    return;
  }
  const existing = memAnswers.get(full.key);
  if (!existing || existing.clientSeq <= full.clientSeq) {
    memAnswers.set(full.key, full);
  }
}

export async function getPendingAnswers(attemptId: string): Promise<PendingAnswerRecord[]> {
  const db = await getDb();
  if (db) {
    return (await db.getAllFromIndex('pendingAnswers', 'byAttempt', attemptId)) as PendingAnswerRecord[];
  }
  return Array.from(memAnswers.values()).filter((a) => a.attemptId === attemptId);
}

export async function removePendingAnswers(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const db = await getDb();
  if (db) {
    const tx = db.transaction('pendingAnswers', 'readwrite');
    await Promise.all(keys.map((k) => tx.store.delete(k)));
    await tx.done;
    return;
  }
  for (const k of keys) memAnswers.delete(k);
}

export async function enqueuePendingEvent(evt: PendingEventRecord): Promise<void> {
  const db = await getDb();
  if (db) {
    await db.put('pendingEvents', evt);
    return;
  }
  memEvents.set(evt.eventUid, evt);
}

export async function getPendingEvents(attemptId: string): Promise<PendingEventRecord[]> {
  const db = await getDb();
  if (db) {
    return (await db.getAllFromIndex('pendingEvents', 'byAttempt', attemptId)) as PendingEventRecord[];
  }
  return Array.from(memEvents.values()).filter((e) => e.attemptId === attemptId);
}

export async function removePendingEvents(eventUids: string[]): Promise<void> {
  if (eventUids.length === 0) return;
  const db = await getDb();
  if (db) {
    const tx = db.transaction('pendingEvents', 'readwrite');
    await Promise.all(eventUids.map((id) => tx.store.delete(id)));
    await tx.done;
    return;
  }
  for (const id of eventUids) memEvents.delete(id);
}

export async function clearAttemptOfflineQueue(attemptId: string, confirmed?: PendingAnswerRecord[]): Promise<void> {
  if (confirmed) {
    await acknowledgeAnswers(confirmed);
    if ((await getPendingAnswers(attemptId)).length) throw new Error('Có câu trả lời mới chưa đồng bộ.');
  } else {
    const answers = await getPendingAnswers(attemptId);
    await removePendingAnswers(answers.map((a) => a.key));
  }
  const events = await getPendingEvents(attemptId);
  await removePendingEvents(events.map((e) => e.eventUid));
}

export function computeBackoffDelayMs(attemptCount: number): number {
  const base = 1000 * Math.pow(2, Math.max(0, attemptCount - 1));
  return Math.min(30_000, base);
}

export async function flushPendingAnswers(
  attemptId: string,
  sender: (batch: PendingAnswerRecord[]) => Promise<void>,
): Promise<number> {
  const pending = await getPendingAnswers(attemptId);
  if (pending.length === 0) return 0;

  await sender(pending);
  return acknowledgeAnswers(pending);
}

// A second tab or a pending keystroke can write between a separate read and delete.
async function acknowledgeAnswers(batch: PendingAnswerRecord[]): Promise<number> {
  const db = await getDb();
  const tx = db?.transaction('pendingAnswers', 'readwrite');
  let removed = 0;
  for (const { key, clientSeq } of batch) {
    const current = tx ? await tx.store.get(key) : memAnswers.get(key);
    if (current?.clientSeq !== clientSeq) continue;
    if (tx) await tx.store.delete(key);
    else memAnswers.delete(key);
    removed++;
  }
  await tx?.done;
  return removed;
}

export function resetInMemoryExamQueueForTests(): void {
  memAnswers.clear();
  memEvents.clear();
  memSeqs.clear();
}
