import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

const DB_NAME = 'tasc_3d_cad_storage_v1';
const STORE_NAME = 'cad_models';

export interface StoredCadRecord {
  id: string;
  name: string;
  format: string;
  glbBuffer: ArrayBuffer;
  createdAt: number;
}

/**
 * Persists imported CAD Three.js models as compact binary GLB blobs in IndexedDB
 * so imported equipment survives browser reloads, library reuse, and .tasc exports.
 */
export class CadStorage {
  private static dbPromise: Promise<IDBDatabase> | null = null;
  private static gltfLoader = new GLTFLoader();
  private static gltfExporter = new GLTFExporter();

  private static openDb(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB is not available'));
    }
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error || new Error('Failed to open CAD IndexedDB'));
      };
    });

    return this.dbPromise;
  }

  /** Serializes a Three.js Group to a self-contained binary GLB buffer. */
  public static async serializeGroupToGlb(group: THREE.Object3D): Promise<ArrayBuffer> {
    const clone = group.clone(true);
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    clone.scale.set(1, 1, 1);
    clone.updateMatrixWorld(true);

    return new Promise<ArrayBuffer>((resolve, reject) => {
      this.gltfExporter.parse(
        clone,
        result => {
          if (result instanceof ArrayBuffer) {
            resolve(result);
          } else {
            const jsonStr = JSON.stringify(result);
            resolve(new TextEncoder().encode(jsonStr).buffer);
          }
        },
        err => reject(err),
        { binary: true, onlyVisible: false }
      );
    });
  }

  public static async saveModel(id: string, group: THREE.Object3D, meta?: { name?: string; format?: string }): Promise<void> {
    try {
      const glbBuffer = await this.serializeGroupToGlb(group);
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const rec: StoredCadRecord = {
          id,
          name: meta?.name || id,
          format: meta?.format || 'glb',
          glbBuffer,
          createdAt: Date.now()
        };
        store.put(rec);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn(`[CadStorage] Could not persist CAD model ${id}:`, err);
    }
  }

  public static async loadModelGroup(id: string): Promise<THREE.Group | null> {
    try {
      const db = await this.openDb();
      const record = await new Promise<StoredCadRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => resolve(req.result as StoredCadRecord | undefined);
        req.onerror = () => reject(req.error);
      });
      if (!record?.glbBuffer) return null;

      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        this.gltfLoader.parse(record.glbBuffer, '', resolve, reject);
      });
      gltf.scene.traverse(child => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          if (child.geometry) {
            child.geometry.userData = { ...child.geometry.userData, sharedGeometry: true };
          }
        }
      });
      return gltf.scene;
    } catch (err) {
      console.warn(`[CadStorage] Failed to load CAD model ${id}:`, err);
      return null;
    }
  }

  public static async exportRecordsBase64(assetIds?: string[]): Promise<Array<{ id: string; name: string; format: string; base64: string; createdAt: number }>> {
    try {
      const db = await this.openDb();
      const records = await new Promise<StoredCadRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as StoredCadRecord[]) || []);
        req.onerror = () => reject(req.error);
      });
      const filterSet = assetIds ? new Set(assetIds) : null;
      return records
        .filter(r => !filterSet || filterSet.has(r.id))
        .map(r => {
          const bytes = new Uint8Array(r.glbBuffer);
          let binary = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
          }
          return {
            id: r.id,
            name: r.name,
            format: r.format,
            base64: btoa(binary),
            createdAt: r.createdAt
          };
        });
    } catch {
      return [];
    }
  }

  public static async importRecordsBase64(
    items: Array<{ id: string; name: string; format: string; base64: string; createdAt?: number }>
  ): Promise<void> {
    if (!Array.isArray(items) || items.length === 0) return;
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        items.forEach(item => {
          if (!item?.id || !item?.base64) return;
          const binary = atob(item.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          store.put({
            id: item.id,
            name: item.name || item.id,
            format: item.format || 'glb',
            glbBuffer: bytes.buffer,
            createdAt: item.createdAt || Date.now()
          } satisfies StoredCadRecord);
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('[CadStorage] Failed importing CAD bundle records:', err);
    }
  }

  public static async clearAll(): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
  }
}
