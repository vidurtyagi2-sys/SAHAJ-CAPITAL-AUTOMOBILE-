import React, { useEffect, useRef, useState } from 'react';
import {
  Printer,
  Download,
  Loader2,
  AlertCircle,
  Home,
  Compass,
  CheckCircle2,
  Clock,
  MapPin,
  Wrench,
  UserCheck,
  ExternalLink,
} from 'lucide-react';
import {
  BookingRecord,
  BUSINESS_CONFIG,
  calculateServiceGst,
  formatINR,
} from '../config/siteConfig';
import { api } from '../config/api';
import { BrandLogo } from './BrandLogo';
import { CallIcon } from './CallIcon';
import { WhatsAppIcon } from './WhatsAppIcon';
import { getGoogleMapsLocationUrl } from '../utils/razorpay';
import { getSafeGoogleMapsUrl, getSafeImageUrl } from '../utils/safeUrl';

interface TaxInvoiceViewProps {
  booking: BookingRecord;
  smsQueuedNote?: boolean;
  signatoryStampUrl?: string;
  onTrackBooking?: (bookingId: string, phoneNumber: string) => void;
  onBackToHome?: () => void;
  onClose?: () => void;
  compactModal?: boolean;
}

async function waitForImagesInElement(container: HTMLElement, timeoutMs = 6000): Promise<void> {
  if (document.fonts?.ready) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Proceed even if font readiness rejects
    }
  }

  const images = Array.from(container.querySelectorAll('img'));
  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const timer = setTimeout(resolve, timeoutMs);
          const done = () => {
            clearTimeout(timer);
            img.removeEventListener('load', done);
            img.removeEventListener('error', done);
            resolve();
          };
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
        })
    )
  );
}

export const TaxInvoiceView: React.FC<TaxInvoiceViewProps> = ({
  booking,
  smsQueuedNote = false,
  signatoryStampUrl,
  onTrackBooking,
  onBackToHome,
  onClose,
  compactModal = false,
}) => {
  const invoiceSheetRef = useRef<HTMLDivElement>(null);
  const [fetchedStampUrl, setFetchedStampUrl] = useState<string>('');
  const [stampLoadFailed, setStampLoadFailed] = useState<boolean>(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string>('');

  // Load & subscribe to saved Authorized Signatory stamp URL from Admin Panel settings (Firebase RTDB)
  useEffect(() => {
    if (typeof signatoryStampUrl === 'string') {
      setStampLoadFailed(false);
      return;
    }
    let active = true;
    api.getInvoiceSettings().then((settings) => {
      if (!active) return;
      setFetchedStampUrl(getSafeImageUrl(settings.signatoryStampUrl));
      setStampLoadFailed(false);
    });
    const unsub = api.subscribeInvoiceSettings((settings) => {
      setFetchedStampUrl(getSafeImageUrl(settings.signatoryStampUrl));
      setStampLoadFailed(false);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [signatoryStampUrl]);

  const customStampUrl = getSafeImageUrl(
    typeof signatoryStampUrl === 'string' ? signatoryStampUrl : fetchedStampUrl
  );
  const activeStampUrl =
    customStampUrl || getSafeImageUrl(BUSINESS_CONFIG.defaultSignatoryStampUrl);
  const isDefaultPhotoStamp =
    activeStampUrl === BUSINESS_CONFIG.defaultSignatoryStampUrl;

  // Reset image error whenever the URL changes
  useEffect(() => {
    setStampLoadFailed(false);
  }, [activeStampUrl]);

  const gst = calculateServiceGst(booking.baseAmount ?? booking.packagePrice);
  const gstAmount = booking.gstAmount ?? gst.gstAmount;
  const totalAmount = booking.totalAmount ?? gst.totalAmount;
  const isPaid = booking.paymentStatus === 'Paid';

  const assignedName =
    booking.assignedMechanic?.name || booking.assignedMechanicName;
  const assignedPhone = (
    booking.assignedMechanic?.phone ||
    booking.assignedMechanicPhone ||
    ''
  )
    .replace(/\D/g, '')
    .slice(-10);

  const mapUrl = getSafeGoogleMapsUrl(
    booking.customerLocation?.mapsLink ||
      getGoogleMapsLocationUrl(
        booking.customerLocation?.latitude ?? booking.customerLocation?.lat,
        booking.customerLocation?.longitude ?? booking.customerLocation?.lng
      )
  );

  const whatsappText = encodeURIComponent(
    `Hello ${BUSINESS_CONFIG.name},\n\n` +
      `Order / Invoice ID: *${booking.bookingId}*\n` +
      `Status: ${isPaid ? 'PAID' : 'PENDING - PAY AFTER SERVICE'}\n` +
      (booking.paymentId ? `Payment ID: ${booking.paymentId}\n` : '') +
      `Customer: ${booking.customerName} (+91 ${booking.phoneNumber})\n` +
      `Vehicle: ${booking.brand} ${booking.model}${booking.registrationNumber ? ` (${booking.registrationNumber})` : ''}\n` +
      `Service: ${booking.packageName}\n` +
      `Base Price: ${formatINR(gst.baseAmount)}\n` +
      `GST (18%): ${formatINR(gstAmount)}\n` +
      `Grand Total: ${formatINR(totalAmount)}\n` +
      `Slot: ${booking.date} (${booking.time})\n` +
      `Location: ${booking.address || booking.customerLocation?.address || ''}`
  );

  const handlePrintInvoice = () => {
    setPdfError('');
    window.print();
  };

  const handleDownloadPdf = async () => {
    const element = invoiceSheetRef.current;
    if (!element || isGeneratingPdf) return;

    setPdfError('');
    setIsGeneratingPdf(true);

    try {
      await waitForImagesInElement(element);

      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import('html2canvas-pro'),
        import('jspdf'),
      ]);

      const captureWidth = 794;
      const canvas = await html2canvas(element, {
        useCORS: true,
        allowTaint: false,
        scale: 2,
        backgroundColor: '#FFFFFF',
        logging: false,
        windowWidth: Math.max(captureWidth + 64, 900),
        ignoreElements: (el) => {
          if (!(el instanceof HTMLElement)) return false;
          return (
            el.classList.contains('print:hidden') ||
            el.getAttribute('data-pdf-ignore') === 'true'
          );
        },
        onclone: (_clonedDoc, clonedElement) => {
          clonedElement.style.width = `${captureWidth}px`;
          clonedElement.style.maxWidth = `${captureWidth}px`;
          clonedElement.style.margin = '0';
          clonedElement.style.borderRadius = '0';
          clonedElement.style.boxShadow = 'none';
          clonedElement.style.backgroundColor = '#FFFFFF';

          // Pre-clean grey paper background on the default stamp photo for spotless cross-browser PDF rendering
          const clonedStamp = clonedElement.querySelector(
            'img[data-stamp-photo="true"]'
          ) as HTMLImageElement | null;
          if (clonedStamp && clonedStamp.complete && clonedStamp.naturalWidth > 0) {
            try {
              const c = document.createElement('canvas');
              c.width = clonedStamp.naturalWidth;
              c.height = clonedStamp.naturalHeight;
              const ctx = c.getContext('2d');
              if (ctx) {
                ctx.fillStyle = '#FFFFFF';
                ctx.fillRect(0, 0, c.width, c.height);
                ctx.filter = 'brightness(1.72) contrast(1.55) saturate(1.25)';
                ctx.drawImage(clonedStamp, 0, 0);
                clonedStamp.src = c.toDataURL('image/png');
                clonedStamp.style.filter = 'none';
                clonedStamp.style.mixBlendMode = 'normal';
              }
            } catch {
              // Keep original image if canvas preprocessing fails
            }
          }
        },
      });

      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidthMm = pdf.internal.pageSize.getWidth();
      const pageHeightMm = pdf.internal.pageSize.getHeight();
      const marginMm = 10;
      const printableWidthMm = pageWidthMm - marginMm * 2;
      const printableHeightMm = pageHeightMm - marginMm * 2;

      const imgData = canvas.toDataURL('image/png', 1.0);
      const naturalHeightMm = (canvas.height * printableWidthMm) / canvas.width;

      if (naturalHeightMm <= printableHeightMm * 1.25) {
        // Fit cleanly onto a single crisp A4 portrait page so stamp/footer never splits
        let drawWidth = printableWidthMm;
        let drawHeight = naturalHeightMm;
        if (drawHeight > printableHeightMm) {
          const fitRatio = printableHeightMm / drawHeight;
          drawWidth = printableWidthMm * fitRatio;
          drawHeight = printableHeightMm;
        }
        const offsetX = (pageWidthMm - drawWidth) / 2;
        pdf.addImage(imgData, 'PNG', offsetX, marginMm, drawWidth, drawHeight, undefined, 'FAST');
      } else {
        // Multi-page clean slicing for exceptionally tall invoices
        let heightLeft = naturalHeightMm;
        let positionY = marginMm;
        pdf.addImage(imgData, 'PNG', marginMm, positionY, printableWidthMm, naturalHeightMm, undefined, 'FAST');
        heightLeft -= printableHeightMm;

        while (heightLeft > 0.5) {
          positionY = marginMm - (naturalHeightMm - heightLeft);
          pdf.addPage();
          pdf.addImage(imgData, 'PNG', marginMm, positionY, printableWidthMm, naturalHeightMm, undefined, 'FAST');
          heightLeft -= printableHeightMm;
        }
      }

      const safeOrderId =
        String(booking.bookingId || 'SCA-ORDER')
          .trim()
          .replace(/[^a-zA-Z0-9_-]+/g, '-') || 'SCA-ORDER';

      pdf.save(`Invoice-${safeOrderId}.pdf`);
    } catch (err) {
      console.error('Invoice PDF generation failed:', err);
      setPdfError(
        'Could not generate the PDF automatically. Opening print preview so you can save as PDF.'
      );
      setTimeout(() => {
        try {
          window.print();
        } catch {
          // Ignore print errors on restricted browsers
        }
      }, 250);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <div
      className={
        compactModal
          ? 'text-black'
          : 'py-6 sm:py-10 max-w-3xl mx-auto pb-12 text-black'
      }
    >
      {/* Top Quick Navigation Bar (Hidden when printing) */}
      {onBackToHome && !compactModal && (
        <div className="print:hidden mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-extrabold text-neutral-900">
            {isPaid ? (
              <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />
            ) : (
              <Clock className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span>
              {isPaid ? 'Payment Successful' : 'Booking Confirmed'} · Order ID:{' '}
              <span className="font-mono text-[#DC2626]">{booking.bookingId}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={onBackToHome}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer self-start sm:self-auto"
          >
            <Home className="w-4 h-4" />
            <span>Back to Home Page</span>
          </button>
        </div>
      )}

      {/* Printable Formal Tax Invoice Sheet */}
      <div
        id="invoice-print-area"
        ref={invoiceSheetRef}
        className="bg-white rounded-3xl border-2 border-neutral-900 overflow-hidden shadow-md print:border print:rounded-none print:shadow-none"
      >
        {/* Formal Business Header */}
        <div className="bg-neutral-950 text-white px-6 py-5 sm:px-8 sm:py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b-4 border-[#DC2626]">
          <div className="flex items-center gap-3.5">
            <div className="bg-white rounded-xl p-1.5 shrink-0">
              <BrandLogo variant="compact" showTagline={false} />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight leading-tight">
                {BUSINESS_CONFIG.gstBillingAddress.name}
              </h1>
              <p className="text-[11px] font-bold uppercase tracking-wider text-red-400 mt-1">
                {BUSINESS_CONFIG.gstBillingAddress.label}
              </p>
              <p className="text-xs font-semibold text-neutral-200 leading-snug">
                {BUSINESS_CONFIG.gstBillingAddress.line1}{' '}
                {BUSINESS_CONFIG.gstBillingAddress.line2}
              </p>
              <p className="text-xs font-semibold text-neutral-200 leading-snug">
                {BUSINESS_CONFIG.gstBillingAddress.line3}
              </p>
              <p className="text-[11px] font-medium text-neutral-400 mt-0.5">
                Phone: {BUSINESS_CONFIG.phoneDisplay} · {BUSINESS_CONFIG.email}
              </p>
            </div>
          </div>

          <div className="sm:text-right">
            <span className="text-[11px] font-extrabold uppercase tracking-widest text-neutral-400 block">
              TAX INVOICE
            </span>
            <span className="font-mono text-base sm:text-lg font-extrabold text-white tracking-wide block">
              {booking.bookingId}
            </span>
            <span
              className={`mt-1.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-extrabold uppercase tracking-wide ${
                isPaid
                  ? 'bg-green-600 text-white'
                  : 'bg-amber-400 text-black'
              }`}
            >
              {isPaid ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <Clock className="w-3.5 h-3.5" />
              )}
              <span>
                {isPaid ? 'PAID' : 'PENDING - PAY AFTER SERVICE'}
              </span>
            </span>
          </div>
        </div>

        <div className="p-5 sm:p-8 space-y-6">
          {/* Status Notice (non-print / non-PDF) */}
          {smsQueuedNote && (
            <div
              data-pdf-ignore="true"
              className="print:hidden p-3.5 rounded-xl bg-green-50 border border-green-400 text-xs font-bold text-green-900 flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0 mt-0.5" />
              <span>
                {isPaid
                  ? 'Payment verified successfully! Your Tax Invoice is ready below, and confirmation email/SMS are being delivered.'
                  : 'Booking confirmed! Pay after service completion — you can pay online later on this exact Booking ID from Track Booking.'}
              </span>
            </div>
          )}

          {/* Invoice Metadata & Bill-To Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-xs sm:text-sm pb-5 border-b border-neutral-200">
            <div className="space-y-1">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-500 block">
                Billed To (Customer)
              </span>
              <p className="font-extrabold text-black text-base">
                {booking.customerName}
              </p>
              <p className="font-semibold text-neutral-800">
                Mobile: +91 {booking.phoneNumber}
              </p>
              {booking.customerEmail && (
                <p className="font-medium text-neutral-700 break-all">
                  Email: {booking.customerEmail}
                </p>
              )}
              <p className="font-medium text-neutral-700 flex items-start gap-1 pt-0.5">
                <MapPin className="w-3.5 h-3.5 text-[#DC2626] shrink-0 mt-0.5" />
                <span>
                  {booking.address || booking.customerLocation?.address}
                </span>
              </p>
              {mapUrl && (
                <a
                  href={mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-pdf-ignore="true"
                  className="print:hidden inline-flex items-center gap-1 text-[11px] font-extrabold text-[#DC2626] hover:underline pt-0.5"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open Captured GPS Pin in Google Maps</span>
                </a>
              )}
            </div>

            <div className="space-y-1.5 sm:text-right bg-neutral-50 p-4 rounded-2xl border border-neutral-200">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-500 block">
                Invoice &amp; Service Details
              </span>
              <p className="text-xs font-semibold text-neutral-700">
                <strong className="text-black">Date &amp; Time:</strong>{' '}
                {booking.createdDate}
              </p>
              <p className="text-xs font-semibold text-neutral-700">
                <strong className="text-black">Service Slot:</strong>{' '}
                {booking.date} · {booking.time}
              </p>
              <p className="text-xs font-semibold text-neutral-700">
                <strong className="text-black">Vehicle:</strong>{' '}
                {booking.brand} {booking.model}
                {booking.registrationNumber
                  ? ` (${booking.registrationNumber})`
                  : ''}
              </p>
              <p className="text-xs font-semibold text-neutral-700">
                <strong className="text-black">Payment Mode:</strong>{' '}
                {booking.paymentMethod ||
                  (isPaid ? 'Online (Razorpay)' : 'Pay After Service')}
              </p>
              {booking.paymentId && (
                <p className="text-xs font-mono font-bold text-green-800 break-all">
                  Payment ID: {booking.paymentId}
                </p>
              )}
            </div>
          </div>

          {/* Itemized Tax Table */}
          <div className="rounded-2xl border border-neutral-300 overflow-hidden">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-neutral-100 border-b border-neutral-300 text-[11px] font-extrabold uppercase tracking-wider text-neutral-700">
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3 text-right">Amount (INR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                <tr>
                  <td className="px-4 py-3.5">
                    <span className="font-extrabold text-black block">
                      {booking.packageName}
                    </span>
                    <span className="text-xs text-neutral-600">
                      {booking.service} · Doorstep Service
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-right font-bold text-black tabular-nums align-top">
                    {formatINR(gst.baseAmount)}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-neutral-700 font-semibold">
                    CGST @ 9%
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-black tabular-nums">
                    {formatINR(gst.cgstAmount)}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 text-neutral-700 font-semibold">
                    SGST @ 9%
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-black tabular-nums">
                    {formatINR(gst.sgstAmount)}
                  </td>
                </tr>
                <tr className="bg-neutral-50">
                  <td className="px-4 py-2.5 font-bold text-black">
                    Total GST (18% Extra)
                  </td>
                  <td className="px-4 py-2.5 text-right font-extrabold text-black tabular-nums">
                    {formatINR(gstAmount)}
                  </td>
                </tr>
                <tr className="bg-red-50 border-t-2 border-[#DC2626]">
                  <td className="px-4 py-3.5 font-extrabold text-black text-sm sm:text-base">
                    Grand Total {isPaid ? '(Paid)' : '(Payable After Service)'}
                  </td>
                  <td className="px-4 py-3.5 text-right font-extrabold text-[#DC2626] text-lg sm:text-xl tabular-nums">
                    {formatINR(totalAmount)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Assigned Mechanic if available */}
          {assignedName && (
            <div className="p-4 rounded-2xl bg-red-50 border-2 border-[#DC2626] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#DC2626] text-white flex items-center justify-center shrink-0">
                  <Wrench className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#DC2626] flex items-center gap-1">
                    <UserCheck className="w-3 h-3" />
                    Your Assigned Mechanic
                  </span>
                  <p className="text-sm font-extrabold text-black">{assignedName}</p>
                  {assignedPhone && (
                    <p className="text-xs font-mono font-bold text-neutral-800">
                      +91 {assignedPhone}
                    </p>
                  )}
                  {booking.assignedMechanic?.note && (
                    <p className="text-xs font-semibold text-neutral-700 mt-0.5">
                      {booking.assignedMechanic.note}
                    </p>
                  )}
                </div>
              </div>
              {assignedPhone && (
                <a
                  href={`tel:+91${assignedPhone}`}
                  data-pdf-ignore="true"
                  className="print:hidden px-3.5 py-2 rounded-xl bg-[#DC2626] text-white text-xs font-extrabold inline-flex items-center gap-1.5 self-start sm:self-center"
                >
                  <CallIcon className="w-3.5 h-3.5" />
                  <span>Call Mechanic</span>
                </a>
              )}
            </div>
          )}

          {/* Footer Disclaimer & Authorized Signatory Stamp */}
          <div className="pt-4 border-t border-neutral-200 flex flex-col sm:flex-row sm:items-end justify-between gap-5 text-[11px] font-medium text-neutral-600">
            <div className="space-y-1 max-w-md">
              <p className="font-semibold text-neutral-700">
                Computer-generated tax invoice for doorstep automobile servicing.
              </p>
              <p className="text-[10px] text-neutral-500 leading-relaxed">
                {BUSINESS_CONFIG.gstBillingAddress.label}:{' '}
                {BUSINESS_CONFIG.gstBillingAddress.name},{' '}
                {BUSINESS_CONFIG.gstBillingAddress.full}
              </p>
            </div>

            <div className="flex flex-col items-end text-right shrink-0 sm:min-w-[200px]">
              <span className="text-[11px] font-extrabold text-neutral-900 leading-snug">
                For {BUSINESS_CONFIG.gstBillingAddress.name}
              </span>
              <div className="h-[72px] w-full flex items-center justify-end my-1">
                {activeStampUrl && !stampLoadFailed ? (
                  <img
                    src={activeStampUrl}
                    alt="Authorized Signatory Stamp"
                    crossOrigin="anonymous"
                    data-stamp-photo={isDefaultPhotoStamp ? 'true' : undefined}
                    onError={() => setStampLoadFailed(true)}
                    className={`max-h-[68px] w-auto object-contain select-none ${
                      isDefaultPhotoStamp
                        ? 'mix-blend-multiply brightness-[1.72] contrast-[1.55] saturate-[1.25]'
                        : ''
                    }`}
                  />
                ) : (
                  <div
                    aria-label="Signature line"
                    className="w-44 h-[44px] border-b border-neutral-800"
                  />
                )}
              </div>
              <span className="text-[11px] font-bold text-neutral-800 leading-snug">
                Authorized Signatory
              </span>
            </div>
          </div>

          {/* PDF Error Toast (Hidden when printing/PDF) */}
          {pdfError && (
            <div
              role="alert"
              data-pdf-ignore="true"
              className="print:hidden p-3 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
              <span>{pdfError}</span>
            </div>
          )}

          {/* Action Buttons (Hidden when printing / generating PDF) */}
          <div data-pdf-ignore="true" className="print:hidden space-y-2.5 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handlePrintInvoice}
                className="min-h-[48px] px-4 py-2.5 rounded-xl bg-black hover:bg-neutral-800 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Printer className="w-4 h-4" />
                <span>Print Invoice</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isGeneratingPdf}
                className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#DC2626] hover:bg-red-700 disabled:opacity-70 disabled:cursor-not-allowed text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {isGeneratingPdf ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Generating PDF...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>Download Invoice PDF</span>
                  </>
                )}
              </button>
            </div>

            {onTrackBooking && (
              <button
                type="button"
                onClick={() =>
                  onTrackBooking(booking.bookingId, booking.phoneNumber)
                }
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Compass className="w-4 h-4" />
                <span>Track / Pay Pending</span>
              </button>
            )}

            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="w-full min-h-[48px] px-5 py-2.5 rounded-xl border-2 border-neutral-900 bg-white hover:bg-neutral-900 hover:text-white text-neutral-900 font-extrabold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Home className="w-4 h-4" />
                <span>Back to Home Page</span>
              </button>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-5 py-2 rounded-xl border-2 border-neutral-300 hover:bg-neutral-100 text-black font-extrabold text-xs cursor-pointer"
                >
                  Close Invoice
                </button>
              )}
              <a
                href={`https://wa.me/${BUSINESS_CONFIG.whatsappRaw}?text=${whatsappText}`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-green-50 hover:bg-green-100 border border-green-400 text-green-900 font-extrabold text-xs inline-flex items-center gap-1.5"
              >
                <WhatsAppIcon className="w-4 h-4" />
                <span>WhatsApp Invoice</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
