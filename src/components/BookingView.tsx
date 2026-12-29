import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  MapPin,
  Navigation,
  AlertCircle,
  Loader2,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Calendar,
  Clock,
  CreditCard,
  Wallet,
  Wrench,
  User,
  ShieldCheck,
  ExternalLink,
  FileText,
} from 'lucide-react';
import {
  BUSINESS_CONFIG,
  SERVICE_PACKAGES,
  PREFERRED_TIME_SLOTS,
  BookingRecord,
  CustomerAccount,
  CustomerLocation,
  calculateServiceGst,
  formatINR,
} from '../config/siteConfig';
import { BrandLogo } from './BrandLogo';
import { CallIcon } from './CallIcon';
import { CustomerAuthModal } from './CustomerAuthModal';
const TaxInvoiceView = React.lazy(() =>
  import('./TaxInvoiceView').then((m) => ({ default: m.TaxInvoiceView }))
);
import { api } from '../config/api';
import {
  loadRazorpayScript,
  getGoogleMapsLocationUrl,
  savePendingPaymentDraft,
  clearPendingPaymentDraft,
  saveLastConfirmedBooking,
  getLastConfirmedBooking,
  clearLastConfirmedBooking,
  RazorpayOptions,
  RazorpayResponse,
} from '../utils/razorpay';

interface BookingViewProps {
  customerAccount: CustomerAccount | null;
  onCustomerLogin: (account: CustomerAccount) => void;
  onCustomerLogout: () => void;
  initialServiceType?: string;
  initialPackageId?: string;
  initialSpecialOfferApplied?: boolean;
  onCreateBooking: (booking: BookingRecord) => Promise<void> | void;
  onBackToHome: () => void;
  onTrackBooking: (bookingId: string, phoneNumber: string) => void;
  onOpenChecklistById: (packageId: string) => void;
}

type BookingStep = 'location' | 'details' | 'invoice-preview' | 'confirmed';

export const BookingView: React.FC<BookingViewProps> = ({
  customerAccount,
  onCustomerLogin,
  initialServiceType = 'General Service',
  initialPackageId = 'basic-bike-service',
  initialSpecialOfferApplied = false,
  onCreateBooking,
  onBackToHome,
  onTrackBooking,
  onOpenChecklistById,
}) => {
  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);

  const [showAuthModal, setShowAuthModal] = useState(false);
  const [step, setStep] = useState<BookingStep>(() => {
    const recovered = getLastConfirmedBooking(30 * 60 * 1000);
    return recovered?.booking ? 'confirmed' : 'location';
  });

  // Step 2: Mandatory Live Location State
  const [capturedLocation, setCapturedLocation] =
    useState<CustomerLocation | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [manualAreaInput, setManualAreaInput] = useState('');
  const [showManualLocation, setShowManualLocation] = useState(false);
  const autoGpsAttemptedRef = useRef(false);
  const isSubmittingRef = useRef(false);
  const checkoutKeyRef = useRef<string>('');

  const getOrCreateCheckoutKey = () => {
    if (!checkoutKeyRef.current) {
      const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
      checkoutKeyRef.current = `SRV-${Date.now()}-${rand}`;
    }
    return checkoutKeyRef.current;
  };

  // Step 3: Ultra-Simple Customer & Vehicle Details Form
  const [customerName, setCustomerName] = useState(customerAccount?.name || '');
  const [phoneNumber, setPhoneNumber] = useState(
    customerAccount?.phoneNumber || ''
  );
  const [vehicleModel, setVehicleModel] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [packageId, setPackageId] = useState(initialPackageId);
  const [date, setDate] = useState(todayStr);
  const [time, setTime] = useState<string>('9 AM - 11 AM');
  const [address, setAddress] = useState(customerAccount?.address || '');
  const [specialRequest, setSpecialRequest] = useState(
    initialSpecialOfferApplied
      ? `Promo Applied: ${BUSINESS_CONFIG.specialOffer.code}`
      : ''
  );
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [formError, setFormError] = useState('');

  // Step 4 & 5: Payment / Confirmation (auto-recovers recent invoice if mobile Chrome reloaded)
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingMethod, setProcessingMethod] = useState<'pay-now' | 'pay-later' | null>(null);
  const [processingText, setProcessingText] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [confirmedBooking, setConfirmedBooking] =
    useState<BookingRecord | null>(() => {
      const recovered = getLastConfirmedBooking(30 * 60 * 1000);
      return recovered?.booking || null;
    });

  // Reset checkout idempotency key when core booking selections change (so new orders get fresh IDs)
  useEffect(() => {
    if (!isProcessing && step !== 'confirmed') {
      checkoutKeyRef.current = '';
    }
  }, [packageId, vehicleModel, date, time, phoneNumber]);

  // Pre-warm Render backend right after customer logs in & pre-load Razorpay SDK on Invoice Summary
  useEffect(() => {
    if (customerAccount && step !== 'confirmed') {
      api.wakeBackend();
    }
    if (step === 'invoice-preview') {
      api.wakeBackend();
      loadRazorpayScript().catch(() => {});
    }
  }, [customerAccount, step]);

  // Sync customer account details automatically
  useEffect(() => {
    if (customerAccount) {
      if (!customerName.trim() && customerAccount.name) {
        setCustomerName(customerAccount.name);
      }
      if (!phoneNumber.trim() && customerAccount.phoneNumber) {
        setPhoneNumber(customerAccount.phoneNumber);
      }
      if (!address.trim() && customerAccount.address) {
        setAddress(customerAccount.address);
      }
    }
  }, [customerAccount]);

  useEffect(() => {
    if (initialPackageId) {
      setPackageId(initialPackageId);
    }
  }, [initialPackageId]);

  // Live mechanic update subscription on confirmation invoice screen (never downgrade Paid status)
  useEffect(() => {
    if (!confirmedBooking?.bookingId) return;
    const unsub = api.subscribeBookingById(
      confirmedBooking.bookingId,
      (fresh) => {
        if (!fresh) return;
        setConfirmedBooking((prev) => {
          if (!prev) return fresh;
          const keepPaid =
            prev.paymentStatus === 'Paid' || fresh.paymentStatus === 'Paid';
          return {
            ...prev,
            ...fresh,
            paymentStatus: keepPaid ? 'Paid' : fresh.paymentStatus,
            paymentMethod: keepPaid
              ? prev.paymentMethod || fresh.paymentMethod || 'Online (Razorpay)'
              : fresh.paymentMethod || prev.paymentMethod,
            paymentId: fresh.paymentId || prev.paymentId,
            orderId: fresh.orderId || prev.orderId,
          };
        });
      }
    );
    return () => unsub();
  }, [confirmedBooking?.bookingId]);

  const selectedPackageObj = useMemo(
    () =>
      SERVICE_PACKAGES.find((p) => p.id === packageId) || SERVICE_PACKAGES[0],
    [packageId]
  );

  const gstBreakdown = useMemo(
    () => calculateServiceGst(selectedPackageObj.price),
    [selectedPackageObj.price]
  );

  // Automatically request GPS once right after Customer Login
  useEffect(() => {
    if (
      customerAccount &&
      step === 'location' &&
      !capturedLocation &&
      !autoGpsAttemptedRef.current
    ) {
      autoGpsAttemptedRef.current = true;
      handleCaptureGpsLocation();
    }
  }, [customerAccount, step, capturedLocation]);

  const handleCaptureGpsLocation = () => {
    setLocationError('');
    if (!navigator.geolocation) {
      setLocationError(
        'Geolocation is not supported by your browser. Please enter your area manually below.'
      );
      setShowManualLocation(true);
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const latitude = pos.coords.latitude;
        const longitude = pos.coords.longitude;
        const mapsLink = `https://www.google.com/maps?q=${latitude},${longitude}`;
        let readableAddress = `Lat ${latitude.toFixed(5)}, Lon ${longitude.toFixed(5)}`;

        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5500);
          const geoRes = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`,
            { signal: controller.signal }
          );
          clearTimeout(timer);
          if (geoRes.ok) {
            const data = await geoRes.json();
            if (data?.display_name) {
              readableAddress = String(data.display_name);
            }
          }
        } catch {
          // Keep coordinates if reverse geocoding times out
        }

        const loc: CustomerLocation = {
          latitude,
          longitude,
          lat: latitude,
          lng: longitude,
          address: readableAddress,
          mapsLink,
          source: 'gps',
          capturedAt: new Date().toISOString(),
        };
        setCapturedLocation(loc);
        setAddress((prev) => prev.trim() || readableAddress);
        setIsLocating(false);
        setShowManualLocation(false);
      },
      (err) => {
        setIsLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocationError(
            'Location permission was blocked. Please allow GPS or enter your area/landmark manually below to continue.'
          );
        } else {
          setLocationError(
            'Could not fetch GPS location right now. Please enter your area/landmark manually below to continue.'
          );
        }
        setShowManualLocation(true);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const handleConfirmManualLocation = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = manualAreaInput.trim();
    if (clean.length < 4) {
      setLocationError('Please enter your area, locality, or city.');
      return;
    }
    const loc: CustomerLocation = {
      address: clean,
      mapsLink: `https://www.google.com/maps?q=${encodeURIComponent(clean)}`,
      source: 'manual',
      capturedAt: new Date().toISOString(),
    };
    setCapturedLocation(loc);
    setAddress((prev) => prev.trim() || clean);
    setLocationError('');
  };

  const handleProceedToInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanName = customerName.trim();
    const cleanPhone = phoneNumber
      .replace(/[\s\-()]/g, '')
      .replace(/^(\+91|91|0)/, '');

    if (cleanName.length < 2) {
      setFormError('Please enter your full name.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      setFormError('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (vehicleModel.trim().length < 2) {
      setFormError('Please enter your bike or scooter model (e.g., Splendor Plus, Activa 6G).');
      return;
    }
    if (address.trim().length < 4) {
      setFormError('Please enter your short address or landmark.');
      return;
    }
    if (!agreedToTerms) {
      setFormError('Please tick "Yes, I agree to the Terms & Conditions" to proceed.');
      return;
    }

    setStep('invoice-preview');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const splitVehicleBrandModel = (raw: string) => {
    const clean = raw.trim();
    const parts = clean.split(/\s+/);
    if (parts.length > 1) {
      return { brand: parts[0], model: parts.slice(1).join(' ') };
    }
    return { brand: 'Bike/Scooter', model: clean };
  };

  const buildBaseBookingFields = (
    bookingId: string,
    serverBase: number,
    serverGstRate: number,
    serverGstAmount: number,
    serverTotal: number
  ): Omit<BookingRecord, 'paymentStatus' | 'paymentMethod' | 'paymentId' | 'orderId' | 'paidAt'> => {
    const cleanPhone = phoneNumber
      .replace(/[\s\-()]/g, '')
      .replace(/^(\+91|91|0)/, '');
    const { brand, model } = splitVehicleBrandModel(vehicleModel);
    const serviceNameLabel = `${selectedPackageObj.name} (${selectedPackageObj.ccCategory})`;

    return {
      bookingId,
      customerId: customerAccount?.id,
      customerName: customerName.trim(),
      customerEmail: customerAccount?.email || '',
      phoneNumber: cleanPhone,
      vehicleType: 'Two-Wheeler',
      brand,
      model,
      registrationNumber: registrationNumber.trim().toUpperCase(),
      service: initialServiceType || 'General Service',
      packageId: selectedPackageObj.id,
      packageName: serviceNameLabel,
      packagePrice: serverBase,
      baseAmount: serverBase,
      gstRate: serverGstRate,
      gstAmount: serverGstAmount,
      totalAmount: serverTotal,
      date,
      time,
      address: address.trim() || capturedLocation?.address || '',
      customerLocation: capturedLocation || undefined,
      specialRequest: specialRequest.trim() || 'None',
      status: 'Confirmed',
      isDeleted: false,
      createdDate: new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    };
  };

  const syncSavedProfile = () => {
    if (!customerAccount?.id) return;
    const cleanPhone = phoneNumber
      .replace(/[\s\-()]/g, '')
      .replace(/^(\+91|91|0)/, '');
    const updated: CustomerAccount = {
      ...customerAccount,
      name: customerName.trim(),
      phoneNumber: cleanPhone,
      address: address.trim(),
    };
    onCustomerLogin(updated);
    api.saveCustomerProfile(updated).catch(() => {});
  };

  // Option 1: Pay Now via Razorpay (GST-inclusive total, idempotent & instant Order ID confirmation)
  const handlePayNowRazorpay = async () => {
    if (isSubmittingRef.current || isProcessing) return;
    isSubmittingRef.current = true;
    setPaymentError('');
    setIsProcessing(true);
    setProcessingMethod('pay-now');
    setProcessingText('Opening secure Razorpay checkout...');

    const wakeHintTimer = setTimeout(() => {
      setProcessingText((prev) =>
        prev.includes('Opening') ? 'Confirming payment server, please wait...' : prev
      );
    }, 3200);

    const checkoutKey = getOrCreateCheckoutKey();
    const cleanPhone = phoneNumber
      .replace(/[\s\-()]/g, '')
      .replace(/^(\+91|91|0)/, '');
    const cleanEmail = customerAccount?.email || '';
    const serviceNameLabel = `${selectedPackageObj.name} (${selectedPackageObj.ccCategory})`;
    const mapUrl =
      capturedLocation?.mapsLink ||
      getGoogleMapsLocationUrl(
        capturedLocation?.latitude ?? capturedLocation?.lat,
        capturedLocation?.longitude ?? capturedLocation?.lng
      );

    try {
      const [sdkLoaded, order] = await Promise.all([
        loadRazorpayScript(),
        api.createServiceOrder({
          baseAmount: gstBreakdown.baseAmount,
          amount: gstBreakdown.totalAmount,
          packageId: selectedPackageObj.id,
          existingBookingRef: checkoutKey,
          idempotencyKey: checkoutKey,
          currency: 'INR',
          customerName: customerName.trim(),
          customerEmail: cleanEmail,
          customerPhone: cleanPhone,
          bikeModel: vehicleModel.trim(),
          serviceName: serviceNameLabel,
          slotDate: date,
          slotTime: time,
        }),
      ]);
      clearTimeout(wakeHintTimer);

      if (!sdkLoaded || !window.Razorpay) {
        throw new Error(
          'Could not load Razorpay Checkout. Please check your internet connection.'
        );
      }

      const bookingRef = order.receipt || checkoutKey;
      const serverBase = order.baseAmount ?? gstBreakdown.baseAmount;
      const serverGstRate = order.gstRate ?? gstBreakdown.gstRate;
      const serverGstAmount = order.gstAmount ?? gstBreakdown.gstAmount;
      const serverTotal = order.totalAmount ?? gstBreakdown.totalAmount;

      // Save pending draft BEFORE opening Razorpay so UPI app switching never loses details
      const baseBooking = buildBaseBookingFields(
        bookingRef,
        serverBase,
        serverGstRate,
        serverGstAmount,
        serverTotal
      );
      savePendingPaymentDraft({
        ...baseBooking,
        orderId: order.orderId,
        paymentStatus: 'Pending',
        paymentMethod: 'Online (Razorpay)',
      });

      setProcessingText('Waiting for payment completion...');

      let handlerCompleted = false;

      await new Promise<void>((resolve, reject) => {
        const options: RazorpayOptions = {
          key: order.keyId,
          amount: order.amount,
          currency: order.currency,
          name: BUSINESS_CONFIG.name,
          description: `${selectedPackageObj.name} (Incl. 18% GST)`,
          order_id: order.orderId,
          prefill: {
            name: customerName.trim(),
            email: cleanEmail,
            contact: `+91${cleanPhone}`,
          },
          notes: {
            bookingRef,
            bikeModel: vehicleModel.trim(),
            slotDate: date,
            slotTime: time,
          },
          theme: { color: '#DC2626' },
          handler: (response: RazorpayResponse) => {
            if (handlerCompleted) return;
            handlerCompleted = true;

            // 1. SYNCHRONOUSLY construct Paid booking with exact SRV- Order ID + Razorpay Payment ID
            const paidBooking: BookingRecord = {
              ...baseBooking,
              bookingId: bookingRef,
              paymentStatus: 'Paid',
              paymentMethod: 'Online (Razorpay)',
              paymentId: response.razorpay_payment_id,
              orderId: response.razorpay_order_id || order.orderId,
              paidAt: new Date().toISOString(),
            };

            // 2. IMMEDIATELY save locally for crash recovery (before ANY network call!)
            saveLastConfirmedBooking(paidBooking, false);
            clearPendingPaymentDraft();

            // 3. IMMEDIATELY stop spinner, clear checkout key, & show Payment Success + Order ID + Tax Invoice on screen!
            checkoutKeyRef.current = '';
            setConfirmedBooking(paidBooking);
            setStep('confirmed');
            setIsProcessing(false);
            setProcessingMethod(null);
            setProcessingText('');
            setPaymentError('');
            isSubmittingRef.current = false;

            // Safe scroll after Checkout iframe teardown (avoids Android Chrome renderer crash)
            if (typeof window !== 'undefined') {
              window.requestAnimationFrame(() => {
                try {
                  window.scrollTo(0, 0);
                } catch {
                  // Ignore
                }
              });
            }

            resolve();

            // 4. Persist booking to Firebase immediately in background so Admin sees it even if tab closes
            Promise.resolve(onCreateBooking(paidBooking)).catch((saveErr) => {
              console.error('Booking persistence warning:', saveErr);
            });
            syncSavedProfile();

            // 5. Verify signature & trigger Email/SMS in background with automatic retry (never blocks customer slip)
            void api
              .verifyServicePaymentWithRetry({
                razorpay_order_id: response.razorpay_order_id || order.orderId,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
                bookingRef,
                customerName: baseBooking.customerName,
                customerEmail: cleanEmail,
                customerPhone: cleanPhone,
                bikeModel: vehicleModel.trim(),
                registrationNumber: registrationNumber.trim().toUpperCase(),
                serviceName: serviceNameLabel,
                packagePrice: serverBase,
                baseAmount: serverBase,
                gstRate: serverGstRate,
                gstAmount: serverGstAmount,
                totalAmount: serverTotal,
                slotDate: date,
                slotTime: time,
                address: baseBooking.address,
                locationMapUrl: mapUrl || undefined,
              })
              .then((verifyRes) => {
                const finalId =
                  verifyRes.bookingId || verifyRes.bookingRef || bookingRef;
                const verifiedBooking: BookingRecord = {
                  ...paidBooking,
                  bookingId: finalId,
                  baseAmount:
                    verifyRes.invoice?.baseAmount ??
                    verifyRes.baseAmount ??
                    serverBase,
                  gstRate:
                    verifyRes.invoice?.gstRate ??
                    verifyRes.gstRate ??
                    serverGstRate,
                  gstAmount:
                    verifyRes.invoice?.gstAmount ??
                    verifyRes.gstAmount ??
                    serverGstAmount,
                  totalAmount:
                    verifyRes.invoice?.totalAmount ??
                    verifyRes.totalAmount ??
                    serverTotal,
                };
                saveLastConfirmedBooking(verifiedBooking, true);
                setConfirmedBooking((prev) =>
                  prev && prev.bookingId === paidBooking.bookingId
                    ? { ...prev, ...verifiedBooking }
                    : prev
                );
                if (finalId !== paidBooking.bookingId) {
                  Promise.resolve(onCreateBooking(verifiedBooking)).catch(() => {});
                }
              })
              .catch((verifyErr) => {
                console.warn(
                  'Background payment verification warning (booking already saved locally & in Firebase):',
                  verifyErr
                );
              });
          },
          modal: {
            ondismiss: () => {
              if (!handlerCompleted) {
                reject(new Error('Payment cancelled before completion.'));
              }
            },
          },
        };

        const rzp = new window.Razorpay!(options);
        rzp.on('payment.failed', (failureRes: any) => {
          if (!handlerCompleted) {
            reject(
              new Error(
                failureRes?.error?.description || 'Payment failed. Please retry.'
              )
            );
          }
        });
        rzp.open();
      });
    } catch (err: any) {
      clearTimeout(wakeHintTimer);
      setPaymentError(
        err?.message?.includes('Failed to fetch')
          ? 'Payment server is unreachable right now. Please try again or choose Pay After Service.'
          : err?.message || 'Unable to process payment.'
      );
    } finally {
      clearTimeout(wakeHintTimer);
      setIsProcessing(false);
      setProcessingMethod(null);
      setProcessingText('');
      isSubmittingRef.current = false;
    }
  };

  // Option 2: Book Now & Pay After Service (Instant Firebase atomic save, non-blocking background Email/SMS)
  const handleBookPayLater = async () => {
    if (isSubmittingRef.current || isProcessing) return;
    isSubmittingRef.current = true;
    setPaymentError('');
    setIsProcessing(true);
    setProcessingMethod('pay-later');
    setProcessingText('Confirming your booking...');

    const cleanPhone = phoneNumber
      .replace(/[\s\-()]/g, '')
      .replace(/^(\+91|91|0)/, '');
    const cleanEmail = customerAccount?.email || '';
    const serviceNameLabel = `${selectedPackageObj.name} (${selectedPackageObj.ccCategory})`;
    const mapUrl =
      capturedLocation?.mapsLink ||
      getGoogleMapsLocationUrl(
        capturedLocation?.latitude ?? capturedLocation?.lat,
        capturedLocation?.longitude ?? capturedLocation?.lng
      );

    // Single stable idempotency key per checkout attempt prevents duplicate bookings on double-click / retry
    const bookingRef = getOrCreateCheckoutKey();
    const serverBase = gstBreakdown.baseAmount;
    const serverGstRate = gstBreakdown.gstRate;
    const serverGstAmount = gstBreakdown.gstAmount;
    const serverTotal = gstBreakdown.totalAmount;

    try {
      const newBooking: BookingRecord = {
        ...buildBaseBookingFields(
          bookingRef,
          serverBase,
          serverGstRate,
          serverGstAmount,
          serverTotal
        ),
        paymentStatus: 'Pending',
        paymentMethod: 'Pay After Service',
      };

      // 1. Save atomically to Firestore + RTDB first (~1s, zero wait on Render cold-start / SMTP / SMS!)
      await Promise.resolve(onCreateBooking(newBooking)).catch((saveErr) => {
        console.warn('Pay-later immediate Firebase save warning:', saveErr);
      });

      // 2. IMMEDIATELY display Confirmation Slip + Order ID (stays until customer manually leaves)
      checkoutKeyRef.current = '';
      saveLastConfirmedBooking(newBooking, true);
      clearPendingPaymentDraft();
      setConfirmedBooking(newBooking);
      setStep('confirmed');
      setIsProcessing(false);
      setProcessingMethod(null);
      setProcessingText('');
      window.requestAnimationFrame(() => {
        try {
          window.scrollTo(0, 0);
        } catch {
          // Ignore
        }
      });

      syncSavedProfile();

      // 3. Fire Email/SMS/backend notification asynchronously in background (idempotent by bookingRef!)
      void api
        .createPayLaterBooking({
          bookingRef,
          idempotencyKey: bookingRef,
          packageId: selectedPackageObj.id,
          baseAmount: serverBase,
          packagePrice: serverBase,
          customerName: newBooking.customerName,
          customerEmail: cleanEmail,
          customerPhone: cleanPhone,
          bikeModel: vehicleModel.trim(),
          registrationNumber: registrationNumber.trim().toUpperCase(),
          serviceName: serviceNameLabel,
          slotDate: date,
          slotTime: time,
          address: newBooking.address,
          locationMapUrl: mapUrl || undefined,
        })
        .catch((notifyErr) => {
          console.warn(
            'Background pay-later notification warning (booking already saved in Firebase):',
            notifyErr
          );
        });
    } catch {
      setPaymentError('Could not save your booking. Please try again.');
      setIsProcessing(false);
      setProcessingMethod(null);
      setProcessingText('');
    } finally {
      isSubmittingRef.current = false;
    }
  };

  // =========================================================================
  // STEP 5: PROFESSIONAL TAX INVOICE (NO AUTO-REDIRECT TO HOME)
  // =========================================================================
  if (step === 'confirmed' && confirmedBooking) {
    return (
      <React.Suspense
        fallback={
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-center">
            <div className="w-8 h-8 rounded-full border-3 border-red-200 border-t-[#DC2626] animate-spin" />
            <span className="text-xs font-extrabold text-neutral-600">
              Loading Tax Invoice...
            </span>
          </div>
        }
      >
        <TaxInvoiceView
          booking={confirmedBooking}
          smsQueuedNote
          onTrackBooking={(id, phone) => {
            clearLastConfirmedBooking();
            onTrackBooking(id, phone);
          }}
          onBackToHome={() => {
            clearLastConfirmedBooking();
            setConfirmedBooking(null);
            setStep('location');
            onBackToHome();
          }}
        />
      </React.Suspense>
    );
  }

  // =========================================================================
  // STEP 1: CLEAN LOGIN PROMPT (NO CLUTTERED GUEST CHECKOUT BANNER)
  // =========================================================================
  if (!customerAccount) {
    return (
      <div className="py-10 sm:py-16 max-w-md mx-auto text-center text-black px-2">
        <div className="bg-white rounded-3xl border border-neutral-300 p-7 sm:p-10 shadow-sm space-y-5">
          <div className="flex justify-center">
            <BrandLogo variant="card" showTagline={false} />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-black tracking-tight">
              Book Doorstep Service
            </h1>
            <p className="text-sm font-medium text-neutral-600">
              Sign in quickly to capture your service location, track your mechanic live, and download your GST invoice.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowAuthModal(true)}
            className="w-full min-h-[52px] px-6 py-3 rounded-2xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-base flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm"
          >
            <User className="w-5 h-5" />
            <span>Login to Continue</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <p className="text-xs font-semibold text-neutral-500 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#DC2626]" />
            <span>Quick Google or Email sign-in</span>
          </p>
        </div>

        <CustomerAuthModal
          isOpen={showAuthModal}
          onClose={() => setShowAuthModal(false)}
          onAuthSuccess={(acc) => {
            onCustomerLogin(acc);
            setStep('location');
          }}
        />
      </div>
    );
  }

  // Step progress indicator
  const stepsList: Array<{ key: BookingStep; label: string; num: number }> = [
    { key: 'location', label: 'Location', num: 1 },
    { key: 'details', label: 'Details', num: 2 },
    { key: 'invoice-preview', label: 'Invoice & Pay', num: 3 },
  ];
  const currentIdx = stepsList.findIndex((s) => s.key === step);

  const mapPreviewUrl =
    capturedLocation?.mapsLink ||
    getGoogleMapsLocationUrl(
      capturedLocation?.latitude ?? capturedLocation?.lat,
      capturedLocation?.longitude ?? capturedLocation?.lng
    );

  return (
    <div className="py-5 sm:py-8 max-w-2xl mx-auto pb-12 text-black space-y-5">
      {/* Compact Stepper */}
      <div className="bg-white rounded-2xl border border-neutral-300 px-4 py-3 flex items-center justify-between gap-2">
        {stepsList.map((s, idx) => {
          const isDone = idx < currentIdx;
          const isActive = idx === currentIdx;
          return (
            <div key={s.key} className="flex items-center gap-2 flex-1">
              <div
                className={`w-7 h-7 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 ${
                  isDone
                    ? 'bg-green-600 text-white'
                    : isActive
                    ? 'bg-[#DC2626] text-white'
                    : 'bg-neutral-200 text-neutral-600'
                }`}
              >
                {isDone ? '✓' : s.num}
              </div>
              <span
                className={`text-xs font-extrabold whitespace-nowrap ${
                  isActive ? 'text-black' : 'text-neutral-500'
                }`}
              >
                {s.label}
              </span>
              {idx < stepsList.length - 1 && (
                <div className="h-px bg-neutral-200 flex-1 hidden sm:block" />
              )}
            </div>
          );
        })}
      </div>

      {/* =================================================================== */}
      {/* STEP 2: MANDATORY LOCATION TRACE AFTER LOGIN                        */}
      {/* =================================================================== */}
      {step === 'location' && (
        <div className="bg-white rounded-3xl border-2 border-neutral-300 p-6 sm:p-8 space-y-5">
          <div className="space-y-1">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#DC2626] flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" />
              Step 1 of 3 · Service Location Required
            </span>
            <h1 className="text-2xl font-extrabold text-black">
              Confirm Your Service Location
            </h1>
            <p className="text-xs sm:text-sm font-medium text-neutral-600">
              We capture your live location so our mechanic can reach your doorstep accurately.
            </p>
          </div>

          {locationError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-amber-50 border border-amber-400 text-xs font-bold text-black flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{locationError}</span>
            </div>
          )}

          {!capturedLocation ? (
            <div className="space-y-4">
              <button
                type="button"
                disabled={isLocating}
                onClick={handleCaptureGpsLocation}
                className="w-full min-h-[54px] px-5 py-3 rounded-2xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-75 shadow-sm"
              >
                {isLocating ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>Detecting Live GPS Location...</span>
                  </>
                ) : (
                  <>
                    <Navigation className="w-5 h-5" />
                    <span>Allow &amp; Capture Live Location</span>
                  </>
                )}
              </button>

              {!showManualLocation ? (
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => setShowManualLocation(true)}
                    className="text-xs font-extrabold text-neutral-600 hover:text-[#DC2626] underline cursor-pointer"
                  >
                    GPS not working? Enter area manually
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={handleConfirmManualLocation}
                  className="p-4 rounded-2xl bg-neutral-50 border border-neutral-300 space-y-3"
                >
                  <label className="block text-xs font-extrabold text-black">
                    Enter Your Area / Locality / Landmark
                  </label>
                  <input
                    type="text"
                    required
                    value={manualAreaInput}
                    onChange={(e) => setManualAreaInput(e.target.value)}
                    placeholder="e.g. Chipiyana Buzurg, Crossings Republik, Ghaziabad"
                    className="w-full min-h-[46px] px-4 rounded-xl border border-neutral-300 bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                  <button
                    type="submit"
                    className="w-full min-h-[44px] rounded-xl bg-black hover:bg-neutral-800 text-white text-xs font-extrabold cursor-pointer"
                  >
                    Save Manual Location
                  </button>
                </form>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-green-50 border-2 border-green-500 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-green-800 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    Location Captured (
                    {capturedLocation.source === 'gps' ? 'Live GPS' : 'Manual'})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCapturedLocation(null);
                      setShowManualLocation(false);
                    }}
                    className="text-[11px] font-extrabold text-[#DC2626] underline cursor-pointer"
                  >
                    Change
                  </button>
                </div>
                <p className="text-xs sm:text-sm font-bold text-black">
                  {capturedLocation.address}
                </p>
                {mapPreviewUrl && (
                  <a
                    href={mapPreviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-extrabold text-[#DC2626] hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Verify Pin on Google Maps</span>
                  </a>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setStep('details');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="w-full min-h-[52px] rounded-2xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-base flex items-center justify-center gap-2 cursor-pointer shadow-sm"
              >
                <span>Continue to Details</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* STEP 3: ULTRA-SIMPLE CUSTOMER & VEHICLE DETAILS FORM + T&C          */}
      {/* =================================================================== */}
      {step === 'details' && (
        <form
          onSubmit={handleProceedToInvoice}
          noValidate
          className="bg-white rounded-3xl border border-neutral-300 p-6 sm:p-8 space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#DC2626]">
                Step 2 of 3 · Quick Details
              </span>
              <h1 className="text-2xl font-extrabold text-black">
                Your &amp; Vehicle Details
              </h1>
            </div>
            <button
              type="button"
              onClick={() => setStep('location')}
              className="text-xs font-extrabold text-neutral-600 hover:text-black inline-flex items-center gap-1 cursor-pointer pt-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Location
            </button>
          </div>

          {formError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-extrabold text-black mb-1">
                Full Name <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Enter your name"
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <div>
              <label className="block text-xs font-extrabold text-black mb-1">
                Mobile Number <span className="text-[#DC2626]">*</span>
              </label>
              <div className="relative flex items-center">
                <span className="absolute left-3 text-sm font-extrabold text-black">
                  +91
                </span>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={phoneNumber}
                  onChange={(e) =>
                    setPhoneNumber(e.target.value.replace(/\D/g, ''))
                  }
                  placeholder="10-digit number"
                  className="w-full min-h-[46px] pl-11 pr-9 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-bold text-black tabular-nums focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
                <div className="absolute right-3 pointer-events-none">
                  <CallIcon className="w-3.5 h-3.5" />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-extrabold text-black mb-1">
                Bike / Scooter Model <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                value={vehicleModel}
                onChange={(e) => setVehicleModel(e.target.value)}
                placeholder="e.g. Hero Splendor Plus / Activa 6G"
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <div>
              <label className="block text-xs font-extrabold text-black mb-1">
                Reg. Number (Optional)
              </label>
              <input
                type="text"
                value={registrationNumber}
                onChange={(e) =>
                  setRegistrationNumber(e.target.value.toUpperCase())
                }
                placeholder="e.g. UP 14 AB 1234"
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-mono font-bold uppercase text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>
          </div>

          {/* Package Select */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-extrabold text-black flex items-center gap-1">
                <Wrench className="w-3.5 h-3.5 text-[#DC2626]" />
                Service Package
              </label>
              <button
                type="button"
                onClick={() => onOpenChecklistById(packageId)}
                className="text-xs font-extrabold text-[#DC2626] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <FileText className="w-3 h-3" />
                Checklist
              </button>
            </div>
            <select
              value={packageId}
              onChange={(e) => setPackageId(e.target.value)}
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-bold text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
            >
              {SERVICE_PACKAGES.map((pkg) => (
                <option key={pkg.id} value={pkg.id}>
                  {pkg.name} — ₹{pkg.price} + 18% GST
                </option>
              ))}
            </select>
          </div>

          {/* Short Address / Landmark */}
          <div>
            <label className="block text-xs font-extrabold text-black mb-1">
              Short Address / Landmark <span className="text-[#DC2626]">*</span>
            </label>
            <textarea
              rows={2}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="House/Flat No., Landmark, Area"
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
            />
          </div>

          {/* Date & Time Slot */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-extrabold text-black mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-[#DC2626]" />
                Service Date
              </label>
              <input
                type="date"
                min={todayStr}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-bold text-black tabular-nums focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <div>
              <label className="text-xs font-extrabold text-black mb-1 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-[#DC2626]" />
                Time Slot
              </label>
              <select
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-bold text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              >
                {PREFERRED_TIME_SLOTS.map((slot) => (
                  <option key={slot} value={slot}>
                    {slot}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-extrabold text-black mb-1">
              Quick Note (Optional)
            </label>
            <input
              type="text"
              value={specialRequest}
              onChange={(e) => setSpecialRequest(e.target.value)}
              placeholder="Any specific bike issue?"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
            />
          </div>

          {/* Terms & Conditions Checkbox */}
          <label className="flex items-center gap-3 p-3.5 rounded-2xl bg-red-50/70 border border-red-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={agreedToTerms}
              onChange={(e) => {
                setAgreedToTerms(e.target.checked);
                if (formError) setFormError('');
              }}
              className="w-5 h-5 accent-[#DC2626] rounded cursor-pointer shrink-0"
            />
            <span className="text-xs sm:text-sm font-semibold text-black">
              Yes, I agree to the{' '}
              <strong className="font-extrabold underline">
                Terms &amp; Conditions
              </strong>
            </span>
          </label>

          {agreedToTerms && (
            <button
              type="submit"
              className="w-full min-h-[52px] rounded-2xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-base flex items-center justify-center gap-2 cursor-pointer shadow-sm"
            >
              <span>Proceed to Invoice Summary</span>
              <ArrowRight className="w-5 h-5" />
            </button>
          )}
        </form>
      )}

      {/* =================================================================== */}
      {/* STEP 4: INVOICE SUMMARY (BEFORE PAYMENT) — PAY NOW & PAY LATER      */}
      {/* =================================================================== */}
      {step === 'invoice-preview' && (
        <div className="bg-white rounded-3xl border-2 border-[#DC2626] p-6 sm:p-8 space-y-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#DC2626]">
                Step 3 of 3 · Before Payment
              </span>
              <h1 className="text-2xl font-extrabold text-black">
                Invoice Summary
              </h1>
              <p className="text-xs sm:text-sm font-medium text-neutral-600">
                Review your GST breakdown and choose to pay now or after service completion.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStep('details')}
              disabled={isProcessing}
              className="text-xs font-extrabold text-neutral-600 hover:text-black inline-flex items-center gap-1 cursor-pointer pt-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Edit
            </button>
          </div>

          {/* Summary Details */}
          <div className="p-4 rounded-2xl bg-neutral-50 border border-neutral-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-neutral-500 font-bold block">Customer</span>
              <span className="font-extrabold text-black">
                {customerName} (+91 {phoneNumber})
              </span>
            </div>
            <div>
              <span className="text-neutral-500 font-bold block">Vehicle</span>
              <span className="font-extrabold text-black">
                {vehicleModel}
                {registrationNumber ? ` (${registrationNumber})` : ''}
              </span>
            </div>
            <div>
              <span className="text-neutral-500 font-bold block">Date &amp; Slot</span>
              <span className="font-extrabold text-black">
                {date} · {time}
              </span>
            </div>
            <div>
              <span className="text-neutral-500 font-bold block">Address</span>
              <span className="font-extrabold text-black">{address}</span>
            </div>
          </div>

          {/* 18% GST Tax Table */}
          <div className="rounded-2xl border-2 border-neutral-900 overflow-hidden">
            <div className="px-4 py-2.5 bg-neutral-950 text-white text-xs font-extrabold uppercase tracking-wider flex items-center justify-between">
              <span>Bill Details</span>
              <span>GST @ 18% Extra</span>
            </div>
            <div className="divide-y divide-neutral-200 text-xs sm:text-sm">
              <div className="px-4 py-3 flex items-center justify-between">
                <span className="font-semibold text-neutral-700">
                  {selectedPackageObj.name} (Base Price)
                </span>
                <span className="font-extrabold text-black tabular-nums">
                  {formatINR(gstBreakdown.baseAmount)}
                </span>
              </div>
              <div className="px-4 py-2 flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-600">CGST (9%)</span>
                <span className="font-bold text-black tabular-nums">
                  + {formatINR(gstBreakdown.cgstAmount)}
                </span>
              </div>
              <div className="px-4 py-2 flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-600">SGST (9%)</span>
                <span className="font-bold text-black tabular-nums">
                  + {formatINR(gstBreakdown.sgstAmount)}
                </span>
              </div>
              <div className="px-4 py-2 flex items-center justify-between bg-neutral-50">
                <span className="font-bold text-black">Total GST (18%)</span>
                <span className="font-extrabold text-black tabular-nums">
                  + {formatINR(gstBreakdown.gstAmount)}
                </span>
              </div>
              <div className="px-4 py-3.5 flex items-center justify-between bg-red-50">
                <span className="font-extrabold text-black text-sm sm:text-base">
                  Total Payable
                </span>
                <span className="text-xl font-extrabold text-[#DC2626] tabular-nums">
                  {formatINR(gstBreakdown.totalAmount)}
                </span>
              </div>
            </div>
          </div>

          {paymentError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
              <span>{paymentError}</span>
            </div>
          )}

          {/* TWO CLEAR PAYMENT OPTIONS */}
          <div className="space-y-3 pt-1">
            <button
              type="button"
              disabled={isProcessing}
              onClick={handlePayNowRazorpay}
              className="w-full min-h-[54px] px-5 py-3.5 rounded-2xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 cursor-pointer shadow-md disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {processingMethod === 'pay-now' && isProcessing ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>{processingText || 'Opening Razorpay...'}</span>
                </>
              ) : (
                <>
                  <CreditCard className="w-5 h-5" />
                  <span>
                    Pay Now ({formatINR(gstBreakdown.totalAmount)}) via Razorpay
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isProcessing}
              onClick={handleBookPayLater}
              className="w-full min-h-[52px] px-5 py-3 rounded-2xl bg-black hover:bg-neutral-800 text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 cursor-pointer shadow-sm disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {processingMethod === 'pay-later' && isProcessing ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>{processingText || 'Confirming your booking...'}</span>
                </>
              ) : (
                <>
                  <Wallet className="w-5 h-5" />
                  <span>Book Now &amp; Pay After Service</span>
                </>
              )}
            </button>

            <p className="text-center text-xs font-semibold text-neutral-600">
              Choose <strong>Pay After Service</strong> to get your Booking ID now and pay online later on the same order.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
