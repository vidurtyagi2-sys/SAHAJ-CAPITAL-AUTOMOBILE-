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
  onSnapshot,
  query,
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

export interface BootstrapResponse {
  success: boolean;
  bookings: BookingRecord[];
  notifications: BookingPushAlert[];
  mechanics: MechanicRecord[];
  staffAccounts: StaffAccount[];
  socialLinks: SocialLinks;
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

function snapshotToArray<T>(snapshotVal: unknown): T[] {
  if (!snapshotVal) return [];
  if (Array.isArray(snapshotVal)) return snapshotVal.filter(Boolean);
  if (typeof snapshotVal === 'object') {
    return Object.values(snapshotVal as Record<string, T>).filter(Boolean);
  }
  return [];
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

  // Get customer specific bookings from Firebase Realtime Database
  async getCustomerBookings(
    email?: string,
    customerId?: string
  ): Promise<BookingRecord[]> {
    try {
      if (rtdb) {
        const snap = await get(ref(rtdb, 'bookings'));
        if (snap.exists()) {
          const all = snapshotToArray<BookingRecord>(snap.val());
          return all.filter((b) => {
            if (customerId && b.customerId === customerId) return true;
            if (email && b.customerEmail?.toLowerCase() === email.toLowerCase()) return true;
            return false;
          });
        }
      }
    } catch (err) {
      console.warn('Firebase RTDB getCustomerBookings error:', err);
    }

    const all = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    return all.filter((b) => {
      if (customerId && b.customerId === customerId) return true;
      if (email && b.customerEmail?.toLowerCase() === email.toLowerCase()) return true;
      return false;
    });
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

  // Create real service booking directly in Firebase RTDB + Firestore under `bookings/{bookingId}`
  async createBooking(
    booking: Partial<BookingRecord>
  ): Promise<{ success: boolean; booking: BookingRecord; notification: BookingPushAlert }> {
    const randomRef = Math.floor(10000 + Math.random() * 90000);
    const bookingId = booking.bookingId || `SRV-${Date.now()}`;
    const createdDate = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const newBooking: BookingRecord = {
      bookingId,
      customerId: booking.customerId,
      customerName: booking.customerName || 'Customer',
      customerEmail: booking.customerEmail,
      phoneNumber: booking.phoneNumber || '',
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

    const alertId = `alert-${Date.now()}-${randomRef}`;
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

    // 1. DIRECT WRITE TO FIREBASE REALTIME DATABASE at bookings/{bookingId} & notifications/{alertId}
    try {
      if (rtdb) {
        const cleanBooking = cleanForFirebase(newBooking);
        const cleanAlert = cleanForFirebase(alert);
        await Promise.all([
          set(ref(rtdb, `bookings/${bookingId}`), cleanBooking),
          set(ref(rtdb, `notifications/${alertId}`), cleanAlert),
        ]);
      }
    } catch (err) {
      console.error('Direct Firebase RTDB write error:', err);
    }

    // 2. Sync to Firestore (as backup/reporting)
    try {
      if (db && newBooking.bookingId) {
        setDoc(
          doc(db, 'bookings', newBooking.bookingId),
          {
            ...cleanForFirebase(newBooking),
            firestoreSyncedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});
      }
    } catch {
      // Safe fallback
    }

    // 3. Update localStorage cache
    const currentBookings = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    setLocalItem(STORAGE_KEY, [newBooking, ...currentBookings.filter((b) => b.bookingId !== bookingId)]);

    const currentAlerts = getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
    setLocalItem(PUSH_NOTIFICATIONS_KEY, [alert, ...currentAlerts.filter((n) => n.id !== alertId)]);

    return { success: true, booking: newBooking, notification: alert };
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

  // Assign mechanic to booking in Firebase Realtime Database
  async assignMechanic(bookingId: string, mechanicId: string): Promise<boolean> {
    const mechanics = getLocalItem<MechanicRecord[]>(MECHANICS_KEY, INITIAL_MECHANICS);
    const mech = mechanics.find((m) => m.id === mechanicId);

    const updates: Partial<BookingRecord> = {
      assignedMechanicId: mech ? mech.id : undefined,
      assignedMechanicName: mech ? mech.name : undefined,
      assignedMechanicPhone: mech ? mech.phoneNumber : undefined,
    };

    try {
      if (rtdb && bookingId) {
        const snap = await get(ref(rtdb, `bookings/${bookingId}`));
        const currentData = snap.exists() ? snap.val() : null;
        const currentStatus = currentData?.status || 'New';
        const newStatus = mech && (currentStatus === 'New' || currentStatus === 'Confirmed') ? 'Assigned' : currentStatus;

        await update(ref(rtdb, `bookings/${bookingId}`), cleanForFirebase({
          ...updates,
          status: newStatus,
        }));
      }
    } catch (err) {
      console.warn('Firebase RTDB assignMechanic error:', err);
    }

    const current = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    const updated = current.map((b) => {
      if (b.bookingId === bookingId) {
        return {
          ...b,
          assignedMechanicId: mech ? mech.id : undefined,
          assignedMechanicName: mech ? mech.name : undefined,
          assignedMechanicPhone: mech ? mech.phoneNumber : undefined,
          status: mech && (b.status === 'New' || b.status === 'Confirmed') ? 'Assigned' : b.status,
        };
      }
      return b;
    });
    setLocalItem(STORAGE_KEY, updated);

    const notifs = getLocalItem<BookingPushAlert[]>(PUSH_NOTIFICATIONS_KEY, []);
    const updatedNotifs = notifs.map((n) =>
      n.bookingId === bookingId ? { ...n, assignedMechanicName: mech ? mech.name : undefined } : n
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

  async clearAllNotifications(): Promise<boolean> {
    try {
      if (rtdb) {
        await remove(ref(rtdb, 'notifications'));
      }
    } catch (err) {
      console.warn('Firebase RTDB clearAllNotifications error:', err);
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

  // Standalone Render Backend API calls (uses VITE_API_BASE_URL)
  async createServiceOrder(payload: {
    baseAmount: number;
    amount?: number;
    existingBookingRef?: string;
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
  }> {
    const res = await fetch(`${API_BASE_URL}/api/service/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.orderId || !data?.keyId) {
      throw new Error(data?.error || 'Could not create Razorpay order.');
    }
    return data;
  },

  async createPayLaterBooking(payload: {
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
  }> {
    const res = await fetch(`${API_BASE_URL}/api/service/book-pay-later`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !(data?.bookingId || data?.bookingRef)) {
      throw new Error(data?.error || 'Could not create pay-later booking.');
    }
    return data;
  },

  async verifyServicePaymentAndNotify(payload: {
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
  }): Promise<{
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
    const res = await fetch(`${API_BASE_URL}/api/service/verify-and-notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.verified) {
      throw new Error(data?.error || 'Payment signature verification failed.');
    }
    return data;
  },

  // Save full assignedMechanic object in Firestore + RTDB and mark status as "Mechanic Assigned"
  async assignMechanicDetails(
    bookingId: string,
    mechanic: AssignedMechanic
  ): Promise<boolean> {
    const cleanedMechanic: AssignedMechanic = cleanForFirebase({
      name: mechanic.name.trim(),
      phone: mechanic.phone.replace(/\D/g, '').slice(-10) || mechanic.phone.trim(),
      experience: mechanic.experience?.trim() || undefined,
      note: mechanic.note?.trim() || undefined,
      assignedAt: mechanic.assignedAt || new Date().toISOString(),
    });

    const patch = {
      assignedMechanic: cleanedMechanic,
      assignedMechanicName: cleanedMechanic.name,
      assignedMechanicPhone: cleanedMechanic.phone,
      status: 'Mechanic Assigned' as BookingStatus,
    };

    try {
      if (db && bookingId) {
        await setDoc(doc(db, 'bookings', bookingId), patch, { merge: true });
      }
    } catch (err) {
      console.warn('Firestore assignMechanicDetails error:', err);
    }

    try {
      if (rtdb && bookingId) {
        await update(ref(rtdb, `bookings/${bookingId}`), patch);
      }
    } catch (err) {
      console.warn('RTDB assignMechanicDetails error:', err);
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

  // Save/load customer profile (no raw passwords!) in Firestore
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
    try {
      if (db && docId) {
        await setDoc(doc(db, 'customers', docId), sanitized, { merge: true });
      }
    } catch {
      // Safe fallback
    }
    try {
      if (rtdb && docId) {
        await set(ref(rtdb, `customers/${docId}`), sanitized);
      }
    } catch {
      // Safe fallback
    }
  },

  async getCustomerProfile(uid: string): Promise<Partial<CustomerAccount> | null> {
    try {
      if (db && uid) {
        const snap = await getDoc(doc(db, 'customers', uid));
        if (snap.exists()) {
          return snap.data() as Partial<CustomerAccount>;
        }
      }
    } catch {
      // Safe fallback
    }
    return null;
  },

  // Guest booking lookup by Booking ID (SRV-...) + Mobile Number
  async findBookingByIdAndPhone(
    bookingId: string,
    phone: string
  ): Promise<BookingRecord | null> {
    const cleanId = bookingId.trim();
    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    if (!cleanId || cleanPhone.length !== 10) return null;

    const matches = (b: BookingRecord | null | undefined) => {
      if (!b) return false;
      const bPhone = String(b.phoneNumber || '').replace(/\D/g, '').slice(-10);
      return (
        b.bookingId?.toUpperCase() === cleanId.toUpperCase() && bPhone === cleanPhone
      );
    };

    try {
      if (db) {
        const snap = await getDoc(doc(db, 'bookings', cleanId));
        if (snap.exists()) {
          const data = snap.data() as BookingRecord;
          if (matches(data)) return data;
        }
      }
    } catch (err) {
      console.warn('Firestore lookup error:', err);
    }

    try {
      if (rtdb) {
        const snap = await get(ref(rtdb, `bookings/${cleanId}`));
        if (snap.exists()) {
          const data = snap.val() as BookingRecord;
          if (matches(data)) return data;
        }
      }
    } catch (err) {
      console.warn('RTDB lookup error:', err);
    }

    const local = getLocalItem<BookingRecord[]>(STORAGE_KEY, []);
    return local.find((b) => matches(b)) || null;
  },

  // Real-time Firestore onSnapshot listener for a single Booking ID (My Bookings / Track Booking)
  subscribeBookingById(
    bookingId: string,
    callback: (booking: BookingRecord | null) => void
  ): () => void {
    const cleanId = bookingId.trim();
    if (!cleanId) return () => {};

    const unsubs: Array<() => void> = [];

    if (db) {
      try {
        const unsubFs = onSnapshot(
          doc(db, 'bookings', cleanId),
          (snap) => {
            if (snap.exists()) {
              callback(snap.data() as BookingRecord);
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
        const unsubRtdb = onValue(ref(rtdb, `bookings/${cleanId}`), (snap) => {
          if (snap.exists()) {
            callback(snap.val() as BookingRecord);
          }
        });
        unsubs.push(unsubRtdb);
      } catch {
        // Ignore
      }
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  },

  // Real-time Firestore onSnapshot listener for logged-in customer's bookings by email
  subscribeCustomerBookingsFirestore(
    email: string,
    callback: (bookings: BookingRecord[]) => void
  ): () => void {
    const cleanEmail = email.trim().toLowerCase();
    if (!db || !cleanEmail) return () => {};

    try {
      const q = query(
        collection(db, 'bookings'),
        where('customerEmail', '==', cleanEmail)
      );
      return onSnapshot(
        q,
        (snap) => {
          const list: BookingRecord[] = [];
          snap.forEach((d) => {
            list.push(d.data() as BookingRecord);
          });
          list.sort((a, b) => (b.bookingId || '').localeCompare(a.bookingId || ''));
          callback(list);
        },
        (err) => {
          console.warn('Firestore customer bookings onSnapshot error:', err);
        }
      );
    } catch {
      return () => {};
    }
  },
};
