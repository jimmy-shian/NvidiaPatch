import { useState, useEffect, useRef, useCallback } from 'react';
import {
  showNativeAdInSlot,
  hideNativeAdInSlot,
  syncNativeAdInSlot,
  onNativeAdHidden
} from '../lib/startup-ad';
import {
  resolveAdBypass,
  createAdBypassBackdoor
} from '../lib/shared/adBypass';

/**
 * Shared native AdMob ad-slot lifecycle & 5s/5-click bypass backdoor hook.
 * Converges duplicated ad slot mounting, height reservation, scroll/resize repositioning,
 * cleanup, and bypass handling across SplashAd and InlineWaitingAd.
 */
export function useNativeAdSlot({
  adUnitKey = 'splash',
  compact = false,
  minHeight = 240,
  active = true,
  shouldRequest = undefined,
  trackPosition = undefined,
  resetConfig = null,
  settleTimeoutMs = 0,
  retryOnNativeHidden = false,
  trackScrollSelector = null,
  onLoaded = null,
  onFallback = null,
  onBypassTrigger = null
} = {}) {
  const isBypassed = resolveAdBypass(resetConfig);
  const [slotHeight, setSlotHeight] = useState(minHeight);
  const [isSettled, setIsSettled] = useState(false);
  const adSlotRef = useRef(null);

  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const onFallbackRef = useRef(onFallback);
  onFallbackRef.current = onFallback;
  const onBypassTriggerRef = useRef(onBypassTrigger);
  onBypassTriggerRef.current = onBypassTrigger;

  const backdoorRef = useRef(null);
  if (!backdoorRef.current) {
    backdoorRef.current = createAdBypassBackdoor({
      onTrigger: () => {
        onBypassTriggerRef.current?.();
      }
    });
  }

  const effectiveActive = Boolean(active) && !isBypassed;
  const effectiveShouldRequest = (shouldRequest !== undefined ? Boolean(shouldRequest) : Boolean(active)) && !isBypassed;
  const effectiveTrackPosition = (trackPosition !== undefined ? Boolean(trackPosition) : Boolean(active)) && !isBypassed;

  // 1. Request native ad placement when slot becomes ready
  useEffect(() => {
    if (!effectiveShouldRequest) return undefined;
    let alive = true;
    let inFlight = false;
    let rafId = 0;

    const waitTimer = settleTimeoutMs > 0
      ? setTimeout(() => {
          if (alive) setIsSettled(true);
        }, settleTimeoutMs)
      : null;

    const request = () => {
      const slot = adSlotRef.current;
      if (!alive || !slot || (retryOnNativeHidden && !slot.isConnected) || inFlight) {
        if (!slot && alive && settleTimeoutMs > 0) setIsSettled(true);
        return;
      }
      inFlight = true;
      showNativeAdInSlot(slot, adUnitKey, compact)
        .then((result) => {
          if (!alive) return;
          if (settleTimeoutMs > 0) setIsSettled(true);
          if (result?.loaded && result?.height) {
            setSlotHeight(Math.max(minHeight, result.height));
            onLoadedRef.current?.(result);
            requestAnimationFrame(() => {
              if (alive && adSlotRef.current && (!retryOnNativeHidden || adSlotRef.current.isConnected)) {
                syncNativeAdInSlot(adSlotRef.current);
              }
            });
          } else {
            inFlight = false;
            setSlotHeight(minHeight);
            onFallbackRef.current?.();
          }
        })
        .catch(() => {
          if (!alive) return;
          if (settleTimeoutMs > 0) setIsSettled(true);
          inFlight = false;
          setSlotHeight(minHeight);
          onFallbackRef.current?.();
        });
    };

    rafId = requestAnimationFrame(request);
    const offHidden = retryOnNativeHidden ? onNativeAdHidden(request) : null;

    return () => {
      alive = false;
      if (waitTimer !== null) clearTimeout(waitTimer);
      cancelAnimationFrame(rafId);
      offHidden?.();
    };
  }, [effectiveShouldRequest, adUnitKey, compact, minHeight, settleTimeoutMs, retryOnNativeHidden]);

  // 2. Hide native overlay whenever slot becomes inactive or unmounts
  useEffect(() => {
    if (!effectiveActive) return undefined;
    return () => {
      hideNativeAdInSlot();
    };
  }, [effectiveActive]);

  // 3. Keep native overlay aligned on viewport resize / scroll / slot resize
  useEffect(() => {
    if (!effectiveTrackPosition) return undefined;
    const slot = adSlotRef.current;
    if (!slot) {
      const onResizeOnly = () => {
        if (adSlotRef.current) syncNativeAdInSlot(adSlotRef.current);
      };
      window.addEventListener('resize', onResizeOnly);
      return () => window.removeEventListener('resize', onResizeOnly);
    }

    if (!trackScrollSelector) {
      const onResize = () => {
        if (adSlotRef.current) syncNativeAdInSlot(adSlotRef.current);
      };
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }

    let raf = 0;
    let lastKey = '';
    const sync = () => {
      raf = 0;
      if (!slot.isConnected) return;
      const rect = slot.getBoundingClientRect();
      const key = `${Math.round(rect.left)}:${Math.round(rect.top)}`;
      if (key === lastKey) return;
      lastKey = key;
      syncNativeAdInSlot(slot);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(sync);
    };

    const scroller = slot.closest(trackScrollSelector);
    scroller?.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    observer?.observe(slot);
    sync();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      scroller?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
    };
  }, [effectiveTrackPosition, trackScrollSelector]);

  const handleBackdoorClick = useCallback(() => {
    backdoorRef.current?.recordClick();
  }, []);

  const hideSlot = useCallback(() => {
    hideNativeAdInSlot();
  }, []);

  return {
    isBypassed,
    adSlotRef,
    slotHeight,
    setSlotHeight,
    isSettled,
    handleBackdoorClick,
    hideSlot
  };
}
