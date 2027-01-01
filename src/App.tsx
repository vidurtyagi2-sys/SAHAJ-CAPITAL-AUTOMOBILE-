/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, Suspense, lazy } from 'react';
import {
  Home,
  CalendarPlus,
  Wrench,
  PhoneCall,
  UserCheck,
  X,
  MessageCircle,
  MapPin,
  Lock,
  Mail,
  LogOut,
  ArrowUp,
  Compass,
  Menu,
  Clock,
  ShoppingBag,
} from 'lucide-react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from './firebase';
import {
  BUSINESS_CONFIG,
  SERVICE_PACKAGES,
  INITIAL_MOCK_BOOKINGS,
  INITIAL_MECHANICS,
  ServiceItem,
  ServicePackage,
  BookingRecord,
  BookingStatus,
  CustomerAccount,
  SocialLinks,
  MechanicRecord,
  BookingPushAlert,
  AssignedMechanic,
} from './config/siteConfig';
import { BrandLogo } from './components/BrandLogo';
import { WhatsAppIcon } from './components/WhatsAppIcon';
import { CallIcon } from './components/CallIcon';
import { CustomerLoginIcon } from './components/CustomerLoginIcon';
import { AdminTeamIcon } from './components/AdminTeamIcon';
import {
  FacebookIcon,
  InstagramIcon,
  YouTubeIcon,
} from './components/SocialMediaIcons';
import { HomeView } from './components/HomeView';
import { BookingView } from './components/BookingView';
import { PackagesView } from './components/PackagesView';
import { ContactView } from './components/ContactView';
import { ServiceChecklistModal } from './components/ServiceChecklistModal';
import type { LegalModalType } from './components/LegalModals';
import { playNotificationChime } from './components/AdminPushNotificationSystem';
import { CustomerAuthModal } from './components/CustomerAuthModal';
import { getSafeExternalUrl } from './utils/safeUrl';

const AdminPortalView = lazy(() =>
  import('./components/AdminPortalView').then((m) => ({
    default: m.AdminPortalView,
  }))
);
const MyBookingsView = lazy(() =>
  import('./components/MyBookingsView').then((m) => ({
    default: m.MyBookingsView,
  }))
);
const LegalModal = lazy(() =>
  import('./components/LegalModals').then((m) => ({
    default: m.LegalModal,
  }))
);

const LazyViewFallback = () => (
  <div className="py-16 flex flex-col items-center justify-center gap-3 text-center">
    <div className="w-8 h-8 rounded-full border-3 border-red-200 border-t-[#DC2626] animate-spin" />
    <span className="text-xs font-extrabold text-neutral-600">Loading...</span>
  </div>
);
import { api } from './config/api';
import {
  getLastConfirmedBooking,
  clearLastConfirmedBooking,
} from './utils/razorpay';

type ActiveTab = 'home' | 'book' | 'track' | 'packages' | 'contact' | 'admin-login';

const STORAGE_KEY = 'sahaj_capital_automobile_bookings_v1';
const CUSTOMER_AUTH_KEY = 'sahaj_capital_customer_email_auth_v1';
const SOCIAL_LINKS_STORAGE_KEY = 'sahaj_capital_social_links_v1';
const MECHANICS_STORAGE_KEY = 'sahaj_capital_automobile_mechanics_v1';
const PUSH_NOTIFICATIONS_STORAGE_KEY = 'sca_admin_push_notifications_v1';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [legalModalType, setLegalModalType] = useState<LegalModalType>(null);

  const [socialLinks, setSocialLinks] = useState<SocialLinks>(() => {
    try {
      const saved = localStorage.getItem(SOCIAL_LINKS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          return {
            facebook: parsed.facebook || BUSINESS_CONFIG.socialLinks.facebook,
            instagram:
              parsed.instagram || BUSINESS_CONFIG.socialLinks.instagram,
            youtube: parsed.youtube || BUSINESS_CONFIG.socialLinks.youtube,
            linkedin: parsed.linkedin || BUSINESS_CONFIG.socialLinks.linkedin,
          };
        }
      }
    } catch {
      // Ignore storage error
    }
    return BUSINESS_CONFIG.socialLinks;
  });

  const handleUpdateSocialLinks = (updated: SocialLinks) => {
    setSocialLinks(updated);
    try {
      localStorage.setItem(SOCIAL_LINKS_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage error
    }
  };

  const [customerAccount, setCustomerAccount] =
    useState<CustomerAccount | null>(() => {
      try {
        const saved = localStorage.getItem(CUSTOMER_AUTH_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && parsed.email) return parsed;
        }
      } catch {
        // Ignore storage error
      }
      return null;
    });

  const handleCustomerLogin = (account: CustomerAccount) => {
    setCustomerAccount(account);
    try {
      localStorage.setItem(CUSTOMER_AUTH_KEY, JSON.stringify(account));
    } catch {
      // Ignore
    }
  };

  const [initialTrackId, setInitialTrackId] = useState('');
  const [initialTrackPhone, setInitialTrackPhone] = useState('');
  const [recoveredBooking, setRecoveredBooking] = useState<BookingRecord | null>(
    () => getLastConfirmedBooking(60 * 60 * 1000)?.booking || null
  );

  useEffect(() => {
    if (activeTab === 'home') {
      setRecoveredBooking(getLastConfirmedBooking(60 * 60 * 1000)?.booking || null);
    }
  }, [activeTab]);

  const handleCustomerLogout = () => {
    signOut(auth).catch(() => {});
    setCustomerAccount(null);
    try {
      localStorage.removeItem(CUSTOMER_AUTH_KEY);
    } catch {
      // Ignore
    }
  };

  // Sync optional Customer Login state with Firebase Auth (separate from Admin Portal)
  useEffect(() => {
    let unsubAuth: (() => void) | undefined;
    try {
      unsubAuth = onAuthStateChanged(
        auth,
        (user) => {
          if (!user || !user.email) return;
          const cleanEmail = user.email.toLowerCase();
          const fallbackName =
            user.displayName ||
            cleanEmail
              .split('@')[0]
              .replace(/[._-]+/g, ' ')
              .replace(/\b\w/g, (c) => c.toUpperCase());

          // Set immediately without waiting for DB round-trip
          setCustomerAccount((prev) => {
            const next: CustomerAccount = {
              id: user.uid,
              name:
                prev && prev.id === user.uid && prev.name
                  ? prev.name
                  : fallbackName,
              email: cleanEmail,
              phoneNumber:
                prev && prev.id === user.uid ? prev.phoneNumber : undefined,
              address: prev && prev.id === user.uid ? prev.address : undefined,
              loggedInAt: new Date().toLocaleString('en-IN'),
            };
            try {
              localStorage.setItem(CUSTOMER_AUTH_KEY, JSON.stringify(next));
            } catch {
              // Ignore
            }
            return next;
          });

          // Hydrate saved phone/address silently in the background
          api
            .getCustomerProfile(user.uid)
            .then((profile) => {
              if (!profile) return;
              setCustomerAccount((prev) => {
                if (!prev || prev.id !== user.uid) return prev;
                const merged: CustomerAccount = {
                  ...prev,
                  name: profile.name || prev.name,
                  phoneNumber: profile.phoneNumber || prev.phoneNumber,
                  address: profile.address || prev.address,
                };
                try {
                  localStorage.setItem(CUSTOMER_AUTH_KEY, JSON.stringify(merged));
                } catch {
                  // Ignore
                }
                return merged;
              });
            })
            .catch(() => {});
        },
        () => {
          // Ignore auth listener errors when Auth is not yet enabled in Firebase Console
        }
      );
    } catch {
      // Safe fallback
    }
    return () => {
      if (unsubAuth) unsubAuth();
    };
  }, []);

  const [selectedServiceType, setSelectedServiceType] =
    useState<string>('General Service');
  const [selectedPackageId, setSelectedPackageId] = useState<string>(
    'basic-bike-service'
  );
  const [specialOfferApplied, setSpecialOfferApplied] =
    useState<boolean>(false);

  const [checklistModalPkg, setChecklistModalPkg] =
    useState<ServicePackage | null>(null);

  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);
  const [showHeaderAuthModal, setShowHeaderAuthModal] = useState<boolean>(false);
  const [showScrollTop, setShowScrollTop] = useState<boolean>(false);

  useEffect(() => {
    const handleScroll = () => {
      if (window.scrollY > 180) {
        setShowScrollTop(true);
      } else {
        setShowScrollTop(false);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const handleScrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const [bookings, setBookings] = useState<BookingRecord[]>(INITIAL_MOCK_BOOKINGS);

  useEffect(() => {
    if (activeTab !== 'admin-login') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(bookings.slice(0, 100)));
    } catch {
      // Ignore storage quota errors
    }
  }, [bookings, activeTab]);

  const [mechanics, setMechanics] = useState<MechanicRecord[]>(INITIAL_MECHANICS);

  useEffect(() => {
    if (activeTab !== 'admin-login') return;
    try {
      localStorage.setItem(MECHANICS_STORAGE_KEY, JSON.stringify(mechanics));
    } catch {
      // Ignore
    }
  }, [mechanics, activeTab]);

  // Real-time Push Notifications for Admin Panel (loaded only in Admin tab to save customer phone RAM)
  const [pushNotifications, setPushNotifications] = useState<
    BookingPushAlert[]
  >([]);

  useEffect(() => {
    if (activeTab !== 'admin-login') return;
    try {
      localStorage.setItem(
        PUSH_NOTIFICATIONS_STORAGE_KEY,
        JSON.stringify(pushNotifications.slice(0, 50))
      );
    } catch {
      // Ignore
    }
  }, [pushNotifications, activeTab]);

  const [isPushingActive, setIsPushingActive] = useState<boolean>(false);
  const [latestActiveAlert, setLatestActiveAlert] =
    useState<BookingPushAlert | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  // 1 & 2. Admin-ONLY bootstrap, live WebSockets & sync polling
  // Normal customer pages NEVER download the whole database or keep 3 heavy listeners in phone RAM!
  useEffect(() => {
    if (activeTab !== 'admin-login') return;
    let isMounted = true;

    const loadInitialServerData = async () => {
      const data = await api.getBootstrap();
      if (!isMounted || !data) return;
      if (Array.isArray(data.bookings)) {
        setBookings(data.bookings);
      }
      if (Array.isArray(data.notifications)) {
        setPushNotifications(data.notifications);
      }
      if (Array.isArray(data.mechanics) && data.mechanics.length > 0) {
        setMechanics(data.mechanics);
      }
      if (data.socialLinks) {
        setSocialLinks(data.socialLinks);
      }
    };

    loadInitialServerData();

    // A. Realtime listener for bookings (Admin Portal only)
    const unsubBookings = api.subscribeBookings((freshBookings) => {
      if (!isMounted) return;
      if (Array.isArray(freshBookings) && freshBookings.length > 0) {
        setBookings((prev) => {
          const prevIds = new Set(prev.map((b) => b.bookingId));
          const newArrivals = freshBookings.filter(
            (b) => !prevIds.has(b.bookingId) && !b.isDeleted
          );

          if (newArrivals.length > 0 && prev.length > 0) {
            playNotificationChime();
            setIsPushingActive(true);
            const newest = newArrivals[0];
            const matchingAlert: BookingPushAlert = {
              id: `alert-rt-${Date.now()}`,
              bookingId: newest.bookingId,
              customerId: newest.customerId,
              customerName: newest.customerName,
              customerEmail: newest.customerEmail,
              phoneNumber: newest.phoneNumber,
              vehicle: `${newest.brand} ${newest.model} (${newest.vehicleType})`,
              service: newest.service,
              packageName: newest.packageName,
              packagePrice: newest.packagePrice,
              date: newest.date,
              time: newest.time,
              address: newest.address,
              timestamp: Date.now(),
              timeDisplay: 'Just now',
              isRead: false,
            };
            setLatestActiveAlert(matchingAlert);

            if (
              typeof window !== 'undefined' &&
              'Notification' in window &&
              Notification.permission === 'granted'
            ) {
              try {
                new Notification(`New Customer Booking: ${newest.customerName}`, {
                  body: `${newest.brand} ${newest.model} · ${newest.service} (${newest.time})`,
                  icon: '/favicon.ico',
                });
              } catch {
                // Ignore
              }
            }
            setTimeout(() => setIsPushingActive(false), 20000);
          }
          return freshBookings;
        });
      }
    });

    // B. Realtime listener for push notifications (Admin Portal only)
    const unsubNotifs = api.subscribeNotifications((freshNotifs) => {
      if (!isMounted) return;
      if (Array.isArray(freshNotifs)) {
        setPushNotifications(freshNotifs);
      }
    });

    // C. Realtime listener for mechanics (Admin Portal only)
    const unsubMechs = api.subscribeMechanics((freshMechs) => {
      if (!isMounted) return;
      if (Array.isArray(freshMechs) && freshMechs.length > 0) {
        setMechanics(freshMechs);
      }
    });

    // D. Occasional sync check every 30s in Admin Portal only
    const interval = setInterval(async () => {
      try {
        const [freshBookings, freshNotifs] = await Promise.all([
          api.getBookings(),
          api.getNotifications(),
        ]);

        if (!isMounted) return;

        if (Array.isArray(freshBookings) && freshBookings.length > 0) {
          setBookings(freshBookings);
        }
        if (Array.isArray(freshNotifs)) {
          setPushNotifications(freshNotifs);
        }
      } catch {
        // Ignore network polling error
      }
    }, 30000);

    return () => {
      isMounted = false;
      unsubBookings();
      unsubNotifs();
      unsubMechs();
      clearInterval(interval);
    };
  }, [activeTab]);

  const handleRefreshLiveBookings = async () => {
    setIsRefreshing(true);
    try {
      const [freshBookings, freshNotifs] = await Promise.all([
        api.getBookings(),
        api.getNotifications(),
      ]);
      if (Array.isArray(freshBookings)) setBookings(freshBookings);
      if (Array.isArray(freshNotifs)) setPushNotifications(freshNotifs);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleAddMechanic = (newMech: MechanicRecord) => {
    setMechanics((prev) => [newMech, ...prev]);
    api.addMechanic(newMech);
  };

  const handleDeleteMechanic = (mechId: string) => {
    setMechanics((prev) => prev.filter((m) => m.id !== mechId));
    api.deleteMechanic(mechId);
  };

  const handleAssignMechanic = (bookingId: string, mechanicId: string) => {
    const selectedMech = mechanics.find((m) => m.id === mechanicId);
    const assignedMechanicObj: AssignedMechanic | undefined = selectedMech
      ? {
          name: selectedMech.name.trim(),
          phone: selectedMech.phoneNumber.replace(/\D/g, '').slice(-10),
          experience: selectedMech.experienceYears?.trim() || undefined,
          assignedAt: new Date().toISOString(),
        }
      : undefined;

    setBookings((prev) =>
      prev.map((b) => {
        if (b.bookingId === bookingId) {
          const isAdvanced =
            b.status === 'In Progress' ||
            b.status === 'Completed' ||
            b.status === 'Cancelled';
          return {
            ...b,
            assignedMechanic: assignedMechanicObj,
            assignedMechanicId: selectedMech ? selectedMech.id : undefined,
            assignedMechanicName: assignedMechanicObj
              ? assignedMechanicObj.name
              : undefined,
            assignedMechanicPhone: assignedMechanicObj
              ? assignedMechanicObj.phone
              : undefined,
            status:
              selectedMech && !isAdvanced ? 'Mechanic Assigned' : b.status,
          };
        }
        return b;
      })
    );

    setPushNotifications((prev) =>
      prev.map((n) =>
        n.bookingId === bookingId
          ? {
              ...n,
              assignedMechanicName: selectedMech ? selectedMech.name : undefined,
            }
          : n
      )
    );

    api.assignMechanic(bookingId, mechanicId);
  };

  const handleAssignMechanicDetails = async (
    bookingId: string,
    mechanic: AssignedMechanic
  ) => {
    const cleanPhone = mechanic.phone.replace(/\D/g, '').slice(-10);
    const cleanedMechanic: AssignedMechanic = {
      name: mechanic.name.trim(),
      phone: cleanPhone,
      experience: mechanic.experience?.trim() || undefined,
      note: mechanic.note?.trim() || undefined,
      assignedAt: mechanic.assignedAt || new Date().toISOString(),
    };

    const previousBookings = bookings;
    const previousNotifications = pushNotifications;

    setBookings((prev) =>
      prev.map((b) => {
        if (b.bookingId !== bookingId) return b;
        const isAdvanced =
          b.status === 'In Progress' ||
          b.status === 'Completed' ||
          b.status === 'Cancelled';
        return {
          ...b,
          assignedMechanic: cleanedMechanic,
          assignedMechanicName: cleanedMechanic.name,
          assignedMechanicPhone: cleanedMechanic.phone,
          status: isAdvanced ? b.status : 'Mechanic Assigned',
        };
      })
    );

    setPushNotifications((prev) =>
      prev.map((n) =>
        n.bookingId === bookingId
          ? { ...n, assignedMechanicName: cleanedMechanic.name }
          : n
      )
    );

    try {
      await api.assignMechanicDetails(bookingId, cleanedMechanic);
    } catch (err) {
      setBookings(previousBookings);
      setPushNotifications(previousNotifications);
      throw err;
    }
  };

  const handleMarkNotificationAsRead = (id: string) => {
    setPushNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    api.markNotificationAsRead(id);
  };

  const handleMarkAllNotificationsAsRead = () => {
    setPushNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setIsPushingActive(false);
    api.markAllNotificationsAsRead();
  };

  const handleDeleteNotification = async (id: string): Promise<void> => {
    const previous = pushNotifications;
    const remaining = previous.filter((n) => n.id !== id);
    setPushNotifications(remaining);
    if (latestActiveAlert?.id === id) {
      setLatestActiveAlert(null);
    }
    if (!remaining.some((n) => !n.isRead)) {
      setIsPushingActive(false);
    }

    try {
      await api.deleteNotification(id);
    } catch (err) {
      setPushNotifications(previous);
      if (previous.some((n) => !n.isRead)) {
        setIsPushingActive(true);
      }
      throw err;
    }
  };

  const handleClearAllNotifications = async (): Promise<void> => {
    const previous = pushNotifications;
    const previousToast = latestActiveAlert;
    setPushNotifications([]);
    setIsPushingActive(false);
    setLatestActiveAlert(null);

    try {
      await api.clearAllNotifications();
    } catch (err) {
      setPushNotifications(previous);
      setLatestActiveAlert(previousToast);
      if (previous.some((n) => !n.isRead)) {
        setIsPushingActive(true);
      }
      throw err;
    }
  };

  const handleNavigateTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setIsMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectServiceForBooking = (service: ServiceItem) => {
    setSelectedServiceType(service.serviceTypeValue);
    setSelectedPackageId(service.recommendedPackageId);
    setActiveTab('book');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectPackageForBooking = (pkg: ServicePackage) => {
    setSelectedServiceType('General Service');
    setSelectedPackageId(pkg.id);
    setChecklistModalPkg(null);
    setActiveTab('book');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleApplySpecialOffer = () => {
    setSpecialOfferApplied(true);
    setActiveTab('book');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenChecklistById = (packageId: string) => {
    const found =
      SERVICE_PACKAGES.find((p) => p.id === packageId) || SERVICE_PACKAGES[0];
    setChecklistModalPkg(found);
  };

  const handleCreateBooking = async (newBooking: BookingRecord) => {
    // Write straight to Firebase RTDB + Firestore (lightweight on customer phone — no AudioContext/Notification/full-list bloat!)
    const res = await api.createBooking(newBooking);
    const savedBooking = res?.booking || newBooking;

    // Only keep in root state when Admin Portal is open
    if (activeTab === 'admin-login') {
      setBookings((prev) => [
        savedBooking,
        ...prev.filter((b) => b.bookingId !== savedBooking.bookingId),
      ]);
      if (res?.notification) {
        setPushNotifications((prev) => [
          res.notification,
          ...prev.filter((n) => n.id !== res.notification.id),
        ]);
        setLatestActiveAlert(res.notification);
      }
    }
  };

  const handleUpdateBookingStatus = (
    bookingId: string,
    newStatus: BookingStatus
  ) => {
    setBookings((prev) =>
      prev.map((b) =>
        b.bookingId === bookingId ? { ...b, status: newStatus } : b
      )
    );
    api.updateBookingStatus(bookingId, newStatus);
  };

  const handleUpdateBooking = async (
    bookingId: string,
    updates: Partial<BookingRecord>
  ) => {
    setBookings((prev) =>
      prev.map((b) => (b.bookingId === bookingId ? { ...b, ...updates } : b))
    );
    await api.updateBooking(bookingId, updates);
  };

  const handleDeleteBooking = (bookingId: string) => {
    const deletedAt = new Date().toISOString();
    setBookings((prev) =>
      prev.map((b) =>
        b.bookingId === bookingId
          ? { ...b, isDeleted: true, deletedAt }
          : b
      )
    );
    setPushNotifications((prev) =>
      prev.filter((n) => n.bookingId !== bookingId)
    );
    api.deleteBooking(bookingId);
  };

  const handleRestoreBooking = async (bookingId: string) => {
    setBookings((prev) =>
      prev.map((b) =>
        b.bookingId === bookingId
          ? { ...b, isDeleted: false, deletedAt: undefined }
          : b
      )
    );
    await api.restoreBooking(bookingId);
  };

  const handlePermanentlyDeleteBooking = async (bookingId: string) => {
    setBookings((prev) => prev.filter((b) => b.bookingId !== bookingId));
    setPushNotifications((prev) =>
      prev.filter((n) => n.bookingId !== bookingId)
    );
    await api.permanentlyDeleteBooking(bookingId);
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden flex flex-col bg-neutral-50 text-black">
      {/* TOP UTILITY MARQUEE BAR (Continuously scrolling on mobile, tablet & desktop) */}
      <div className="sca-marquee-wrapper w-full bg-neutral-950 text-neutral-100 border-b border-neutral-800 overflow-hidden select-none">
        <div className="sca-marquee-track h-9 text-[11px] sm:text-xs font-medium whitespace-nowrap">
          {[0, 1].map((loopIndex) => (
            <div
              key={loopIndex}
              aria-hidden={loopIndex === 1 ? 'true' : undefined}
              className="flex items-center shrink-0"
            >
              {[0, 1].map((repeatIndex) => {
                const isDuplicate = loopIndex === 1 || repeatIndex === 1;
                return (
                  <div
                    key={`${loopIndex}-${repeatIndex}`}
                    aria-hidden={isDuplicate ? 'true' : undefined}
                    className="flex items-center gap-4 sm:gap-5 pr-8 sm:pr-12 shrink-0"
                  >
                    <span className="inline-flex items-center gap-1.5 text-neutral-100">
                      <Clock className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                      <span>
                        {BUSINESS_CONFIG.workingHours.days} · Doorstep:{' '}
                        {BUSINESS_CONFIG.workingHours.doorstepTimings}
                      </span>
                    </span>
                    <span className="h-3 w-px bg-neutral-700" aria-hidden="true" />
                    <a
                      href={`tel:${BUSINESS_CONFIG.phoneRaw}`}
                      tabIndex={isDuplicate ? -1 : 0}
                      className="inline-flex items-center gap-1.5 text-neutral-100 hover:text-white transition-colors whitespace-nowrap"
                    >
                      <PhoneCall className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                      <span>{BUSINESS_CONFIG.phoneDisplay}</span>
                    </a>
                    <span className="h-3 w-px bg-neutral-700" aria-hidden="true" />
                    <a
                      href={`https://wa.me/${BUSINESS_CONFIG.whatsappRaw}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      tabIndex={isDuplicate ? -1 : 0}
                      className="inline-flex items-center gap-1.5 text-neutral-100 hover:text-white transition-colors whitespace-nowrap"
                    >
                      <WhatsAppIcon className="w-3.5 h-3.5 shrink-0" />
                      <span>WhatsApp</span>
                    </a>
                    <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626] ml-2" aria-hidden="true" />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* MAIN STICKY HEADER (Clean classic website navbar) */}
      <header className="sticky top-0 z-30 w-full bg-white/95 backdrop-blur-md border-b border-neutral-200 shadow-xs">
        <div className="w-full max-w-7xl mx-auto h-[60px] md:h-[70px] px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 md:gap-4 min-w-0">
          {/* Left: Brand Logo */}
          <button
            type="button"
            onClick={() => handleNavigateTab('home')}
            className="flex items-center text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626] rounded-md shrink-0"
          >
            <BrandLogo variant="compact" />
          </button>

          {/* Center: Desktop/Tablet Navigation Links (Matches md:hidden mobile bottom nav) */}
          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-0.5 lg:gap-1.5 min-w-0"
          >
            {[
              { id: 'home' as const, label: 'Home' },
              { id: 'packages' as const, label: 'Services' },
              { id: 'track' as const, label: 'Track My Booking' },
              { id: 'contact' as const, label: 'Contact' },
            ].map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigateTab(item.id)}
                  className={`relative px-2 lg:px-3.5 h-[70px] inline-flex items-center text-xs lg:text-sm whitespace-nowrap transition-colors cursor-pointer ${
                    isActive
                      ? 'font-extrabold'
                      : 'font-semibold text-neutral-800 hover:text-black'
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`absolute bottom-0 left-2 right-2 lg:left-3.5 lg:right-3.5 h-[3px] rounded-t-full transition-opacity ${
                      isActive ? 'bg-[#DC2626] opacity-100' : 'opacity-0'
                    }`}
                  />
                </button>
              );
            })}
            <a
              href="https://sahajcapitalautomobile.com/shop"
              target="_blank"
              rel="noopener noreferrer"
              className="relative px-2 lg:px-3.5 h-[70px] inline-flex items-center gap-1.5 text-xs lg:text-sm font-semibold text-neutral-800 hover:text-[#DC2626] whitespace-nowrap transition-colors cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5 text-[#DC2626] shrink-0 hidden xl:inline" />
              <span>Genuine Parts</span>
            </a>
          </nav>

          {/* Right: Account, Primary CTA & Mobile Menu */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (customerAccount) {
                  setIsMenuOpen(true);
                } else {
                  setShowHeaderAuthModal(true);
                }
              }}
              aria-label={customerAccount ? 'Customer Profile' : 'Customer Login'}
              title={
                customerAccount
                  ? `Logged in as ${customerAccount.name}`
                  : 'Customer Login'
              }
              className={`h-9 sm:h-10 min-w-[38px] sm:min-w-[40px] px-2 lg:px-3.5 rounded-lg border inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer relative shrink-0 ${
                customerAccount
                  ? 'border-emerald-500 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                  : 'border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-900'
              }`}
            >
              <UserCheck className="w-[18px] h-[18px] shrink-0" />
              <span className="hidden lg:inline text-[13px] font-semibold whitespace-nowrap max-w-[110px] truncate">
                {customerAccount
                  ? (customerAccount.name || 'Account').split(' ')[0]
                  : 'Login'}
              </span>
              {customerAccount && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white" />
              )}
              <span className="sr-only">
                {customerAccount ? 'Customer Profile' : 'Customer Login'}
              </span>
            </button>

            <span
              className="hidden md:block h-5 w-px bg-neutral-200"
              aria-hidden="true"
            />

            <button
              type="button"
              onClick={() => handleNavigateTab('book')}
              className="h-9 sm:h-10 px-3 sm:px-4 lg:px-5 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-xs sm:text-[13px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shadow-xs shrink-0"
            >
              <CalendarPlus className="w-4 h-4 shrink-0 text-white" />
              <span className="hidden sm:inline">Book Service</span>
              <span className="sm:hidden">Book</span>
            </button>

            <button
              type="button"
              onClick={() => setIsMenuOpen(true)}
              aria-label="Open menu"
              className="md:hidden h-9 w-9 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 text-black flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5 text-black" />
              <span className="sr-only">Navigation Menu</span>
            </button>
          </div>
        </div>
      </header>

      {/* PROFILE / QUICK MENU DRAWER */}
      {isMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex justify-end text-black"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation Drawer"
        >
          <div className="bg-white w-full max-w-sm h-full p-6 flex flex-col justify-between shadow-2xl overflow-y-auto border-l-2 border-[#DC2626]">
            <div>
              <div className="flex items-center justify-between pb-5 border-b border-neutral-200">
                <BrandLogo variant="compact" />
                <button
                  type="button"
                  onClick={() => setIsMenuOpen(false)}
                  aria-label="Close menu"
                  className="min-h-[44px] min-w-[44px] rounded-xl border border-neutral-300 flex items-center justify-center text-black hover:bg-red-50 cursor-pointer"
                >
                  <X className="w-5 h-5 text-black" />
                </button>
              </div>

              <div className="py-4 border-b border-neutral-200 space-y-2">
                {customerAccount ? (
                  <div className="mt-2 p-3 rounded-xl bg-red-50 border border-[#DC2626] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CustomerLoginIcon className="w-5 h-5" />
                      <div className="min-w-0">
                        <span className="text-[11px] font-extrabold text-black block">
                          Customer Logged In:
                        </span>
                        <span className="text-xs font-extrabold text-black truncate block">
                          {customerAccount.email ||
                            (customerAccount.phoneNumber
                              ? `${customerAccount.name} (+91 ${customerAccount.phoneNumber})`
                              : customerAccount.name)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleCustomerLogout}
                      className="px-2.5 py-1 rounded-lg bg-white border border-neutral-300 text-[11px] font-extrabold text-black hover:bg-neutral-100 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <LogOut className="w-3 h-3 text-[#DC2626]" />
                      <span>Logout</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      setShowHeaderAuthModal(true);
                    }}
                    className="mt-2 w-full py-2.5 px-3 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-extrabold text-black flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <CustomerLoginIcon className="w-5 h-5" />
                    <span>Customer Login / Sign In</span>
                  </button>
                )}
              </div>

              {/* Quick Navigation Links inside Drawer */}
              <div className="py-4 space-y-1.5">
                <button
                  type="button"
                  onClick={() => handleNavigateTab('home')}
                  className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl text-left text-sm font-extrabold flex items-center gap-3 transition-colors cursor-pointer ${
                    activeTab === 'home'
                      ? 'bg-[#DC2626] text-black'
                      : 'text-black hover:bg-red-50'
                  }`}
                >
                  <Home className="w-4 h-4 text-black" />
                  <span>Home</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateTab('book')}
                  className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl text-left text-sm font-extrabold flex items-center gap-3 transition-colors cursor-pointer ${
                    activeTab === 'book'
                      ? 'bg-[#DC2626] text-black'
                      : 'text-black hover:bg-red-50'
                  }`}
                >
                  <CalendarPlus className="w-4 h-4 text-black" />
                  <span>Book Your Service</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateTab('track')}
                  className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl text-left text-sm font-extrabold flex items-center gap-3 transition-colors cursor-pointer ${
                    activeTab === 'track'
                      ? 'bg-[#DC2626] text-black'
                      : 'text-black hover:bg-red-50'
                  }`}
                >
                  <Compass className="w-4 h-4 text-black" />
                  <span>Track My Booking</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateTab('packages')}
                  className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl text-left text-sm font-extrabold flex items-center gap-3 transition-colors cursor-pointer ${
                    activeTab === 'packages'
                      ? 'bg-[#DC2626] text-black'
                      : 'text-black hover:bg-red-50'
                  }`}
                >
                  <Wrench className="w-4 h-4 text-black" />
                  <span>Service Packages (CC Wise)</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigateTab('contact')}
                  className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl text-left text-sm font-extrabold flex items-center gap-3 transition-colors cursor-pointer ${
                    activeTab === 'contact'
                      ? 'bg-[#DC2626] text-black'
                      : 'text-black hover:bg-red-50'
                  }`}
                >
                  <CallIcon className="w-4 h-4" />
                  <span>Contact &amp; Workshop Map</span>
                </button>

                <a
                  href="https://sahajcapitalautomobile.com/shop"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setIsMenuOpen(false)}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl text-left text-sm font-extrabold flex items-center gap-3 transition-colors text-black hover:bg-red-50"
                >
                  <ShoppingBag className="w-4 h-4 text-[#DC2626]" />
                  <span>Genuine Parts</span>
                </a>

                <div className="pt-3 mt-3 border-t border-neutral-200 space-y-2">
                  <button
                    type="button"
                    onClick={() => handleNavigateTab('admin-login')}
                    className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl text-left text-sm font-extrabold flex items-center justify-between transition-colors cursor-pointer ${
                      activeTab === 'admin-login'
                        ? 'bg-[#DC2626] text-black'
                        : 'bg-neutral-100 text-black hover:bg-red-50'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <AdminTeamIcon className="w-5 h-5 text-[#DC2626]" />
                      <span>Admin Login - Staff Only</span>
                    </span>
                  </button>

                  <div className="flex items-center justify-center gap-3 px-2 pt-1 text-xs text-neutral-500">
                    <button
                      type="button"
                      onClick={() => {
                        setIsMenuOpen(false);
                        setLegalModalType('privacy');
                      }}
                      className="hover:text-[#DC2626] underline cursor-pointer text-[11px] font-semibold"
                    >
                      Privacy Policy
                    </button>
                    <span className="text-neutral-300">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsMenuOpen(false);
                        setLegalModalType('terms');
                      }}
                      className="hover:text-[#DC2626] underline cursor-pointer text-[11px] font-semibold"
                    >
                      Terms &amp; Conditions
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Direct Helpline Box */}
            <div className="pt-4 border-t border-neutral-200 space-y-3">
              <div className="text-xs text-black pt-1">
                <strong className="font-extrabold text-black block">
                  Need Immediate Assistance?
                </strong>
                <span className="font-semibold">
                  {BUSINESS_CONFIG.workingHours.days}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <a
                  href={`tel:${BUSINESS_CONFIG.phoneRaw}`}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[#DC2626] border border-red-800 text-black font-extrabold text-xs flex items-center justify-center gap-1.5"
                >
                  <CallIcon className="w-4 h-4" />
                  <span>Call Now</span>
                </a>
                <a
                  href={`https://wa.me/${BUSINESS_CONFIG.whatsappRaw}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-red-100 border border-[#DC2626] text-black font-extrabold text-xs flex items-center justify-center gap-1.5"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                  <span>WhatsApp</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MAIN CONTENT CONTAINER */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-24 md:pb-12">
        {activeTab === 'home' && recoveredBooking && (
          <div className="mt-4 p-3.5 rounded-2xl bg-green-50 border-2 border-green-500 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="text-xs font-bold text-green-900">
              <span>
                Recent booking saved:{' '}
                <strong className="font-mono">{recoveredBooking.bookingId}</strong>
                {recoveredBooking.paymentStatus === 'Paid'
                  ? ' (PAID)'
                  : ' (Pay After Service)'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleNavigateTab('book')}
                className="px-3.5 py-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-extrabold cursor-pointer"
              >
                View Tax Invoice
              </button>
              <button
                type="button"
                onClick={() => {
                  clearLastConfirmedBooking();
                  setRecoveredBooking(null);
                }}
                aria-label="Dismiss saved booking banner"
                className="px-2 py-1 rounded-lg bg-white border border-green-300 text-xs font-bold text-green-900 cursor-pointer"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {activeTab === 'home' && (
          <HomeView
            onNavigateTab={handleNavigateTab}
            onSelectServiceForBooking={handleSelectServiceForBooking}
            onSelectPackageForBooking={handleSelectPackageForBooking}
            onViewPackageChecklist={(pkg) => setChecklistModalPkg(pkg)}
            onApplySpecialOffer={handleApplySpecialOffer}
          />
        )}

        {activeTab === 'book' && (
          <BookingView
            customerAccount={customerAccount}
            onCustomerLogin={handleCustomerLogin}
            onCustomerLogout={handleCustomerLogout}
            initialServiceType={selectedServiceType}
            initialPackageId={selectedPackageId}
            initialSpecialOfferApplied={specialOfferApplied}
            onCreateBooking={handleCreateBooking}
            onBackToHome={() => handleNavigateTab('home')}
            onTrackBooking={(bookingId, phoneNumber) => {
              setInitialTrackId(bookingId);
              setInitialTrackPhone(phoneNumber);
              handleNavigateTab('track');
            }}
            onOpenChecklistById={handleOpenChecklistById}
          />
        )}

        {activeTab === 'track' && (
          <Suspense fallback={<LazyViewFallback />}>
            <MyBookingsView
              customerAccount={customerAccount}
              onCustomerLogin={handleCustomerLogin}
              onCustomerLogout={handleCustomerLogout}
              initialTrackBookingId={initialTrackId}
              initialTrackPhone={initialTrackPhone}
              onBookNew={() => handleNavigateTab('book')}
              onBackToHome={() => handleNavigateTab('home')}
            />
          </Suspense>
        )}

        {activeTab === 'packages' && (
          <PackagesView
            onViewChecklist={(pkg) => setChecklistModalPkg(pkg)}
            onBookPackage={handleSelectPackageForBooking}
          />
        )}

        {activeTab === 'contact' && (
          <ContactView onNavigateBook={() => handleNavigateTab('book')} />
        )}

        {activeTab === 'admin-login' && (
          <Suspense fallback={<LazyViewFallback />}>
            <AdminPortalView
              bookings={bookings}
              onUpdateBookingStatus={handleUpdateBookingStatus}
              onUpdateBooking={handleUpdateBooking}
              onDeleteBooking={handleDeleteBooking}
              onRestoreBooking={handleRestoreBooking}
              onPermanentlyDeleteBooking={handlePermanentlyDeleteBooking}
              onExitAdmin={() => handleNavigateTab('home')}
              socialLinks={socialLinks}
              onUpdateSocialLinks={handleUpdateSocialLinks}
              mechanics={mechanics}
              onAddMechanic={handleAddMechanic}
              onDeleteMechanic={handleDeleteMechanic}
              onAssignMechanic={handleAssignMechanic}
              onAssignMechanicDetails={handleAssignMechanicDetails}
              notifications={pushNotifications}
              onMarkNotificationAsRead={handleMarkNotificationAsRead}
              onMarkAllNotificationsAsRead={handleMarkAllNotificationsAsRead}
              onDeleteNotification={handleDeleteNotification}
              onClearAllNotifications={handleClearAllNotifications}
              isPushingActive={isPushingActive}
              latestActiveAlert={latestActiveAlert}
              onDismissToast={() => setLatestActiveAlert(null)}
              onRefreshData={handleRefreshLiveBookings}
              isRefreshing={isRefreshing}
            />
          </Suspense>
        )}
      </main>

      {/* WELL-ORGANIZED PROFESSIONAL FOOTER */}
      <footer className="w-full bg-white border-t-2 border-[#DC2626] pb-24 md:pb-10 pt-8 sm:pt-10 text-black">
        <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          {/* Top 2-Column Structured Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-6 lg:gap-8 pb-8 border-b border-neutral-200">
            {/* Section 1: Brand Identity & Addresses (7 cols) */}
            <div className="lg:col-span-7 bg-neutral-50/70 rounded-2xl p-5 border border-neutral-200 flex flex-col justify-between space-y-4">
              <div className="flex items-start gap-3.5">
                <BrandLogo variant="compact" showTagline={false} />
                <div className="min-w-0">
                  <p className="text-sm sm:text-base font-extrabold text-black leading-tight">
                    {BUSINESS_CONFIG.name}
                  </p>
                  <p className="text-xs font-bold text-[#DC2626] mt-0.5">
                    {BUSINESS_CONFIG.tagline}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-neutral-200/80 text-xs text-black">
                <p className="font-extrabold text-xs uppercase tracking-wider text-black flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[#DC2626] shrink-0" />
                  <span>{BUSINESS_CONFIG.address.heading}</span>
                </p>
                <div className="pl-6 space-y-0.5 leading-relaxed">
                  <p className="font-extrabold text-[11px] uppercase tracking-wider text-[#DC2626]">
                    {BUSINESS_CONFIG.gstBillingAddress.label}
                  </p>
                  <p className="font-bold text-black">
                    {BUSINESS_CONFIG.gstBillingAddress.name}
                  </p>
                  <p className="font-medium text-neutral-800">
                    {BUSINESS_CONFIG.gstBillingAddress.line1}{' '}
                    {BUSINESS_CONFIG.gstBillingAddress.line2}{' '}
                    {BUSINESS_CONFIG.gstBillingAddress.line3}
                  </p>
                </div>
                <div className="pl-6 pt-1.5 border-t border-neutral-200/70 space-y-0.5 leading-relaxed">
                  <p className="font-extrabold text-[11px] uppercase tracking-wider text-neutral-700">
                    {BUSINESS_CONFIG.address.label}
                  </p>
                  <p className="font-semibold text-neutral-800">
                    {BUSINESS_CONFIG.address.full}
                  </p>
                </div>
                <p className="font-bold text-black pl-6">
                  {BUSINESS_CONFIG.workingHours.days} · Doorstep:{' '}
                  {BUSINESS_CONFIG.workingHours.doorstepTimings}
                </p>
              </div>
            </div>

            {/* Section 2: Quick Navigation & Direct Helpline (5 cols) */}
            <div className="lg:col-span-5 bg-neutral-50/70 rounded-2xl p-5 border border-neutral-200 flex flex-col justify-between space-y-4">
              <div>
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-black mb-3 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#DC2626] inline-block" />
                  <span>Quick Navigation</span>
                </h3>
                <div className="grid grid-cols-2 gap-2 text-xs font-extrabold text-black">
                  <button
                    type="button"
                    onClick={() => handleNavigateTab('home')}
                    className={`min-h-[38px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2 ${
                      activeTab === 'home'
                        ? 'bg-[#DC2626] border-red-800 text-black'
                        : 'bg-white border-neutral-300 hover:border-[#DC2626] hover:bg-red-50 text-black'
                    }`}
                  >
                    <Home className="w-3.5 h-3.5 shrink-0" />
                    <span>Home</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleNavigateTab('book')}
                    className={`min-h-[38px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2 ${
                      activeTab === 'book'
                        ? 'bg-[#DC2626] border-red-800 text-black'
                        : 'bg-white border-neutral-300 hover:border-[#DC2626] hover:bg-red-50 text-black'
                    }`}
                  >
                    <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                    <span>Book Service</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleNavigateTab('packages')}
                    className={`min-h-[38px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2 ${
                      activeTab === 'packages'
                        ? 'bg-[#DC2626] border-red-800 text-black'
                        : 'bg-white border-neutral-300 hover:border-[#DC2626] hover:bg-red-50 text-black'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5 shrink-0" />
                    <span>Packages</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleNavigateTab('contact')}
                    className={`min-h-[38px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2 ${
                      activeTab === 'contact'
                        ? 'bg-[#DC2626] border-red-800 text-black'
                        : 'bg-white border-neutral-300 hover:border-[#DC2626] hover:bg-red-50 text-black'
                    }`}
                  >
                    <CallIcon className="w-3.5 h-3.5" />
                    <span>Contact Us</span>
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-neutral-200/80 grid grid-cols-2 gap-2 text-xs font-extrabold text-black">
                <a
                  href={`tel:${BUSINESS_CONFIG.phoneRaw}`}
                  className="min-h-[38px] px-3 py-2 rounded-xl bg-red-50 border border-red-200 hover:border-[#DC2626] text-black flex items-center justify-center gap-1.5 transition-colors tabular-nums"
                >
                  <CallIcon className="w-3.5 h-3.5" />
                  <span>{BUSINESS_CONFIG.phoneDisplay}</span>
                </a>
                <a
                  href={`https://wa.me/${BUSINESS_CONFIG.whatsappRaw}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3 py-2 rounded-xl bg-red-50 border border-red-200 hover:border-[#DC2626] text-black flex items-center justify-center gap-1.5 transition-colors"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                  <span>WhatsApp Chat</span>
                </a>
              </div>
            </div>

          </div>

          {/* Bottom Bar: Social Media Channels & Copyright */}
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-5">
            <div className="space-y-1.5 text-center lg:text-left">
              <p className="text-xs font-extrabold text-black">
                Connect With {BUSINESS_CONFIG.name}
              </p>
              <p className="text-xs font-semibold text-neutral-600">
                © {new Date().getFullYear()} {BUSINESS_CONFIG.name}. All rights reserved.
              </p>
              <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setLegalModalType('privacy')}
                  className="px-2.5 py-1 rounded-lg bg-neutral-100 hover:bg-red-50 border border-neutral-300 hover:border-[#DC2626] text-[11px] font-bold text-neutral-800 hover:text-[#DC2626] transition-all cursor-pointer shadow-2xs"
                >
                  Privacy Policy
                </button>
                <button
                  type="button"
                  onClick={() => setLegalModalType('terms')}
                  className="px-2.5 py-1 rounded-lg bg-neutral-100 hover:bg-red-50 border border-neutral-300 hover:border-[#DC2626] text-[11px] font-bold text-neutral-800 hover:text-[#DC2626] transition-all cursor-pointer shadow-2xs"
                >
                  Terms &amp; Conditions
                </button>
              </div>
            </div>

            {/* 3 Social Links + compact Admin & Staff Access button below */}
            <div className="flex flex-col items-stretch lg:items-end gap-2.5">
              <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
                <a
                  href={getSafeExternalUrl(socialLinks.facebook, 'https://www.facebook.com/')}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Follow us on Facebook"
                  className="min-h-[42px] px-2 sm:px-3.5 py-2 rounded-xl bg-white hover:bg-red-50 border border-neutral-300 hover:border-[#DC2626] text-black font-extrabold text-xs inline-flex items-center justify-center gap-1.5 sm:gap-2 transition-all shadow-2xs"
                >
                  <FacebookIcon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                  <span>Facebook</span>
                </a>

                <a
                  href={getSafeExternalUrl(socialLinks.instagram, 'https://www.instagram.com/')}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Follow us on Instagram"
                  className="min-h-[42px] px-2 sm:px-3.5 py-2 rounded-xl bg-white hover:bg-red-50 border border-neutral-300 hover:border-[#DC2626] text-black font-extrabold text-xs inline-flex items-center justify-center gap-1.5 sm:gap-2 transition-all shadow-2xs"
                >
                  <InstagramIcon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                  <span>Instagram</span>
                </a>

                <a
                  href={getSafeExternalUrl(socialLinks.youtube, 'https://www.youtube.com/')}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Subscribe on YouTube"
                  className="min-h-[42px] px-2 sm:px-3.5 py-2 rounded-xl bg-white hover:bg-red-50 border border-neutral-300 hover:border-[#DC2626] text-black font-extrabold text-xs inline-flex items-center justify-center gap-1.5 sm:gap-2 transition-all shadow-2xs"
                >
                  <YouTubeIcon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                  <span>YouTube</span>
                </a>
              </div>

              <div className="flex justify-center lg:justify-end">
                <button
                  type="button"
                  onClick={() => handleNavigateTab('admin-login')}
                  className="px-3 py-1.5 rounded-lg border border-neutral-300 hover:border-[#DC2626] bg-neutral-50 hover:bg-red-50 text-[11px] font-bold text-neutral-700 hover:text-[#DC2626] inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                >
                  <AdminTeamIcon className="w-3.5 h-3.5 text-[#DC2626]" />
                  <span>Admin &amp; Staff Access</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </footer>

      {/* FIXED BOTTOM NAVIGATION BAR ON MOBILE */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t-2 border-[#DC2626] grid grid-cols-5 items-center h-16 px-1 text-black"
      >
        <button
          type="button"
          onClick={() => handleNavigateTab('home')}
          className={`min-h-[48px] mx-1 rounded-xl flex flex-col items-center justify-center transition-colors cursor-pointer text-black ${
            activeTab === 'home'
              ? 'bg-[#DC2626] font-extrabold'
              : 'hover:bg-red-50 font-semibold'
          }`}
        >
          <Home className="w-5 h-5 text-black" />
          <span className="text-[11px] tracking-tight mt-0.5 whitespace-nowrap text-black">
            Home
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleNavigateTab('book')}
          className={`min-h-[48px] mx-1 rounded-xl flex flex-col items-center justify-center transition-colors cursor-pointer text-black ${
            activeTab === 'book'
              ? 'bg-[#DC2626] font-extrabold'
              : 'hover:bg-red-50 font-semibold'
          }`}
        >
          <CalendarPlus className="w-5 h-5 text-black" />
          <span className="text-[11px] tracking-tight mt-0.5 whitespace-nowrap text-black">
            Book Now
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleNavigateTab('packages')}
          className={`min-h-[48px] mx-1 rounded-xl flex flex-col items-center justify-center transition-colors cursor-pointer text-black ${
            activeTab === 'packages'
              ? 'bg-[#DC2626] font-extrabold'
              : 'hover:bg-red-50 font-semibold'
          }`}
        >
          <Wrench className="w-5 h-5 text-black" />
          <span className="text-[11px] tracking-tight mt-0.5 whitespace-nowrap text-black">
            Services
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleNavigateTab('track')}
          className={`min-h-[48px] mx-1 rounded-xl flex flex-col items-center justify-center transition-colors cursor-pointer text-black ${
            activeTab === 'track'
              ? 'bg-[#DC2626] font-extrabold'
              : 'hover:bg-red-50 font-semibold'
          }`}
        >
          <Compass className="w-5 h-5 text-black" />
          <span className="text-[11px] tracking-tight mt-0.5 whitespace-nowrap text-black">
            Track
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleNavigateTab('contact')}
          className={`min-h-[48px] mx-1 rounded-xl flex flex-col items-center justify-center transition-colors cursor-pointer text-black ${
            activeTab === 'contact'
              ? 'bg-[#DC2626] font-extrabold'
              : 'hover:bg-red-50 font-semibold'
          }`}
        >
          <CallIcon className="w-5 h-5" />
          <span className="text-[11px] tracking-tight mt-0.5 whitespace-nowrap text-black">
            Contact
          </span>
        </button>
      </nav>

      {/* SERVICE DETAIL / CHECKLIST MODAL */}
      <ServiceChecklistModal
        pkg={checklistModalPkg}
        onClose={() => setChecklistModalPkg(null)}
        onBookPackage={handleSelectPackageForBooking}
      />

      {/* FLOATING SCROLL-TO-TOP RED ARROW BUTTON (LEFT SIDE) */}
      {showScrollTop && (
        <button
          type="button"
          onClick={handleScrollToTop}
          aria-label="Scroll to top"
          title="Page ke upar jayein"
          className="fixed bottom-20 md:bottom-8 left-4 sm:left-6 z-40 w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-[#DC2626] hover:bg-red-700 active:scale-90 text-white shadow-xl border-2 border-white flex items-center justify-center transition-all cursor-pointer group select-none"
        >
          <ArrowUp className="w-5 h-5 sm:w-6 sm:h-6 text-white stroke-[2.5] group-hover:-translate-y-0.5 transition-transform" />
          <span className="sr-only">Scroll to top</span>
        </button>
      )}

      {/* FLOATING ACTION DOCK: BLINKING WHATSAPP & BLINKING CALL (RIGHT SIDE) */}
      <aside
        aria-label="Quick contact and navigation"
        className="fixed bottom-20 md:bottom-8 right-4 sm:right-6 z-40 flex flex-col items-center gap-3 select-none"
      >
        {/* Blinking WhatsApp Button */}
        <a
          href={`https://wa.me/${BUSINESS_CONFIG.whatsappRaw}?text=${encodeURIComponent(
            BUSINESS_CONFIG.whatsappDefaultMessage
          )}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Chat on WhatsApp"
          title="WhatsApp Chat (Click to message)"
          className="relative group w-12 h-12 sm:w-13 sm:h-13 rounded-full bg-[#25D366] hover:bg-[#1faa53] text-white shadow-2xl border-2 border-white flex items-center justify-center transition-transform hover:scale-110 active:scale-95"
        >
          {/* Animated blinking ping & pulse rings */}
          <span className="absolute -inset-1 rounded-full bg-[#25D366] opacity-75 animate-ping pointer-events-none" />
          <span className="absolute -inset-0.5 rounded-full bg-[#25D366] opacity-50 animate-pulse pointer-events-none" />
          <WhatsAppIcon className="w-6 h-6 text-white relative z-10 drop-shadow-xs" />
        </a>

        {/* Blinking Calling Button */}
        <a
          href={`tel:${BUSINESS_CONFIG.phoneRaw}`}
          aria-label="Call Helpline Now"
          title="Call Now (Click to call)"
          className="relative group w-12 h-12 sm:w-13 sm:h-13 rounded-full bg-[#DC2626] hover:bg-red-700 text-white shadow-2xl border-2 border-white flex items-center justify-center transition-transform hover:scale-110 active:scale-95"
        >
          {/* Animated blinking ping & pulse rings */}
          <span className="absolute -inset-1 rounded-full bg-[#DC2626] opacity-75 animate-ping pointer-events-none" />
          <span className="absolute -inset-0.5 rounded-full bg-[#DC2626] opacity-50 animate-pulse pointer-events-none" />
          <PhoneCall className="w-5 h-5 sm:w-6 sm:h-6 text-white relative z-10 animate-bounce drop-shadow-xs" />
        </a>
      </aside>

      {/* LEGAL MODALS (Privacy Policy & Terms and Conditions) */}
      {legalModalType && (
        <Suspense fallback={null}>
          <LegalModal
            type={legalModalType}
            onClose={() => setLegalModalType(null)}
          />
        </Suspense>
      )}

      {/* CLEAN CUSTOMER LOGIN MODAL (Opened from Header Profile Icon) */}
      <CustomerAuthModal
        isOpen={showHeaderAuthModal}
        onClose={() => setShowHeaderAuthModal(false)}
        onAuthSuccess={handleCustomerLogin}
      />
    </div>
  );
}
