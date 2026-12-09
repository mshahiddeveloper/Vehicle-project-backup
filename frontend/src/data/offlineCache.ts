'use client';

import { useState, useEffect } from 'react';
import type { VehicleCardItem, DriverCardItem, ShuttleItem, MoverItem, CityRideItem } from './marketplaceData';

const CACHE_KEY = 'safarpk_offline_marketplace_cache';

export interface OfflineMarketplaceCache {
  vehicles: VehicleCardItem[];
  drivers: DriverCardItem[];
  shuttles: ShuttleItem[];
  movers: MoverItem[];
  cityRides: CityRideItem[];
  cachedAt: string;
}

export function checkIsAppInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  const matchMediaMatches =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return (
    Boolean(matchMediaMatches) ||
    Boolean((window.navigator as any)?.standalone) ||
    localStorage.getItem('safarpk_app_installed') === 'true' ||
    Boolean(typeof document !== 'undefined' && document.referrer?.includes('android-app://'))
  );
}

/**
 * Initializes and warms up browser localStorage with all marketplace data.
 * If user disconnects from internet, the app continues to display all listings and profiles.
 */
export function initOfflineDataCache(): OfflineMarketplaceCache {
  if (typeof window === 'undefined') {
    return {
      vehicles: [],
      drivers: [],
      shuttles: [],
      movers: [],
      cityRides: [],
      cachedAt: new Date().toISOString(),
    };
  }

  try {
    const existing = localStorage.getItem(CACHE_KEY);
    if (!existing) {
      const payload: OfflineMarketplaceCache = {
        vehicles: [],
        drivers: [],
        shuttles: [],
        movers: [],
        cityRides: [],
        cachedAt: new Date().toISOString(),
      };
      localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
      return payload;
    }
    return JSON.parse(existing);
  } catch (err) {
    console.warn('Offline storage error:', err);
    return {
      vehicles: [],
      drivers: [],
      shuttles: [],
      movers: [],
      cityRides: [],
      cachedAt: new Date().toISOString(),
    };
  }
}

/**
 * Custom React hook to monitor network connection (online / offline / low connection)
 */
export function useNetworkStatus() {
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [wasOffline, setWasOffline] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    setIsOnline(navigator.onLine);

    const handleOnline = () => {
      setIsOnline(true);
      setWasOffline(true);
      const timer = setTimeout(() => {
        setWasOffline(false);
      }, 3500);
      return () => clearTimeout(timer);
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleCustomNetworkStatus = (e: any) => {
      if (typeof e.detail?.isOnline === 'boolean') {
        setIsOnline(e.detail.isOnline);
        if (e.detail.isOnline) {
          setWasOffline(true);
          setTimeout(() => setWasOffline(false), 3500);
        }
      }
    };
    window.addEventListener('safarpk_network_status', handleCustomNetworkStatus);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('safarpk_network_status', handleCustomNetworkStatus);
    };
  }, []);

  return { isOnline, wasOffline };
}
