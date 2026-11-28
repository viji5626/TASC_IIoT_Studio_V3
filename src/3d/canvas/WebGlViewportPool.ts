/**
 * WebGlViewportPool.ts
 * Coordinates concurrent active Three.js WebGL contexts across HMI Canvas 3D panels
 * to prevent Chromium from silently evicting oldest contexts (>8-16 contexts per tab).
 */

interface ViewportSlot {
  panelId: string;
  visible: boolean;
  lastTouchedAt: number;
  onEvict: () => void;
}

class WebGlViewportPoolManager {
  // Keep simultaneous active contexts comfortably below Chromium's 8-16 context cap
  // (also reserving room for 3D Studio + CAD preview modal).
  private readonly MAX_ACTIVE_CONTEXTS = 6;
  private slots: Map<string, ViewportSlot> = new Map();

  public acquire(panelId: string, visible: boolean, onEvict: () => void): void {
    this.slots.set(panelId, {
      panelId,
      visible,
      lastTouchedAt: performance.now(),
      onEvict,
    });
    this.evictIfNeeded(panelId);
  }

  public touch(panelId: string, visible: boolean): void {
    const slot = this.slots.get(panelId);
    if (!slot) return;
    slot.visible = visible;
    slot.lastTouchedAt = performance.now();
  }

  public release(panelId: string): void {
    this.slots.delete(panelId);
  }

  private evictIfNeeded(protectedId: string): void {
    while (this.slots.size > this.MAX_ACTIVE_CONTEXTS) {
      let victim: ViewportSlot | null = null;

      // Prefer evicting off-screen (non-visible) slots first, oldest LRU
      for (const slot of this.slots.values()) {
        if (slot.panelId === protectedId) continue;
        if (!victim) {
          victim = slot;
        } else if (!slot.visible && victim.visible) {
          victim = slot;
        } else if (slot.visible === victim.visible && slot.lastTouchedAt < victim.lastTouchedAt) {
          victim = slot;
        }
      }

      if (!victim) break;
      this.slots.delete(victim.panelId);
      try {
        victim.onEvict();
      } catch {
        // ignore eviction callback errors
      }
    }
  }
}

export const WebGlViewportPool = new WebGlViewportPoolManager();
