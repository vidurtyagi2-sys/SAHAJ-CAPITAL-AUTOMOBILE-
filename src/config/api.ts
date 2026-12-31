import {
  AssignedMechanic,
  BookingRecord,
  BookingPushAlert,
  BookingStatus,
  CustomerAccount,
  MechanicRecord,
  StaffAccount,
  SocialLinks,
  BUSINESS_CONFIG,
  INITIAL_MECHANICS,
} from './siteConfig';
import { rtdb, db } from '../firebase';
import { fetchWithTimeout } from '../utils/razorpay';
import {
  ref,
  set,
  get,
  update,
  remove,
  onValue,
  Unsubscribe,
} from 'firebase/database';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
} from 'firebase/firestore';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'https://sca-service-backend.onrender.com'
).replace(/\/+$/, '');

const STORAGE_KEY = 'sahaj_capital_automobile_bookings_v1';
const PUSH_NOTIFICATIONS_KEY = 'sca_admin_push_notifications_v1';
const MECHANICS_KEY = 'sahaj_capital_automobile_mechanics_v1';
const STAFF_KEY = 'sca_service_staff_accounts_v1';
const SOCIAL_KEY = 'sahaj_capital_social_links_v1';
const CUSTOMERS_KEY = 'sca_registered_customers_v1';
const INVOICE_SETTINGS_KEY = 'sca_invoice_settings_v1';
let lastBackendWakeMs = 0;

export interface InvoiceSettings {
  signatoryStampUrl?: string;
  updatedAt?: number;
}

export interface BootstrapResponse {
  success: boolean;
  bookings: BookingRecord[];
  notifications: BookingPushAlert[];
  mechanics: MechanicRecord[];
  staffAccounts: StaffAccount[];
  socialLinks: SocialLinks;
}

export interface VerifyPaymentPayload {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  bookingRef: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  bikeModel: string;
  registrationNumber?: string;
  serviceName: string;
  packagePrice: number;
  baseAmount?: number;
  gstRate?: number;
  gstAmount?: number;
  totalAmount?: number;
  slotDate: string;
  slotTime: string;
  address: string;
  locationMapUrl?: string;
}

// Helpers for localStorage fallback
function getLocalItem<T>(key: string, fallback: T): T {
  try {
    const val = localStorage.getItem(key);
    if (val) return JSON.parse(val);
  } catch {
    // Ignore
  }
  return fallback;
}

function setLocalItem(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore quota errors
  }
}

// Firebase RTDB rejects objects containing undefined properties
function cleanForFirebase<T extends Record<string, any>>(obj: T): T {
  const cleaned: any = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        cleaned[key] = cleanForFirebase(value);
      } else {
        cleaned[key] = value;
      }
    }
  }
  return cleaned;
}

function withTimeout<T>(promise: Promise<T>, ms = 6000, label = 'timeout'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function snapshotToArray<T>(snapshotVal: unknown): T[] {
  if (!snapshotVal) return [];
  if (Array.isArray(snapshotVal)) return snapshotVal.filter(Boolean);
  if (typeof snapshotVal === 'object') {
    return Object.values(snapshotVal as Record<string, T>).filter(Boolean);
  }
  return [];
}

const normalizeEmail = (email?: string): string =>
  typeof email === 'string' ? email.trim().toLowerCase() : '';

const normalizePhone = (phone?: string): string =>
  typeof phone === 'string' ? phone.replace(/\D/g, '').slice(-10) : '';

const isAdvancedStatus = (status?: BookingStatus): boolean =>
  status === 'In Progress' || status === 'Completed' || status === 'Cancelled';

const getMechanicTimestamp = (b: BookingRecord): number => {
  const raw = b.assignedMechanic?.assignedAt;
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
};

const hasMechanicInfo = (b: BookingRecord): boolean =>
  Boolean(b.assignedMechanic?.name || b.assignedMechanicName);

// Merge two copies of the same booking (e.g. RTDB + Firestore) without losing mechanic or payment updates
function mergeBookingRecords(a: BookingRecord, b: BookingRecord): BookingRecord {
  const aMechTs = getMechanicTimestamp(a);
  const bMechTs = getMechanicTimestamp(b);
  const aHasMech = hasMechanicInfo(a);
  const bHasMech = hasMechanicInfo(b);

  // Pick the base with the richest/newest mechanic info
  let primary = b;
  let secondary = a;
  if (aHasMech && !bHasMech) {
    primary = a;
    secondary = b;
  } else if (aHasMech && bHasMech && aMechTs > bMechTs) {
    primary = a;
    secondary = b;
  }

  const assignedMechanic: AssignedMechanic | undefined =
    aMechTs > bMechTs
      ? a.assignedMechanic || b.assignedMechanic
      : b.assignedMechanic || a.assignedMechanic;

  const isPaid = a.paymentStatus === 'Paid' || b.paymentStatus === 'Paid';
  const paymentSource = b.paymentStatus === 'Paid' ? b : a;

  const mergedStatus: BookingStatus = (() => {
    if (isAdvancedStatus(primary.status)) return primary.status;
    if (isAdvancedStatus(secondary.status)) return secondary.status;
    if (assignedMechanic?.name || primary.assignedMechanicName || secondary.assignedMechanicName) {
      if (
        !primary.status ||
        primary.status === 'New' ||
        primary.status === 'Confirmed' ||
        primary.status === 'Assigned'
      ) {
        return 'Mechanic Assigned';
      }
    }
    return primary.status || secondary.status;
  })();

  return {
    ...secondary,
    ...primary,
    assignedMechanic,
    assignedMechanicId: primary.assignedMechanicId || secondary.assignedMechanicId,
    assignedMechanicName:
      assignedMechanic?.name ||
      primary.assignedMechanicName ||
      secondary.assignedMechanicName,
    assignedMechanicPhone:
      assignedMechanic?.phone ||
      primary.assignedMechanicPhone ||
      secondary.assignedMechanicPhone,
    paymentStatus: isPaid ? 'Paid' : primary.paymentStatus || secondary.paymentStatus,
    paymentMethod: isPaid
      ? paymentSource.paymentMethod || 'Online (Razorpay)'
      : primary.paymentMethod || secondary.paymentMethod,
    paymentId: isPaid
      ? paymentSource.paymentId || primary.paymentId || secondary.paymentId
      : primary.paymentId || secondary.paymentId,
    paidAt: isPaid
      ? paymentSource.paidAt || primary.paidAt || secondary.paidAt
      : primary.paidAt || secondary.paidAt,
    status: mergedStatus,
  };
}

function mergeBookingLists(...lists: BookingRecord[][]): BookingRecord[] {
  const map = new Map<string, BookingRecord>();
  for (const list of lists) {
    for (const item of list) {
      if (!item?.bookingId) continue;
      const key = item.bookingId.toUpperCase();
      const existing = map.get(key);
      map.set(key, existing ? mergeBookingRecords(existing, item) : item);
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    (b.bookingId || '').localeCompare(a.bookingId || '')
  );
}

function matchesCustomerBooking(
  b: BookingRecord,
  email?: string,
  customerId?: string,
  phoneNumber?: string
): boolean {
  const cleanEmail = normalizeEmail(email);
  const cleanPhone = normalizePhone(phoneNumber);
  if (customerId && b.customerId && b.customerId === customerId) return true;
  if (cleanEmail && normalizeEmail(b.customerEmail) === cleanEmail) return true;
  if (cleanPhone.length === 10 && normalizePhone(b.phoneNumber) === cleanPhone) {
    return true;
  }
  return false;
}


export const api = {
  // Bootstrap initial state: fetches directly from Firebase Realtime Database
  async getBootstrap(): Promise<BootstrapResponse> {
    try {
      if (rtdb) {
        const rootRef = ref(rtdb);
        const [bookingsSnap, notifsSnap, mechsSnap, staffSnap, socialSnap] = await Promise.all([
          get(ref(rtdb, 'bookings')).catch(() => null),
          get(ref(rtdb, 'notifications')).catch(() => null),
          get(ref(rtdb, 'mechanics')).catch(() => null),
          get(ref(rtdb, 'staff')).catch(() => null),
          get(ref(rtdb, 'settings/social')).catch(() => null),
        ]);

        const bookings = bookingsSnap?.exists()
          ? snapshotToArray<BookingRecord>(bookingsSnap.val())
          : getLocalItem<BookingRecord[]>(STORAGE_KEY, []);

        const notifications = notifsSnap?.exists()
          ? snapshotToArray<BookingPushAlert>(notifsSnap.val()).sort(
              (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
            )
          : getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);

        const mechanics = mechsSnap?.exists()
          ? snapshotToArray<MechanicRecord>(mechsSnap.val())
          : getLocalItem<MechanicRecord[]>(MECHANICS_KEY, INITIAL_MECHANICS);

        const staffAccounts = staffSnap?.exists()
          ? snapshotToArray<StaffAccount>(staffSnap.val())
          : getLocalItem<StaffAccount[]>(STAFF_KEY, []);

        const socialLinks = socialSnap?.exists()
          ? (socialSnap.val() as SocialLinks)
          : getLocalItem<SocialLinks>(SOCIAL_KEY, BUSINESS_CONFIG.socialLinks);

        // Update local caches
        setLocalItem(STORAGE_KEY, bookings);
        setLocalItem(PUSH_NOTIFICATIONS_KEY, notifications);
        setLocalItem(MECHANICS_KEY, mechanics.length > 0 ? mechanics : INITIAL_MECHANICS);
        setLocalItem(STAFF_KEY, staffAccounts);
        setLocalItem(SOCIAL_KEY, socialLinks);

        return {
          success: true,
          bookings,
          notifications,
          mechanics: mechanics.length > 0 ? mechanics : INITIAL_MECHANICS,
          staffAccounts,
          socialLinks,
        };
      }
    } catch (err) {
      console.warn('Firebase RTDB getBootstrap fallback:', err);
    }

    return {
      success: true,
      bookings: getLocalItem<BookingRecord[]>(STORAGE_KEY, []),
      notifications: getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []),
      mechanics: getLocalItem<MechanicRecord[]>(MECHANICS_KEY, INITIAL_MECHANICS),
      staffAccounts: getLocalItem<StaffAccount[]>(STAFF_KEY, []),
      socialLinks: getLocalItem<SocialLinks>(SOCIAL_KEY, BUSINESS_CONFIG.socialLinks),
    };
  },

  // Customer authentication synced to Firebase Realtime Database
  async customerAuth(
    name: string,
    email: string,
    phone?: string
  ): Promise<{ success: boolean; customer: CustomerAccount }> {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = (name || '').trim();
    const cleanPhone = (phone || '').trim();

    const nowStr = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    let customer: CustomerAccount | null = null;

    // Check Firebase Realtime Database first
    try {
      if (rtdb) {
        const custSnap = await get(ref(rtdb, 'customers'));
        if (custSnap.exists()) {
          const allCusts = snapshotToArray<CustomerAccount>(custSnap.val());
          const found = allCusts.find((c) => c.email.toLowerCase() === cleanEmail);
          if (found) {
            customer = { ...found };
            if (cleanName && (!customer.name || customer.name !== cleanName)) {
              customer.name = cleanName;
            }
            if (cleanPhone) {
              customer.phoneNumber = cleanPhone;
            }
            customer.loggedInAt = nowStr;
          }
        }
      }
    } catch (err) {
      console.warn('Firebase RTDB customer lookup error:', err);
    }

    // If not found in RTDB, check localStorage
    if (!customer) {
      const customers = getLocalItem<CustomerAccount[]>(CUSTOMERS_KEY, []);
      const foundLocal = customers.find((c) => c.email.toLowerCase() === cleanEmail);
      if (foundLocal) {
        customer = { ...foundLocal };
        if (cleanName && (!customer.name || customer.name !== cleanName)) {
          customer.name = cleanName;
        }
        if (cleanPhone) {
          customer.phoneNumber = cleanPhone;
        }
        customer.loggedInAt = nowStr;
      }
    }

    // If still not found, create new Customer Account
    if (!customer) {
      const randomDigits = Math.floor(1000 + Math.random() * 9000);
      const derivedName =
        cleanName ||
        cleanEmail
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());

      customer = {
        id: `SCA-CUST-${randomDigits}`,
        name: derivedName,
        email: cleanEmail,
        phoneNumber: cleanPhone || undefined,
        loggedInAt: nowStr,
      };
    }

    // Persist to Firebase Realtime Database
    try {
      if (rtdb && customer.id) {
        const sanitized = cleanForFirebase(customer);
        await set(ref(rtdb, `customers/${customer.id}`), sanitized);
      }
    } catch (err) {
      console.warn('Firebase RTDB customer save error:', err);
    }

    // Also sync to Firestore and local storage
    try {
      if (db && customer.id) {
        setDoc(doc(db, 'customers', customer.id), cleanForFirebase(customer), { merge: true }).catch(() => {});
      }
    } catch {
      // Safe fallback
    }

    const customers = getLocalItem<CustomerAccount[]>(CUSTOMERS_KEY, []);
    const updated = [customer, ...customers.filter((c) => c.email.toLowerCase() !== cleanEmail)];
    setLocalItem(CUSTOMERS_KEY, updated);

    return { success: true, customer };
  },

  // Get customer specific bookings merged across Firebase RTDB, Firestore, and local cache
  async getCustomerBookings(
    email?: string,
    customerId?: string,
    phoneNumber?: string
  ): Promise<BookingRecord[]> {
    const cleanEmail = normalizeEmail(email);
    const rtdbList: BookingRecord[] = [];
    const fsList: BookingRecord[] = [];

    try {
      if (rtdb) {
        const snap = await get(ref(rtdb, 'bookings'));
        if (snap.exists()) {
          const all = snapshotToArray<BookingRecord>(snap.val());
          rtdbList.push(
            ...all.filter((b) =>
              matchesCustomerBooking(b, cleanEmail, customerId, phoneNumber)
            )
          );
        }
      }
    } catch (err) {
      console.warn('Firebase RTDB getCustomerBookings error:', err);
    }

    try {
      if (db && cleanEmail) {
        const q = query(
          collection(db, 'bookings'),
          where('customerEmail', '==', cleanEmail)
        );
        const snap = await getDocs(q);
        snap.forEach((d) => {
          fsList.push(d.data() as BookingRecord);
        });
      }
    } catch (err) {
      console.warn('Firestore getCustomerBookings error:', err);
    }

    const localMatches = getLocalItem<BookingRecord[]>(STORAGE_KEY, []).filter((b) =>
      matchesCustomerBooking(b, cleanEmail, customerId, phoneNumber)
    );

    return mergeBookingLists(localMatches, fsList, rtdbList);
  },

  // Get all bookings (admin view) from Firebase Realtime Database
  async getBookings(): Promise<BookingRecord[]> {
    try {
      if (rtdb) {
        const snap = await get(ref(rtdb, 'bookings'));
        if (snap.exists()) {
          const list = snapshotToArray<BookingRecord>(snap.val());
          return list.sort((a, b) => (b.bookingId || '').localeCompare(a.bookingId || ''));
        }
      }
    } catch (err) {
      console.warn('Firebase RTDB getBookings error:', err);
    }

    return getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
  },

  // Create real service booking atomically in Firestore + RTDB under `bookings/{bookingId}` (zero duplicate bookings)
  async createBooking(
    booking: Partial<BookingRecord>
  ): Promise<{
    success: boolean;
    booking: BookingRecord;
    notification: BookingPushAlert;
    duplicate?: boolean;
  }> {
    const bookingId = (booking.bookingId || `SRV-${Date.now()}`).trim();
    const createdDate =
      booking.createdDate ||
      new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

    const newBooking: BookingRecord = {
      bookingId,
      customerId: booking.customerId,
      customerName: (booking.customerName || 'Customer').trim(),
      customerEmail: normalizeEmail(booking.customerEmail) || undefined,
      phoneNumber: normalizePhone(booking.phoneNumber) || booking.phoneNumber || '',
      vehicleType: booking.vehicleType || 'Motorcycle',
      brand: booking.brand || 'Vehicle',
      model: booking.model || 'Model',
      registrationNumber: (booking.registrationNumber || '').toUpperCase(),
      service: booking.service || 'General Service',
      packageId: booking.packageId || 'basic-bike-service',
      packageName: booking.packageName || 'Service Package',
      packagePrice: Number(booking.packagePrice) || 0,
      date: booking.date || new Date().toISOString().split('T')[0],
      time: booking.time || '9 AM - 11 AM',
      address: booking.address || '',
      customerLocation: booking.customerLocation,
      specialRequest: booking.specialRequest || 'None',
      status: booking.status || 'Confirmed',
      createdDate,
      paymentId: booking.paymentId,
      orderId: booking.orderId,
      paymentStatus: booking.paymentStatus || (booking.paymentId ? 'Paid' : 'Pending'),
      paymentMethod: booking.paymentMethod || (booking.paymentId ? 'Online (Razorpay)' : 'Pay After Service'),
      paidAt: booking.paidAt,
      baseAmount: booking.baseAmount,
      gstRate: booking.gstRate,
      gstAmount: booking.gstAmount,
      totalAmount: booking.totalAmount,
      isDeleted: false,
      assignedMechanic: booking.assignedMechanic,
    };

    // Deterministic notification ID prevents duplicate push alerts on retry/double-click
    const alertId = `alert-${bookingId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    const alert: BookingPushAlert = {
      id: alertId,
      bookingId: newBooking.bookingId,
      customerId: newBooking.customerId,
      customerName: newBooking.customerName,
      customerEmail: newBooking.customerEmail,
      phoneNumber: newBooking.phoneNumber,
      vehicle: `${newBooking.brand} ${newBooking.model} (${newBooking.vehicleType})`,
      service: newBooking.service,
      packageName: newBooking.packageName,
      packagePrice: newBooking.packagePrice,
      date: newBooking.date,
      time: newBooking.time,
      address: newBooking.address,
      timestamp: Date.now(),
      timeDisplay: 'Just now',
      isRead: false,
    };

    const cleanBooking = cleanForFirebase(newBooking);
    const cleanAlert = cleanForFirebase(alert);
    let resolvedBooking: BookingRecord = newBooking;
    let duplicateDetected = false;

    // 1. Atomic Firestore transaction check + parallel RTDB write (fast timeout so customer never hangs)
    const firestoreTxTask =
      db && bookingId
        ? withTimeout(
            runTransaction(db, async (tx) => {
              const bookingRef = doc(db, 'bookings', bookingId);
              const existingSnap = await tx.get(bookingRef);
              if (existingSnap.exists()) {
                const existingData = existingSnap.data() as BookingRecord;
                // Only merge if upgrading an existing Pending booking to Paid on the same Order ID
                if (
                  existingData.paymentStatus !== 'Paid' &&
                  cleanBooking.paymentStatus === 'Paid'
                ) {
                  const upgraded = cleanForFirebase({
                    ...existingData,
                    paymentStatus: 'Paid',
                    paymentMethod: cleanBooking.paymentMethod || 'Online (Razorpay)',
                    paymentId: cleanBooking.paymentId || existingData.paymentId,
                    orderId: cleanBooking.orderId || existingData.orderId,
                    paidAt: cleanBooking.paidAt || new Date().toISOString(),
                    firestoreSyncedAt: new Date().toISOString(),
                  });
                  tx.set(bookingRef, upgraded, { merge: true });
                  return { booking: upgraded as BookingRecord, duplicate: true };
                }
                return { booking: existingData, duplicate: true };
              }
              tx.set(bookingRef, {
                ...cleanBooking,
                firestoreSyncedAt: new Date().toISOString(),
              });
              return { booking: newBooking, duplicate: false };
            }),
            5500,
            'Firestore transaction timeout'
          )
        : Promise.resolve({ booking: newBooking, duplicate: false });

    const rtdbTask = rtdb
      ? withTimeout(
          (async () => {
            const snap = await get(ref(rtdb, `bookings/${bookingId}`)).catch(() => null);
            if (snap?.exists()) {
              const existing = snap.val() as BookingRecord;
              if (
                existing.paymentStatus !== 'Paid' &&
                cleanBooking.paymentStatus === 'Paid'
              ) {
                await update(
                  ref(rtdb, `bookings/${bookingId}`),
                  cleanForFirebase({
                    paymentStatus: 'Paid',
                    paymentMethod: cleanBooking.paymentMethod || 'Online (Razorpay)',
                    paymentId: cleanBooking.paymentId || existing.paymentId,
                    orderId: cleanBooking.orderId || existing.orderId,
                    paidAt: cleanBooking.paidAt || new Date().toISOString(),
                  })
                );
              }
              return { duplicate: true, booking: existing };
            }
            await Promise.all([
              set(ref(rtdb, `bookings/${bookingId}`), cleanBooking),
              set(ref(rtdb, `notifications/${alertId}`), cleanAlert),
            ]);
            return { duplicate: false, booking: newBooking };
          })(),
          5500,
          'RTDB createBooking timeout'
        )
      : Promise.resolve({ duplicate: false, booking: newBooking });

    const [fsRes, rtdbRes] = await Promise.allSettled([firestoreTxTask, rtdbTask]);

    if (fsRes.status === 'fulfilled') {
      resolvedBooking = { ...newBooking, ...fsRes.value.booking };
      if (fsRes.value.duplicate) duplicateDetected = true;
    } else if (rtdbRes.status === 'fulfilled') {
      resolvedBooking = { ...newBooking, ...rtdbRes.value.booking };
      if (rtdbRes.value.duplicate) duplicateDetected = true;
    }

    if (fsRes.status === 'rejected') {
      console.warn('Firestore createBooking transaction warning:', fsRes.reason);
    }
    if (rtdbRes.status === 'rejected') {
      console.warn('RTDB createBooking warning:', rtdbRes.reason);
    }

    // 2. Keep localStorage cache lightweight (max 30 recent items so phone RAM/storage never bloats)
    const currentBookings = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    setLocalItem(
      STORAGE_KEY,
      [
        resolvedBooking,
        ...currentBookings.filter((b) => b.bookingId !== resolvedBooking.bookingId),
      ].slice(0, 30)
    );

    const currentAlerts = getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
    setLocalItem(
      PUSH_NOTIFICATIONS_KEY,
      [
        alert,
        ...currentAlerts.filter(
          (n) => n.id !== alertId && n.bookingId !== resolvedBooking.bookingId
        ),
      ].slice(0, 30)
    );

    return {
      success: true,
      booking: resolvedBooking,
      notification: alert,
      duplicate: duplicateDetected,
    };
  },

  // Update booking status in Firebase Realtime Database
  async updateBookingStatus(bookingId: string, status: BookingStatus): Promise<boolean> {
    try {
      if (rtdb && bookingId) {
        await update(ref(rtdb, `bookings/${bookingId}`), { status });
      }
    } catch (err) {
      console.warn('Firebase RTDB updateBookingStatus error:', err);
    }

    try {
      if (db && bookingId) {
        setDoc(doc(db, 'bookings', bookingId), { status }, { merge: true }).catch(() => {});
      }
    } catch {
      // Ignore
    }

    const current = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    const updated = current.map((b) => (b.bookingId === bookingId ? { ...b, status } : b));
    setLocalItem(STORAGE_KEY, updated);
    return true;
  },

  // Assign mechanic to booking in BOTH Firebase RTDB and Firestore (with full assignedMechanic object)
  async assignMechanic(bookingId: string, mechanicId: string): Promise<boolean> {
    let mechanics = getLocalItem<MechanicRecord[]>(MECHANICS_KEY, INITIAL_MECHANICS);
    if (!mechanics.find((m) => m.id === mechanicId) && rtdb) {
      try {
        const mechSnap = await get(ref(rtdb, 'mechanics'));
        if (mechSnap.exists()) {
          const remoteMechs = snapshotToArray<MechanicRecord>(mechSnap.val());
          if (remoteMechs.length > 0) mechanics = remoteMechs;
        }
      } catch {
        // Fallback to local mechanics
      }
    }
    const mech = mechanics.find((m) => m.id === mechanicId);

    const assignedMechanicObj: AssignedMechanic | undefined = mech
      ? cleanForFirebase({
          name: mech.name.trim(),
          phone: normalizePhone(mech.phoneNumber) || mech.phoneNumber.trim(),
          experience: mech.experienceYears?.trim() || undefined,
          assignedAt: new Date().toISOString(),
        })
      : undefined;

    let currentStatus: BookingStatus = 'Confirmed';
    try {
      if (rtdb && bookingId) {
        const snap = await withTimeout(
          get(ref(rtdb, `bookings/${bookingId}`)),
          3500,
          'RTDB status lookup timeout'
        );
        if (snap.exists() && snap.val()?.status) {
          currentStatus = snap.val().status as BookingStatus;
        }
      }
    } catch {
      // Proceed immediately with fallback status
    }

    const nextStatus: BookingStatus = mech
      ? isAdvancedStatus(currentStatus)
        ? currentStatus
        : 'Mechanic Assigned'
      : currentStatus;

    const patch = mech
      ? cleanForFirebase({
          assignedMechanic: assignedMechanicObj,
          assignedMechanicId: mech.id,
          assignedMechanicName: assignedMechanicObj!.name,
          assignedMechanicPhone: assignedMechanicObj!.phone,
          status: nextStatus,
        })
      : {
          assignedMechanic: null,
          assignedMechanicId: null,
          assignedMechanicName: null,
          assignedMechanicPhone: null,
          status: nextStatus,
        };

    await Promise.allSettled([
      rtdb && bookingId
        ? withTimeout(
            update(ref(rtdb, `bookings/${bookingId}`), patch),
            6000,
            'RTDB update timeout'
          )
        : Promise.resolve(),
      db && bookingId
        ? withTimeout(
            setDoc(doc(db, 'bookings', bookingId), patch, { merge: true }),
            5000,
            'Firestore update timeout'
          )
        : Promise.resolve(),
    ]);

    const current = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    const updated = current.map((b) => {
      if (b.bookingId === bookingId) {
        return {
          ...b,
          assignedMechanic: assignedMechanicObj,
          assignedMechanicId: mech ? mech.id : undefined,
          assignedMechanicName: assignedMechanicObj ? assignedMechanicObj.name : undefined,
          assignedMechanicPhone: assignedMechanicObj ? assignedMechanicObj.phone : undefined,
          status: mech && !isAdvancedStatus(b.status) ? ('Mechanic Assigned' as BookingStatus) : b.status,
        };
      }
      return b;
    });
    setLocalItem(STORAGE_KEY, updated);

    const notifs = getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
    const updatedNotifs = notifs.map((n) =>
      n.bookingId === bookingId
        ? { ...n, assignedMechanicName: mech ? mech.name : undefined }
        : n
    );
    setLocalItem(PUSH_NOTIFICATIONS_KEY, updatedNotifs);

    return true;
  },

  // Soft-delete booking (moves to Recycle Bin instead of permanent erasure)
  async deleteBooking(bookingId: string): Promise<boolean> {
    const patch = {
      isDeleted: true,
      deletedAt: new Date().toISOString(),
    };
    try {
      if (rtdb && bookingId) {
        await update(ref(rtdb, `bookings/${bookingId}`), patch);
      }
    } catch (err) {
      console.warn('Firebase RTDB soft-delete error:', err);
    }
    try {
      if (db && bookingId) {
        await setDoc(doc(db, 'bookings', bookingId), patch, { merge: true });
      }
    } catch (err) {
      console.warn('Firestore soft-delete error:', err);
    }

    const current = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    setLocalItem(
      STORAGE_KEY,
      current.map((b) => (b.bookingId === bookingId ? { ...b, ...patch } : b))
    );
    return true;
  },

  // Restore booking from Recycle Bin back to active orders
  async restoreBooking(bookingId: string): Promise<boolean> {
    const patch = {
      isDeleted: false,
      deletedAt: null as unknown as string,
    };
    try {
      if (rtdb && bookingId) {
        await update(ref(rtdb, `bookings/${bookingId}`), {
          isDeleted: false,
          deletedAt: null,
        });
      }
    } catch (err) {
      console.warn('Firebase RTDB restoreBooking error:', err);
    }
    try {
      if (db && bookingId) {
        await setDoc(
          doc(db, 'bookings', bookingId),
          { isDeleted: false, deletedAt: null },
          { merge: true }
        );
      }
    } catch (err) {
      console.warn('Firestore restoreBooking error:', err);
    }

    const current = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    setLocalItem(
      STORAGE_KEY,
      current.map((b) =>
        b.bookingId === bookingId
          ? { ...b, isDeleted: false, deletedAt: undefined }
          : b
      )
    );
    return true;
  },

  // Permanently delete booking from Firestore, RTDB, and localStorage
  async permanentlyDeleteBooking(bookingId: string): Promise<boolean> {
    try {
      if (rtdb && bookingId) {
        await remove(ref(rtdb, `bookings/${bookingId}`));
      }
    } catch (err) {
      console.warn('Firebase RTDB permanentlyDeleteBooking error:', err);
    }
    try {
      if (db && bookingId) {
        const { deleteDoc } = await import('firebase/firestore');
        await deleteDoc(doc(db, 'bookings', bookingId));
      }
    } catch (err) {
      console.warn('Firestore permanentlyDeleteBooking error:', err);
    }

    const current = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    setLocalItem(
      STORAGE_KEY,
      current.filter((b) => b.bookingId !== bookingId)
    );

    const notifs = getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
    setLocalItem(
      PUSH_NOTIFICATIONS_KEY,
      notifs.filter((n) => n.bookingId !== bookingId)
    );
    return true;
  },

  // Update any booking field from Admin Edit modal
  async updateBooking(
    bookingId: string,
    updates: Partial<BookingRecord>
  ): Promise<boolean> {
    const clean = cleanForFirebase({ ...updates, bookingId });
    try {
      if (rtdb && bookingId) {
        await update(ref(rtdb, `bookings/${bookingId}`), clean);
      }
    } catch (err) {
      console.warn('RTDB updateBooking error:', err);
    }
    try {
      if (db && bookingId) {
        await setDoc(doc(db, 'bookings', bookingId), clean, { merge: true });
      }
    } catch (err) {
      console.warn('Firestore updateBooking error:', err);
    }

    const current = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    setLocalItem(
      STORAGE_KEY,
      current.map((b) => (b.bookingId === bookingId ? { ...b, ...clean } : b))
    );
    return true;
  },

  // Mark an existing Pay-Later booking as Paid on the exact same Booking ID
  async markBookingPaid(
    bookingId: string,
    paymentInfo: {
      paymentId: string;
      orderId: string;
      baseAmount: number;
      gstRate: number;
      gstAmount: number;
      totalAmount: number;
    }
  ): Promise<boolean> {
    const patch = {
      paymentId: paymentInfo.paymentId,
      orderId: paymentInfo.orderId,
      paymentStatus: 'Paid' as const,
      paymentMethod: 'Online (Razorpay)' as const,
      paidAt: new Date().toISOString(),
      baseAmount: paymentInfo.baseAmount,
      gstRate: paymentInfo.gstRate,
      gstAmount: paymentInfo.gstAmount,
      totalAmount: paymentInfo.totalAmount,
    };
    return this.updateBooking(bookingId, patch);
  },

  // Notifications API from Firebase Realtime Database
  async getNotifications(): Promise<BookingPushAlert[]> {
    try {
      if (rtdb) {
        const snap = await get(ref(rtdb, 'notifications'));
        if (snap.exists()) {
          const list = snapshotToArray<BookingPushAlert>(snap.val());
          return list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        }
      }
    } catch (err) {
      console.warn('Firebase RTDB getNotifications error:', err);
    }

    return getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
  },

  async markNotificationAsRead(id: string): Promise<boolean> {
    try {
      if (rtdb && id) {
        await update(ref(rtdb, `notifications/${id}`), { isRead: true });
      }
    } catch (err) {
      console.warn('Firebase RTDB markNotificationAsRead error:', err);
    }

    const notifs = getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
    setLocalItem(
      PUSH_NOTIFICATIONS_KEY,
      notifs.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    return true;
  },

  async markAllNotificationsAsRead(): Promise<boolean> {
    try {
      if (rtdb) {
        const snap = await get(ref(rtdb, 'notifications'));
        if (snap.exists()) {
          const val = snap.val();
          const updates: Record<string, any> = {};
          Object.keys(val).forEach((k) => {
            updates[`${k}/isRead`] = true;
          });
          await update(ref(rtdb, 'notifications'), updates);
        }
      }
    } catch (err) {
      console.warn('Firebase RTDB markAllNotificationsAsRead error:', err);
    }

    const notifs = getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
    setLocalItem(
      PUSH_NOTIFICATIONS_KEY,
      notifs.map((n) => ({ ...n, isRead: true }))
    );
    return true;
  },

  async deleteNotification(id: string): Promise<boolean> {
    const cleanId = String(id || '').trim();
    if (!cleanId || /[.#$[\]/]/.test(cleanId)) {
      throw new Error('Invalid alert ID.');
    }

    if (rtdb) {
      await remove(ref(rtdb, `notifications/${cleanId}`));
    }

    const notifs = getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
    setLocalItem(
      PUSH_NOTIFICATIONS_KEY,
      notifs.filter((n) => n.id !== cleanId)
    );
    return true;
  },

  async clearAllNotifications(): Promise<boolean> {
    if (rtdb) {
      await remove(ref(rtdb, 'notifications'));
    }

    setLocalItem(PUSH_NOTIFICATIONS_KEY, []);
    return true;
  },

  // Mechanics API synced to Firebase Realtime Database
  async addMechanic(mechanic: MechanicRecord): Promise<boolean> {
    try {
      if (rtdb && mechanic.id) {
        await set(ref(rtdb, `mechanics/${mechanic.id}`), cleanForFirebase(mechanic));
      }
    } catch (err) {
      console.warn('Firebase RTDB addMechanic error:', err);
    }

    const list = getLocalItem<MechanicRecord[]>(MECHANICS_KEY, INITIAL_MECHANICS);
    setLocalItem(MECHANICS_KEY, [mechanic, ...list.filter((m) => m.id !== mechanic.id)]);
    return true;
  },

  async deleteMechanic(id: string): Promise<boolean> {
    try {
      if (rtdb && id) {
        await remove(ref(rtdb, `mechanics/${id}`));
      }
    } catch (err) {
      console.warn('Firebase RTDB deleteMechanic error:', err);
    }

    const list = getLocalItem<MechanicRecord[]>(MECHANICS_KEY, INITIAL_MECHANICS);
    setLocalItem(MECHANICS_KEY, list.filter((m) => m.id !== id));
    return true;
  },

  // Staff API synced to Firebase Realtime Database
  async addStaff(staff: StaffAccount): Promise<boolean> {
    try {
      if (rtdb && staff.id) {
        await set(ref(rtdb, `staff/${staff.id}`), cleanForFirebase(staff));
      }
    } catch (err) {
      console.warn('Firebase RTDB addStaff error:', err);
    }

    const list = getLocalItem<StaffAccount[]>(STAFF_KEY, []);
    setLocalItem(STAFF_KEY, [staff, ...list.filter((s) => s.id !== staff.id)]);
    return true;
  },

  async deleteStaff(id: string): Promise<boolean> {
    try {
      if (rtdb && id) {
        await remove(ref(rtdb, `staff/${id}`));
      }
    } catch (err) {
      console.warn('Firebase RTDB deleteStaff error:', err);
    }

    const list = getLocalItem<StaffAccount[]>(STAFF_KEY, []);
    setLocalItem(STAFF_KEY, list.filter((s) => s.id !== id));
    return true;
  },

  // Social Links API synced to Firebase Realtime Database
  async updateSocialLinks(links: SocialLinks): Promise<boolean> {
    try {
      if (rtdb) {
        await set(ref(rtdb, 'settings/social'), links);
      }
    } catch (err) {
      console.warn('Firebase RTDB updateSocialLinks error:', err);
    }

    setLocalItem(SOCIAL_KEY, links);
    return true;
  },

  // Invoice Settings (Authorized Signatory Stamp) synced to Firebase RTDB
  async getInvoiceSettings(): Promise<InvoiceSettings> {
    try {
      if (rtdb) {
        const snap = await get(ref(rtdb, 'settings/invoice')).catch(() => null);
        if (snap?.exists()) {
          const data = snap.val() as InvoiceSettings;
          const settings: InvoiceSettings = {
            signatoryStampUrl:
              typeof data?.signatoryStampUrl === 'string'
                ? data.signatoryStampUrl.trim()
                : '',
            updatedAt: typeof data?.updatedAt === 'number' ? data.updatedAt : undefined,
          };
          setLocalItem(INVOICE_SETTINGS_KEY, settings);
          return settings;
        }
      }
    } catch (err) {
      console.warn('Firebase RTDB getInvoiceSettings error:', err);
    }

    return getLocalItem<InvoiceSettings>(INVOICE_SETTINGS_KEY, {
      signatoryStampUrl: '',
    });
  },

  async saveSignatoryStampUrl(signatoryStampUrl: string): Promise<boolean> {
    const cleanUrl = String(signatoryStampUrl ?? '').trim();
    const payload: InvoiceSettings = {
      signatoryStampUrl: cleanUrl,
      updatedAt: Date.now(),
    };
    try {
      if (rtdb) {
        await set(ref(rtdb, 'settings/invoice'), payload);
      }
    } catch (err) {
      console.warn('Firebase RTDB saveSignatoryStampUrl error:', err);
      throw err;
    }
    setLocalItem(INVOICE_SETTINGS_KEY, payload);
    return true;
  },

  subscribeInvoiceSettings(
    callback: (settings: InvoiceSettings) => void
  ): Unsubscribe {
    if (!rtdb) return () => {};
    const settingsRef = ref(rtdb, 'settings/invoice');
    return onValue(
      settingsRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.val() as InvoiceSettings;
          const settings: InvoiceSettings = {
            signatoryStampUrl:
              typeof data?.signatoryStampUrl === 'string'
                ? data.signatoryStampUrl.trim()
                : '',
            updatedAt: typeof data?.updatedAt === 'number' ? data.updatedAt : undefined,
          };
          setLocalItem(INVOICE_SETTINGS_KEY, settings);
          callback(settings);
        } else {
          const empty: InvoiceSettings = { signatoryStampUrl: '' };
          setLocalItem(INVOICE_SETTINGS_KEY, empty);
          callback(empty);
        }
      },
      (error) => {
        console.warn('Realtime invoice settings listener error:', error);
      }
    );
  },

  // REALTIME SUBSCRIPTIONS (WebSockets): Instantly pushes new bookings, alerts, and mechanics across all phones and devices
  subscribeBookings(callback: (bookings: BookingRecord[]) => void): Unsubscribe {
    if (!rtdb) return () => {};
    const bookingsRef = ref(rtdb, 'bookings');
    return onValue(
      bookingsRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const list = snapshotToArray<BookingRecord>(snapshot.val());
          const sorted = list.sort((a, b) => (b.bookingId || '').localeCompare(a.bookingId || ''));
          callback(sorted);
        } else {
          callback([]);
        }
      },
      (error) => {
        console.warn('Realtime bookings listener error:', error);
      }
    );
  },

  subscribeNotifications(callback: (notifications: BookingPushAlert[]) => void): Unsubscribe {
    if (!rtdb) return () => {};
    const notifsRef = ref(rtdb, 'notifications');
    return onValue(
      notifsRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const list = snapshotToArray<BookingPushAlert>(snapshot.val());
          const sorted = list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          callback(sorted);
        } else {
          callback([]);
        }
      },
      (error) => {
        console.warn('Realtime notifications listener error:', error);
      }
    );
  },

  subscribeMechanics(callback: (mechanics: MechanicRecord[]) => void): Unsubscribe {
    if (!rtdb) return () => {};
    const mechsRef = ref(rtdb, 'mechanics');
    return onValue(
      mechsRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const list = snapshotToArray<MechanicRecord>(snapshot.val());
          if (list.length > 0) callback(list);
        }
      },
      (error) => {
        console.warn('Realtime mechanics listener error:', error);
      }
    );
  },

  // Lightweight throttled wake-up ping so Render cold starts finish before customer clicks Pay Now
  wakeBackend(): void {
    const now = Date.now();
    if (now - lastBackendWakeMs < 30000) return;
    lastBackendWakeMs = now;
    fetchWithTimeout(`${API_BASE_URL}/api/health`, { method: 'GET' }, 10000).catch(
      () => {}
    );
  },

  // Standalone Render Backend API calls (uses VITE_API_BASE_URL)
  async createServiceOrder(payload: {
    baseAmount: number;
    amount?: number;
    packageId?: string;
    existingBookingRef?: string;
    idempotencyKey?: string;
    currency?: string;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    bikeModel: string;
    serviceName: string;
    slotDate: string;
    slotTime: string;
  }): Promise<{
    orderId: string;
    amount: number;
    currency: string;
    keyId: string;
    receipt?: string;
    baseAmount: number;
    gstRate: number;
    gstAmount: number;
    totalAmount: number;
    reused?: boolean;
  }> {
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/api/service/create-order`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      22000
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.orderId || !data?.keyId) {
      throw new Error(data?.error || 'Could not create Razorpay order.');
    }
    return data;
  },

  async createPayLaterBooking(payload: {
    bookingRef?: string;
    idempotencyKey?: string;
    packageId?: string;
    baseAmount: number;
    packagePrice?: number;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    bikeModel: string;
    registrationNumber?: string;
    serviceName: string;
    slotDate: string;
    slotTime: string;
    address: string;
    locationMapUrl?: string;
  }): Promise<{
    success: boolean;
    bookingId?: string;
    bookingRef: string;
    invoice?: Record<string, any>;
    paymentStatus: 'Pending';
    paymentMethod: 'Pay After Service';
    baseAmount: number;
    gstRate: number;
    gstAmount: number;
    totalAmount: number;
    smsQueued?: boolean;
    duplicate?: boolean;
  }> {
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/api/service/book-pay-later`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      },
      20000
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !(data?.bookingId || data?.bookingRef)) {
      throw new Error(data?.error || 'Could not create pay-later booking.');
    }
    return data;
  },

  async verifyServicePaymentAndNotify(payload: VerifyPaymentPayload): Promise<{
    success: boolean;
    verified: boolean;
    bookingId?: string;
    bookingRef: string;
    paymentId?: string;
    invoice?: {
      bookingId: string;
      paymentId: string;
      paymentStatus: string;
      baseAmount: number;
      gstRate: number;
      cgstAmount: number;
      sgstAmount: number;
      gstAmount: number;
      totalAmount: number;
    };
    baseAmount?: number;
    gstRate?: number;
    gstAmount?: number;
    totalAmount?: number;
    smsSent?: boolean;
    smsQueued?: boolean;
  }> {
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/api/service/verify-and-notify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      },
      30000
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.verified) {
      throw new Error(data?.error || 'Payment signature verification failed.');
    }
    return data;
  },

  // Retry wrapper for mobile network switches returning from UPI apps (GPay / PhonePe / Paytm)
  async verifyServicePaymentWithRetry(
    payload: VerifyPaymentPayload,
    maxAttempts = 2
  ) {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.verifyServicePaymentAndNotify(payload);
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('signature verification failed')) {
          throw err;
        }
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    }
    throw lastErr;
  },

  // Save full assignedMechanic object in Firestore + RTDB and mark status as "Mechanic Assigned"
  async assignMechanicDetails(
    bookingId: string,
    mechanic: AssignedMechanic
  ): Promise<boolean> {
    const cleanedMechanic: AssignedMechanic = cleanForFirebase({
      name: mechanic.name.trim(),
      phone: normalizePhone(mechanic.phone) || mechanic.phone.trim(),
      experience: mechanic.experience?.trim() || undefined,
      note: mechanic.note?.trim() || undefined,
      assignedAt: mechanic.assignedAt || new Date().toISOString(),
    });

    const localMatch = getLocalItem<BookingRecord[]>(STORAGE_KEY, []).find(
      (b) => b.bookingId === bookingId
    );
    let currentStatus: BookingStatus | undefined = localMatch?.status;
    if (rtdb && bookingId && !currentStatus) {
      try {
        const snap = await withTimeout(
          get(ref(rtdb, `bookings/${bookingId}`)),
          3000,
          'RTDB status lookup timeout'
        );
        if (snap.exists() && snap.val()?.status) {
          currentStatus = snap.val().status as BookingStatus;
        }
      } catch {
        // Proceed with local/default status
      }
    }

    const nextStatus: BookingStatus = isAdvancedStatus(currentStatus)
      ? currentStatus!
      : 'Mechanic Assigned';

    const patch = cleanForFirebase({
      assignedMechanic: cleanedMechanic,
      assignedMechanicName: cleanedMechanic.name,
      assignedMechanicPhone: cleanedMechanic.phone,
      status: nextStatus,
    });

    const rtdbPromise =
      rtdb && bookingId
        ? withTimeout(
            update(ref(rtdb, `bookings/${bookingId}`), patch),
            6500,
            'RTDB assign timeout'
          )
        : null;
    const fsPromise =
      db && bookingId
        ? withTimeout(
            setDoc(doc(db, 'bookings', bookingId), patch, { merge: true }),
            5000,
            'Firestore assign timeout'
          )
        : null;

    const [rtdbRes, fsRes] = await Promise.allSettled([
      rtdbPromise ?? Promise.resolve('skipped' as const),
      fsPromise ?? Promise.resolve('skipped' as const),
    ]);

    if (rtdbRes.status === 'rejected') {
      console.warn('RTDB assignMechanicDetails error:', rtdbRes.reason);
    }
    if (fsRes.status === 'rejected') {
      console.warn('Firestore assignMechanicDetails error:', fsRes.reason);
    }

    const rtdbHardError =
      rtdbPromise !== null &&
      rtdbRes.status === 'rejected' &&
      !String(rtdbRes.reason?.message || '').includes('timeout');
    const fsHardError =
      fsPromise !== null &&
      fsRes.status === 'rejected' &&
      !String(fsRes.reason?.message || '').includes('timeout');

    // Only fail if Firebase explicitly rejected BOTH writes (not a slow secondary timeout)
    if (rtdbHardError && (fsPromise === null || fsHardError)) {
      throw new Error(
        'Could not save assigned mechanic to Firebase. Please check internet connection and try again.'
      );
    }

    const current = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    setLocalItem(
      STORAGE_KEY,
      current.map((b) => (b.bookingId === bookingId ? { ...b, ...patch } : b))
    );

    const notifs = getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
    setLocalItem(
      PUSH_NOTIFICATIONS_KEY,
      notifs.map((n) =>
        n.bookingId === bookingId
          ? { ...n, assignedMechanicName: cleanedMechanic.name }
          : n
      )
    );

    return true;
  },

  // Save/load customer profile (no raw passwords!) in Firestore + RTDB (parallel + short timeout so login never hangs)
  async saveCustomerProfile(profile: CustomerAccount): Promise<void> {
    const docId = profile.id || profile.email.trim().toLowerCase();
    const sanitized = cleanForFirebase({
      id: profile.id,
      name: profile.name,
      email: profile.email.trim().toLowerCase(),
      phoneNumber: profile.phoneNumber || undefined,
      address: profile.address || undefined,
      loggedInAt: profile.loggedInAt,
    });

    const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), ms);
        promise
          .then((val) => {
            clearTimeout(timer);
            resolve(val);
          })
          .catch((err) => {
            clearTimeout(timer);
            reject(err);
          });
      });

    await Promise.allSettled([
      db && docId
        ? withTimeout(
            setDoc(doc(db, 'customers', docId), sanitized, { merge: true }),
            5000
          )
        : Promise.resolve(),
      rtdb && docId
        ? withTimeout(set(ref(rtdb, `customers/${docId}`), sanitized), 5000)
        : Promise.resolve(),
    ]);
  },

  async getCustomerProfile(uid: string): Promise<Partial<CustomerAccount> | null> {
    if (!uid) return null;

    const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), ms);
        promise
          .then((val) => {
            clearTimeout(timer);
            resolve(val);
          })
          .catch((err) => {
            clearTimeout(timer);
            reject(err);
          });
      });

    const [rtdbRes, fsRes] = await Promise.allSettled([
      rtdb
        ? withTimeout(get(ref(rtdb, `customers/${uid}`)), 4000).then((snap) =>
            snap.exists() ? (snap.val() as Partial<CustomerAccount>) : null
          )
        : Promise.resolve(null),
      db
        ? withTimeout(getDoc(doc(db, 'customers', uid)), 4000).then((snap) =>
            snap.exists() ? (snap.data() as Partial<CustomerAccount>) : null
          )
        : Promise.resolve(null),
    ]);

    const fromRtdb = rtdbRes.status === 'fulfilled' ? rtdbRes.value : null;
    const fromFs = fsRes.status === 'fulfilled' ? fsRes.value : null;

    if (!fromRtdb && !fromFs) return null;
    return {
      name: fromFs?.name || fromRtdb?.name,
      email: fromFs?.email || fromRtdb?.email,
      phoneNumber: fromFs?.phoneNumber || fromRtdb?.phoneNumber,
      address: fromFs?.address || fromRtdb?.address,
    };
  },

  // Guest booking lookup by Booking ID (SRV-...) + Mobile Number (checks Firestore + RTDB + case-insensitive fallback)
  async findBookingByIdAndPhone(
    bookingId: string,
    phone: string
  ): Promise<BookingRecord | null> {
    const cleanId = bookingId.trim();
    const upperId = cleanId.toUpperCase();
    const cleanPhone = normalizePhone(phone);
    if (!cleanId || cleanPhone.length !== 10) return null;

    const candidateIds = Array.from(new Set([upperId, cleanId]));
    const matches = (b: BookingRecord | null | undefined) => {
      if (!b) return false;
      return (
        b.bookingId?.toUpperCase() === upperId &&
        normalizePhone(b.phoneNumber) === cleanPhone
      );
    };

    const hits: BookingRecord[] = [];

    // 1. Check Firestore directly
    if (db) {
      for (const cid of candidateIds) {
        try {
          const snap = await getDoc(doc(db, 'bookings', cid));
          if (snap.exists()) {
            const data = snap.data() as BookingRecord;
            if (matches(data)) hits.push(data);
          }
        } catch (err) {
          console.warn('Firestore lookup error:', err);
        }
      }
    }

    // 2. Check RTDB directly
    if (rtdb) {
      let foundDirectRtdb = false;
      for (const cid of candidateIds) {
        try {
          const snap = await get(ref(rtdb, `bookings/${cid}`));
          if (snap.exists()) {
            const data = snap.val() as BookingRecord;
            if (matches(data)) {
              hits.push(data);
              foundDirectRtdb = true;
            }
          }
        } catch (err) {
          console.warn('RTDB lookup error:', err);
        }
      }

      // Fallback case-insensitive scan if direct key lookup missed
      if (!foundDirectRtdb) {
        try {
          const allSnap = await get(ref(rtdb, 'bookings'));
          if (allSnap.exists()) {
            const all = snapshotToArray<BookingRecord>(allSnap.val());
            const found = all.find((b) => matches(b));
            if (found) hits.push(found);
          }
        } catch (err) {
          console.warn('RTDB scan lookup error:', err);
        }
      }
    }

    // 3. Check local cache as last fallback
    const localHit = getLocalItem<BookingRecord[]>(STORAGE_KEY, []).find((b) =>
      matches(b)
    );
    if (localHit) hits.push(localHit);

    if (hits.length === 0) return null;
    return hits.reduce((acc, item) => mergeBookingRecords(acc, item));
  },

  // Real-time merged listener (Firestore onSnapshot + RTDB onValue) for a single Booking ID
  subscribeBookingById(
    bookingId: string,
    callback: (booking: BookingRecord | null) => void
  ): () => void {
    const cleanId = bookingId.trim();
    if (!cleanId) return () => {};

    let latestFs: BookingRecord | null = null;
    let latestRtdb: BookingRecord | null = null;

    const emitMerged = () => {
      if (latestFs && latestRtdb) {
        callback(mergeBookingRecords(latestFs, latestRtdb));
      } else if (latestRtdb) {
        callback(latestRtdb);
      } else if (latestFs) {
        callback(latestFs);
      }
    };

    const unsubs: Array<() => void> = [];

    if (db) {
      try {
        const unsubFs = onSnapshot(
          doc(db, 'bookings', cleanId),
          (snap) => {
            if (snap.exists()) {
              latestFs = snap.data() as BookingRecord;
              emitMerged();
            }
          },
          (err) => {
            console.warn('Firestore booking onSnapshot error:', err);
          }
        );
        unsubs.push(unsubFs);
      } catch {
        // Fallback to RTDB below
      }
    }

    if (rtdb) {
      try {
        const unsubRtdb = onValue(
          ref(rtdb, `bookings/${cleanId}`),
          (snap) => {
            if (snap.exists()) {
              latestRtdb = snap.val() as BookingRecord;
              emitMerged();
            }
          },
          (err) => {
            console.warn('RTDB booking onValue error:', err);
          }
        );
        unsubs.push(unsubRtdb);
      } catch {
        // Ignore
      }
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  },

  // Real-time merged listener (BOTH RTDB onValue AND Firestore onSnapshot) for logged-in customer bookings
  subscribeCustomerBookings(
    email: string,
    customerId: string | undefined,
    callback: (bookings: BookingRecord[]) => void,
    phoneNumber?: string
  ): () => void {
    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail && !customerId && !normalizePhone(phoneNumber)) return () => {};

    let fsList: BookingRecord[] = [];
    let rtdbList: BookingRecord[] = [];

    const emitMerged = () => {
      const merged = mergeBookingLists(fsList, rtdbList).filter(
        (b) => !b.isDeleted
      );
      callback(merged);
    };

    const unsubs: Array<() => void> = [];

    if (rtdb) {
      try {
        const unsubRtdb = onValue(
          ref(rtdb, 'bookings'),
          (snapshot) => {
            if (snapshot.exists()) {
              const all = snapshotToArray<BookingRecord>(snapshot.val());
              rtdbList = all.filter((b) =>
                matchesCustomerBooking(b, cleanEmail, customerId, phoneNumber)
              );
            } else {
              rtdbList = [];
            }
            emitMerged();
          },
          (err) => {
            console.warn('RTDB customer bookings onValue error:', err);
          }
        );
        unsubs.push(unsubRtdb);
      } catch {
        // Ignore
      }
    }

    if (db && cleanEmail) {
      try {
        const q = query(
          collection(db, 'bookings'),
          where('customerEmail', '==', cleanEmail)
        );
        const unsubFs = onSnapshot(
          q,
          (snap) => {
            const list: BookingRecord[] = [];
            snap.forEach((d) => {
              list.push(d.data() as BookingRecord);
            });
            fsList = list;
            emitMerged();
          },
          (err) => {
            console.warn('Firestore customer bookings onSnapshot error:', err);
          }
        );
        unsubs.push(unsubFs);
      } catch {
        // Ignore
      }
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  },

  // Kept for backward compatibility — delegates to Firestore-only listener
  subscribeCustomerBookingsFirestore(
    email: string,
    callback: (bookings: BookingRecord[]) => void
  ): () => void {
    return this.subscribeCustomerBookings(email, undefined, callback);
  },
};
