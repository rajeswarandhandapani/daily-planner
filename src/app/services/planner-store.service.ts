import { Injectable } from '@angular/core';
import { createDb, requestPersist } from '../kit/idb';
import type { DayRecord, PeriodPlan, PlannerSettings, TaskItem } from '../domain/models';
import { taskChunkId, type SyncLedger } from '../domain/sync-merge';

export type StoreMutation =
  | { kind: 'tasks'; upserted: TaskItem[]; deleted: Array<{ id: string; chunkId: string }> }
  | { kind: 'days'; upserted: string[]; deleted: string[] }
  | { kind: 'plans'; upserted: string[]; deleted: string[] }
  | { kind: 'settings' }
  | { kind: 'replaceAll'; tasks: TaskItem[]; days: DayRecord[]; plans: PeriodPlan[] };

@Injectable({ providedIn: 'root' })
export class PlannerStoreService {
  private readonly db = createDb({
    name: 'daily-planner',
    version: 1,
    stores: [
      { name: 'tasks', keyPath: 'id' },
      { name: 'days', keyPath: 'date' },
      { name: 'plans', keyPath: 'id' },
      { name: 'kv' },
    ],
  });

  private onMutation: ((mutation: StoreMutation) => void) | null = null;

  setMutationListener(listener: (mutation: StoreMutation) => void): void {
    this.onMutation = listener;
  }

  getAllTasks(): Promise<TaskItem[]> {
    return this.db.getAll<TaskItem>('tasks');
  }

  async putTask(task: TaskItem): Promise<void> {
    requestPersist();
    await this.db.put('tasks', task);
    this.onMutation?.({ kind: 'tasks', upserted: [task], deleted: [] });
  }

  async putTasks(tasks: TaskItem[]): Promise<void> {
    requestPersist();
    await this.db.putMany('tasks', tasks);
    if (tasks.length) {
      this.onMutation?.({ kind: 'tasks', upserted: tasks, deleted: [] });
    }
  }

  async deleteTask(id: string): Promise<void> {
    const existing = await this.db.get<TaskItem>('tasks', id).catch(() => undefined);
    await this.db.del('tasks', id);
    if (existing) {
      this.onMutation?.({
        kind: 'tasks',
        upserted: [],
        deleted: [{ id, chunkId: taskChunkId(existing) }],
      });
    }
  }

  getAllDays(): Promise<DayRecord[]> {
    return this.db.getAll<DayRecord>('days');
  }

  async putDay(day: DayRecord): Promise<void> {
    requestPersist();
    await this.db.put('days', day);
    this.onMutation?.({ kind: 'days', upserted: [day.date], deleted: [] });
  }

  async deleteDay(date: string): Promise<void> {
    await this.db.del('days', date);
    this.onMutation?.({ kind: 'days', upserted: [], deleted: [date] });
  }

  getAllPlans(): Promise<PeriodPlan[]> {
    return this.db.getAll<PeriodPlan>('plans');
  }

  async putPlan(plan: PeriodPlan): Promise<void> {
    requestPersist();
    await this.db.put('plans', plan);
    this.onMutation?.({ kind: 'plans', upserted: [plan.id], deleted: [] });
  }

  async deletePlan(id: string): Promise<void> {
    await this.db.del('plans', id);
    this.onMutation?.({ kind: 'plans', upserted: [], deleted: [id] });
  }

  getKv<T>(key: string): Promise<T | undefined> {
    return this.db.getKv<T>(key);
  }

  async setKv<T>(key: string, value: T): Promise<void> {
    requestPersist();
    await this.db.setKv(key, value);
    if (key === 'settings') {
      this.onMutation?.({ kind: 'settings' });
    }
  }

  async replaceAll(
    tasks: TaskItem[],
    days: DayRecord[],
    plans: PeriodPlan[],
    settings: unknown,
  ): Promise<void> {
    requestPersist();
    await this.db.eraseAll();
    if (tasks.length) await this.db.putMany('tasks', tasks);
    if (days.length) await this.db.putMany('days', days);
    if (plans.length) await this.db.putMany('plans', plans);
    await this.db.setKv('settings', settings);
    this.onMutation?.({ kind: 'replaceAll', tasks, days, plans });
  }

  async applySyncMerge(
    tasks: TaskItem[],
    days: DayRecord[],
    plans: PeriodPlan[],
    settings: PlannerSettings,
    ledger: SyncLedger,
  ): Promise<void> {
    requestPersist();
    await this.db.run(['tasks', 'days', 'plans', 'kv'], 'readwrite', tx => {
      const taskStore = tx.objectStore('tasks');
      taskStore.clear();
      for (const t of tasks) taskStore.put(t);

      const dayStore = tx.objectStore('days');
      dayStore.clear();
      for (const d of days) dayStore.put(d);

      const planStore = tx.objectStore('plans');
      planStore.clear();
      for (const p of plans) planStore.put(p);

      const kvStore = tx.objectStore('kv');
      kvStore.put(settings, 'settings');
      kvStore.put(ledger, 'syncLedger');
    });
  }

  eraseAll(): Promise<void> {
    return this.db.eraseAll();
  }
}
