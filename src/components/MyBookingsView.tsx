import React, { useState, useEffect } from 'react';
import {
  Search,
  Wrench,
  Calendar,
  Clock,
  MapPin,
  Car,
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  LogOut,
  Loader2,
  UserCheck,
  ShieldCheck,
} from 'lucide-react';
import {
  BookingRecord,
  CustomerAccount,
  calculateServiceGst,
  formatINR,
} from '../config/siteConfig';
import { api } from '../config/api';
import { BrandLogo } from './BrandLogo';
import { CallIcon } from './CallIcon';
import { WhatsAppIcon } from './WhatsAppIcon';
import { CustomerLoginIcon } from './CustomerLoginIcon';
import { CustomerAuthModal } from './CustomerAuthModal';

interface MyBookingsViewProps {
  customerAccount: CustomerAccount | null;
  onCustomerLogin: (account: CustomerAccount) => void;
  onCustomerLogout: () => void;
  initialTrackBookingId?: string;
  initialTrackPhone?: string;
  onBookNew: () => void;
}

const getMechanicDisplay = (booking: BookingRecord) => {
  const name = booking.assignedMechanic?.name || booking.assignedMechanicName;
  const phoneRaw =
    booking.assignedMechanic?.phone || booking.assignedMechanicPhone || '';
  const phone = phoneRaw.replace(/\D/g, '').slice(-10);
  const experience = booking.assignedMechanic?.experience;
  const note = booking.assignedMechanic?.note;
  const assignedAt = booking.assignedMechanic?.assignedAt;
  if (!name) return null;
  return { name, phone, experience, note, assignedAt };
};

export const MyBookingsView: React.FC<MyBookingsViewProps> = ({
  customerAccount,
  onCustomerLogin,
  onCustomerLogout,
  initialTrackBookingId = '',
  initialTrackPhone = '',
  onBookNew,
}) => {
  const [showAuthModal, setShowAuthModal] = useState(false);

  // Guest Track Booking form state
  const [trackId, setTrackId] = useState(initialTrackBookingId);
  const [trackPhone, setTrackPhone] = useState(initialTrackPhone);
  const [searchError, setSearchError] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [trackedBookingId, setTrackedBookingId] = useState<string>(
    initialTrackBookingId || ''
  );
  const [trackedBooking, setTrackedBooking] = useState<BookingRecord | null>(null);

  // Logged-in customer live bookings list
  const [myBookings, setMyBookings] = useState<BookingRecord[]>([]);
  const [loadingAccountBookings, setLoadingAccountBookings] = useState(false);

  // Auto-run lookup if arriving straight from Confirmation Slip "Track Booking"
  useEffect(() => {
    if (initialTrackBookingId && initialTrackPhone) {
      setTrackId(initialTrackBookingId);
      setTrackPhone(initialTrackPhone);
      setTrackedBookingId(initialTrackBookingId);
      setIsSearching(true);
      setSearchError('');
      api
        .findBookingByIdAndPhone(initialTrackBookingId, initialTrackPhone)
        .then((found) => {
          if (found) {
            setTrackedBooking(found);
          } else {
            setSearchError(
              'No booking found matching that Booking ID and Mobile Number.'
            );
          }
        })
        .catch(() => {
          setSearchError('Could not fetch booking right now. Please try again.');
        })
        .finally(() => setIsSearching(false));
    }
  }, [initialTrackBookingId, initialTrackPhone]);

  // Live Firestore onSnapshot subscription for tracked guest booking
  useEffect(() => {
    if (!trackedBookingId) return;
    const unsub = api.subscribeBookingById(trackedBookingId, (fresh) => {
      if (fresh) {
        setTrackedBooking(fresh);
      }
    });
    return () => unsub();
  }, [trackedBookingId]);

  // Live Firestore onSnapshot + RTDB fallback for logged-in customer's bookings
  useEffect(() => {
    if (!customerAccount?.email) {
      setMyBookings([]);
      return;
    }

    setLoadingAccountBookings(true);
    let active = true;

    // Initial RTDB/local load so UI fills immediately
    api
      .getCustomerBookings(customerAccount.email, customerAccount.id)
      .then((initial) => {
        if (!active) return;
        if (initial.length > 0) {
          setMyBookings(initial);
        }
      })
      .finally(() => {
        if (active) setLoadingAccountBookings(false);
      });

    // Live Firestore onSnapshot listener
    const unsubFs = api.subscribeCustomerBookingsFirestore(
      customerAccount.email,
      (freshList) => {
        if (!active) return;
        if (freshList.length > 0) {
          setMyBookings(freshList);
        }
        setLoadingAccountBookings(false);
      }
    );

    return () => {
      active = false;
      unsubFs();
    };
  }, [customerAccount?.email, customerAccount?.id]);

  const handleTrackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearchError('');
    setTrackedBooking(null);

    const cleanId = trackId.trim().toUpperCase();
    const cleanPhone = trackPhone.replace(/\D/g, '').slice(-10);

    if (!cleanId) {
      setSearchError('Please enter your Booking ID (e.g., SRV-1735000000000).');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      setSearchError('Please enter the 10-digit mobile number used during booking.');
      return;
    }

    setIsSearching(true);
    try {
      const found = await api.findBookingByIdAndPhone(cleanId, cleanPhone);
      if (found) {
        setTrackedBooking(found);
        setTrackedBookingId(found.bookingId);
      } else {
        setSearchError(
          'No booking matched this Booking ID and Mobile Number. Please double-check both details.'
        );
      }
    } catch {
      setSearchError('Unable to check booking status right now. Please try again.');
    } finally {
      setIsSearching(false);
    }
  };

  const renderBookingCard = (booking: BookingRecord) => {
    const mechanic = getMechanicDisplay(booking);

    return (
      <div
        key={booking.bookingId}
        className="bg-white rounded-3xl border-2 border-neutral-300 hover:border-[#DC2626] p-5 sm:p-6 space-y-4 transition-colors shadow-xs"
      >
        {/* Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-neutral-200">
          <div>
            <span className="text-[11px] font-bold text-neutral-500 block">
              Booking ID
            </span>
            <span className="font-mono font-extrabold text-lg text-[#DC2626] tracking-wide">
              {booking.bookingId}
            </span>
            {booking.paymentId && (
              <span className="block text-[11px] font-mono font-bold text-neutral-600">
                Payment ID: {booking.paymentId}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
            {booking.paymentStatus === 'Paid' && (() => {
              const gst = calculateServiceGst(
                booking.baseAmount ?? booking.packagePrice
              );
              const total = booking.totalAmount ?? gst.totalAmount;
              return (
                <span className="px-2.5 py-1 rounded-lg bg-green-100 border border-green-400 text-green-900 text-xs font-extrabold inline-flex items-center gap-1 tabular-nums">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Paid {formatINR(total)} (incl. 18% GST)
                </span>
              );
            })()}
            <span
              className={`px-3 py-1 rounded-lg text-xs font-extrabold border ${
                booking.status === 'Mechanic Assigned' ||
                booking.status === 'Assigned'
                  ? 'bg-red-100 border-[#DC2626] text-black'
                  : booking.status === 'Completed'
                  ? 'bg-green-100 border-green-500 text-green-900'
                  : 'bg-neutral-100 border-neutral-300 text-black'
              }`}
            >
              {booking.status}
            </span>
          </div>
        </div>

        {/* Highlighted Assigned Mechanic Card */}
        {mechanic ? (
          <div className="p-4 rounded-2xl bg-red-50 border-2 border-[#DC2626] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-[#DC2626] text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#DC2626] flex items-center gap-1">
                    <UserCheck className="w-3.5 h-3.5" />
                    Your Assigned Mechanic
                  </span>
                  <p className="text-base sm:text-lg font-extrabold text-black leading-tight mt-0.5">
                    {mechanic.name}
                  </p>
                  {mechanic.phone && (
                    <p className="text-xs sm:text-sm font-mono font-bold text-neutral-800 mt-0.5">
                      +91 {mechanic.phone}
                    </p>
                  )}
                  {mechanic.experience && (
                    <p className="text-xs font-bold text-neutral-700 mt-0.5">
                      Experience: {mechanic.experience}
                    </p>
                  )}
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-md bg-white border border-[#DC2626] text-[10px] font-extrabold text-[#DC2626] shrink-0">
                LIVE
              </span>
            </div>

            {mechanic.note && (
              <div className="p-2.5 rounded-xl bg-white border border-red-200 text-xs font-semibold text-black">
                <strong className="font-extrabold">ETA / Note:</strong> {mechanic.note}
              </div>
            )}

            {mechanic.phone && (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <a
                  href={`tel:+91${mechanic.phone}`}
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors shadow-xs"
                >
                  <CallIcon className="w-4 h-4" />
                  <span>Call Now</span>
                </a>
                <a
                  href={`https://wa.me/91${mechanic.phone}?text=${encodeURIComponent(
                    `Hello ${mechanic.name}, I am contacting you regarding my SCA Service Booking ID: ${booking.bookingId} (${booking.brand} ${booking.model}).`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-[#25D366] hover:bg-[#1faa53] text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors shadow-xs"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                  <span>WhatsApp</span>
                </a>
              </div>
            )}
          </div>
        ) : (
          <div className="p-3.5 rounded-2xl bg-neutral-50 border border-neutral-200 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-white border border-neutral-300 flex items-center justify-center shrink-0">
              <Wrench className="w-4 h-4 text-neutral-500" />
            </div>
            <div>
              <span className="text-xs font-extrabold text-black block">
                Mechanic Assignment in Progress
              </span>
              <span className="text-xs font-medium text-neutral-600">
                Keep this page open — your mechanic details will appear here live once assigned.
              </span>
            </div>
          </div>
        )}

        {/* Booking Details Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-black pt-1">
          <div className="flex items-start gap-2">
            <Car className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-neutral-500 block">Vehicle</span>
              <span className="font-extrabold">
                {booking.brand} {booking.model} ({booking.registrationNumber})
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <Wrench className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-neutral-500 block">Service</span>
              <span className="font-extrabold">
                {booking.service} — {booking.packageName}
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <Calendar className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-neutral-500 block">Date &amp; Slot</span>
              <span className="font-extrabold tabular-nums">
                {booking.date} · {booking.time}
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-neutral-500 block">Address</span>
              <span className="font-extrabold">{booking.address}</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="py-5 sm:py-8 max-w-3xl mx-auto pb-12 text-black space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-3xl border border-neutral-300 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-xs font-extrabold text-black uppercase tracking-wider flex items-center gap-1.5 mb-1">
            <span className="w-2 h-2 rounded-full bg-[#DC2626] inline-block" />
            <span>LIVE REAL-TIME TRACKING</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-black">
            My Bookings &amp; Track Service
          </h1>
          <p className="text-sm text-neutral-700 font-medium mt-1">
            Track as a guest using your Booking ID + Mobile Number, or login to view all bookings live.
          </p>
        </div>
        <BrandLogo variant="compact" className="self-start sm:self-center" />
      </div>

      {/* Customer Account Bar (Optional Login) */}
      {customerAccount ? (
        <div className="bg-red-50/90 rounded-2xl border-2 border-[#DC2626] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white border border-[#DC2626] flex items-center justify-center shrink-0">
              <CustomerLoginIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-600 block">
                Logged in Customer
              </span>
              <span className="text-sm font-extrabold text-black truncate block">
                {customerAccount.name} ({customerAccount.email})
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onCustomerLogout}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-xs font-extrabold text-black inline-flex items-center gap-1.5 self-start sm:self-center cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 text-[#DC2626]" />
            <span>Logout</span>
          </button>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-neutral-300 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-5 h-5 text-[#DC2626] shrink-0" />
            <p className="text-xs sm:text-sm font-semibold text-black">
              Have an account? Login with Google or Email to automatically see all your bookings.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAuthModal(true)}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 border border-[#DC2626] text-xs font-extrabold text-black shrink-0 cursor-pointer"
          >
            Customer Login
          </button>
        </div>
      )}

      {/* Guest Booking Lookup Form */}
      <div className="bg-white rounded-3xl border border-neutral-300 p-5 sm:p-7 space-y-4">
        <div className="flex items-center gap-2 border-b border-neutral-200 pb-3">
          <Search className="w-5 h-5 text-[#DC2626]" />
          <h2 className="text-base sm:text-lg font-extrabold text-black">
            Track Any Booking (Guest Lookup)
          </h2>
        </div>

        <form onSubmit={handleTrackSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-5">
            <label
              htmlFor="trackBookingId"
              className="block text-xs font-extrabold text-black mb-1"
            >
              Booking ID
            </label>
            <input
              id="trackBookingId"
              type="text"
              value={trackId}
              onChange={(e) => setTrackId(e.target.value.toUpperCase())}
              placeholder="e.g. SRV-1735000000000"
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-mono font-bold text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
            />
          </div>

          <div className="sm:col-span-4">
            <label
              htmlFor="trackPhone"
              className="block text-xs font-extrabold text-black mb-1"
            >
              Mobile Number
            </label>
            <input
              id="trackPhone"
              type="tel"
              inputMode="numeric"
              maxLength={10}
              value={trackPhone}
              onChange={(e) => setTrackPhone(e.target.value.replace(/\D/g, ''))}
              placeholder="10-digit mobile"
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-bold text-black tabular-nums focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
            />
          </div>

          <div className="sm:col-span-3 flex items-end">
            <button
              type="submit"
              disabled={isSearching}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-70"
            >
              {isSearching ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              <span>Track</span>
            </button>
          </div>
        </form>

        {searchError && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <span>{searchError}</span>
          </div>
        )}
      </div>

      {/* Live Tracked Guest Booking Result */}
      {trackedBooking && (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-sm font-extrabold text-black flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#DC2626]" />
              <span>Tracked Booking Result (Live Updates Active)</span>
            </h3>
          </div>
          {renderBookingCard(trackedBooking)}
        </div>
      )}

      {/* Logged-In Customer's Bookings List */}
      {customerAccount && (
        <div className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-base sm:text-lg font-extrabold text-black flex items-center gap-2">
              <ClipboardList className="w-5 h-5 text-[#DC2626]" />
              <span>All Bookings for {customerAccount.email}</span>
            </h2>
            <span className="text-xs font-bold text-neutral-600">
              {myBookings.length} booking{myBookings.length === 1 ? '' : 's'}
            </span>
          </div>

          {loadingAccountBookings ? (
            <div className="bg-white rounded-3xl border border-neutral-300 p-8 text-center text-sm font-bold text-neutral-600 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#DC2626]" />
              <span>Loading your bookings...</span>
            </div>
          ) : myBookings.length === 0 ? (
            <div className="bg-white rounded-3xl border border-neutral-300 p-8 text-center space-y-3">
              <p className="text-sm font-extrabold text-black">
                No bookings found for your account yet.
              </p>
              <button
                type="button"
                onClick={onBookNew}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-xs cursor-pointer"
              >
                Book Your First Service
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {myBookings.map((b) => renderBookingCard(b))}
            </div>
          )}
        </div>
      )}

      <CustomerAuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onAuthSuccess={onCustomerLogin}
      />
    </div>
  );
};
