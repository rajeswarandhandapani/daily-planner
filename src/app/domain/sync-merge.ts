// Pure domain chunking and multi-device merge logic for Daily Planner cloud sync.

import { mergeRecordMap, type ExportedChunk, type PulledChunk } from '../kit/cloud-sync';
import { cleanSettings, deduplicatePulledSlices } from './logic';
import type { DayRecord, PeriodPlan, PlannerSettings, TaskItem } from './models';

export const PLANS_CHUNK_ID = 'plans';
export const SETTINGS_CHUNK_ID = 'settings';

const YYYY_MM_RE = /^\d{4}-\d{2}/;

export interface DeletedTaskTombstone {
  chunkId: string;
  deletedAt: number;
}

export interface SyncLedger {
  tasks: Record<string, number>;
  deletedTasks: Record<string, DeletedTaskTombstone>;
  days: Record<string, number>;
  deletedDays: Record<string, number>;
  plans: Record<string, number>;
  deletedPlans: Record<string, number>;
  settingsUpdatedAt: number;
}

export interface PlannerUiPrefs {
  theme?: string;
}

export interface PlannerSnapshot {
  tasks: TaskItem[];
  days: DayRecord[];
  plans: PeriodPlan[];
  settings: PlannerSettings;
  ledger: SyncLedger;
  uiPrefs?: PlannerUiPrefs;
}

interface SyncRecord<T> {
  item?: T;
  _updatedAt: number;
  _deleted?: boolean;
}

interface RecordsChunkPayload<T> {
  v: 1;
  kind: 'tasks' | 'days' | 'plans';
  records: Record<string, SyncRecord<T>>;
}

interface SettingsChunkPayload {
  v: 1;
  kind: 'settings';
  value: PlannerSettings;
  uiPrefs?: PlannerUiPrefs;
  _updatedAt: number;
}

export function emptySyncLedger(): SyncLedger {
  return {
    tasks: {},
    deletedTasks: {},
    days: {},
    deletedDays: {},
    plans: {},
    deletedPlans: {},
    settingsUpdatedAt: 0,
  };
}

export function cleanSyncLedger(raw: unknown): SyncLedger {
  const base = emptySyncLedger();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<SyncLedger>;

  if (r.tasks && typeof r.tasks === 'object') {
    for (const [k, v] of Object.entries(r.tasks)) {
      if (typeof v === 'number' && Number.isFinite(v)) base.tasks[k] = v;
    }
  }
  if (r.deletedTasks && typeof r.deletedTasks === 'object') {
    for (const [k, v] of Object.entries(r.deletedTasks)) {
      if (
        v &&
        typeof v === 'object' &&
        typeof v.chunkId === 'string' &&
        typeof v.deletedAt === 'number' &&
        Number.isFinite(v.deletedAt)
      ) {
        base.deletedTasks[k] = { chunkId: v.chunkId, deletedAt: v.deletedAt };
      }
    }
  }
  if (r.days && typeof r.days === 'object') {
    for (const [k, v] of Object.entries(r.days)) {
      if (typeof v === 'number' && Number.isFinite(v)) base.days[k] = v;
    }
  }
  if (r.deletedDays && typeof r.deletedDays === 'object') {
    for (const [k, v] of Object.entries(r.deletedDays)) {
      if (typeof v === 'number' && Number.isFinite(v)) base.deletedDays[k] = v;
    }
  }
  if (r.plans && typeof r.plans === 'object') {
    for (const [k, v] of Object.entries(r.plans)) {
      if (typeof v === 'number' && Number.isFinite(v)) base.plans[k] = v;
    }
  }
  if (r.deletedPlans && typeof r.deletedPlans === 'object') {
    for (const [k, v] of Object.entries(r.deletedPlans)) {
      if (typeof v === 'number' && Number.isFinite(v)) base.deletedPlans[k] = v;
    }
  }
  if (typeof r.settingsUpdatedAt === 'number' && Number.isFinite(r.settingsUpdatedAt)) {
    base.settingsUpdatedAt = r.settingsUpdatedAt;
  }
  return base;
}

export function taskChunkId(task: Pick<TaskItem, 'createdAt'>): string {
  const m = task.createdAt?.match(YYYY_MM_RE);
  return m ? `tasks-${m[0]}` : 'tasks-other';
}

export function dayChunkId(date: string): string {
  const m = date?.match(YYYY_MM_RE);
  return m ? `days-${m[0]}` : 'days-other';
}

export function baselineTaskTimestamp(task: TaskItem): number {
  return Date.parse(task.completedAt || task.createdAt) || 1;
}

export function buildPlannerChunks(
  snapshot: PlannerSnapshot,
  onlyChunkIds?: string[],
): ExportedChunk[] {
  const filterSet = onlyChunkIds ? new Set(onlyChunkIds) : null;
  const ledger = snapshot.ledger;

  const taskChunks = new Map<string, Record<string, SyncRecord<TaskItem>>>();
  const ensureTaskChunk = (cid: string): Record<string, SyncRecord<TaskItem>> => {
    let map = taskChunks.get(cid);
    if (!map) {
      map = {};
      taskChunks.set(cid, map);
    }
    return map;
  };

  for (const task of snapshot.tasks) {
    const cid = taskChunkId(task);
    ensureTaskChunk(cid)[task.id] = {
      item: task,
      _updatedAt: ledger.tasks[task.id] ?? baselineTaskTimestamp(task),
    };
  }
  for (const [id, tomb] of Object.entries(ledger.deletedTasks)) {
    const map = ensureTaskChunk(tomb.chunkId);
    if (!map[id]) {
      map[id] = { _deleted: true, _updatedAt: tomb.deletedAt };
    }
  }

  const dayChunks = new Map<string, Record<string, SyncRecord<DayRecord>>>();
  const ensureDayChunk = (cid: string): Record<string, SyncRecord<DayRecord>> => {
    let map = dayChunks.get(cid);
    if (!map) {
      map = {};
      dayChunks.set(cid, map);
    }
    return map;
  };

  for (const day of snapshot.days) {
    const cid = dayChunkId(day.date);
    ensureDayChunk(cid)[day.date] = {
      item: day,
      _updatedAt: ledger.days[day.date] ?? 1,
    };
  }
  for (const [date, deletedAt] of Object.entries(ledger.deletedDays)) {
    const map = ensureDayChunk(dayChunkId(date));
    if (!map[date]) {
      map[date] = { _deleted: true, _updatedAt: deletedAt };
    }
  }

  const planRecords: Record<string, SyncRecord<PeriodPlan>> = {};
  for (const plan of snapshot.plans) {
    planRecords[plan.id] = {
      item: plan,
      _updatedAt: ledger.plans[plan.id] ?? 1,
    };
  }
  for (const [id, deletedAt] of Object.entries(ledger.deletedPlans)) {
    if (!planRecords[id]) {
      planRecords[id] = { _deleted: true, _updatedAt: deletedAt };
    }
  }

  const out: ExportedChunk[] = [];

  if (filterSet) {
    for (const cid of filterSet) {
      if (cid.startsWith('tasks-')) {
        out.push({
          chunkId: cid,
          data: {
            v: 1,
            kind: 'tasks',
            records: taskChunks.get(cid) ?? {},
          } satisfies RecordsChunkPayload<TaskItem>,
        });
      } else if (cid.startsWith('days-')) {
        out.push({
          chunkId: cid,
          data: {
            v: 1,
            kind: 'days',
            records: dayChunks.get(cid) ?? {},
          } satisfies RecordsChunkPayload<DayRecord>,
        });
      } else if (cid === PLANS_CHUNK_ID) {
        out.push({
          chunkId: PLANS_CHUNK_ID,
          data: {
            v: 1,
            kind: 'plans',
            records: planRecords,
          } satisfies RecordsChunkPayload<PeriodPlan>,
        });
      } else if (cid === SETTINGS_CHUNK_ID) {
        out.push({
          chunkId: SETTINGS_CHUNK_ID,
          data: {
            v: 1,
            kind: 'settings',
            value: snapshot.settings,
            ...(snapshot.uiPrefs ? { uiPrefs: snapshot.uiPrefs } : {}),
            _updatedAt: ledger.settingsUpdatedAt || 1,
          } satisfies SettingsChunkPayload,
        });
      }
    }
    return out;
  }

  for (const [cid, records] of taskChunks.entries()) {
    out.push({
      chunkId: cid,
      data: { v: 1, kind: 'tasks', records } satisfies RecordsChunkPayload<TaskItem>,
    });
  }
  for (const [cid, records] of dayChunks.entries()) {
    out.push({
      chunkId: cid,
      data: { v: 1, kind: 'days', records } satisfies RecordsChunkPayload<DayRecord>,
    });
  }
  if (Object.keys(planRecords).length > 0) {
    out.push({
      chunkId: PLANS_CHUNK_ID,
      data: { v: 1, kind: 'plans', records: planRecords } satisfies RecordsChunkPayload<PeriodPlan>,
    });
  }
  out.push({
    chunkId: SETTINGS_CHUNK_ID,
    data: {
      v: 1,
      kind: 'settings',
      value: snapshot.settings,
      ...(snapshot.uiPrefs ? { uiPrefs: snapshot.uiPrefs } : {}),
      _updatedAt: ledger.settingsUpdatedAt || 1,
    } satisfies SettingsChunkPayload,
  });

  return out;
}

export function mergePlannerChunks(
  local: PlannerSnapshot,
  remoteChunks: PulledChunk[],
): {
  tasks: TaskItem[];
  days: DayRecord[];
  plans: PeriodPlan[];
  settings: PlannerSettings;
  uiPrefs?: PlannerUiPrefs;
  ledger: SyncLedger;
  changed: boolean;
  localWinsChunks: string[];
} {
  const ledger = cleanSyncLedger(local.ledger);
  const taskMap = new Map<string, TaskItem>(local.tasks.map(t => [t.id, t]));
  const dayMap = new Map<string, DayRecord>(local.days.map(d => [d.date, d]));
  const planMap = new Map<string, PeriodPlan>(local.plans.map(p => [p.id, p]));
  let settings = local.settings;
  let uiPrefs: PlannerUiPrefs | undefined;
  let changed = false;
  const localWinsChunks = new Set<string>();

  for (const chunk of remoteChunks) {
    if (chunk.deleted || !chunk.data || typeof chunk.data !== 'object') continue;
    const payload = chunk.data as Partial<RecordsChunkPayload<unknown> | SettingsChunkPayload>;

    if (payload.kind === 'tasks' && payload.records && typeof payload.records === 'object') {
      const localRecs: Record<string, SyncRecord<TaskItem>> = {};
      for (const t of taskMap.values()) {
        if (taskChunkId(t) === chunk.chunkId) {
          localRecs[t.id] = {
            item: t,
            _updatedAt: ledger.tasks[t.id] ?? baselineTaskTimestamp(t),
          };
        }
      }
      for (const [id, tomb] of Object.entries(ledger.deletedTasks)) {
        if (tomb.chunkId === chunk.chunkId && !localRecs[id]) {
          localRecs[id] = { _deleted: true, _updatedAt: tomb.deletedAt };
        }
      }

      const res = mergeRecordMap(
        localRecs,
        payload.records as Record<string, SyncRecord<TaskItem>>,
      );
      if (res.changed) changed = true;
      if (res.localWins.length > 0) localWinsChunks.add(chunk.chunkId);

      for (const [id, rec] of Object.entries(res.merged)) {
        if (rec._deleted) {
          taskMap.delete(id);
          delete ledger.tasks[id];
          ledger.deletedTasks[id] = {
            chunkId: chunk.chunkId,
            deletedAt: rec._updatedAt || Date.now(),
          };
        } else if (rec.item) {
          taskMap.set(id, rec.item);
          ledger.tasks[id] = rec._updatedAt || baselineTaskTimestamp(rec.item);
          delete ledger.deletedTasks[id];
        }
      }
    } else if (payload.kind === 'days' && payload.records && typeof payload.records === 'object') {
      const localRecs: Record<string, SyncRecord<DayRecord>> = {};
      for (const d of dayMap.values()) {
        if (dayChunkId(d.date) === chunk.chunkId) {
          localRecs[d.date] = {
            item: d,
            _updatedAt: ledger.days[d.date] ?? 1,
          };
        }
      }
      for (const [date, deletedAt] of Object.entries(ledger.deletedDays)) {
        if (dayChunkId(date) === chunk.chunkId && !localRecs[date]) {
          localRecs[date] = { _deleted: true, _updatedAt: deletedAt };
        }
      }

      const remoteRecs = payload.records as Record<string, SyncRecord<DayRecord>>;
      const res = mergeRecordMap(localRecs, remoteRecs);
      if (res.changed) changed = true;
      if (res.localWins.length > 0) localWinsChunks.add(chunk.chunkId);

      for (const [date, rec] of Object.entries(res.merged)) {
        if (rec._deleted) {
          dayMap.delete(date);
          delete ledger.days[date];
          ledger.deletedDays[date] = rec._updatedAt || Date.now();
        } else if (rec.item) {
          let mergedDay = rec.item;
          let updatedAt = rec._updatedAt || 1;
          const localDay = localRecs[date]?.item;
          const remoteDay = remoteRecs[date]?.item;
          if (localDay && remoteDay) {
            const sessMap = new Map<string, DayRecord['sessions'][number]>();
            for (const s of localDay.sessions ?? []) {
              sessMap.set(s.id, s);
            }
            for (const s of remoteDay.sessions ?? []) {
              if (!sessMap.has(s.id)) {
                sessMap.set(s.id, s);
              }
            }
            const winnerIds = new Set((mergedDay.sessions ?? []).map(s => s.id));
            const unionHasExtra = Array.from(sessMap.keys()).some(id => !winnerIds.has(id));
            if (unionHasExtra) {
              const unionSessions = Array.from(sessMap.values())
                .sort((a, b) => a.endedAt.localeCompare(b.endedAt))
                .slice(0, 200);
              mergedDay = { ...mergedDay, sessions: unionSessions };
              updatedAt = Math.max(updatedAt, Date.now());
              changed = true;
              localWinsChunks.add(chunk.chunkId);
            }
          }
          dayMap.set(date, mergedDay);
          ledger.days[date] = updatedAt;
          delete ledger.deletedDays[date];
        }
      }
    } else if (payload.kind === 'plans' && payload.records && typeof payload.records === 'object') {
      const localRecs: Record<string, SyncRecord<PeriodPlan>> = {};
      for (const p of planMap.values()) {
        localRecs[p.id] = {
          item: p,
          _updatedAt: ledger.plans[p.id] ?? 1,
        };
      }
      for (const [id, deletedAt] of Object.entries(ledger.deletedPlans)) {
        if (!localRecs[id]) {
          localRecs[id] = { _deleted: true, _updatedAt: deletedAt };
        }
      }

      const res = mergeRecordMap(
        localRecs,
        payload.records as Record<string, SyncRecord<PeriodPlan>>,
      );
      if (res.changed) changed = true;
      if (res.localWins.length > 0) localWinsChunks.add(chunk.chunkId);

      for (const [id, rec] of Object.entries(res.merged)) {
        if (rec._deleted) {
          planMap.delete(id);
          delete ledger.plans[id];
          ledger.deletedPlans[id] = rec._updatedAt || Date.now();
        } else if (rec.item) {
          planMap.set(id, rec.item);
          ledger.plans[id] = rec._updatedAt || 1;
          delete ledger.deletedPlans[id];
        }
      }
    } else if (payload.kind === 'settings') {
      const remotePayload = payload as Partial<SettingsChunkPayload>;
      const remoteTs = typeof remotePayload._updatedAt === 'number' ? remotePayload._updatedAt : 0;
      const localTs = ledger.settingsUpdatedAt || 0;
      if (remoteTs > localTs && remotePayload.value) {
        settings = cleanSettings(remotePayload.value);
        if (remotePayload.uiPrefs && typeof remotePayload.uiPrefs === 'object') {
          const p = remotePayload.uiPrefs as Record<string, unknown>;
          if (typeof p['theme'] === 'string') {
            uiPrefs = { theme: p['theme'] };
          }
        }
        ledger.settingsUpdatedAt = remoteTs;
        changed = true;
      } else if (localTs > remoteTs) {
        localWinsChunks.add(SETTINGS_CHUNK_ID);
      }
    }
  }

  const dedup = deduplicatePulledSlices(
    Array.from(taskMap.values()),
    Object.fromEntries(dayMap),
  );
  if (dedup.changed) {
    changed = true;
    const now = Date.now();
    for (const rem of dedup.removed) {
      taskMap.delete(rem.id);
      const cid = taskChunkId(rem);
      delete ledger.tasks[rem.id];
      ledger.deletedTasks[rem.id] = { chunkId: cid, deletedAt: now };
      localWinsChunks.add(cid);
    }
    for (const upd of dedup.updatedTasks) {
      taskMap.set(upd.id, upd);
      const cid = taskChunkId(upd);
      ledger.tasks[upd.id] = Math.max(ledger.tasks[upd.id] ?? 0, now);
      localWinsChunks.add(cid);
    }
    for (const day of dedup.changedDays) {
      dayMap.set(day.date, day);
      const cid = dayChunkId(day.date);
      ledger.days[day.date] = Math.max(ledger.days[day.date] ?? 0, now);
      localWinsChunks.add(cid);
    }
  }

  return {
    tasks: Array.from(taskMap.values()),
    days: Array.from(dayMap.values()),
    plans: Array.from(planMap.values()),
    settings,
    ...(uiPrefs ? { uiPrefs } : {}),
    ledger,
    changed,
    localWinsChunks: Array.from(localWinsChunks),
  };
}
