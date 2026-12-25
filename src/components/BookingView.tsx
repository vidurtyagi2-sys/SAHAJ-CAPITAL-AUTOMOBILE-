import React, { useState, useEffect, useMemo } from 'react';
import {
  CheckCircle2,
  Home,
  AlertCircle,
  Calendar,
  Clock,
  MapPin,
  Car,
  User,
  Wrench,
  FileText,
  Search,
  Mail,
  LogOut,
  ShieldCheck,
  Loader2,
  CreditCard,
  Compass,
  UserCheck,
  Printer,
} from 'lucide-react';
import {
  BUSINESS_CONFIG,
  VEHICLE_TYPES,
  VEHICLE_BRANDS,
  VEHICLE_MODELS_BY_BRAND,
  SERVICE_TYPES,
  SERVICE_PACKAGES,
  PREFERRED_TIME_SLOTS,
  BookingRecord,
  CustomerAccount,
  calculateServiceGst,
  formatINR,
} from '../config/siteConfig';
import { BrandLogo } from './BrandLogo';
import { WhatsAppIcon } from './WhatsAppIcon';
import { CallIcon } from './CallIcon';
import { CustomerLoginIcon } from './CustomerLoginIcon';
import { CustomerAuthModal } from './CustomerAuthModal';
import { api, API_BASE_URL } from '../config/api';

interface RazorpayResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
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
      on: (event: string, cb: (res: any) => void) => void;
    };
  }
}

const loadRazorpayScript = (): Promise<boolean> => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(false);
      return;
    }
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
};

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

interface FormErrors {
  customerName?: string;
  customerEmail?: string;
  phoneNumber?: string;
  vehicleType?: string;
  brand?: string;
  model?: string;
  registrationNumber?: string;
  service?: string;
  packageId?: string;
  date?: string;
  time?: string;
  address?: string;
}

export const BookingView: React.FC<BookingViewProps> = ({
  customerAccount,
  onCustomerLogin,
  onCustomerLogout,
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

  // Guest-friendly Service Booking Form State
  const [customerName, setCustomerName] = useState(
    customerAccount?.name || ''
  );
  const [customerEmail, setCustomerEmail] = useState(
    customerAccount?.email || ''
  );
  const [phoneNumber, setPhoneNumber] = useState(
    customerAccount?.phoneNumber || ''
  );
  const [vehicleType, setVehicleType] = useState<string>('Motorcycle');
  const [brand, setBrand] = useState<string>('Hero');
  const [brandSearch, setBrandSearch] = useState<string>('');
  const [model, setModel] = useState<string>('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [service, setService] = useState<string>(initialServiceType);
  const [packageId, setPackageId] = useState<string>(initialPackageId);
  const [date, setDate] = useState<string>(todayStr);
  const [time, setTime] = useState<string>('9 AM - 11 AM');
  const [address, setAddress] = useState(customerAccount?.address || '');
  const [specialRequest, setSpecialRequest] = useState(
    initialSpecialOfferApplied
      ? `Applied Promo Code: ${BUSINESS_CONFIG.specialOffer.code} (Flat ₹100 OFF + Free 20-Point Check)`
      : ''
  );

  const [errors, setErrors] = useState<FormErrors>({});
  const [paymentError, setPaymentError] = useState('');
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [paymentStatusText, setPaymentStatusText] = useState('');
  const [agreedToTermsInForm, setAgreedToTermsInForm] = useState(false);
  const [confirmedBooking, setConfirmedBooking] =
    useState<BookingRecord | null>(null);
  const [smsSentFlag, setSmsSentFlag] = useState<boolean | null>(null);

  // Auto-fill logged-in customer details into booking form
  useEffect(() => {
    if (customerAccount) {
      if (customerAccount.name && !customerName.trim()) {
        setCustomerName(customerAccount.name);
      }
      if (customerAccount.email && !customerEmail.trim()) {
        setCustomerEmail(customerAccount.email);
      }
      if (customerAccount.phoneNumber && !phoneNumber.trim()) {
        setPhoneNumber(customerAccount.phoneNumber);
      }
      if (customerAccount.address && !address.trim()) {
        setAddress(customerAccount.address);
      }
    }
  }, [customerAccount]);

  // Listen live for assigned mechanic updates while viewing the Confirmation Slip
  useEffect(() => {
    if (!confirmedBooking?.bookingId) return;
    const unsub = api.subscribeBookingById(
      confirmedBooking.bookingId,
      (fresh) => {
        if (fresh) {
          setConfirmedBooking((prev) => (prev ? { ...prev, ...fresh } : fresh));
        }
      }
    );
    return () => unsub();
  }, [confirmedBooking?.bookingId]);

  useEffect(() => {
    if (initialServiceType) {
      setService(initialServiceType);
    }
  }, [initialServiceType]);

  useEffect(() => {
    if (initialPackageId) {
      setPackageId(initialPackageId);
    }
  }, [initialPackageId]);

  useEffect(() => {
    if (
      initialSpecialOfferApplied &&
      !specialRequest.includes(BUSINESS_CONFIG.specialOffer.code)
    ) {
      setSpecialRequest((prev) =>
        prev
          ? `${prev} | Promo: ${BUSINESS_CONFIG.specialOffer.code}`
          : `Applied Promo Code: ${BUSINESS_CONFIG.specialOffer.code} (Flat ₹100 OFF + Free 20-Point Check)`
      );
    }
  }, [initialSpecialOfferApplied]);

  const handleAuthSuccess = (account: CustomerAccount) => {
    onCustomerLogin(account);
    if (account.name) setCustomerName(account.name);
    if (account.email) setCustomerEmail(account.email);
    if (account.phoneNumber) setPhoneNumber(account.phoneNumber);
    if (account.address) setAddress(account.address);
    setErrors({});
  };

  const handleBrandChange = (newBrand: string) => {
    setBrand(newBrand);
    const defaultModels = VEHICLE_MODELS_BY_BRAND[newBrand] || [];
    if (defaultModels.length > 0) {
      setModel(defaultModels[0]);
    } else {
      setModel('');
    }

    if (newBrand === 'Royal Enfield') {
      setPackageId('royal-bike-service');
    } else if (newBrand === 'KTM' || newBrand === 'Aprilia') {
      setPackageId('premium-bike-service');
    } else if (
      newBrand === 'Vespa' ||
      newBrand === 'TVS' ||
      newBrand === 'Bajaj'
    ) {
      setPackageId('classic-bike-service');
    }
  };

  const availableModels = useMemo(() => {
    return VEHICLE_MODELS_BY_BRAND[brand] || [];
  }, [brand]);

  const filteredBrands = useMemo(() => {
    if (!brandSearch.trim()) return [...VEHICLE_BRANDS];
    return VEHICLE_BRANDS.filter((b) =>
      b.toLowerCase().includes(brandSearch.toLowerCase())
    );
  }, [brandSearch]);

  const selectedPackageObj = useMemo(() => {
    return (
      SERVICE_PACKAGES.find((p) => p.id === packageId) || SERVICE_PACKAGES[0]
    );
  }, [packageId]);

  const gstBreakdown = useMemo(
    () => calculateServiceGst(selectedPackageObj.price),
    [selectedPackageObj.price]
  );

  const validateForm = (): boolean => {
    const newErrors: FormErrors = {};

    if (!customerName.trim() || customerName.trim().length < 2) {
      newErrors.customerName = 'Please enter your full name';
    }

    const cleanEmail = customerEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      newErrors.customerEmail =
        'Please enter a valid email address for your booking confirmation slip';
    }

    const cleanedPhone = phoneNumber
      .replace(/[\s\-()]/g, '')
      .replace(/^(\+91|91|0)/, '');
    if (!/^[6-9]\d{9}$/.test(cleanedPhone)) {
      newErrors.phoneNumber =
        'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9)';
    }

    if (!vehicleType) {
      newErrors.vehicleType = 'Please select your vehicle type';
    }

    if (!brand) {
      newErrors.brand = 'Please select your vehicle brand';
    }

    if (!model.trim()) {
      newErrors.model = 'Please enter or select your vehicle model';
    }

    if (!registrationNumber.trim() || registrationNumber.trim().length < 4) {
      newErrors.registrationNumber =
        'Please enter your vehicle registration number (e.g., UP 14 AB 1234)';
    }

    if (!service) {
      newErrors.service = 'Please select a service type';
    }

    if (!packageId) {
      newErrors.packageId = 'Please select a service package';
    }

    if (!date) {
      newErrors.date = 'Please select a preferred service date';
    }

    if (!time) {
      newErrors.time = 'Please choose a preferred time slot';
    }

    if (!address.trim() || address.trim().length < 5) {
      newErrors.address =
        'Please enter your complete doorstep service address';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmitAndPay = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentError('');

    if (!validateForm()) {
      return;
    }

    if (!agreedToTermsInForm) {
      setPaymentError('Please accept the Terms & Conditions to proceed.');
      return;
    }

    const cleanedPhone = phoneNumber
      .replace(/[\s\-()]/g, '')
      .replace(/^(\+91|91|0)/, '');
    const cleanEmail = customerEmail.trim().toLowerCase();
    const bikeModelLabel = `${brand} ${model.trim()}`;
    const serviceNameLabel = `${selectedPackageObj.name} (${selectedPackageObj.ccCategory})`;

    setIsProcessingPayment(true);
    setPaymentStatusText('Loading secure Razorpay checkout...');

    try {
      const sdkLoaded = await loadRazorpayScript();
      if (!sdkLoaded || !window.Razorpay) {
        throw new Error(
          'Could not load Razorpay Checkout. Please check your internet connection and try again.'
        );
      }

      if (!API_BASE_URL) {
        // Still attempt relative /api/service/create-order in case same-origin proxy is configured
        console.warn(
          'VITE_API_BASE_URL is not set; attempting same-origin /api/service/create-order'
        );
      }

      setPaymentStatusText('Creating your secure service order...');
      const order = await api.createServiceOrder({
        baseAmount: gstBreakdown.baseAmount,
        amount: gstBreakdown.totalAmount,
        currency: 'INR',
        customerName: customerName.trim(),
        customerEmail: cleanEmail,
        customerPhone: cleanedPhone,
        bikeModel: bikeModelLabel,
        serviceName: serviceNameLabel,
        slotDate: date,
        slotTime: time,
      });

      const serverBase = order.baseAmount ?? gstBreakdown.baseAmount;
      const serverGstAmount = order.gstAmount ?? gstBreakdown.gstAmount;
      const serverGstRate = order.gstRate ?? gstBreakdown.gstRate;
      const serverTotal = order.totalAmount ?? gstBreakdown.totalAmount;

      const bookingRef = order.receipt || `SRV-${Date.now()}`;

      setPaymentStatusText('Waiting for payment completion...');

      await new Promise<void>((resolve, reject) => {
        const options: RazorpayOptions = {
          key: order.keyId,
          amount: order.amount,
          currency: order.currency,
          name: BUSINESS_CONFIG.name,
          description: `${service} — ${selectedPackageObj.name}`,
          order_id: order.orderId,
          prefill: {
            name: customerName.trim(),
            email: cleanEmail,
            contact: `+91${cleanedPhone}`,
          },
          notes: {
            bookingRef,
            bikeModel: bikeModelLabel,
            serviceName: serviceNameLabel,
            slotDate: date,
            slotTime: time,
          },
          theme: { color: '#DC2626' },
          handler: async (response: RazorpayResponse) => {
            try {
              setPaymentStatusText('Verifying payment & sending confirmation...');
              const verifyRes = await api.verifyServicePaymentAndNotify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
                bookingRef,
                customerName: customerName.trim(),
                customerEmail: cleanEmail,
                customerPhone: cleanedPhone,
                bikeModel: bikeModelLabel,
                registrationNumber: registrationNumber.trim().toUpperCase(),
                serviceName: serviceNameLabel,
                packagePrice: serverBase,
                baseAmount: serverBase,
                gstRate: serverGstRate,
                gstAmount: serverGstAmount,
                totalAmount: serverTotal,
                slotDate: date,
                slotTime: time,
                address: address.trim(),
              });

              const finalBookingId = verifyRes.bookingRef || bookingRef;
              setSmsSentFlag(Boolean(verifyRes.smsSent));

              const newBooking: BookingRecord = {
                bookingId: finalBookingId,
                customerId: customerAccount?.id || undefined,
                customerName: customerName.trim(),
                customerEmail: cleanEmail,
                phoneNumber: cleanedPhone,
                vehicleType,
                brand,
                model: model.trim(),
                registrationNumber: registrationNumber.trim().toUpperCase(),
                service,
                packageId: selectedPackageObj.id,
                packageName: serviceNameLabel,
                packagePrice: serverBase,
                baseAmount: serverBase,
                gstRate: serverGstRate,
                gstAmount: serverGstAmount,
                totalAmount: serverTotal,
                date,
                time,
                address: address.trim(),
                specialRequest: specialRequest.trim() || 'None',
                status: 'Confirmed',
                paymentId: response.razorpay_payment_id,
                orderId: response.razorpay_order_id,
                paymentStatus: 'Paid',
                createdDate: new Date().toLocaleString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              };

              await onCreateBooking(newBooking);

              // Update logged-in customer profile for future auto-fill (no passwords!)
              if (customerAccount?.id) {
                const updatedProfile: CustomerAccount = {
                  ...customerAccount,
                  name: customerName.trim(),
                  phoneNumber: cleanedPhone,
                  address: address.trim(),
                };
                onCustomerLogin(updatedProfile);
                api.saveCustomerProfile(updatedProfile).catch(() => {});
              }

              setConfirmedBooking(newBooking);
              window.scrollTo({ top: 0, behavior: 'smooth' });
              resolve();
            } catch (err: any) {
              reject(err);
            }
          },
          modal: {
            ondismiss: () => {
              reject(new Error('Payment was cancelled before completion.'));
            },
          },
        };

        const rzp = new window.Razorpay!(options);
        rzp.on('payment.failed', (failureRes: any) => {
          const msg =
            failureRes?.error?.description ||
            'Payment failed. No booking was created.';
          reject(new Error(msg));
        });
        rzp.open();
      });
    } catch (err: any) {
      const msg =
        err?.message ||
        'Unable to connect to the payment server. Please try again.';
      setPaymentError(
        msg.includes('Failed to fetch')
          ? 'Payment server is currently unreachable. Please check that your Render backend is live and VITE_API_BASE_URL is configured.'
          : msg
      );
    } finally {
      setIsProcessingPayment(false);
      setPaymentStatusText('');
    }
  };

  // ==========================================================================
  // SCREEN: BOOKING CONFIRMATION SLIP (NO SUDDEN REDIRECT TO HOME)
  // ==========================================================================
  if (confirmedBooking) {
    const assignedName =
      confirmedBooking.assignedMechanic?.name ||
      confirmedBooking.assignedMechanicName;
    const assignedPhoneRaw =
      confirmedBooking.assignedMechanic?.phone ||
      confirmedBooking.assignedMechanicPhone ||
      '';
    const assignedPhone = assignedPhoneRaw.replace(/\D/g, '').slice(-10);

    const whatsappConfirmationText = encodeURIComponent(
      `Hello ${BUSINESS_CONFIG.name}, my doorstep service booking is confirmed!\n\n` +
        `Booking ID: *${confirmedBooking.bookingId}*\n` +
        (confirmedBooking.paymentId
          ? `Payment ID: *${confirmedBooking.paymentId}*\n`
          : '') +
        `Name: ${confirmedBooking.customerName}\n` +
        `Email: ${confirmedBooking.customerEmail || ''}\n` +
        `Phone: +91 ${confirmedBooking.phoneNumber}\n` +
        `Vehicle: ${confirmedBooking.brand} ${confirmedBooking.model} (${confirmedBooking.registrationNumber})\n` +
        `Service: ${confirmedBooking.service} - ${confirmedBooking.packageName}\n` +
        `Amount Paid: ₹${confirmedBooking.packagePrice}\n` +
        `Preferred Slot: ${confirmedBooking.date} (${confirmedBooking.time})\n` +
        `Address: ${confirmedBooking.address}`
    );

    return (
      <div className="py-6 sm:py-10 max-w-2xl mx-auto pb-12 text-black">
        <div className="bg-white rounded-3xl border-2 border-[#DC2626] p-6 sm:p-10 shadow-sm text-center">
          {/* Official Brand Logo */}
          <div className="flex justify-center mb-5">
            <BrandLogo variant="card" />
          </div>

          {/* Success Icon */}
          <div className="w-16 h-16 rounded-full bg-green-50 border-2 border-green-600 text-green-700 flex items-center justify-center mx-auto mb-4">
            <CheckCircle2 className="w-9 h-9" />
          </div>

          <p className="text-xs font-extrabold uppercase tracking-wider text-green-700 mb-1">
            Payment Successful · Tax Invoice Generated
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-black">
            Booking Confirmation &amp; Tax Invoice
          </h1>
          <p className="text-sm text-neutral-700 font-medium mt-2 max-w-md mx-auto">
            A confirmation email with your invoice has been sent to{' '}
            <strong className="text-black">
              {confirmedBooking.customerEmail}
            </strong>
            {smsSentFlag ? ' and an SMS alert was sent to your mobile.' : '.'}
          </p>

          {/* Booking ID & Payment ID Box */}
          {(() => {
            const slipGst = calculateServiceGst(
              confirmedBooking.baseAmount ?? confirmedBooking.packagePrice
            );
            const slipTotal = confirmedBooking.totalAmount ?? slipGst.totalAmount;
            return (
              <>
                <div className="my-6 grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                  <div className="p-4 rounded-2xl bg-red-50 border-2 border-[#DC2626]">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-600 block">
                      Booking / Invoice ID
                    </span>
                    <span className="text-lg sm:text-xl font-extrabold font-mono text-[#DC2626] tracking-wide mt-0.5 block break-all">
                      {confirmedBooking.bookingId}
                    </span>
                  </div>
                  <div className="p-4 rounded-2xl bg-green-50 border-2 border-green-500">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-600 block">
                      Payment ID (Paid {formatINR(slipTotal)})
                    </span>
                    <span className="text-sm sm:text-base font-extrabold font-mono text-green-900 mt-1 block break-all">
                      {confirmedBooking.paymentId || 'Confirmed'}
                    </span>
                  </div>
                </div>

                {/* GST Tax Invoice Breakdown Table */}
                <div className="mb-6 rounded-2xl border-2 border-neutral-300 overflow-hidden text-left bg-white">
                  <div className="px-4 py-2.5 bg-neutral-900 text-white text-xs font-extrabold uppercase tracking-wider flex items-center justify-between">
                    <span>Tax Invoice Summary</span>
                    <span>GST @ {confirmedBooking.gstRate ?? slipGst.gstRate}%</span>
                  </div>
                  <div className="divide-y divide-neutral-200 text-xs sm:text-sm">
                    <div className="px-4 py-2.5 flex items-center justify-between">
                      <span className="font-semibold text-neutral-700">
                        Service Package Base Price
                      </span>
                      <span className="font-extrabold text-black tabular-nums">
                        {formatINR(slipGst.baseAmount)}
                      </span>
                    </div>
                    <div className="px-4 py-2 flex items-center justify-between">
                      <span className="font-semibold text-neutral-700">
                        CGST (9%)
                      </span>
                      <span className="font-bold text-black tabular-nums">
                        + {formatINR(slipGst.cgstAmount)}
                      </span>
                    </div>
                    <div className="px-4 py-2 flex items-center justify-between">
                      <span className="font-semibold text-neutral-700">
                        SGST (9%)
                      </span>
                      <span className="font-bold text-black tabular-nums">
                        + {formatINR(slipGst.sgstAmount)}
                      </span>
                    </div>
                    <div className="px-4 py-2 flex items-center justify-between bg-neutral-50">
                      <span className="font-bold text-black">
                        Total GST (18% Extra)
                      </span>
                      <span className="font-extrabold text-black tabular-nums">
                        + {formatINR(confirmedBooking.gstAmount ?? slipGst.gstAmount)}
                      </span>
                    </div>
                    <div className="px-4 py-3 flex items-center justify-between bg-red-50">
                      <span className="text-sm font-extrabold text-black">
                        Grand Total Paid (Incl. 18% GST)
                      </span>
                      <span className="text-lg font-extrabold text-[#DC2626] tabular-nums">
                        {formatINR(slipTotal)}
                      </span>
                    </div>
                  </div>
                </div>
              </>
            );
          })()}

          {/* Slip Summary Details Card */}
          <div className="text-left bg-neutral-50 rounded-2xl border border-neutral-300 p-5 sm:p-6 space-y-4 mb-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <span className="text-xs font-bold text-neutral-500 block">
                  Customer Details
                </span>
                <span className="text-sm font-extrabold text-black block">
                  {confirmedBooking.customerName}
                </span>
                <span className="text-xs font-bold text-neutral-700 block">
                  +91 {confirmedBooking.phoneNumber}
                </span>
                <span className="text-xs font-semibold text-neutral-700 block break-all">
                  {confirmedBooking.customerEmail}
                </span>
              </div>

              <div>
                <span className="text-xs font-bold text-neutral-500 block">
                  Bike Model &amp; Reg No
                </span>
                <span className="text-sm font-extrabold text-black block">
                  {confirmedBooking.brand} {confirmedBooking.model} (
                  {confirmedBooking.vehicleType})
                </span>
                <span className="text-xs font-mono font-bold text-neutral-800">
                  Reg: {confirmedBooking.registrationNumber}
                </span>
              </div>

              <div>
                <span className="text-xs font-bold text-neutral-500 block">
                  Service Name &amp; Package
                </span>
                <span className="text-sm font-extrabold text-black block">
                  {confirmedBooking.service}
                </span>
                <span className="text-xs text-neutral-800 font-bold">
                  {confirmedBooking.packageName}
                </span>
              </div>

              <div>
                <span className="text-xs font-bold text-neutral-500 block">
                  Date &amp; Time Slot
                </span>
                <span className="text-sm font-extrabold text-black block tabular-nums">
                  {confirmedBooking.date}
                </span>
                <span className="text-xs text-neutral-800 font-bold">
                  {confirmedBooking.time}
                </span>
              </div>
            </div>

            <div className="pt-3 border-t border-neutral-200">
              <span className="text-xs font-bold text-neutral-500 block">
                Service Address
              </span>
              <span className="text-xs sm:text-sm font-extrabold text-black">
                {confirmedBooking.address}
              </span>
            </div>

            {/* Live Assigned Mechanic Card inside Slip */}
            {assignedName ? (
              <div className="pt-3 border-t border-neutral-200">
                <div className="p-4 rounded-xl bg-red-50 border-2 border-[#DC2626] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-[#DC2626] text-white flex items-center justify-center shrink-0">
                      <Wrench className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#DC2626] flex items-center gap-1">
                        <UserCheck className="w-3 h-3" />
                        Your Assigned Mechanic
                      </span>
                      <span className="text-sm font-extrabold text-black block">
                        {assignedName}
                      </span>
                      {assignedPhone && (
                        <span className="text-xs font-mono font-bold text-neutral-800 block">
                          +91 {assignedPhone}
                        </span>
                      )}
                      {confirmedBooking.assignedMechanic?.note && (
                        <span className="text-xs font-semibold text-neutral-700 block mt-0.5">
                          {confirmedBooking.assignedMechanic.note}
                        </span>
                      )}
                    </div>
                  </div>
                  {assignedPhone && (
                    <a
                      href={`tel:+91${assignedPhone}`}
                      className="px-3.5 py-2 rounded-xl bg-[#DC2626] text-white font-extrabold text-xs inline-flex items-center gap-1.5 self-start sm:self-center"
                    >
                      <CallIcon className="w-3.5 h-3.5" />
                      <span>Call Now</span>
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div className="pt-3 border-t border-neutral-200 text-xs font-semibold text-neutral-600 flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#DC2626] shrink-0" />
                <span>
                  Our team is assigning your doorstep mechanic now. Tap{' '}
                  <strong className="text-black">Track Booking</strong> below to see live mechanic updates!
                </span>
              </div>
            )}
          </div>

          {/* Primary Slip Action Buttons: Track Booking & Back to Home */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
            <button
              type="button"
              onClick={() =>
                onTrackBooking(
                  confirmedBooking.bookingId,
                  confirmedBooking.phoneNumber
                )
              }
              className="min-h-[50px] px-5 py-3 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm"
            >
              <Compass className="w-4 h-4" />
              <span>Track Booking</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setConfirmedBooking(null);
                onBackToHome();
              }}
              className="min-h-[50px] px-5 py-3 rounded-xl border-2 border-neutral-300 hover:bg-neutral-100 text-black font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Home className="w-4 h-4 shrink-0 text-black" />
              <span>Back to Home</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 print:hidden">
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-black hover:bg-neutral-800 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print / Save Invoice</span>
            </button>

            <a
              href={`tel:${BUSINESS_CONFIG.phoneRaw}`}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-neutral-100 hover:bg-red-50 border border-neutral-300 text-black font-extrabold text-xs flex items-center justify-center gap-1.5"
            >
              <CallIcon className="w-4 h-4" />
              <span>Call Support</span>
            </a>

            <a
              href={`https://wa.me/${BUSINESS_CONFIG.whatsappRaw}?text=${whatsappConfirmationText}`}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 py-2 rounded-xl bg-green-50 hover:bg-green-100 border border-green-400 text-green-900 font-extrabold text-xs flex items-center justify-center gap-1.5"
            >
              <WhatsAppIcon className="w-4 h-4" />
              <span>Share on WhatsApp</span>
            </a>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // GUEST-FIRST SERVICE BOOKING FORM (WITH OPTIONAL CUSTOMER LOGIN)
  // ==========================================================================
  return (
    <div className="py-5 sm:py-8 max-w-3xl mx-auto pb-12 text-black space-y-6">
      {/* Optional Customer Login Strip (never blocks Guest Checkout!) */}
      {customerAccount ? (
        <div className="bg-red-50/90 rounded-2xl border-2 border-[#DC2626] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white border border-[#DC2626] text-black font-extrabold flex items-center justify-center shrink-0">
              <CustomerLoginIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-600 block">
                Logged in — Details Auto-Filled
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
              <strong className="font-extrabold">Guest Checkout Enabled</strong> — No login required. Or sign in to auto-fill saved details.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAuthModal(true)}
            className="min-h-[38px] px-4 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 border border-[#DC2626] text-xs font-extrabold text-black shrink-0 cursor-pointer"
          >
            Optional Login
          </button>
        </div>
      )}

      {/* Header Banner */}
      <div className="bg-white rounded-3xl border border-neutral-300 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-xs font-extrabold text-black uppercase tracking-wider flex items-center gap-1.5 mb-1">
            <span className="w-2 h-2 rounded-full bg-[#DC2626] inline-block" />
            <span>DOORSTEP &amp; WORKSHOP SERVICE BOOKING</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-black">
            Book Your Service
          </h1>
          <p className="text-sm sm:text-base text-neutral-700 font-medium mt-1">
            Get professional automobile service at your convenience with secure Razorpay checkout.
          </p>
        </div>
        <BrandLogo variant="compact" className="self-start sm:self-center" />
      </div>

      {/* Booking Form Card */}
      <form
        onSubmit={handleSubmitAndPay}
        noValidate
        className="bg-white rounded-3xl border border-neutral-300 p-5 sm:p-8 space-y-6"
      >
        {/* Error summary alert */}
        {Object.keys(errors).length > 0 && (
          <div
            role="alert"
            className="p-4 rounded-2xl bg-red-50 border-2 border-[#DC2626] text-black flex items-start gap-3"
          >
            <AlertCircle className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-black">
              <strong className="font-extrabold block">
                Please check the highlighted fields below:
              </strong>
              <span className="font-medium">
                Fill in all required contact, vehicle, and schedule details to
                continue to payment.
              </span>
            </div>
          </div>
        )}

        {paymentError && (
          <div
            role="alert"
            className="p-4 rounded-2xl bg-red-50 border-2 border-[#DC2626] text-black flex items-start gap-3"
          >
            <AlertCircle className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-black">
              <strong className="font-extrabold block">Payment Notice</strong>
              <span className="font-medium">{paymentError}</span>
            </div>
          </div>
        )}

        {/* SECTION A: CUSTOMER DETAILS */}
        <div>
          <h2 className="text-base font-extrabold text-black pb-2 border-b border-neutral-200 mb-4 flex items-center gap-2">
            <User className="w-4 h-4 text-[#DC2626]" />
            <span>1. Customer Contact Details</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* Customer Name */}
            <div>
              <label
                htmlFor="customerName"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Full Name <span className="text-[#DC2626]">*</span>
              </label>
              <input
                id="customerName"
                type="text"
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  if (errors.customerName)
                    setErrors({ ...errors, customerName: undefined });
                }}
                placeholder="Enter your name"
                className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl border text-sm text-black font-medium placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#DC2626] transition-all ${
                  errors.customerName
                    ? 'border-[#DC2626] bg-red-50/40'
                    : 'border-neutral-300 bg-neutral-50/50 focus:bg-white'
                }`}
              />
              {errors.customerName && (
                <p className="text-xs text-black font-bold mt-1">
                  • {errors.customerName}
                </p>
              )}
            </div>

            {/* Email ID (Editable for guests, auto-filled if logged in) */}
            <div>
              <label
                htmlFor="customerEmail"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Email ID <span className="text-[#DC2626]">*</span>
              </label>
              <div className="relative flex items-center">
                <Mail className="w-4 h-4 text-neutral-500 absolute left-3.5 pointer-events-none" />
                <input
                  id="customerEmail"
                  type="email"
                  value={customerEmail}
                  onChange={(e) => {
                    setCustomerEmail(e.target.value);
                    if (errors.customerEmail)
                      setErrors({ ...errors, customerEmail: undefined });
                  }}
                  placeholder="yourname@gmail.com"
                  className={`w-full min-h-[48px] pl-10 pr-4 py-2.5 rounded-xl border text-sm text-black font-medium placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#DC2626] transition-all ${
                    errors.customerEmail
                      ? 'border-[#DC2626] bg-red-50/40'
                      : 'border-neutral-300 bg-neutral-50/50 focus:bg-white'
                  }`}
                />
              </div>
              {errors.customerEmail && (
                <p className="text-xs text-black font-bold mt-1">
                  • {errors.customerEmail}
                </p>
              )}
            </div>

            {/* Mobile Number */}
            <div>
              <label
                htmlFor="phoneNumber"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Mobile Number <span className="text-[#DC2626]">*</span>
              </label>
              <div className="relative flex items-center">
                <span className="absolute left-3.5 text-sm font-extrabold text-black select-none">
                  +91
                </span>
                <input
                  id="phoneNumber"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={phoneNumber}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/\D/g, '');
                    setPhoneNumber(digitsOnly);
                    if (errors.phoneNumber)
                      setErrors({ ...errors, phoneNumber: undefined });
                  }}
                  placeholder="Enter phone number"
                  className={`w-full min-h-[48px] pl-12 pr-10 py-2.5 rounded-xl border text-sm text-black font-medium placeholder:text-neutral-500 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#DC2626] transition-all ${
                    errors.phoneNumber
                      ? 'border-[#DC2626] bg-red-50/40'
                      : 'border-neutral-300 bg-neutral-50/50 focus:bg-white'
                  }`}
                />
                <div className="absolute right-3.5 pointer-events-none flex items-center">
                  <CallIcon className="w-4 h-4" />
                </div>
              </div>
              {errors.phoneNumber && (
                <p className="text-xs text-black font-bold mt-1">
                  • {errors.phoneNumber}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* SECTION B: VEHICLE DETAILS */}
        <div>
          <h2 className="text-base font-extrabold text-black pb-2 border-b border-neutral-200 mb-4 flex items-center gap-2">
            <Car className="w-4 h-4 text-[#DC2626]" />
            <span>2. Vehicle Information</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="vehicleType"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Vehicle Type <span className="text-[#DC2626]">*</span>
              </label>
              <select
                id="vehicleType"
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value)}
                className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-neutral-300 bg-neutral-50/50 focus:bg-white text-sm text-black font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              >
                {VEHICLE_TYPES.map((vt) => (
                  <option key={vt} value={vt}>
                    {vt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="vehicleBrand"
                  className="block text-xs sm:text-sm font-extrabold text-black"
                >
                  Vehicle Brand <span className="text-[#DC2626]">*</span>
                </label>
                <div className="relative">
                  <Search className="w-3 h-3 text-black absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={brandSearch}
                    onChange={(e) => setBrandSearch(e.target.value)}
                    placeholder="Filter brand..."
                    aria-label="Filter vehicle brands"
                    className="pl-6 pr-2 py-0.5 text-xs rounded-lg border border-neutral-300 bg-neutral-50 text-black font-medium w-28 focus:outline-none focus:border-[#DC2626]"
                  />
                </div>
              </div>
              <select
                id="vehicleBrand"
                value={brand}
                onChange={(e) => handleBrandChange(e.target.value)}
                className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-neutral-300 bg-neutral-50/50 focus:bg-white text-sm text-black font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              >
                {filteredBrands.map((vb) => (
                  <option key={vb} value={vb}>
                    {vb}
                  </option>
                ))}
                {!filteredBrands.includes(brand as any) && (
                  <option value={brand}>{brand}</option>
                )}
              </select>
            </div>

            <div>
              <label
                htmlFor="vehicleModel"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Vehicle Model <span className="text-[#DC2626]">*</span>
              </label>
              <input
                id="vehicleModel"
                list="brand-models-list"
                type="text"
                value={model}
                onChange={(e) => {
                  setModel(e.target.value);
                  if (errors.model) setErrors({ ...errors, model: undefined });
                }}
                placeholder={`Search or type ${brand} model (e.g. ${
                  availableModels[0] || 'Splendor / Classic 350'
                })`}
                className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl border text-sm text-black font-medium placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#DC2626] transition-all ${
                  errors.model
                    ? 'border-[#DC2626] bg-red-50/40'
                    : 'border-neutral-300 bg-neutral-50/50 focus:bg-white'
                }`}
              />
              <datalist id="brand-models-list">
                {availableModels.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              {availableModels.length > 0 && (
                <div className="mt-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  <span className="text-[11px] font-bold text-black shrink-0">
                    Popular:
                  </span>
                  {availableModels.slice(0, 4).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setModel(m);
                        if (errors.model)
                          setErrors({ ...errors, model: undefined });
                      }}
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                        model === m
                          ? 'bg-[#DC2626] text-black border-red-800'
                          : 'bg-neutral-100 text-black border-neutral-300 hover:bg-red-50'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
              {errors.model && (
                <p className="text-xs text-black font-bold mt-1">
                  • {errors.model}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="registrationNumber"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Vehicle Registration Number{' '}
                <span className="text-[#DC2626]">*</span>
              </label>
              <input
                id="registrationNumber"
                type="text"
                value={registrationNumber}
                onChange={(e) => {
                  setRegistrationNumber(e.target.value.toUpperCase());
                  if (errors.registrationNumber)
                    setErrors({ ...errors, registrationNumber: undefined });
                }}
                placeholder="Enter vehicle number"
                className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-mono font-bold uppercase text-black placeholder:font-sans placeholder:normal-case placeholder:font-normal placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#DC2626] transition-all ${
                  errors.registrationNumber
                    ? 'border-[#DC2626] bg-red-50/40'
                    : 'border-neutral-300 bg-neutral-50/50 focus:bg-white'
                }`}
              />
              {errors.registrationNumber && (
                <p className="text-xs text-black font-bold mt-1">
                  • {errors.registrationNumber}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* SECTION C: SERVICE & PACKAGE SELECTION */}
        <div>
          <h2 className="text-base font-extrabold text-black pb-2 border-b border-neutral-200 mb-4 flex items-center gap-2">
            <Wrench className="w-4 h-4 text-[#DC2626]" />
            <span>3. Service Type &amp; Package</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
            <div>
              <label
                htmlFor="serviceType"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Service Type <span className="text-[#DC2626]">*</span>
              </label>
              <select
                id="serviceType"
                value={service}
                onChange={(e) => setService(e.target.value)}
                className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-neutral-300 bg-neutral-50/50 focus:bg-white text-sm text-black font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              >
                {SERVICE_TYPES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="servicePackage"
                  className="block text-xs sm:text-sm font-extrabold text-black"
                >
                  Service Package <span className="text-[#DC2626]">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => onOpenChecklistById(packageId)}
                  className="text-xs font-extrabold text-black hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#DC2626]" />
                  <span>View Checklist</span>
                </button>
              </div>
              <select
                id="servicePackage"
                value={packageId}
                onChange={(e) => setPackageId(e.target.value)}
                className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-neutral-300 bg-neutral-50/50 focus:bg-white text-sm text-black font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              >
                {SERVICE_PACKAGES.map((pkg) => (
                  <option key={pkg.id} value={pkg.id}>
                    {pkg.name} ({pkg.ccCategory}) — ₹{pkg.price}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-red-50/70 border border-red-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-black">
                  Selected: {selectedPackageObj.name} ·{' '}
                  {selectedPackageObj.ccCategory}
                </div>
                <p className="text-xs text-black font-medium mt-0.5">
                  Includes: {selectedPackageObj.summaryPoints.join(' · ')}
                </p>
              </div>
              <div className="sm:text-right shrink-0">
                <span className="text-[11px] font-bold text-neutral-600 block">
                  Base Package Price
                </span>
                <span className="text-base font-extrabold text-black tabular-nums">
                  {formatINR(gstBreakdown.baseAmount)} + 18% GST
                </span>
              </div>
            </div>
            <div className="pt-2.5 border-t border-red-200 flex items-center justify-between text-xs">
              <span className="font-bold text-neutral-700">
                Total Payable (Incl. 18% GST — {formatINR(gstBreakdown.gstAmount)})
              </span>
              <span className="text-lg font-extrabold text-[#DC2626] tabular-nums">
                {formatINR(gstBreakdown.totalAmount)}
              </span>
            </div>
          </div>
        </div>

        {/* SECTION D: DATE, TIME SLOT & ADDRESS */}
        <div>
          <h2 className="text-base font-extrabold text-black pb-2 border-b border-neutral-200 mb-4 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#DC2626]" />
            <span>4. Schedule &amp; Doorstep Address</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
            <div>
              <label
                htmlFor="preferredDate"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Preferred Date <span className="text-[#DC2626]">*</span>
              </label>
              <input
                id="preferredDate"
                type="date"
                min={todayStr}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  if (errors.date) setErrors({ ...errors, date: undefined });
                }}
                className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-neutral-300 bg-neutral-50/50 focus:bg-white text-sm text-black font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
              {errors.date && (
                <p className="text-xs text-black font-bold mt-1">
                  • {errors.date}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="preferredTimeSlot"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Preferred Time Slot <span className="text-[#DC2626]">*</span>
              </label>
              <select
                id="preferredTimeSlot"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-neutral-300 bg-neutral-50/50 focus:bg-white text-sm text-black font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              >
                {PREFERRED_TIME_SLOTS.map((slot) => (
                  <option key={slot} value={slot}>
                    {slot}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mb-5">
            <span className="text-xs font-bold text-black mb-2 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-[#DC2626]" />
              <span>Quick Select Time Slot:</span>
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {PREFERRED_TIME_SLOTS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setTime(slot)}
                  className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer whitespace-nowrap ${
                    time === slot
                      ? 'bg-[#DC2626] text-white border-red-800 shadow-xs'
                      : 'bg-neutral-50 text-black border-neutral-300 hover:bg-red-50'
                  }`}
                >
                  {slot}
                </button>
              ))}
            </div>
          </div>

          <div className="mb-4">
            <label
              htmlFor="serviceAddress"
              className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
            >
              Service Location / Address <span className="text-[#DC2626]">*</span>
            </label>
            <div className="relative">
              <MapPin className="w-4 h-4 text-[#DC2626] absolute left-3.5 top-3.5 pointer-events-none" />
              <textarea
                id="serviceAddress"
                rows={2}
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value);
                  if (errors.address)
                    setErrors({ ...errors, address: undefined });
                }}
                placeholder="Enter your house/flat no., locality, and city"
                className={`w-full pl-10 pr-4 py-3 rounded-xl border text-sm text-black font-medium placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#DC2626] transition-all ${
                  errors.address
                    ? 'border-[#DC2626] bg-red-50/40'
                    : 'border-neutral-300 bg-neutral-50/50 focus:bg-white'
                }`}
              />
            </div>
            {errors.address && (
              <p className="text-xs text-black font-bold mt-1">
                • {errors.address}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="specialRequest"
              className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
            >
              Special Request (Optional)
            </label>
            <textarea
              id="specialRequest"
              rows={2}
              value={specialRequest}
              onChange={(e) => setSpecialRequest(e.target.value)}
              placeholder="Describe your problem or special request..."
              className="w-full px-4 py-3 rounded-xl border border-neutral-300 bg-neutral-50/50 focus:bg-white text-sm text-black font-medium placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#DC2626] transition-all"
            />
          </div>
        </div>

        {/* TERMS & RAZORPAY SUBMIT */}
        <div className="pt-2 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-red-50/70 border border-red-200">
            <label
              htmlFor="bookingFormTermsCheckbox"
              className="flex items-center gap-3 cursor-pointer select-none"
            >
              <input
                id="bookingFormTermsCheckbox"
                type="checkbox"
                checked={agreedToTermsInForm}
                onChange={(e) => {
                  setAgreedToTermsInForm(e.target.checked);
                  if (paymentError) setPaymentError('');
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
          </div>

          {/* Pre-Payment Invoice & GST Breakdown */}
          <div className="rounded-2xl border-2 border-[#DC2626] bg-white overflow-hidden">
            <div className="px-4 py-2.5 bg-red-50 border-b border-red-200 flex items-center justify-between text-xs font-extrabold text-black uppercase tracking-wider">
              <span>Invoice Summary (Before Payment)</span>
              <span className="text-[#DC2626]">GST 18% Extra</span>
            </div>
            <div className="p-4 space-y-2 text-xs sm:text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-neutral-700">
                  {selectedPackageObj.name} (Base Price)
                </span>
                <span className="font-bold text-black tabular-nums">
                  {formatINR(gstBreakdown.baseAmount)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-600">CGST (9%)</span>
                <span className="font-semibold text-black tabular-nums">
                  + {formatINR(gstBreakdown.cgstAmount)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-neutral-600">SGST (9%)</span>
                <span className="font-semibold text-black tabular-nums">
                  + {formatINR(gstBreakdown.sgstAmount)}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-neutral-200">
                <span className="font-extrabold text-black">
                  Total Payable (Incl. 18% GST)
                </span>
                <span className="text-lg font-extrabold text-[#DC2626] tabular-nums">
                  {formatINR(gstBreakdown.totalAmount)}
                </span>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={!agreedToTermsInForm || isProcessingPayment}
            className={`w-full min-h-[54px] py-4 px-6 rounded-2xl font-extrabold text-base tracking-wide flex items-center justify-center gap-2.5 transition-all border ${
              agreedToTermsInForm && !isProcessingPayment
                ? 'bg-[#DC2626] hover:bg-red-700 active:scale-[0.99] text-white shadow-md border-red-800 cursor-pointer'
                : 'bg-neutral-200 border-neutral-300 text-neutral-500 opacity-70 cursor-not-allowed'
            }`}
          >
            {isProcessingPayment ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>{paymentStatusText || 'Processing Payment...'}</span>
              </>
            ) : (
              <>
                <CreditCard className="w-5 h-5" />
                <span>
                  Pay {formatINR(gstBreakdown.totalAmount)} &amp; Confirm Booking
                </span>
              </>
            )}
          </button>

          <p className="text-center text-xs font-bold text-neutral-600 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#DC2626]" />
            <span>
              Secured by Razorpay · Includes 18% GST Tax Invoice, Email &amp; SMS Confirmation
            </span>
          </p>
        </div>
      </form>

      <CustomerAuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
};
