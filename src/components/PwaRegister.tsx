'use client';

import { useEffect } from 'react';

export function PwaRegister() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    // Only register Service Worker in production builds to avoid interfering with Next.js HMR
    if (process.env.NODE_ENV !== 'production') {
      return;
    }

    navigator.serviceWorker
      .register('/sw.js')
      .catch((err) => console.error('Service Worker registration failed:', err));
  }, []);

  return null;
}