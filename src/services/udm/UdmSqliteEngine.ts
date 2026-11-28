/**
 * TASC IIoT Studio — TASC Data Register Engine, SQLite Static Tags,
 * Scheduler (TASC Scheduler), and Trigger Engine.
 *
 * Uses Node.js built-in `node:sqlite` (DatabaseSync) persisted at `data/tasc_scada.sqlite`.
 */

import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { getTascDataDir } from '../../utils/appPaths';

export interface SqliteStaticTag {
  tagId: string;
  path: string;
  value: string;
  dataType: 'Float' | 'Integer' | 'Boolean' | 'String';
  unit?: string;
  description?: string;
  updatedAt: string;
}

export interface UdmRegisterRow {
  id: string;
  name: string;
  path: string;
  registerType: 'memory' | 'expression' | 'group_counter';
  dataType: 'Float' | 'Integer' | 'Boolean' | 'String';
  currentValue: string;
  initialValue: string;
  expression?: string;
  persisted: boolean;
  description?: string;
  updatedAt: string;
}

export interface ScadaScheduleRow {
  id: string;
  name: string;
  description?: string;
  scheduleType: 'interval' | 'daily' | 'weekly';
  intervalMs: number;
  timeOfDay?: string; // HH:MM
  daysOfWeek?: string; // comma-separated 0-6
  enabled: boolean;
  targetAction: 'log_historian' | 'write_tag' | 'fire_trigger';
  targetTagId?: string;
  targetValue?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  runCount: number;
}

export interface ScadaTriggerRow {
  id: string;
  name: string;
  description?: string;
  triggerType: 'data_change' | 'condition' | 'schedule';
  sourceTagId: string;
  operator: 'on_change' | 'deadband' | '==' | '!=' | '>' | '>=' | '<' | '<=';
  compareValue?: string;
  deadband?: number;
  scheduleId?: string;
  actionType: 'log_historian' | 'write_tag' | 'raise_alarm';
  targetTagId?: string;
  targetValue?: string;
  enabled: boolean;
  lastFiredAt?: string;
  fireCount: number;
}

export interface HistorianSampleRow {
  id: number;
  tagId: string;
  tagPath: string;
  value: string;
  quality: string;
  logMode: string;
  triggerId?: string;
  recordedAt: string;
}

export class UdmSqliteEngine {
  private static instance: UdmSqliteEngine;
  private db: DatabaseSync;
  private lastValues: Map<string, string> = new Map();
  private schedulerTimer: NodeJS.Timeout | null = null;
  private onTagUpdated?: (tag: SqliteStaticTag) => void;
  private onHistorianSample?: (sample: Omit<HistorianSampleRow, 'id'>) => void;

  private constructor() {
    const dataDir = getTascDataDir();
    const dbPath = path.join(dataDir, 'tasc_scada.sqlite');
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
    this.seedDefaultsIfEmpty();
    this.hydrateLastValues();
    console.log(`[UdmSqliteEngine] SQLite database initialized at ${dbPath}`);
  }

  private hydrateLastValues(): void {
    try {
      const rows = this.db.prepare('SELECT tag_id, value FROM static_tags').all() as Array<{ tag_id: string; value: string }>;
      for (const r of rows) {
        if (r.tag_id) {
          this.lastValues.set(r.tag_id, String(r.value ?? ''));
        }
      }
    } catch (err: any) {
      console.warn('[UdmSqliteEngine] Failed to hydrate lastValues:', err?.message || err);
    }
  }

  public static getInstance(): UdmSqliteEngine {
    if (!UdmSqliteEngine.instance) {
      UdmSqliteEngine.instance = new UdmSqliteEngine();
    }
    return UdmSqliteEngine.instance;
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS static_tags (
        tag_id TEXT PRIMARY KEY,
        path TEXT UNIQUE NOT NULL,
        value TEXT NOT NULL,
        data_type TEXT NOT NULL DEFAULT 'Float',
        unit TEXT DEFAULT '',
        description TEXT DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS udm_registers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT UNIQUE NOT NULL,
        register_type TEXT NOT NULL DEFAULT 'memory',
        data_type TEXT NOT NULL DEFAULT 'Float',
        current_value TEXT NOT NULL DEFAULT '0',
        initial_value TEXT NOT NULL DEFAULT '0',
        expression TEXT DEFAULT '',
        persisted INTEGER NOT NULL DEFAULT 1,
        description TEXT DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        schedule_type TEXT NOT NULL DEFAULT 'interval',
        interval_ms INTEGER NOT NULL DEFAULT 5000,
        time_of_day TEXT DEFAULT '08:00',
        days_of_week TEXT DEFAULT '1,2,3,4,5',
        enabled INTEGER NOT NULL DEFAULT 1,
        target_action TEXT NOT NULL DEFAULT 'log_historian',
        target_tag_id TEXT DEFAULT '',
        target_value TEXT DEFAULT '',
        last_run_at TEXT DEFAULT '',
        next_run_at TEXT DEFAULT '',
        run_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS triggers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        trigger_type TEXT NOT NULL DEFAULT 'data_change',
        source_tag_id TEXT NOT NULL,
        operator TEXT NOT NULL DEFAULT 'on_change',
        compare_value TEXT DEFAULT '',
        deadband REAL DEFAULT 0,
        schedule_id TEXT DEFAULT '',
        action_type TEXT NOT NULL DEFAULT 'log_historian',
        target_tag_id TEXT DEFAULT '',
        target_value TEXT DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        last_fired_at TEXT DEFAULT '',
        fire_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS historian_samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tag_id TEXT NOT NULL,
        tag_path TEXT NOT NULL,
        value TEXT NOT NULL,
        quality TEXT NOT NULL DEFAULT 'good',
        log_mode TEXT NOT NULL DEFAULT 'periodic',
        trigger_id TEXT DEFAULT '',
        recorded_at TEXT NOT NULL
      );
    `);
  }

  private seedDefaultsIfEmpty() {
    const schedCount = (this.db.prepare('SELECT COUNT(*) as c FROM schedules').get() as any)?.c || 0;
    if (schedCount === 0) {
      const now = new Date().toISOString();
      this.upsertSchedule({
        id: 'sched_periodic_5s',
        name: 'Historian Periodic (5s)',
        description: 'Logs bound periodic historian tags every 5 seconds into SQLite',
        scheduleType: 'interval',
        intervalMs: 5000,
        enabled: true,
        targetAction: 'log_historian',
        targetTagId: '',
        targetValue: '',
        lastRunAt: '',
        nextRunAt: now,
        runCount: 0
      });
      this.upsertSchedule({
        id: 'sched_shift_morning',
        name: 'Morning Shift Reset (08:00)',
        description: 'Daily shift start schedule (TASC Scheduler)',
        scheduleType: 'daily',
        intervalMs: 86400000,
        timeOfDay: '08:00',
        daysOfWeek: '1,2,3,4,5,6',
        enabled: false,
        targetAction: 'write_tag',
        targetTagId: 'udm_shift_counter',
        targetValue: '0',
        lastRunAt: '',
        nextRunAt: '',
        runCount: 0
      });
    }

    const regCount = (this.db.prepare('SELECT COUNT(*) as c FROM udm_registers').get() as any)?.c || 0;
    if (regCount === 0) {
      this.upsertRegister({
        id: 'udm_shift_counter',
        name: 'Shift_Batch_Counter',
        path: 'udm:Shift_Batch_Counter',
        registerType: 'memory',
        dataType: 'Integer',
        currentValue: '0',
        initialValue: '0',
        expression: '',
        persisted: true,
        description: 'Persistent SQLite UDM register for batch/shift counting',
        updatedAt: new Date().toISOString()
      });
    }
  }

  public setCallbacks(opts: {
    onTagUpdated?: (tag: SqliteStaticTag) => void;
    onHistorianSample?: (sample: Omit<HistorianSampleRow, 'id'>) => void;
  }) {
    this.onTagUpdated = opts.onTagUpdated;
    this.onHistorianSample = opts.onHistorianSample;
  }

  // ─── STATIC TAGS (SQLite) ──────────────────────────────────────────────────

  public getAllStaticTags(): SqliteStaticTag[] {
    const rows = this.db.prepare('SELECT * FROM static_tags ORDER BY path ASC').all() as any[];
    return rows.map(r => ({
      tagId: r.tag_id,
      path: r.path,
      value: r.value,
      dataType: r.data_type,
      unit: r.unit,
      description: r.description,
      updatedAt: r.updated_at
    }));
  }

  public upsertStaticTag(tag: Partial<SqliteStaticTag> & { tagId: string; path: string; value: any }): SqliteStaticTag {
    const now = new Date().toISOString();
    const strVal = String(tag.value ?? '0');
    const prevVal = this.lastValues.get(tag.tagId);
    const dataType = tag.dataType || 'Float';

    this.db.prepare(`
      INSERT INTO static_tags (tag_id, path, value, data_type, unit, description, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tag_id) DO UPDATE SET
        path = excluded.path,
        value = excluded.value,
        data_type = excluded.data_type,
        unit = excluded.unit,
        description = excluded.description,
        updated_at = excluded.updated_at
    `).run(tag.tagId, tag.path, strVal, dataType, tag.unit || '', tag.description || '', now);

    const saved: SqliteStaticTag = {
      tagId: tag.tagId,
      path: tag.path,
      value: strVal,
      dataType,
      unit: tag.unit || '',
      description: tag.description || '',
      updatedAt: now
    };

    this.lastValues.set(tag.tagId, strVal);
    this.onTagUpdated?.(saved);

    // Evaluate data-change & condition triggers when value changes
    if (prevVal !== strVal) {
      this.evaluateTriggersForTag(tag.tagId, tag.path, strVal, prevVal);
    }

    return saved;
  }

  public deleteStaticTag(tagId: string): void {
    this.db.prepare('DELETE FROM static_tags WHERE tag_id = ?').run(tagId);
    this.lastValues.delete(tagId);
  }

  // ─── UDM REGISTERS ─────────────────────────────────────────────────────────

  public getAllRegisters(): UdmRegisterRow[] {
    const rows = this.db.prepare('SELECT * FROM udm_registers ORDER BY name ASC').all() as any[];
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      path: r.path,
      registerType: r.register_type,
      dataType: r.data_type,
      currentValue: r.current_value,
      initialValue: r.initial_value,
      expression: r.expression,
      persisted: Boolean(r.persisted),
      description: r.description,
      updatedAt: r.updated_at
    }));
  }

  public upsertRegister(reg: Partial<UdmRegisterRow> & { id: string; name: string }): UdmRegisterRow {
    const now = new Date().toISOString();
    const regPath = reg.path || `udm:${reg.name}`;
    const currVal = String(reg.currentValue ?? reg.initialValue ?? '0');
    const initVal = String(reg.initialValue ?? currVal);
    const dataType = reg.dataType || 'Float';
    const regType = reg.registerType || 'memory';
    const persisted = reg.persisted !== false ? 1 : 0;

    this.db.prepare(`
      INSERT INTO udm_registers (id, name, path, register_type, data_type, current_value, initial_value, expression, persisted, description, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        path = excluded.path,
        register_type = excluded.register_type,
        data_type = excluded.data_type,
        current_value = excluded.current_value,
        initial_value = excluded.initial_value,
        expression = excluded.expression,
        persisted = excluded.persisted,
        description = excluded.description,
        updated_at = excluded.updated_at
    `).run(reg.id, reg.name, regPath, regType, dataType, currVal, initVal, reg.expression || '', persisted, reg.description || '', now);

    const prevVal = this.lastValues.get(reg.id);
    this.lastValues.set(reg.id, currVal);
    if (prevVal !== currVal) {
      this.evaluateTriggersForTag(reg.id, regPath, currVal, prevVal);
    }

    return {
      id: reg.id,
      name: reg.name,
      path: regPath,
      registerType: regType,
      dataType,
      currentValue: currVal,
      initialValue: initVal,
      expression: reg.expression || '',
      persisted: Boolean(persisted),
      description: reg.description || '',
      updatedAt: now
    };
  }

  public deleteRegister(id: string): void {
    this.db.prepare('DELETE FROM udm_registers WHERE id = ?').run(id);
  }

  // ─── SCHEDULER ─────────────────────────────────────────────────────────────

  public getAllSchedules(): ScadaScheduleRow[] {
    const rows = this.db.prepare('SELECT * FROM schedules ORDER BY name ASC').all() as any[];
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      description: r.description,
      scheduleType: r.schedule_type,
      intervalMs: r.interval_ms,
      timeOfDay: r.time_of_day,
      daysOfWeek: r.days_of_week,
      enabled: Boolean(r.enabled),
      targetAction: r.target_action,
      targetTagId: r.target_tag_id,
      targetValue: r.target_value,
      lastRunAt: r.last_run_at,
      nextRunAt: r.next_run_at,
      runCount: r.run_count
    }));
  }

  public upsertSchedule(s: Partial<ScadaScheduleRow> & { id: string; name: string }): ScadaScheduleRow {
    const intervalMs = Math.max(500, Number(s.intervalMs) || 5000);
    const enabled = s.enabled !== false ? 1 : 0;
    const schedType = s.scheduleType || 'interval';
    const action = s.targetAction || 'log_historian';

    this.db.prepare(`
      INSERT INTO schedules (id, name, description, schedule_type, interval_ms, time_of_day, days_of_week, enabled, target_action, target_tag_id, target_value, last_run_at, next_run_at, run_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        schedule_type = excluded.schedule_type,
        interval_ms = excluded.interval_ms,
        time_of_day = excluded.time_of_day,
        days_of_week = excluded.days_of_week,
        enabled = excluded.enabled,
        target_action = excluded.target_action,
        target_tag_id = excluded.target_tag_id,
        target_value = excluded.target_value
    `).run(
      s.id,
      s.name,
      s.description || '',
      schedType,
      intervalMs,
      s.timeOfDay || '08:00',
      s.daysOfWeek || '1,2,3,4,5',
      enabled,
      action,
      s.targetTagId || '',
      s.targetValue || '',
      s.lastRunAt || '',
      s.nextRunAt || '',
      s.runCount || 0
    );

    return this.getAllSchedules().find(x => x.id === s.id)!;
  }

  public deleteSchedule(id: string): void {
    this.db.prepare('DELETE FROM schedules WHERE id = ?').run(id);
  }

  public runScheduleNow(id: string): ScadaScheduleRow | null {
    const sched = this.getAllSchedules().find(s => s.id === id);
    if (!sched) return null;
    this.executeSchedule(sched);
    return this.getAllSchedules().find(s => s.id === id) || null;
  }

  private executeSchedule(sched: ScadaScheduleRow) {
    const now = new Date();
    const nowIso = now.toISOString();

    if (sched.targetAction === 'log_historian') {
      const staticTags = this.getAllStaticTags();
      const targets = sched.targetTagId
        ? staticTags.filter(t => t.tagId === sched.targetTagId || t.path === sched.targetTagId)
        : staticTags;
      for (const t of targets) {
        this.recordHistorianSample(t.tagId, t.path, t.value, 'good', 'periodic', sched.id);
      }
    } else if (sched.targetAction === 'write_tag' && sched.targetTagId) {
      const targetStatic = this.getAllStaticTags().find(t => t.tagId === sched.targetTagId || t.path === sched.targetTagId);
      if (targetStatic) {
        this.upsertStaticTag({ ...targetStatic, value: sched.targetValue ?? '0' });
      } else {
        const targetReg = this.getAllRegisters().find(r => r.id === sched.targetTagId || r.name === sched.targetTagId);
        if (targetReg) {
          this.upsertRegister({ ...targetReg, currentValue: sched.targetValue ?? '0' });
        }
      }
    } else if (sched.targetAction === 'fire_trigger' && sched.targetTagId) {
      this.fireTriggerNow(sched.targetTagId);
    }

    const nextRun = new Date(now.getTime() + sched.intervalMs).toISOString();
    this.db.prepare('UPDATE schedules SET last_run_at = ?, next_run_at = ?, run_count = run_count + 1 WHERE id = ?')
      .run(nowIso, nextRun, sched.id);
  }

  // ─── TRIGGERS ──────────────────────────────────────────────────────────────

  public getAllTriggers(): ScadaTriggerRow[] {
    const rows = this.db.prepare('SELECT * FROM triggers ORDER BY name ASC').all() as any[];
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      description: r.description,
      triggerType: r.trigger_type,
      sourceTagId: r.source_tag_id,
      operator: r.operator,
      compareValue: r.compare_value,
      deadband: Number(r.deadband) || 0,
      scheduleId: r.schedule_id,
      actionType: r.action_type,
      targetTagId: r.target_tag_id,
      targetValue: r.target_value,
      enabled: Boolean(r.enabled),
      lastFiredAt: r.last_fired_at,
      fireCount: r.fire_count
    }));
  }

  public upsertTrigger(t: Partial<ScadaTriggerRow> & { id: string; name: string; sourceTagId: string }): ScadaTriggerRow {
    const enabled = t.enabled !== false ? 1 : 0;
    this.db.prepare(`
      INSERT INTO triggers (id, name, description, trigger_type, source_tag_id, operator, compare_value, deadband, schedule_id, action_type, target_tag_id, target_value, enabled, last_fired_at, fire_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        trigger_type = excluded.trigger_type,
        source_tag_id = excluded.source_tag_id,
        operator = excluded.operator,
        compare_value = excluded.compare_value,
        deadband = excluded.deadband,
        schedule_id = excluded.schedule_id,
        action_type = excluded.action_type,
        target_tag_id = excluded.target_tag_id,
        target_value = excluded.target_value,
        enabled = excluded.enabled
    `).run(
      t.id,
      t.name,
      t.description || '',
      t.triggerType || 'data_change',
      t.sourceTagId,
      t.operator || 'on_change',
      t.compareValue || '',
      Number(t.deadband) || 0,
      t.scheduleId || '',
      t.actionType || 'log_historian',
      t.targetTagId || '',
      t.targetValue || '',
      enabled,
      t.lastFiredAt || '',
      t.fireCount || 0
    );

    return this.getAllTriggers().find(x => x.id === t.id)!;
  }

  public deleteTrigger(id: string): void {
    this.db.prepare('DELETE FROM triggers WHERE id = ?').run(id);
  }

  public fireTriggerNow(id: string, currentVal?: string): ScadaTriggerRow | null {
    const trg = this.getAllTriggers().find(t => t.id === id);
    if (!trg) return null;
    this.executeTrigger(trg, currentVal);
    return this.getAllTriggers().find(t => t.id === id) || null;
  }

  private evaluateTriggersForTag(tagId: string, tagPath: string, newValStr: string, prevValStr?: string, depth: number = 0) {
    if (depth >= 8) {
      console.warn(`[UdmSqliteEngine] Aborting cyclic trigger chain at depth ${depth} for tag ${tagId}`);
      return;
    }
    const triggers = this.getAllTriggers().filter(
      t => t.enabled && (t.sourceTagId === tagId || t.sourceTagId.toLowerCase() === tagPath.toLowerCase())
    );
    const numNew = parseFloat(newValStr);
    const numPrev = prevValStr !== undefined ? parseFloat(prevValStr) : NaN;
    const numCmp = (cmp?: string) => parseFloat(cmp || '0');

    for (const trg of triggers) {
      let matched = false;
      switch (trg.operator) {
        case 'on_change':
          matched = prevValStr === undefined || newValStr !== prevValStr;
          break;
        case 'deadband':
          matched = isNaN(numPrev) || Math.abs(numNew - numPrev) >= (trg.deadband || 0);
          break;
        case '==':
          matched = newValStr === String(trg.compareValue) || (!isNaN(numNew) && numNew === numCmp(trg.compareValue));
          break;
        case '!=':
          matched = newValStr !== String(trg.compareValue);
          break;
        case '>':
          matched = !isNaN(numNew) && numNew > numCmp(trg.compareValue);
          break;
        case '>=':
          matched = !isNaN(numNew) && numNew >= numCmp(trg.compareValue);
          break;
        case '<':
          matched = !isNaN(numNew) && numNew < numCmp(trg.compareValue);
          break;
        case '<=':
          matched = !isNaN(numNew) && numNew <= numCmp(trg.compareValue);
          break;
      }

      if (matched) {
        this.executeTrigger(trg, newValStr, tagPath, depth);
      }
    }
  }

  private executeTrigger(trg: ScadaTriggerRow, currentVal?: string, tagPathOverride?: string, depth: number = 0) {
    const nowIso = new Date().toISOString();
    const val = currentVal ?? this.lastValues.get(trg.sourceTagId) ?? '0';
    const pathLabel = tagPathOverride || trg.sourceTagId;

    if (trg.actionType === 'log_historian') {
      this.recordHistorianSample(trg.sourceTagId, pathLabel, val, 'good', trg.operator === 'deadband' ? 'on_change' : 'triggered', trg.id);
    } else if (trg.actionType === 'write_tag' && trg.targetTagId) {
      const targetStatic = this.getAllStaticTags().find(t => t.tagId === trg.targetTagId || t.path === trg.targetTagId);
      if (targetStatic && depth < 8) {
        const nextVal = String(trg.targetValue ?? '0');
        const prev = this.lastValues.get(targetStatic.tagId) ?? targetStatic.value;
        this.db.prepare('UPDATE static_tags SET value = ?, updated_at = ? WHERE tag_id = ?').run(nextVal, nowIso, targetStatic.tagId);
        const saved = { ...targetStatic, value: nextVal, updatedAt: nowIso };
        this.lastValues.set(targetStatic.tagId, nextVal);
        this.onTagUpdated?.(saved);
        if (prev !== nextVal) {
          this.evaluateTriggersForTag(targetStatic.tagId, targetStatic.path, nextVal, prev, depth + 1);
        }
      }
    }

    this.db.prepare('UPDATE triggers SET last_fired_at = ?, fire_count = fire_count + 1 WHERE id = ?').run(nowIso, trg.id);
  }

  // ─── HISTORIAN SAMPLES (SQLite) ────────────────────────────────────────────

  public recordHistorianSample(
    tagId: string,
    tagPath: string,
    value: string,
    quality: string = 'good',
    logMode: string = 'periodic',
    triggerId: string = ''
  ): void {
    const nowIso = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO historian_samples (tag_id, tag_path, value, quality, log_mode, trigger_id, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(tagId, tagPath, String(value), quality, logMode, triggerId, nowIso);

    this.onHistorianSample?.({ tagId, tagPath, value: String(value), quality, logMode, triggerId, recordedAt: nowIso });
  }

  public getHistorianSamples(tagId?: string, limit: number = 100): HistorianSampleRow[] {
    const rows = tagId
      ? (this.db.prepare('SELECT * FROM historian_samples WHERE tag_id = ? OR tag_path = ? ORDER BY id DESC LIMIT ?').all(tagId, tagId, limit) as any[])
      : (this.db.prepare('SELECT * FROM historian_samples ORDER BY id DESC LIMIT ?').all(limit) as any[]);
    return rows.map(r => ({
      id: r.id,
      tagId: r.tag_id,
      tagPath: r.tag_path,
      value: r.value,
      quality: r.quality,
      logMode: r.log_mode,
      triggerId: r.trigger_id,
      recordedAt: r.recorded_at
    }));
  }

  // ─── BACKGROUND SCHEDULER TICK ─────────────────────────────────────────────

  public startSchedulerLoop() {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      try {
        const now = Date.now();
        const nowDate = new Date(now);
        const hhmm = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}`;
        const dayStr = String(nowDate.getDay());

        const schedules = this.getAllSchedules().filter(s => s.enabled);
        for (const s of schedules) {
          if (s.scheduleType === 'interval') {
            const lastMs = s.lastRunAt ? new Date(s.lastRunAt).getTime() : 0;
            if (!lastMs || now - lastMs >= s.intervalMs) {
              this.executeSchedule(s);
            }
          } else if (s.scheduleType === 'daily' || s.scheduleType === 'weekly') {
            const days = (s.daysOfWeek || '0,1,2,3,4,5,6').split(',').map(d => d.trim());
            const dayMatch = s.scheduleType === 'daily' || days.includes(dayStr);
            const lastDateStr = s.lastRunAt ? s.lastRunAt.slice(0, 16) : '';
            const curDateStr = nowDate.toISOString().slice(0, 16);
            if (dayMatch && s.timeOfDay === hhmm && lastDateStr !== curDateStr) {
              this.executeSchedule(s);
            }
          }
        }
      } catch (err) {
        console.error('[UdmSqliteEngine] Scheduler loop error:', err);
      }
    }, 1000);
  }
}
