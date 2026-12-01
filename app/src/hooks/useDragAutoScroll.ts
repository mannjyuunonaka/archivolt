import { useEffect, useRef, useCallback } from 'react';

export interface UseDragAutoScrollOptions {
  /** 端からのオートスクロール開始判定距離 (px). デフォルト: 60 */
  edgeThreshold?: number;
  /** 最大スクロール速度 (px/frame). デフォルト: 18 */
  maxSpeed?: number;
  /** 最小スクロール速度 (px/frame). デフォルト: 2 */
  minSpeed?: number;
}

export function useDragAutoScroll<T extends HTMLElement>(
  isDragging: boolean,
  options: UseDragAutoScrollOptions = {}
) {
  const containerRef = useRef<T | null>(null);
  const { edgeThreshold = 60, maxSpeed = 18, minSpeed = 2 } = options;

  const stateRef = useRef({
    speedY: 0,
    speedX: 0,
    rafId: null as number | null,
    isDragging: false,
  });

  // isDragging が変わったときの同期とクリーンアップ
  useEffect(() => {
    stateRef.current.isDragging = isDragging;
    if (!isDragging) {
      if (stateRef.current.rafId !== null) {
        cancelAnimationFrame(stateRef.current.rafId);
        stateRef.current.rafId = null;
      }
      stateRef.current.speedY = 0;
      stateRef.current.speedX = 0;
    }
  }, [isDragging]);

  const stepScroll = useCallback(() => {
    const container = containerRef.current;
    const state = stateRef.current;
    if (!container || !state.isDragging || (state.speedY === 0 && state.speedX === 0)) {
      state.rafId = null;
      return;
    }

    if (state.speedY !== 0) {
      container.scrollTop += state.speedY;
    }
    if (state.speedX !== 0) {
      container.scrollLeft += state.speedX;
    }

    state.rafId = requestAnimationFrame(stepScroll);
  }, []);

  const checkAutoScroll = useCallback(
    (clientX: number, clientY: number) => {
      const container = containerRef.current;
      const state = stateRef.current;
      if (!container || !state.isDragging) return;

      const rect = container.getBoundingClientRect();
      let speedY = 0;

      // 上下端のオートスクロール判定 (コンテナ境界の内側および少し外側)
      if (clientY >= rect.top - 40 && clientY < rect.top + edgeThreshold) {
        // 上端付近：上へスクロール (負の速度)
        const dist = Math.max(0, clientY - rect.top);
        const intensity = Math.max(0, 1 - dist / edgeThreshold);
        speedY = -Math.round(minSpeed + intensity * (maxSpeed - minSpeed));
      } else if (clientY > rect.bottom - edgeThreshold && clientY <= rect.bottom + 40) {
        // 下端付近：下へスクロール (正の速度)
        const dist = Math.max(0, rect.bottom - clientY);
        const intensity = Math.max(0, 1 - dist / edgeThreshold);
        speedY = Math.round(minSpeed + intensity * (maxSpeed - minSpeed));
      }

      state.speedY = speedY;
      if (speedY !== 0 && state.rafId === null) {
        state.rafId = requestAnimationFrame(stepScroll);
      }
    },
    [edgeThreshold, maxSpeed, minSpeed, stepScroll]
  );

  const stopAutoScroll = useCallback(() => {
    const state = stateRef.current;
    state.speedY = 0;
    state.speedX = 0;
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // 1. コンテナ内ホイールスクロール: ドラッグ中もホイールを最優先でコンテナへ反映
    const handleContainerWheel = (e: WheelEvent) => {
      if (stateRef.current.isDragging) {
        e.preventDefault();
        container.scrollTop += e.deltaY;
      }
    };

    // 2. window ホイールスクロール: ドラッグ中にマウスがコンテナ境界内にある場合
    const handleWindowWheel = (e: WheelEvent) => {
      if (!stateRef.current.isDragging) return;
      const rect = container.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        e.preventDefault();
        container.scrollTop += e.deltaY;
      }
    };

    // 3. window dragover: ドラッグ中にカーソルが移動したときの追従判定
    const handleWindowDragOver = (e: DragEvent) => {
      if (!stateRef.current.isDragging) return;
      checkAutoScroll(e.clientX, e.clientY);
    };

    // 4. dragend / drop
    const handleWindowDragEnd = () => {
      stopAutoScroll();
    };

    container.addEventListener('wheel', handleContainerWheel, { passive: false });
    window.addEventListener('wheel', handleWindowWheel, { passive: true });
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragend', handleWindowDragEnd);
    window.addEventListener('drop', handleWindowDragEnd);

    return () => {
      container.removeEventListener('wheel', handleContainerWheel);
      window.removeEventListener('wheel', handleWindowWheel);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragend', handleWindowDragEnd);
      window.removeEventListener('drop', handleWindowDragEnd);
      if (stateRef.current.rafId !== null) {
        cancelAnimationFrame(stateRef.current.rafId);
        stateRef.current.rafId = null;
      }
    };
  }, [checkAutoScroll, stopAutoScroll]);

  return {
    containerRef,
    checkAutoScroll,
    stopAutoScroll,
  };
}
