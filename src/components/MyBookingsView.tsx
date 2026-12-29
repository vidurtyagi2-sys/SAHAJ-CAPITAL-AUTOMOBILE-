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
  CreditCard,
  FileText,
  X,
  RefreshCw,
} from 'lucide-react';
import {
  BUSINESS_CONFIG,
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
const TaxInvoiceView = React.lazy(() =>
  import('./TaxInvoiceView').then((m) => ({ default: m.TaxInvoiceView }))
);
import {
  loadRazorpayScript,
  getGoogleMapsLocationUrl,
  saveLastConfirmedBooking,
  RazorpayOptions,
  RazorpayResponse,
} from '../utils/razorpay';

interface MyBookingsViewProps {
  customerAccount: CustomerAccount | null;
  onCustomerLogin: (account: CustomerAccount) => void;
  onCustomerLogout: () => void;
  initialTrackBookingId?: string;
  initialTrackPhone?: string;
  onBookNew: () => void;
  onBackToHome?: () => void;
}

const getMechanicDisplay = (booking: BookingRecord) => {
  const name = booking.assignedMechanic?.name || booking.assignedMechanicName;
  const phoneRaw =
    booking.assignedMechanic?.phone ||
    (booking.assignedMechanic as unknown as { phoneNumber?: string })?.phoneNumber ||
    booking.assignedMechanicPhone ||
    '';
  const phone = phoneRaw.replace(/\D/g, '').slice(-10);
  const experience = booking.assignedMechanic?.experience;
  const note = booking.assignedMechanic?.note;
  if (!name) return null;
  return { name, phone, experience, note };
};

export const MyBookingsView: React.FC<MyBookingsViewProps> = ({
  customerAccount,
  onCustomerLogin,
  onCustomerLogout,
  initialTrackBookingId = '',
  initialTrackPhone = '',
  onBookNew,
  onBackToHome,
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
  const [isRefreshingLive, setIsRefreshingLive] = useState(false);

  // Pay Pending Amount + Invoice modal state
  const [payingBookingId, setPayingBookingId] = useState<string | null>(null);
  const [payFeedback, setPayFeedback] = useState<{
    bookingId: string;
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [invoiceBooking, setInvoiceBooking] = useState<BookingRecord | null>(null);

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
          if (found && !found.isDeleted) {
            setTrackedBooking(found);
            setTrackedBookingId(found.bookingId);
          } else {
            setSearchError(
              'No active booking found matching that Booking ID and Mobile Number.'
            );
          }
        })
        .catch(() => {
          setSearchError('Could not fetch booking right now. Please try again.');
        })
        .finally(() => setIsSearching(false));
    }
  }, [initialTrackBookingId, initialTrackPhone]);

  // Live merged RTDB + Firestore subscription for tracked booking
  useEffect(() => {
    if (!trackedBookingId) return;
    const unsub = api.subscribeBookingById(trackedBookingId, (fresh) => {
      if (fresh && !fresh.isDeleted) {
        setTrackedBooking(fresh);
      }
    });
    return () => unsub();
  }, [trackedBookingId]);

  // Live merged RTDB + Firestore subscription for logged-in customer's bookings
  useEffect(() => {
    if (!customerAccount?.email && !customerAccount?.phoneNumber) {
      setMyBookings([]);
      return;
    }

    setLoadingAccountBookings(true);
    let active = true;

    api
      .getCustomerBookings(
        customerAccount.email,
        customerAccount.id,
        customerAccount.phoneNumber
      )
      .then((initial) => {
        if (!active) return;
        const activeOnly = initial.filter((b) => !b.isDeleted);
        if (activeOnly.length > 0) {
          setMyBookings(activeOnly);
        }
      })
      .finally(() => {
        if (active) setLoadingAccountBookings(false);
      });

    const unsubLive = api.subscribeCustomerBookings(
      customerAccount.email,
      customerAccount.id,
      (freshList) => {
        if (!active) return;
        setMyBookings(freshList.filter((b) => !b.isDeleted));
        setLoadingAccountBookings(false);
      },
      customerAccount.phoneNumber
    );

    return () => {
      active = false;
      unsubLive();
    };
  }, [
    customerAccount?.email,
    customerAccount?.id,
    customerAccount?.phoneNumber,
  ]);

  const handleManualRefresh = async () => {
    setIsRefreshingLive(true);
    try {
      const tasks: Promise<void>[] = [];
      if (trackedBooking && (trackPhone || trackedBooking.phoneNumber)) {
        tasks.push(
          api
            .findBookingByIdAndPhone(
              trackedBooking.bookingId,
              trackPhone || trackedBooking.phoneNumber
            )
            .then((fresh) => {
              if (fresh && !fresh.isDeleted) setTrackedBooking(fresh);
            })
        );
      }
      if (customerAccount?.email || customerAccount?.phoneNumber) {
        tasks.push(
          api
            .getCustomerBookings(
              customerAccount.email,
              customerAccount.id,
              customerAccount.phoneNumber
            )
            .then((freshList) => {
              setMyBookings(freshList.filter((b) => !b.isDeleted));
            })
        );
      }
      await Promise.allSettled(tasks);
    } finally {
      setIsRefreshingLive(false);
    }
  };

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
      if (found && !found.isDeleted) {
        setTrackedBooking(found);
        setTrackedBookingId(found.bookingId);
      } else {
        setSearchError(
          'No active booking matched this Booking ID and Mobile Number.'
        );
      }
    } catch {
      setSearchError('Unable to check booking status right now. Please try again.');
    } finally {
      setIsSearching(false);
    }
  };

  // Pay Pending Amount later on the EXACT same Booking ID
  const handlePayPendingAmount = async (booking: BookingRecord) => {
    const gst = calculateServiceGst(booking.baseAmount ?? booking.packagePrice);
    const mapUrl =
      booking.customerLocation?.mapsLink ||
      getGoogleMapsLocationUrl(
        booking.customerLocation?.latitude ?? booking.customerLocation?.lat,
        booking.customerLocation?.longitude ?? booking.customerLocation?.lng
      );

    setPayingBookingId(booking.bookingId);
    setPayFeedback(null);

    try {
      const sdkLoaded = await loadRazorpayScript();
      if (!sdkLoaded || !window.Razorpay) {
        throw new Error('Could not load Razorpay Checkout. Check your connection.');
      }

      const order = await api.createServiceOrder({
        baseAmount: gst.baseAmount,
        existingBookingRef: booking.bookingId,
        currency: 'INR',
        customerName: booking.customerName,
        customerEmail: booking.customerEmail || customerAccount?.email || '',
        customerPhone: booking.phoneNumber,
        bikeModel: `${booking.brand} ${booking.model}`,
        serviceName: booking.packageName,
        slotDate: booking.date,
        slotTime: booking.time,
      });

      const serverBase = order.baseAmount ?? gst.baseAmount;
      const serverGstRate = order.gstRate ?? gst.gstRate;
      const serverGstAmount = order.gstAmount ?? gst.gstAmount;
      const serverTotal = order.totalAmount ?? gst.totalAmount;

      await new Promise<void>((resolve, reject) => {
        const options: RazorpayOptions = {
          key: order.keyId,
          amount: order.amount,
          currency: order.currency,
          name: BUSINESS_CONFIG.name,
          description: `Pending Payment — ${booking.bookingId}`,
          order_id: order.orderId,
          prefill: {
            name: booking.customerName,
            email: booking.customerEmail || customerAccount?.email || '',
            contact: `+91${booking.phoneNumber}`,
          },
          notes: {
            bookingRef: booking.bookingId,
          },
          theme: { color: '#DC2626' },
          handler: (response: RazorpayResponse) => {
            const updated: BookingRecord = {
              ...booking,
              paymentStatus: 'Paid',
              paymentMethod: 'Online (Razorpay)',
              paymentId: response.razorpay_payment_id,
              orderId: response.razorpay_order_id || order.orderId,
              baseAmount: serverBase,
              gstRate: serverGstRate,
              gstAmount: serverGstAmount,
              totalAmount: serverTotal,
              paidAt: new Date().toISOString(),
            };

            saveLastConfirmedBooking(updated, false);
            setMyBookings((prev) =>
              prev.map((b) =>
                b.bookingId === booking.bookingId ? updated : b
              )
            );
            if (trackedBooking?.bookingId === booking.bookingId) {
              setTrackedBooking(updated);
            }
            setInvoiceBooking(updated);
            setPayingBookingId(null);
            setPayFeedback({
              bookingId: booking.bookingId,
              type: 'success',
              message: `Payment received! ${booking.bookingId} is now marked as PAID.`,
            });
            resolve();

            // Persist paid status to Firebase immediately in background
            api
              .markBookingPaid(booking.bookingId, {
                paymentId: response.razorpay_payment_id,
                orderId: response.razorpay_order_id || order.orderId,
                baseAmount: serverBase,
                gstRate: serverGstRate,
                gstAmount: serverGstAmount,
                totalAmount: serverTotal,
              })
              .catch((err) => {
                console.error('markBookingPaid persistence warning:', err);
              });

            // Verify signature & trigger Email/SMS in background with retry
            void api
              .verifyServicePaymentWithRetry({
                razorpay_order_id: response.razorpay_order_id || order.orderId,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
                bookingRef: booking.bookingId,
                customerName: booking.customerName,
                customerEmail:
                  booking.customerEmail || customerAccount?.email || '',
                customerPhone: booking.phoneNumber,
                bikeModel: `${booking.brand} ${booking.model}`,
                registrationNumber: booking.registrationNumber,
                serviceName: booking.packageName,
                packagePrice: serverBase,
                baseAmount: serverBase,
                gstRate: serverGstRate,
                gstAmount: serverGstAmount,
                totalAmount: serverTotal,
                slotDate: booking.date,
                slotTime: booking.time,
                address: booking.address,
                locationMapUrl: mapUrl || undefined,
              })
              .then((verifyRes) => {
                const finalBase =
                  verifyRes.invoice?.baseAmount ??
                  verifyRes.baseAmount ??
                  serverBase;
                const finalGstRate =
                  verifyRes.invoice?.gstRate ??
                  verifyRes.gstRate ??
                  serverGstRate;
                const finalGstAmount =
                  verifyRes.invoice?.gstAmount ??
                  verifyRes.gstAmount ??
                  serverGstAmount;
                const finalTotal =
                  verifyRes.invoice?.totalAmount ??
                  verifyRes.totalAmount ??
                  serverTotal;
                saveLastConfirmedBooking(
                  {
                    ...updated,
                    baseAmount: finalBase,
                    gstRate: finalGstRate,
                    gstAmount: finalGstAmount,
                    totalAmount: finalTotal,
                  },
                  true
                );
              })
              .catch((err) => {
                console.warn('Background pending-payment verify warning:', err);
              });
          },
          modal: {
            ondismiss: () =>
              reject(new Error('Payment cancelled before completion.')),
          },
        };

        const rzp = new window.Razorpay!(options);
        rzp.on('payment.failed', (failureRes: any) => {
          reject(
            new Error(failureRes?.error?.description || 'Payment failed.')
          );
        });
        rzp.open();
      });
    } catch (err: any) {
      setPayFeedback({
        bookingId: booking.bookingId,
        type: 'error',
        message: err?.message || 'Unable to process pending payment.',
      });
    } finally {
      setPayingBookingId(null);
    }
  };

  const renderBookingCard = (booking: BookingRecord) => {
    const mechanic = getMechanicDisplay(booking);
    const gst = calculateServiceGst(booking.baseAmount ?? booking.packagePrice);
    const total = booking.totalAmount ?? gst.totalAmount;
    const isPaid = booking.paymentStatus === 'Paid';
    const isPendingPayment = !isPaid && booking.status !== 'Cancelled';

    return (
      <div
        key={booking.bookingId}
        className="bg-white rounded-3xl border-2 border-neutral-300 hover:border-[#DC2626] p-5 sm:p-6 space-y-4 transition-colors shadow-xs"
      >
        {/* Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-neutral-200">
          <div>
            <span className="text-[11px] font-bold text-neutral-500 block">
              Order / Booking ID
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
            {isPaid ? (
              <span className="px-2.5 py-1 rounded-lg bg-green-100 border border-green-400 text-green-900 text-xs font-extrabold inline-flex items-center gap-1 tabular-nums">
                <CheckCircle2 className="w-3.5 h-3.5" />
                PAID {formatINR(total)}
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-400 text-amber-900 text-xs font-extrabold inline-flex items-center gap-1 tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                Pending {formatINR(total)}
              </span>
            )}
            <span className="px-3 py-1 rounded-lg text-xs font-extrabold border bg-neutral-100 border-neutral-300 text-black">
              {booking.status}
            </span>
          </div>
        </div>

        {/* Inline payment feedback */}
        {payFeedback?.bookingId === booking.bookingId && (
          <div
            role="alert"
            className={`p-3 rounded-xl border text-xs font-bold flex items-start gap-2 ${
              payFeedback.type === 'success'
                ? 'bg-green-50 border-green-500 text-green-900'
                : 'bg-red-50 border-[#DC2626] text-black'
            }`}
          >
            {payFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            )}
            <span>{payFeedback.message}</span>
          </div>
        )}

        {/* Pay Pending Amount + View Invoice Buttons */}
        <div className="flex flex-wrap items-center gap-2.5">
          {isPendingPayment && (
            <button
              type="button"
              disabled={payingBookingId === booking.bookingId}
              onClick={() => handlePayPendingAmount(booking)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-70"
            >
              {payingBookingId === booking.bookingId ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CreditCard className="w-4 h-4" />
              )}
              <span>Pay Pending Amount ({formatINR(total)})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setInvoiceBooking(booking)}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            <span>View / Print Tax Invoice</span>
          </button>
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
                    `Hello ${mechanic.name}, regarding my SCA Service Booking ID: ${booking.bookingId} (${booking.brand} ${booking.model}).`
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
                Your mechanic details will appear here live once assigned.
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
                {booking.brand} {booking.model}
                {booking.registrationNumber
                  ? ` (${booking.registrationNumber})`
                  : ''}
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <Wrench className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-neutral-500 block">Service</span>
              <span className="font-extrabold">{booking.packageName}</span>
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
            <span>LIVE TRACKING · INVOICE &amp; PAY PENDING</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-black">
            Track Booking
          </h1>
          <p className="text-sm text-neutral-700 font-medium mt-1">
            Track your mechanic live, download your GST invoice, or pay any pending balance online.
          </p>
        </div>
        <BrandLogo variant="compact" className="self-start sm:self-center" />
      </div>

      {/* Customer Account Bar */}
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
                {customerAccount.name} (
                {customerAccount.email ||
                  (customerAccount.phoneNumber
                    ? `+91 ${customerAccount.phoneNumber}`
                    : 'Customer')}
                )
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
              Sign in to view all your bookings &amp; pay pending amounts automatically.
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

      {/* Lookup by Booking ID + Mobile Number */}
      <div className="bg-white rounded-3xl border border-neutral-300 p-5 sm:p-7 space-y-4">
        <div className="flex items-center gap-2 border-b border-neutral-200 pb-3">
          <Search className="w-5 h-5 text-[#DC2626]" />
          <h2 className="text-base sm:text-lg font-extrabold text-black">
            Find Booking / Pay Pending Amount
          </h2>
        </div>

        <form onSubmit={handleTrackSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-5">
            <label
              htmlFor="trackBookingId"
              className="block text-xs font-extrabold text-black mb-1"
            >
              Order / Booking ID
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
              <span>Find</span>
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

      {/* Live Tracked Booking Result */}
      {trackedBooking && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 px-1">
            <h3 className="text-sm font-extrabold text-black flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#DC2626]" />
              <span>Tracked Booking (Live Updates Active)</span>
            </h3>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshingLive}
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-neutral-300 text-xs font-extrabold text-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#DC2626] ${isRefreshingLive ? 'animate-spin' : ''}`}
              />
              <span>Refresh</span>
            </button>
          </div>
          {renderBookingCard(trackedBooking)}
        </div>
      )}

      {/* Logged-In Customer's Bookings List */}
      {customerAccount && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 px-1">
            <h2 className="text-base sm:text-lg font-extrabold text-black flex items-center gap-2 min-w-0">
              <ClipboardList className="w-5 h-5 text-[#DC2626] shrink-0" />
              <span className="truncate">
                All Bookings for{' '}
                {customerAccount.email ||
                  (customerAccount.phoneNumber
                    ? `+91 ${customerAccount.phoneNumber}`
                    : customerAccount.name)}
              </span>
            </h2>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-bold text-neutral-600">
                {myBookings.length} booking{myBookings.length === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={isRefreshingLive}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-neutral-300 text-xs font-extrabold text-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                title="Refresh booking status"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#DC2626] ${isRefreshingLive ? 'animate-spin' : ''}`}
                />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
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

      {/* Printable Tax Invoice Modal */}
      {invoiceBooking && (
        <div
          className="invoice-modal-overlay fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto print:bg-white print:p-0"
          role="dialog"
          aria-modal="true"
          aria-label="Tax Invoice"
        >
          <div className="invoice-modal-panel relative w-full max-w-3xl my-auto max-h-[94vh] overflow-y-auto print:max-h-none print:overflow-visible">
            <button
              type="button"
              onClick={() => setInvoiceBooking(null)}
              aria-label="Close invoice"
              className="print:hidden sticky top-2 float-right z-10 w-9 h-9 rounded-full bg-white border border-neutral-300 shadow-md flex items-center justify-center mr-2 cursor-pointer"
            >
              <X className="w-4 h-4 text-black" />
            </button>
            <React.Suspense
              fallback={
                <div className="p-10 bg-white rounded-3xl text-center text-xs font-extrabold text-neutral-600">
                  Loading Tax Invoice...
                </div>
              }
            >
              <TaxInvoiceView
                booking={invoiceBooking}
                compactModal
                onBackToHome={
                  onBackToHome
                    ? () => {
                        setInvoiceBooking(null);
                        onBackToHome();
                      }
                    : undefined
                }
                onClose={() => setInvoiceBooking(null)}
              />
            </React.Suspense>
          </div>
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
