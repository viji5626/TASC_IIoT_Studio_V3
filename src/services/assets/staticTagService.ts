/**
 * Static & Local Memory Tag Service (SQLite-Backed + Reactive Cache)
 * Provides persistent memory registers, recipe parameters, and setpoints
 * stored in backend SQLite (`data/tasc_scada.sqlite` via `/api/udm/static-tags`)
 * with instant in-memory + localStorage caching for <1ms HMI canvas reads/writes.
 */

const STORAGE_KEY = 'tasc_static_asset_tags_v1';

export interface StaticTagEntry {
  tagId: string;
  path: string;
  value: string | number | boolean;
  dataType: 'Float' | 'Integer' | 'Boolean' | 'String';
  unit?: string;
  description?: string;
  updatedAt: string;
}

class StaticTagService {
  private memoryCache: Map<string, StaticTagEntry> = new Map();
  private initialized = false;

  constructor() {
    this.loadFromStorage();
    if (typeof window !== 'undefined') {
      this.syncFromServer();
    }
  }

  private castValue(
    value: string | number | boolean,
    dataType: 'Float' | 'Integer' | 'Boolean' | 'String'
  ): string | number | boolean {
    if (dataType === 'Float') {
      const n = parseFloat(String(value));
      return isNaN(n) ? 0 : n;
    }
    if (dataType === 'Integer') {
      const n = parseInt(String(value), 10);
      return isNaN(n) ? 0 : n;
    }
    if (dataType === 'Boolean') {
      return String(value).toLowerCase() === 'true' || value === 1 || value === '1' || value === true;
    }
    return String(value);
  }

  /**
   * Initializes cache from localStorage
   */
  public loadFromStorage(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed: StaticTagEntry[] = JSON.parse(raw);
        this.memoryCache.clear();
        parsed.forEach(entry => this.memoryCache.set(entry.tagId, entry));
      }
      this.initialized = true;
    } catch (e) {
      console.warn('[StaticTagService] Failed to load local static tags:', e);
      this.initialized = true;
    }
  }

  /**
   * Pulls persisted static tags from backend SQLite (`/api/udm/static-tags`)
   */
  public async syncFromServer(): Promise<StaticTagEntry[]> {
    try {
      const res = await fetch('/api/udm/static-tags');
      if (!res.ok) return this.getAllStaticTags();
      const data = await res.json();
      if (data.success && Array.isArray(data.tags)) {
        for (const t of data.tags) {
          const dt = (t.dataType || 'Float') as StaticTagEntry['dataType'];
          this.memoryCache.set(t.tagId, {
            tagId: t.tagId,
            path: t.path,
            value: this.castValue(t.value, dt),
            dataType: dt,
            unit: t.unit || '',
            description: t.description || '',
            updatedAt: t.updatedAt || new Date().toISOString()
          });
        }
        this.persist();
      }
    } catch {
      // Offline / headless fallback uses localStorage cache
    }
    return this.getAllStaticTags();
  }

  /**
   * Saves cache to localStorage
   */
  private persist(): void {
    try {
      const list = Array.from(this.memoryCache.values());
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch (e) {
      console.warn('[StaticTagService] Failed to persist static tags:', e);
    }
  }

  /**
   * Finds a StaticTagEntry by tagId, path, ac:path, or Asset:path
   */
  public findEntry(tagIdOrPath?: string): StaticTagEntry | undefined {
    if (!tagIdOrPath) return undefined;
    if (!this.initialized) this.loadFromStorage();

    const clean = String(tagIdOrPath).trim().replace(/^(ac:|Asset:)/i, '');
    const direct = this.memoryCache.get(tagIdOrPath) || this.memoryCache.get(clean);
    if (direct) return direct;

    const lower = clean.toLowerCase();
    for (const entry of this.memoryCache.values()) {
      const entryPath = entry.path.replace(/^(ac:|Asset:)/i, '').toLowerCase();
      if (entryPath === lower || entryPath.endsWith(`/${lower}`)) {
        return entry;
      }
    }
    return undefined;
  }

  /**
   * Reads a static tag value by tagId or path
   */
  public getTagValue(tagIdOrPath: string): string | number | boolean | undefined {
    return this.findEntry(tagIdOrPath)?.value;
  }

  /**
   * Writes/updates a static tag value (local cache + backend SQLite persistence)
   */
  public setTagValue(
    tagId: string,
    path: string,
    value: string | number | boolean,
    dataType: 'Float' | 'Integer' | 'Boolean' | 'String' = 'Float',
    meta?: { unit?: string; description?: string; syncSqlite?: boolean }
  ): void {
    const castedVal = this.castValue(value, dataType);
    const existing = this.memoryCache.get(tagId);

    const entry: StaticTagEntry = {
      tagId,
      path,
      value: castedVal,
      dataType,
      unit: meta?.unit ?? existing?.unit ?? '',
      description: meta?.description ?? existing?.description ?? '',
      updatedAt: new Date().toISOString()
    };

    this.memoryCache.set(tagId, entry);
    this.persist();

    // Persist to backend SQLite (`/api/udm/static-tags`) which also evaluates Triggers & Historian
    if (typeof fetch !== 'undefined' && meta?.syncSqlite !== false) {
      fetch('/api/udm/static-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tagId: entry.tagId,
          path: entry.path,
          value: String(entry.value),
          dataType: entry.dataType,
          unit: entry.unit,
          description: entry.description
        })
      }).catch(() => {});
    }

    // Dispatch global event for reactive HMI canvas and Alarm update
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('tasc_static_tag_updated', {
          detail: entry
        })
      );
    }
  }

  /**
   * Deletes a static tag from local cache and SQLite
   */
  public deleteTag(tagId: string): void {
    this.memoryCache.delete(tagId);
    this.persist();
    if (typeof fetch !== 'undefined') {
      fetch(`/api/udm/static-tags/${encodeURIComponent(tagId)}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  /**
   * Retrieves all static tags
   */
  public getAllStaticTags(): StaticTagEntry[] {
    if (!this.initialized) this.loadFromStorage();
    return Array.from(this.memoryCache.values());
  }
}

export const staticTagService = new StaticTagService();
