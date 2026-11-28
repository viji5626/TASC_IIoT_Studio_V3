import React, { useRef, useEffect, useCallback, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ProjectLibrary, Scada3dAssembly } from "../library/ProjectLibrary";
import { ScadaBindingAdapter } from "../bindings/ScadaBindingAdapter";
import { Object3DManager } from "../objects/Object3DManager";
// Registers the resolver that builds saved AI assets on demand (load-order safe)
import "../../services/Ai3dAssetService";
import { MaterialManager } from "../core/MaterialManager";
import { Panel } from "../../types";
import { WebGlViewportPool } from "./WebGlViewportPool";

interface HmiCanvas3dViewportProps {
  panel: Panel;
  latestValues: Record<string, { val: any; time?: string }>;
  isRuntimeMode: boolean;
  isSelected?: boolean;
}

const CAM_DIRECTIONS: Record<string, [number, number, number]> = {
  isometric: [0.7, 0.6, 0.7],
  top: [0.001, 1.0, 0.001],
  front: [0, 0.2, 1.0],
  side: [1.0, 0.2, 0],
  right: [1.0, 0.2, 0],
  left: [-1.0, 0.2, 0],
  custom: [0.7, 0.6, 0.7],
};

function assemblyHasContinuousAnimation(asm: Scada3dAssembly | null): boolean {
  if (!asm?.sceneDescriptor?.objects) return false;
  return asm.sceneDescriptor.objects.some(obj =>
    (obj.bindings || []).some(
      b =>
        b.property === "continuous_spin" ||
        b.property === "running" ||
        b.property === "speed" ||
        (b.thresholds && b.thresholds.some(t => t.pulse))
    )
  );
}

export const HmiCanvas3dViewport: React.FC<HmiCanvas3dViewportProps> = ({
  panel,
  latestValues,
  isRuntimeMode,
  isSelected = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orbitRef = useRef<OrbitControls | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const axesRef = useRef<THREE.AxesHelper | null>(null);
  const objManagerRef = useRef<Object3DManager | null>(null);
  const bindingAdapterRef = useRef<ScadaBindingAdapter | null>(null);
  const rafRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(performance.now());
  const isMountedRef = useRef(false);
  const needsRenderRef = useRef(true);
  const isVisibleRef = useRef(true);
  const hasContinuousAnimRef = useRef(false);

  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [isSuspended, setIsSuspended] = useState(false);
  const [missingAssembly, setMissingAssembly] = useState(false);
  const [editOrbitUnlocked, setEditOrbitUnlocked] = useState(false);

  const latestValuesRef = useRef(latestValues);
  const isRuntimeModeRef = useRef(isRuntimeMode);
  const showGridRef = useRef(panel.canvas3dShowGrid !== false);
  const showAxesRef = useRef(panel.canvas3dShowAxes !== false);
  const cameraPresetRef = useRef(panel.canvas3dCameraPreset || "isometric");
  const bgAlphaRef = useRef(panel.canvas3dBgAlpha ?? 0);
  const assemblyIdRef = useRef(panel.canvas3dAssemblyId);

  useEffect(() => {
    latestValuesRef.current = latestValues;
    needsRenderRef.current = true;
    // Wake suspended visible viewports on new telemetry
    if (isSuspended && isVisibleRef.current) {
      setIsSuspended(false);
    }
  }, [latestValues, isSuspended]);

  useEffect(() => {
    if (!isSelected) setEditOrbitUnlocked(false);
  }, [isSelected]);

  const interactive3d = isRuntimeMode
    ? Boolean(panel.canvas3dAllowRuntimeOrbit)
    : (isSelected && editOrbitUnlocked);

  useEffect(() => {
    isRuntimeModeRef.current = isRuntimeMode;
    if (gridRef.current) gridRef.current.visible = !isRuntimeMode && showGridRef.current;
    if (axesRef.current) axesRef.current.visible = !isRuntimeMode && showAxesRef.current;
    if (orbitRef.current) orbitRef.current.enabled = interactive3d;
    needsRenderRef.current = true;
  }, [isRuntimeMode, interactive3d]);

  useEffect(() => {
    showGridRef.current = panel.canvas3dShowGrid !== false;
    showAxesRef.current = panel.canvas3dShowAxes !== false;
    if (gridRef.current) gridRef.current.visible = !isRuntimeModeRef.current && showGridRef.current;
    if (axesRef.current) axesRef.current.visible = !isRuntimeModeRef.current && showAxesRef.current;
    needsRenderRef.current = true;
  }, [panel.canvas3dShowGrid, panel.canvas3dShowAxes]);

  useEffect(() => {
    bgAlphaRef.current = panel.canvas3dBgAlpha ?? 0;
    if (rendererRef.current) {
      rendererRef.current.setClearColor(0x020617, bgAlphaRef.current);
      needsRenderRef.current = true;
    }
  }, [panel.canvas3dBgAlpha]);

  const frameObjects = useCallback(
    (scene: THREE.Scene, camera: THREE.PerspectiveCamera, orbit: OrbitControls | null, presetKey?: string) => {
      const box = new THREE.Box3();
      let hasMeshes = false;
      scene.traverse(child => {
        if (
          child instanceof THREE.Mesh &&
          !child.name.startsWith("__SCADA_") &&
          !child.name.includes("Grid") &&
          !child.name.includes("Axes")
        ) {
          box.expandByObject(child);
          hasMeshes = true;
        }
      });

      const dirArr = CAM_DIRECTIONS[presetKey || cameraPresetRef.current || "isometric"] || CAM_DIRECTIONS.isometric;
      const dir = new THREE.Vector3(dirArr[0], dirArr[1], dirArr[2]).normalize();

      if (hasMeshes && !box.isEmpty()) {
        const center = new THREE.Vector3();
        const sphere = new THREE.Sphere();
        box.getCenter(center);
        box.getBoundingSphere(sphere);

        const dist = Math.max(sphere.radius * 2.6, 5);
        camera.position.copy(center).addScaledVector(dir, dist);
        camera.lookAt(center);
        if (orbit) {
          orbit.target.copy(center);
          orbit.update();
        }
      } else {
        camera.position.copy(dir.multiplyScalar(10));
        camera.lookAt(0, 0, 0);
        if (orbit) {
          orbit.target.set(0, 0, 0);
          orbit.update();
        }
      }
      needsRenderRef.current = true;
    },
    []
  );

  useEffect(() => {
    cameraPresetRef.current = panel.canvas3dCameraPreset || "isometric";
    if (sceneRef.current && cameraRef.current) {
      frameObjects(sceneRef.current, cameraRef.current, orbitRef.current, cameraPresetRef.current);
    }
  }, [panel.canvas3dCameraPreset, frameObjects]);

  const loadAssembly = useCallback(
    (assembly: Scada3dAssembly) => {
      if (!objManagerRef.current || !sceneRef.current || !cameraRef.current) return;
      bindingAdapterRef.current?.resetTransforms();
      objManagerRef.current.syncFromSceneData(assembly.sceneDescriptor.objects);
      hasContinuousAnimRef.current = assemblyHasContinuousAnimation(assembly);
      frameObjects(sceneRef.current, cameraRef.current, orbitRef.current, cameraPresetRef.current);
      setMissingAssembly(false);
      needsRenderRef.current = true;
    },
    [frameObjects]
  );

  // IntersectionObserver pauses offscreen loops and feeds the LRU context pool
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      entries => {
        const visible = entries[0]?.isIntersecting ?? true;
        isVisibleRef.current = visible;
        WebGlViewportPool.touch(panel.panelId, visible);
        if (visible) {
          needsRenderRef.current = true;
          if (isSuspended) setIsSuspended(false);
        }
      },
      { threshold: 0.05 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [panel.panelId, isSuspended]);

  // Mount WebGL renderer (or wake from snapshot hibernation)
  useEffect(() => {
    if (isSuspended) return;
    const container = containerRef.current;
    if (!container || isMountedRef.current) return;
    isMountedRef.current = true;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
      stencil: false
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 400, container.clientHeight || 320);
    renderer.setClearColor(0x020617, bgAlphaRef.current);
    renderer.shadowMap.enabled = false;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const aspect = (container.clientWidth || 400) / Math.max(container.clientHeight || 320, 1);
    const camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 500);
    cameraRef.current = camera;

    scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const dir1 = new THREE.DirectionalLight(0xffffff, 1.4);
    dir1.position.set(10, 15, 10);
    scene.add(dir1);
    const dir2 = new THREE.DirectionalLight(0x93c5fd, 0.7);
    dir2.position.set(-10, 10, -10);
    scene.add(dir2);
    const dir3 = new THREE.DirectionalLight(0xffedd5, 0.5);
    dir3.position.set(-10, -5, 10);
    scene.add(dir3);

    const grid = new THREE.GridHelper(20, 20, 0x334155, 0x1e293b);
    grid.visible = !isRuntimeModeRef.current && showGridRef.current;
    scene.add(grid);
    gridRef.current = grid;

    const axes = new THREE.AxesHelper(2.5);
    axes.visible = !isRuntimeModeRef.current && showAxesRef.current;
    scene.add(axes);
    axesRef.current = axes;

    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.maxPolarAngle = Math.PI / 1.7;
    orbit.enabled = isRuntimeModeRef.current
      ? Boolean(panel.canvas3dAllowRuntimeOrbit)
      : false;
    orbit.addEventListener("change", () => {
      needsRenderRef.current = true;
    });
    orbitRef.current = orbit;

    const matMgr = new MaterialManager();
    const objMgr = new Object3DManager(scene, matMgr);
    objManagerRef.current = objMgr;

    const adapter = new ScadaBindingAdapter();
    adapter.setLatestValuesRef(latestValuesRef);
    bindingAdapterRef.current = adapter;

    const unregisterAsync = objMgr.onAsyncModelLoaded(() => {
      frameObjects(scene, camera, orbit, cameraPresetRef.current);
    });

    if (assemblyIdRef.current) {
      const asm = ProjectLibrary.getById(assemblyIdRef.current);
      if (asm) {
        objMgr.syncFromSceneData(asm.sceneDescriptor.objects);
        hasContinuousAnimRef.current = assemblyHasContinuousAnimation(asm);
        frameObjects(scene, camera, orbit, cameraPresetRef.current);
        setMissingAssembly(false);
      } else {
        setMissingAssembly(true);
      }
    }

    const suspendToSnapshot = () => {
      try {
        renderer.render(scene, camera);
        const url = renderer.domElement.toDataURL("image/png");
        setSnapshotUrl(url);
      } catch {
        // ignore if context already lost
      }
      setIsSuspended(true);
    };

    WebGlViewportPool.acquire(panel.panelId, isVisibleRef.current, suspendToSnapshot);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(rafRef.current);
      setIsSuspended(true);
    };
    const onContextRestored = () => {
      needsRenderRef.current = true;
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost, false);
    renderer.domElement.addEventListener("webglcontextrestored", onContextRestored, false);

    // Initial render immediately so screenshot/display is crisp
    renderer.render(scene, camera);
    setSnapshotUrl(null);
    needsRenderRef.current = false;

    const tick = () => {
      if (!isMountedRef.current) return;
      rafRef.current = requestAnimationFrame(tick);

      if (!isVisibleRef.current || (typeof document !== "undefined" && document.hidden)) {
        return;
      }

      const now = performance.now();
      const delta = Math.min(Math.max((now - lastTimeRef.current) / 1000, 0), 0.1);
      lastTimeRef.current = now;
      if (orbit.enabled) {
        orbit.update();
      }

      const objectsData = objMgr.getAllObjectsData();
      if (objectsData.length > 0 && (hasContinuousAnimRef.current || needsRenderRef.current)) {
        adapter.tick(objectsData, (id: string) => objMgr.getThreeObjectByScadaId(id), delta);
        needsRenderRef.current = true;
      }

      if (needsRenderRef.current) {
        renderer.render(scene, camera);
        if (!hasContinuousAnimRef.current) {
          needsRenderRef.current = false;
        }
      }
    };
    tick();

    const ro = new ResizeObserver(() => {
      if (!container || !rendererRef.current || !cameraRef.current) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      rendererRef.current.setSize(w, h);
      cameraRef.current.aspect = w / Math.max(h, 1);
      cameraRef.current.updateProjectionMatrix();
      needsRenderRef.current = true;
    });
    ro.observe(container);

    return () => {
      isMountedRef.current = false;
      cancelAnimationFrame(rafRef.current);
      WebGlViewportPool.release(panel.panelId);
      unregisterAsync();
      ro.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
      orbit.dispose();
      objMgr.dispose();
      matMgr.dispose();
      grid.dispose();
      axes.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      orbitRef.current = null;
      objManagerRef.current = null;
      bindingAdapterRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuspended]);

  // React to assembly ID change without duplicate initial load
  const prevAssemblyId = useRef<string | undefined>(panel.canvas3dAssemblyId);
  useEffect(() => {
    assemblyIdRef.current = panel.canvas3dAssemblyId;
    if (panel.canvas3dAssemblyId === prevAssemblyId.current) return;
    prevAssemblyId.current = panel.canvas3dAssemblyId;
    if (!panel.canvas3dAssemblyId) {
      objManagerRef.current?.clear();
      setMissingAssembly(false);
      hasContinuousAnimRef.current = false;
      needsRenderRef.current = true;
      return;
    }
    const asm = ProjectLibrary.getById(panel.canvas3dAssemblyId);
    if (asm) {
      loadAssembly(asm);
    } else {
      objManagerRef.current?.clear();
      setMissingAssembly(true);
    }
  }, [panel.canvas3dAssemblyId, loadAssembly]);

  return (
    <div
      className="w-full h-full relative overflow-hidden"
      style={{ background: "transparent" }}
    >
      {/* Dedicated WebGL canvas container (disabled pointer-events during 2D panel drag unless unlocked) */}
      <div
        ref={containerRef}
        className={`w-full h-full ${interactive3d ? "pointer-events-auto" : "pointer-events-none"}`}
        onPointerDown={e => {
          if (interactive3d) e.stopPropagation();
        }}
        onWheel={e => {
          if (interactive3d) e.stopPropagation();
        }}
      />

      {/* Snapshot fallback when off-screen or over WebGL context limit */}
      {isSuspended && snapshotUrl && (
        <img
          src={snapshotUrl}
          alt={panel.panelName || "3D Assembly"}
          className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
          onClick={() => setIsSuspended(false)}
        />
      )}

      {/* Editor chrome — auto-hidden in runtime */}
      {!isRuntimeMode && (
        <>
          <div
            className="absolute inset-0 pointer-events-none z-10"
            style={{ border: "1.5px dashed rgba(56,189,248,0.55)" }}
          />
          <div className="absolute top-0 left-0 z-10 px-2 py-0.5 bg-sky-950/85 border-b border-r border-sky-500/30 rounded-br-lg pointer-events-none select-none">
            <span className="text-[10px] font-bold text-sky-400 font-mono tracking-wide flex items-center gap-1">
              <i className="fas fa-cube text-[9px]"></i>3D Canvas
            </span>
          </div>
          {isSelected && (
            <>
              <div className="absolute inset-0 pointer-events-none z-10 ring-2 ring-sky-400/70" />
              <button
                type="button"
                onMouseDown={e => e.stopPropagation()}
                onClick={e => {
                  e.stopPropagation();
                  setEditOrbitUnlocked(prev => !prev);
                }}
                className={`absolute top-1.5 right-1.5 z-30 px-2 py-0.5 rounded text-[10px] font-bold border shadow-md transition-colors cursor-pointer ${editOrbitUnlocked
                    ? "bg-sky-600 text-white border-sky-400"
                    : "bg-slate-900/90 text-slate-300 border-slate-700 hover:border-sky-500"
                  }`}
                title="Toggle 3D Camera Orbit inside this widget (locks 2D dragging while active)"
              >
                <i className="fas fa-arrows-rotate mr-1"></i>
                {editOrbitUnlocked ? "Orbit Active" : "Orbit 3D"}
              </button>
            </>
          )}
        </>
      )}

      {/* Empty or missing assembly placeholder */}
      {!panel.canvas3dAssemblyId && !isRuntimeMode && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 pointer-events-none select-none">
          <i className="fas fa-cube text-slate-600 text-3xl"></i>
          <p className="text-slate-500 text-xs font-semibold">No 3D Assembly Loaded</p>
          <p className="text-slate-600 text-[10px]">Right-click -&gt; Import from Library</p>
        </div>
      )}

      {missingAssembly && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 bg-slate-950/80 pointer-events-none select-none p-3 text-center">
          <i className="fas fa-triangle-exclamation text-amber-400 text-2xl"></i>
          <p className="text-amber-300 text-xs font-semibold">Missing 3D Assembly</p>
          <p className="text-slate-400 text-[10px] font-mono break-all">{panel.canvas3dAssemblyId}</p>
        </div>
      )}
    </div>
  );
};

export default HmiCanvas3dViewport;
