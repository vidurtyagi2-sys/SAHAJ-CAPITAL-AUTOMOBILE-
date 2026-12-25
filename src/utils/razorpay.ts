import type { BookingRecord } from '../config/siteConfig';

export interface RazorpayResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  notes?: Record<string, string>;
  theme?: { color?: string };
  handler: (response: RazorpayResponse) => void;
  modal?: { ondismiss?: () => void };
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => {
      open: () => void;
      close?: () => void;
      on: (event: string, cb: (res: any) => void) => void;
    };
  }
}

export const PENDING_PAYMENT_DRAFT_KEY = 'sca_pending_payment_draft_v1';
export const LAST_CONFIRMED_BOOKING_KEY = 'sca_last_confirmed_booking_v1';

export interface SavedConfirmedEnvelope {
  booking: BookingRecord;
  savedAt: number;
  verifiedByServer?: boolean;
}

// Cross-browser fetch timeout helper (avoids AbortSignal.timeout issues on older mobile Chrome/WebViews)
export async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs = 30000
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, options);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    try {
      controller.abort();
    } catch {
      // Ignore abort errors
    }
  }, timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function savePendingPaymentDraft(booking: BookingRecord): void {
  try {
    localStorage.setItem(
      PENDING_PAYMENT_DRAFT_KEY,
      JSON.stringify({ booking, savedAt: Date.now() })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function getPendingPaymentDraft(): SavedConfirmedEnvelope | null {
  try {
    const raw = localStorage.getItem(PENDING_PAYMENT_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedConfirmedEnvelope;
    if (!parsed?.booking?.bookingId) return null;
    // Expire drafts older than 2 hours
    if (Date.now() - (parsed.savedAt || 0) > 2 * 60 * 60 * 1000) {
      localStorage.removeItem(PENDING_PAYMENT_DRAFT_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingPaymentDraft(): void {
  try {
    localStorage.removeItem(PENDING_PAYMENT_DRAFT_KEY);
  } catch {
    // Ignore
  }
}

export function saveLastConfirmedBooking(
  booking: BookingRecord,
  verifiedByServer = false
): void {
  try {
    const payload: SavedConfirmedEnvelope = {
      booking,
      savedAt: Date.now(),
      verifiedByServer,
    };
    localStorage.setItem(LAST_CONFIRMED_BOOKING_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function getLastConfirmedBooking(
  maxAgeMs = 60 * 60 * 1000
): SavedConfirmedEnvelope | null {
  try {
    const raw = localStorage.getItem(LAST_CONFIRMED_BOOKING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedConfirmedEnvelope;
    if (!parsed?.booking?.bookingId) return null;
    if (maxAgeMs > 0 && Date.now() - (parsed.savedAt || 0) > maxAgeMs) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearLastConfirmedBooking(): void {
  try {
    localStorage.removeItem(LAST_CONFIRMED_BOOKING_KEY);
  } catch {
    // Ignore
  }
}

export const loadRazorpayScript = (): Promise<boolean> => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(false);
      return;
    }
    if (window.Razorpay) {
      resolve(true);
      return;
    }

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };

    const timer = setTimeout(() => {
      finish(Boolean(window.Razorpay));
    }, 15000);

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => finish(Boolean(window.Razorpay)));
      existing.addEventListener('error', () => finish(false));
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => finish(Boolean(window.Razorpay));
    script.onerror = () => finish(false);
    document.body.appendChild(script);
  });
};

export function getGoogleMapsLocationUrl(lat?: number, lng?: number): string {
  if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
    return `https://www.google.com/maps?q=${lat},${lng}`;
  }
  return '';
}
