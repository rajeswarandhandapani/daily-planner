import { Injectable, inject } from '@angular/core';
import type { ExportedChunk, PulledChunk } from '../kit/cloud-sync';
import { CloudSyncService } from '../kit/cloud-sync.service';
import { ThemeService } from '../kit/theme.service';
import { cleanSettings } from '../domain/logic';
import type { PlannerSettings } from '../domain/models';
import {
  PLANS_CHUNK_ID,
  SETTINGS_CHUNK_ID,
  buildPlannerChunks,
  cleanSyncLedger,
  dayChunkId,
  mergePlannerChunks,
  taskChunkId,
  type PlannerSnapshot,
  type SyncLedger,
} from '../domain/sync-merge';
import { PlannerStateService } from './planner-state.service';
import { PlannerStoreService, type StoreMutation } from './planner-store.service';

@Injectable({ providedIn: 'root' })
export class PlannerSyncService {
  private readonly cloudSync = inject(CloudSyncService);
  private readonly store = inject(PlannerStoreService);
  private readonly state = inject(PlannerStateService);
  private readonly themeSvc = inject(ThemeService);

  private ledgerQueue: Promise<void> = Promise.resolve();
  private started = false;

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    this.store.setMutationListener(mutation => {
      this.queueMutation(mutation);
    });
    this.themeSvc.setChangeListener(() => {
      this.queueMutation({ kind: 'settings' });
    });

    await this.cloudSync.configure({
      appId: 'daily-planner',
      exportChunks: chunkIds => this.exportChunks(chunkIds),
      mergeChunks: chunks => this.mergeChunks(chunks),
      clearLocalData: async () => {
        this.themeSvc.setTheme('system', { silent: true });
        await this.state.clearLocalOnSignOut();
      },
      onSyncSettled: async () => {
        await this.state.runAutoCarryForward();
      },
    });
  }

  private collectDirtyChunks(mutation: StoreMutation): string[] {
    const dirty = new Set<string>();
    if (mutation.kind === 'tasks') {
      for (const t of mutation.upserted) dirty.add(taskChunkId(t));
      for (const d of mutation.deleted) dirty.add(d.chunkId);
    } else if (mutation.kind === 'days') {
      for (const date of mutation.upserted) dirty.add(dayChunkId(date));
      for (const date of mutation.deleted) dirty.add(dayChunkId(date));
    } else if (mutation.kind === 'plans') {
      if (mutation.upserted.length || mutation.deleted.length) dirty.add(PLANS_CHUNK_ID);
    } else if (mutation.kind === 'settings') {
      dirty.add(SETTINGS_CHUNK_ID);
    } else if (mutation.kind === 'replaceAll') {
      for (const t of mutation.tasks) dirty.add(taskChunkId(t));
      for (const d of mutation.days) dirty.add(dayChunkId(d.date));
      if (mutation.plans.length) dirty.add(PLANS_CHUNK_ID);
      dirty.add(SETTINGS_CHUNK_ID);
    }
    return Array.from(dirty);
  }

  private queueMutation(mutation: StoreMutation): void {
    const now = Date.now();
    const dirtyChunks = this.collectDirtyChunks(mutation);

    this.ledgerQueue = this.ledgerQueue
      .then(async () => {
        const rawLedger = await this.store.getKv<unknown>('syncLedger');
        const ledger = cleanSyncLedger(rawLedger);

        if (mutation.kind === 'tasks') {
          for (const t of mutation.upserted) {
            ledger.tasks[t.id] = now;
            delete ledger.deletedTasks[t.id];
          }
          for (const d of mutation.deleted) {
            delete ledger.tasks[d.id];
            ledger.deletedTasks[d.id] = { chunkId: d.chunkId, deletedAt: now };
          }
        } else if (mutation.kind === 'days') {
          for (const date of mutation.upserted) {
            ledger.days[date] = now;
            delete ledger.deletedDays[date];
          }
          for (const date of mutation.deleted) {
            delete ledger.days[date];
            ledger.deletedDays[date] = now;
          }
        } else if (mutation.kind === 'plans') {
          for (const id of mutation.upserted) {
            ledger.plans[id] = now;
            delete ledger.deletedPlans[id];
          }
          for (const id of mutation.deleted) {
            delete ledger.plans[id];
            ledger.deletedPlans[id] = now;
          }
        } else if (mutation.kind === 'settings') {
          ledger.settingsUpdatedAt = now;
        } else if (mutation.kind === 'replaceAll') {
          for (const t of mutation.tasks) {
            ledger.tasks[t.id] = now;
            delete ledger.deletedTasks[t.id];
          }
          for (const d of mutation.days) {
            ledger.days[d.date] = now;
            delete ledger.deletedDays[d.date];
          }
          for (const p of mutation.plans) {
            ledger.plans[p.id] = now;
            delete ledger.deletedPlans[p.id];
          }
          ledger.settingsUpdatedAt = now;
        }

        await this.store.setKv('syncLedger', ledger);
      })
      .catch(() => {});

    if (dirtyChunks.length > 0) {
      this.cloudSync.markDirty(dirtyChunks);
    }
  }

  private runSerialized<T>(work: () => Promise<T>): Promise<T> {
    const next = this.ledgerQueue.then(work, work);
    this.ledgerQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async readSnapshot(): Promise<PlannerSnapshot> {
    const [tasks, days, plans, rawSettings, rawLedger] = await Promise.all([
      this.store.getAllTasks(),
      this.store.getAllDays(),
      this.store.getAllPlans(),
      this.store.getKv<PlannerSettings>('settings'),
      this.store.getKv<SyncLedger>('syncLedger'),
    ]);
    return {
      tasks,
      days,
      plans,
      settings: cleanSettings(rawSettings),
      ledger: cleanSyncLedger(rawLedger),
      uiPrefs: {
        theme: this.themeSvc.theme(),
      },
    };
  }

  private async exportChunks(chunkIds?: string[]): Promise<ExportedChunk[]> {
    const snapshot = await this.runSerialized(() => this.readSnapshot());
    return buildPlannerChunks(snapshot, chunkIds);
  }

  private async mergeChunks(remoteChunks: PulledChunk[]): Promise<string[]> {
    if (remoteChunks.length === 0) return [];
    const res = await this.runSerialized(async () => {
      const snapshot = await this.readSnapshot();
      const merged = mergePlannerChunks(snapshot, remoteChunks);
      if (merged.changed) {
        await this.store.applySyncMerge(
          merged.tasks,
          merged.days,
          merged.plans,
          merged.settings,
          merged.ledger,
        );
      }
      return merged;
    });
    if (res.changed) {
      if (res.uiPrefs?.theme) {
        this.themeSvc.setTheme(res.uiPrefs.theme, { silent: true });
      }
      await this.state.reloadFromStore({ resetEphemeral: false });
    }
    return res.localWinsChunks;
  }
}
