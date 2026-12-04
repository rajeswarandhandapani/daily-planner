import { Injectable, inject } from '@angular/core';
import type { ExportedChunk, PulledChunk } from '../kit/cloud-sync';
import { CloudSyncService } from '../kit/cloud-sync.service';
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

  private ledgerQueue: Promise<void> = Promise.resolve();
  private started = false;

  start(): void {
    if (this.started) return;
    this.started = true;

    this.store.setMutationListener(mutation => {
      this.queueMutation(mutation);
    });

    this.cloudSync.configure({
      appId: 'daily-planner',
      exportChunks: chunkIds => this.exportChunks(chunkIds),
      mergeChunks: chunks => this.mergeChunks(chunks),
      clearLocalData: () => this.state.clearLocalOnSignOut(),
    });
  }

  private queueMutation(mutation: StoreMutation): void {
    const now = Date.now();
    const dirtyChunks = new Set<string>();

    this.ledgerQueue = this.ledgerQueue
      .then(async () => {
        const rawLedger = await this.store.getKv<unknown>('syncLedger');
        const ledger = cleanSyncLedger(rawLedger);

        if (mutation.kind === 'tasks') {
          for (const t of mutation.upserted) {
            ledger.tasks[t.id] = now;
            delete ledger.deletedTasks[t.id];
            dirtyChunks.add(taskChunkId(t));
          }
          for (const d of mutation.deleted) {
            delete ledger.tasks[d.id];
            ledger.deletedTasks[d.id] = { chunkId: d.chunkId, deletedAt: now };
            dirtyChunks.add(d.chunkId);
          }
        } else if (mutation.kind === 'days') {
          for (const date of mutation.upserted) {
            ledger.days[date] = now;
            delete ledger.deletedDays[date];
            dirtyChunks.add(dayChunkId(date));
          }
          for (const date of mutation.deleted) {
            delete ledger.days[date];
            ledger.deletedDays[date] = now;
            dirtyChunks.add(dayChunkId(date));
          }
        } else if (mutation.kind === 'plans') {
          for (const id of mutation.upserted) {
            ledger.plans[id] = now;
            delete ledger.deletedPlans[id];
            dirtyChunks.add(PLANS_CHUNK_ID);
          }
          for (const id of mutation.deleted) {
            delete ledger.plans[id];
            ledger.deletedPlans[id] = now;
            dirtyChunks.add(PLANS_CHUNK_ID);
          }
        } else if (mutation.kind === 'settings') {
          ledger.settingsUpdatedAt = now;
          dirtyChunks.add(SETTINGS_CHUNK_ID);
        } else if (mutation.kind === 'replaceAll') {
          for (const t of mutation.tasks) {
            ledger.tasks[t.id] = now;
            delete ledger.deletedTasks[t.id];
            dirtyChunks.add(taskChunkId(t));
          }
          for (const d of mutation.days) {
            ledger.days[d.date] = now;
            delete ledger.deletedDays[d.date];
            dirtyChunks.add(dayChunkId(d.date));
          }
          for (const p of mutation.plans) {
            ledger.plans[p.id] = now;
            delete ledger.deletedPlans[p.id];
            dirtyChunks.add(PLANS_CHUNK_ID);
          }
          ledger.settingsUpdatedAt = now;
          dirtyChunks.add(SETTINGS_CHUNK_ID);
        }

        await this.store.setKv('syncLedger', ledger);
      })
      .then(() => {
        if (dirtyChunks.size > 0) {
          this.cloudSync.markDirty(Array.from(dirtyChunks));
        }
      })
      .catch(() => {});
  }

  private async loadSnapshot(): Promise<PlannerSnapshot> {
    await this.ledgerQueue;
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
    };
  }

  private async exportChunks(chunkIds?: string[]): Promise<ExportedChunk[]> {
    const snapshot = await this.loadSnapshot();
    return buildPlannerChunks(snapshot, chunkIds);
  }

  private async mergeChunks(remoteChunks: PulledChunk[]): Promise<string[]> {
    const snapshot = await this.loadSnapshot();
    const res = mergePlannerChunks(snapshot, remoteChunks);
    if (res.changed || remoteChunks.length > 0) {
      await this.store.applySyncMerge(
        res.tasks,
        res.days,
        res.plans,
        res.settings,
        res.ledger,
      );
    }
    if (res.changed) {
      await this.state.reloadFromStore();
    }
    return res.localWinsChunks;
  }
}
