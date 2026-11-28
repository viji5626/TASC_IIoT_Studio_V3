import * as THREE from 'three';
import { ObjectTransformData } from '../types/transform';
import { Scada3dObject } from '../types/scene';
import { PrimitiveFactory } from './PrimitiveFactory';
import { MaterialManager } from '../core/MaterialManager';
import { AssetManager } from '../assets/AssetManager';
import { CadStorage } from '../cad/CadStorage';

export class Object3DManager {
  private scene: THREE.Scene;
  private materialManager: MaterialManager;
  private primitiveFactory: PrimitiveFactory;
  private assetManager: AssetManager;

  private objectsMap: Map<string, { data: Scada3dObject; threeObject: THREE.Object3D }> = new Map();
  private cachedObjectsData: Scada3dObject[] | null = null;
  private sceneEquipmentGroup: THREE.Group;
  private onAsyncModelLoadedCallbacks: Set<(id: string, threeObj: THREE.Object3D) => void> = new Set();

  constructor(scene: THREE.Scene, materialManager: MaterialManager) {
    this.scene = scene;
    this.materialManager = materialManager;
    this.primitiveFactory = new PrimitiveFactory(this.materialManager);
    this.assetManager = new AssetManager();

    this.sceneEquipmentGroup = new THREE.Group();
    this.sceneEquipmentGroup.name = '__SCADA_3D_EQUIPMENT_ROOT__';
    this.scene.add(this.sceneEquipmentGroup);
  }

  private static customMeshRegistry: Map<string, THREE.Object3D> = new Map();
  /** Builds a custom model on demand (e.g. a saved AI asset) when it isn't registered yet. */
  private static customModelResolver: ((assetId: string) => THREE.Object3D | null) | null = null;

  public static registerCustomModel(assetId: string, model: THREE.Object3D): void {
    // Mark prototype geometries as shared so instance removal never corrupts the prototype
    model.traverse(child => {
      if (child instanceof THREE.Mesh && child.geometry) {
        child.geometry.userData = { ...child.geometry.userData, sharedGeometry: true };
      }
    });
    this.customMeshRegistry.set(assetId, model);
  }

  public static unregisterCustomModel(assetId: string): void {
    this.customMeshRegistry.delete(assetId);
  }

  public static setCustomModelResolver(resolver: ((assetId: string) => THREE.Object3D | null) | null): void {
    this.customModelResolver = resolver;
  }

  /** Registered model, or one built by the resolver (so load order never matters). */
  private static getCustomModel(assetId: string): THREE.Object3D | undefined {
    const hit = this.customMeshRegistry.get(assetId);
    if (hit) return hit;
    if (!this.customModelResolver) return undefined;
    try {
      const built = this.customModelResolver(assetId);
      if (built) {
        this.customMeshRegistry.set(assetId, built);
        return built;
      }
    } catch (err) {
      console.warn(`[Object3DManager] Custom model resolver failed for ${assetId}:`, err);
    }
    return undefined;
  }

  private markObjectSharedGeometries(obj: THREE.Object3D): void {
    obj.traverse(child => {
      if (child instanceof THREE.Mesh && child.geometry) {
        child.geometry.userData = { ...child.geometry.userData, sharedGeometry: true };
      }
    });
  }

  private applyAppearanceToThreeObject(threeObj: THREE.Object3D, data: Scada3dObject): void {
    const hasCustomOverrides =
      data.customColor !== undefined ||
      data.customMetalness !== undefined ||
      data.customRoughness !== undefined ||
      data.opacity !== undefined;

    const preset = data.materialPreset;
    if (!preset && !hasCustomOverrides) return;

    threeObj.traverse(child => {
      if (!(child instanceof THREE.Mesh) || !child.material) return;
      // Preserve specialized transparent subparts (fluid fills, sight glasses) unless explicitly overridden
      const spId = child.userData?.subPartId || '';
      if (spId === 'level' || spId === 'fluid_shell' || spId === 'fluid_tubes' || spId === 'water_basin') {
        return;
      }

      if (!child.userData.baseMaterialSaved) {
        child.userData.baseMaterialSaved = child.material;
      }

      const baseSourceMat = preset
        ? this.materialManager.getMaterial(preset)
        : (child.userData.baseMaterialSaved as THREE.Material);

      if (hasCustomOverrides) {
        if (child.userData.isCustomAppearanceMaterial && child.userData.lastPresetApplied !== preset) {
          const oldMat = child.material as THREE.Material;
          if (!this.materialManager.isCachedMaterial(oldMat)) oldMat.dispose();
          delete child.userData.isCustomAppearanceMaterial;
        }
        if (!child.userData.isCustomAppearanceMaterial) {
          const baseMat = Array.isArray(baseSourceMat) ? baseSourceMat[0] : baseSourceMat;
          if (baseMat && typeof baseMat.clone === 'function') {
            child.material = baseMat.clone();
            child.userData.isCustomAppearanceMaterial = true;
            child.userData.lastPresetApplied = preset;
          }
        }
        const mat = child.material as THREE.MeshStandardMaterial;
        if (mat && mat.isMeshStandardMaterial) {
          if (data.customColor) mat.color.set(data.customColor);
          if (data.customMetalness !== undefined) mat.metalness = data.customMetalness;
          if (data.customRoughness !== undefined) mat.roughness = data.customRoughness;
          if (data.opacity !== undefined) {
            mat.opacity = data.opacity;
            mat.transparent = data.opacity < 1;
          }
          mat.needsUpdate = true;
        }
      } else if (preset) {
        if (child.userData.isCustomAppearanceMaterial) {
          const oldMat = child.material as THREE.Material;
          if (!this.materialManager.isCachedMaterial(oldMat)) oldMat.dispose();
          delete child.userData.isCustomAppearanceMaterial;
        }
        child.material = baseSourceMat;
      }
    });
  }

  private disposeObjectResources(root: THREE.Object3D): void {
    const textureKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap'] as const;
    root.traverse(child => {
      if (child instanceof THREE.Mesh) {
        if (child.geometry && !child.geometry.userData?.sharedGeometry) {
          child.geometry.dispose();
        }
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach(mat => {
            if (!this.materialManager.isCachedMaterial(mat)) {
              const anyMat = mat as any;
              textureKeys.forEach(k => {
                if (anyMat[k] && typeof anyMat[k].dispose === 'function') anyMat[k].dispose();
              });
              mat.dispose();
            }
          });
        }
      }
    });
  }

  public onAsyncModelLoaded(callback: (id: string, threeObj: THREE.Object3D) => void): () => void {
    this.onAsyncModelLoadedCallbacks.add(callback);
    return () => this.onAsyncModelLoadedCallbacks.delete(callback);
  }

  /**
   * Spawns a new 3D equipment object in the scene.
   */
  public addObject(data: Partial<Scada3dObject>, customThreeObject?: THREE.Object3D): THREE.Object3D {
    const id = data.id || `EQUIP-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    const name = data.name || id;
    const assetId = data.assetId || 'pumps.centrifugal.end_suction';
    const assetType = data.assetType || 'parametric';

    // 1. Create Three.js 3D Mesh Representation
    let threeObj: THREE.Object3D;
    let pendingAsyncLoad: 'cad' | 'glb' | null = null;
    const customModel = customThreeObject ? undefined : Object3DManager.getCustomModel(assetId);
    if (customThreeObject) {
      threeObj = customThreeObject;
      Object3DManager.registerCustomModel(assetId, customThreeObject.clone(true));
      this.markObjectSharedGeometries(threeObj);
    } else if (customModel) {
      threeObj = customModel.clone(true);
      this.markObjectSharedGeometries(threeObj);
    } else if (assetType === 'billboard_svg' && data.assetUri) {
      threeObj = this.assetManager.createSvgBillboard(data.assetUri);
    } else if (data.assetUri?.startsWith('idb://cad/')) {
      const placeholder = new THREE.Group();
      const boxMesh = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 1.5, 1.5),
        this.materialManager.getMaterial('glass_translucent')
      );
      boxMesh.position.y = 0.75;
      placeholder.add(boxMesh);
      threeObj = placeholder;
      pendingAsyncLoad = 'cad';
    } else if ((assetType === 'glb' || assetType === 'gltf') && data.assetUri) {
      const placeholder = new THREE.Group();
      const boxMesh = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 1.5, 1.5),
        this.materialManager.getMaterial('glass_translucent')
      );
      boxMesh.position.y = 0.75;
      placeholder.add(boxMesh);
      threeObj = placeholder;
      pendingAsyncLoad = 'glb';
    } else {
      threeObj = this.primitiveFactory.createPrimitive(assetId);
    }

    threeObj.name = id;
    threeObj.userData = {
      ...threeObj.userData,
      scadaObjectId: id,
      isEquipmentRoot: true,
      assetId,
      locked: !!data.locked
    };

    // 2. Set default or provided transform
    const pos = data.transform?.position || { x: 0, y: 0, z: 0 };
    const rot = data.transform?.rotation || { x: 0, y: 0, z: 0 };
    const scl = data.transform?.scale || { x: 1, y: 1, z: 1 };

    threeObj.position.set(pos.x, pos.y, pos.z);
    threeObj.rotation.set(
      THREE.MathUtils.degToRad(rot.x),
      THREE.MathUtils.degToRad(rot.y),
      THREE.MathUtils.degToRad(rot.z)
    );
    threeObj.scale.set(scl.x, scl.y, scl.z);
    threeObj.visible = data.visible !== false;

    // 3. Assemble full metadata
    const fullData: Scada3dObject = {
      id,
      name,
      assetId,
      assetType,
      assetUri: data.assetUri,
      symbolId: data.symbolId,
      parentId: data.parentId || null,
      childrenIds: data.childrenIds || [],
      isGroup: data.isGroup || false,
      locked: data.locked || false,
      visible: data.visible !== false,
      transform: {
        position: { x: pos.x, y: pos.y, z: pos.z },
        rotation: { x: rot.x, y: rot.y, z: rot.z },
        scale: { x: scl.x, y: scl.y, z: scl.z }
      },
      materialPreset: data.materialPreset || 'painted_steel_blue',
      customColor: data.customColor,
      customRoughness: data.customRoughness,
      customMetalness: data.customMetalness,
      opacity: data.opacity,
      bindings: data.bindings || [],
      linkedDashboardId: data.linkedDashboardId,
      equipmentDescription: data.equipmentDescription,
      tagGroup: data.tagGroup
    };

    this.applyAppearanceToThreeObject(threeObj, fullData);

    this.sceneEquipmentGroup.add(threeObj);
    threeObj.updateMatrixWorld(true);
    this.objectsMap.set(id, { data: fullData, threeObject: threeObj });
    this.cachedObjectsData = null;

    if (pendingAsyncLoad === 'cad' && data.assetUri) {
      const cadKey = data.assetUri.replace('idb://cad/', '');
      CadStorage.loadModelGroup(cadKey).then(loaded => {
        if (!loaded) return;
        const currentEntry = this.objectsMap.get(id);
        if (!currentEntry || currentEntry.threeObject !== threeObj) return;
        Object3DManager.registerCustomModel(assetId, loaded.clone(true));
        this.replaceObjectVisual(id, loaded);
      });
    } else if (pendingAsyncLoad === 'glb' && data.assetUri) {
      this.assetManager.loadModel(data.assetUri).then(loaded => {
        const currentEntry = this.objectsMap.get(id);
        if (!currentEntry || currentEntry.threeObject !== threeObj) return;
        Object3DManager.registerCustomModel(assetId, loaded.clone(true));
        this.replaceObjectVisual(id, loaded);
      }).catch(() => {});
    }

    return threeObj;
  }

  private replaceObjectVisual(id: string, replacement: THREE.Object3D): void {
    const entry = this.objectsMap.get(id);
    if (!entry) return;
    const oldObj = entry.threeObject;
    this.markObjectSharedGeometries(replacement);
    replacement.name = id;
    replacement.userData = {
      ...replacement.userData,
      scadaObjectId: id,
      isEquipmentRoot: true,
      assetId: entry.data.assetId,
      locked: !!entry.data.locked
    };
    const t = entry.data.transform;
    replacement.position.set(t.position.x, t.position.y, t.position.z);
    replacement.rotation.set(
      THREE.MathUtils.degToRad(t.rotation.x),
      THREE.MathUtils.degToRad(t.rotation.y),
      THREE.MathUtils.degToRad(t.rotation.z)
    );
    replacement.scale.set(t.scale.x, t.scale.y, t.scale.z);
    replacement.visible = entry.data.visible !== false;
    this.applyAppearanceToThreeObject(replacement, entry.data);

    this.sceneEquipmentGroup.remove(oldObj);
    this.disposeObjectResources(oldObj);
    this.sceneEquipmentGroup.add(replacement);
    replacement.updateMatrixWorld(true);
    entry.threeObject = replacement;
    this.onAsyncModelLoadedCallbacks.forEach(cb => cb(id, replacement));
  }

  /**
   * Removes an object from the scene by ID.
   */
  public removeObject(id: string): void {
    const entry = this.objectsMap.get(id);
    if (!entry) return;

    this.sceneEquipmentGroup.remove(entry.threeObject);
    this.disposeObjectResources(entry.threeObject);

    this.objectsMap.delete(id);
    this.cachedObjectsData = null;
  }

  /**
   * Updates only metadata during active gizmo dragging (avoids mid-drag rounding jitter).
   */
  public updateTransformMetadataOnly(id: string, transform: ObjectTransformData): void {
    const entry = this.objectsMap.get(id);
    if (!entry) return;
    entry.data.transform = transform;
  }

  /**
   * Updates an object's spatial transformation from gizmo end or numeric properties.
   */
  public updateTransform(id: string, transform: ObjectTransformData): void {
    const entry = this.objectsMap.get(id);
    if (!entry) return;

    entry.data.transform = transform;
    entry.threeObject.position.set(transform.position.x, transform.position.y, transform.position.z);
    entry.threeObject.rotation.set(
      THREE.MathUtils.degToRad(transform.rotation.x),
      THREE.MathUtils.degToRad(transform.rotation.y),
      THREE.MathUtils.degToRad(transform.rotation.z)
    );
    entry.threeObject.scale.set(transform.scale.x, transform.scale.y, transform.scale.z);
  }

  /**
   * Updates object metadata (name, bindings, color, linked screen, appearance).
   */
  public updateObjectData(id: string, updates: Partial<Scada3dObject>): void {
    const entry = this.objectsMap.get(id);
    if (!entry) return;

    entry.data = { ...entry.data, ...updates };
    this.cachedObjectsData = null;

    if (updates.visible !== undefined) {
      entry.threeObject.visible = updates.visible;
    }

    if (updates.locked !== undefined) {
      entry.threeObject.userData.locked = !!updates.locked;
    }

    if (updates.transform) {
      this.updateTransform(id, updates.transform);
    }

    if (
      updates.materialPreset !== undefined ||
      updates.customColor !== undefined ||
      updates.customMetalness !== undefined ||
      updates.customRoughness !== undefined ||
      updates.opacity !== undefined
    ) {
      this.applyAppearanceToThreeObject(entry.threeObject, entry.data);
    }
  }

  public getObject(id: string): THREE.Object3D | undefined {
    return this.objectsMap.get(id)?.threeObject;
  }

  public getObjectData(id: string): Scada3dObject | undefined {
    return this.objectsMap.get(id)?.data;
  }

  public getAllObjectsData(): Scada3dObject[] {
    if (!this.cachedObjectsData) {
      this.cachedObjectsData = Array.from(this.objectsMap.values()).map(v => v.data);
    }
    return this.cachedObjectsData;
  }

  public getThreeObjectByScadaId(id: string): THREE.Object3D | undefined {
    return this.objectsMap.get(id)?.threeObject;
  }

  public getScadaIdFromThreeObject(threeObj: THREE.Object3D): string | null {
    let curr: THREE.Object3D | null = threeObj;
    while (curr) {
      if (curr.userData && curr.userData.scadaObjectId) {
        return curr.userData.scadaObjectId;
      }
      if (curr === this.sceneEquipmentGroup || curr === this.scene) break;
      curr = curr.parent;
    }
    return null;
  }

  /**
   * Clears all objects.
   */
  public clear(): void {
    const ids = Array.from(this.objectsMap.keys());
    ids.forEach(id => this.removeObject(id));
  }

  /**
   * Restores complete scene from serialized data array.
   */
  public syncFromSceneData(objects: Scada3dObject[]): void {
    this.clear();
    if (!objects || !Array.isArray(objects)) return;
    objects.forEach(obj => this.addObject(obj));
  }

  public dispose(): void {
    this.clear();
    this.scene.remove(this.sceneEquipmentGroup);
  }
}
