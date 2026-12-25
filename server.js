import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import Razorpay from 'razorpay';
import nodemailer from 'nodemailer';

const app = express();
const PORT = Number(process.env.PORT) || 10000;
const DEFAULT_ADMIN_EMAIL = 'sahajcapitalautomobile@zohomail.in';

const ALLOWED_ORIGINS = new Set([
  'https://service-booking.sahajcapitalautomobile.com',
  'https://vidurtyagi2-sys.github.io',
  'http://localhost:5173',
]);

app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser health checks/server calls and strictly allowlisted origins
      if (!origin || ALLOWED_ORIGINS.has(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

app.use(express.json({ limit: '256kb' }));

// Helpers
function sanitizeText(value, maxLen = 250) {
  return String(value ?? '')
    .trim()
    .slice(0, maxLen);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatIndianPhone(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`;
  }
  return digits ? `+${digits}` : '';
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email ?? '').trim());
}

const GST_RATE = 18;

function computeGst(basePrice) {
  const baseAmount = Math.max(0, Math.round((Number(basePrice) || 0) * 100) / 100);
  const gstAmount = Math.round(baseAmount * GST_RATE) / 100;
  const cgstAmount = Math.round((gstAmount / 2) * 100) / 100;
  const sgstAmount = Math.round((gstAmount - cgstAmount) * 100) / 100;
  const totalAmount = Math.round((baseAmount + gstAmount) * 100) / 100;
  return { baseAmount, gstRate: GST_RATE, gstAmount, cgstAmount, sgstAmount, totalAmount };
}

function fmtInr(val) {
  return Number(val || 0).toFixed(2);
}

function sanitizeBookingRef(ref) {
  if (typeof ref === 'string' && /^SRV-[A-Z0-9-]+$/i.test(ref.trim())) {
    return ref.trim();
  }
  return `SRV-${Date.now()}`;
}

function getRazorpayClient() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    throw new Error('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set on the server.');
  }
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

const DEFAULT_TRACCAR_SMS_URL = 'https://www.traccar.org/sms/';

function getMailTransporter() {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) {
    return null;
  }
  const smtpPort = Number(process.env.SMTP_PORT) || 465;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: smtpPort,
    secure: smtpPort === 465,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    family: 4,
  });
}

function buildInvoiceObject({
  bookingId,
  paymentId,
  isPaid,
  customerName,
  customerEmail,
  customerPhone,
  bikeModel,
  registrationNumber,
  serviceName,
  gst,
  slotDate,
  slotTime,
  address,
}) {
  return {
    bookingId,
    paymentId: paymentId || '',
    paymentStatus: isPaid ? 'PAID' : 'PENDING - PAY AFTER SERVICE',
    paymentMethod: isPaid ? 'Online (Razorpay)' : 'Pay After Service',
    issuedAt: new Date().toISOString(),
    customerName,
    customerEmail,
    customerPhone,
    bikeModel,
    registrationNumber,
    serviceName,
    slotDate,
    slotTime,
    address,
    baseAmount: gst.baseAmount,
    gstRate: gst.gstRate,
    cgstAmount: gst.cgstAmount,
    sgstAmount: gst.sgstAmount,
    gstAmount: gst.gstAmount,
    totalAmount: gst.totalAmount,
  };
}

// 1. Independent Customer Email sender (isolated try/catch + short timeouts)
async function sendCustomerEmail(payload) {
  const {
    bookingRef,
    paymentId,
    paymentStatusLabel,
    isPaid,
    customerName,
    customerEmail,
    bikeModel,
    registrationNumber,
    serviceName,
    gst,
    slotDate,
    slotTime,
    address,
  } = payload;

  if (!isValidEmail(customerEmail)) {
    console.log(`[Email/Customer] Skipped [${bookingRef}]: no valid customer email.`);
    return;
  }

  let transporter = null;
  try {
    transporter = getMailTransporter();
  } catch (err) {
    console.error(`[Email/Customer] Transporter init error [${bookingRef}]:`, err?.code || '', err?.message || err);
    return;
  }

  if (!transporter || !process.env.SMTP_USER) {
    console.warn(`[Email/Customer] Skipped [${bookingRef}]: SMTP_USER/SMTP_PASS not configured.`);
    return;
  }

  try {
    const info = await transporter.sendMail({
      from: `"SCA SERVICE" <${process.env.SMTP_USER}>`,
      to: customerEmail,
      subject: `${isPaid ? 'PAID Invoice' : 'Booking Confirmed (Pay Later)'}: ${bookingRef} — SCA SERVICE`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; border: 2px solid #DC2626; border-radius: 12px; overflow: hidden;">
          <div style="background: #DC2626; color: #FFFFFF; padding: 20px; text-align: center;">
            <h2 style="margin: 0;">SAHAJ CAPITAL AUTOMOBILE</h2>
            <p style="margin: 6px 0 0; font-size: 13px;">Chipiyana Buzurg, Ghaziabad · Tax Invoice &amp; Booking Confirmation</p>
          </div>
          <div style="padding: 24px; color: #111827; font-size: 14px; line-height: 1.6;">
            <p>Namaste <strong>${escapeHtml(customerName)}</strong>,</p>
            <p>Your doorstep service booking is confirmed. Status: <strong>${escapeHtml(paymentStatusLabel)}</strong></p>
            <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #F9FAFB;">
              <tr><td style="padding: 8px 12px; font-weight: bold;">Order / Booking ID:</td><td style="padding: 8px 12px;">${escapeHtml(bookingRef)}</td></tr>
              ${paymentId ? `<tr><td style="padding: 8px 12px; font-weight: bold;">Payment ID:</td><td style="padding: 8px 12px;">${escapeHtml(paymentId)}</td></tr>` : ''}
              <tr><td style="padding: 8px 12px; font-weight: bold;">Payment Status:</td><td style="padding: 8px 12px;">${escapeHtml(paymentStatusLabel)}</td></tr>
              <tr><td style="padding: 8px 12px; font-weight: bold;">Service:</td><td style="padding: 8px 12px;">${escapeHtml(serviceName)}</td></tr>
              <tr><td style="padding: 8px 12px; font-weight: bold;">Base Price:</td><td style="padding: 8px 12px;">&#8377;${fmtInr(gst.baseAmount)}</td></tr>
              <tr><td style="padding: 8px 12px; font-weight: bold;">CGST (9%):</td><td style="padding: 8px 12px;">&#8377;${fmtInr(gst.cgstAmount)}</td></tr>
              <tr><td style="padding: 8px 12px; font-weight: bold;">SGST (9%):</td><td style="padding: 8px 12px;">&#8377;${fmtInr(gst.sgstAmount)}</td></tr>
              <tr style="background: #FEF2F2;"><td style="padding: 8px 12px; font-weight: bold; color: #DC2626;">Grand Total (Incl. 18% GST):</td><td style="padding: 8px 12px; font-weight: bold; color: #DC2626;">&#8377;${fmtInr(gst.totalAmount)}</td></tr>
              <tr><td style="padding: 8px 12px; font-weight: bold;">Vehicle:</td><td style="padding: 8px 12px;">${escapeHtml(bikeModel)}${registrationNumber ? ` (${escapeHtml(registrationNumber)})` : ''}</td></tr>
              <tr><td style="padding: 8px 12px; font-weight: bold;">Date &amp; Slot:</td><td style="padding: 8px 12px;">${escapeHtml(slotDate)} at ${escapeHtml(slotTime)}</td></tr>
              <tr><td style="padding: 8px 12px; font-weight: bold;">Address:</td><td style="padding: 8px 12px;">${escapeHtml(address)}</td></tr>
            </table>
            <p>Track your booking &amp; pay pending amount online at <a href="https://service-booking.sahajcapitalautomobile.com" style="color: #DC2626; font-weight: bold;">service-booking.sahajcapitalautomobile.com</a>.</p>
            <p>WhatsApp Support: <strong>+91 9548984717</strong></p>
          </div>
        </div>
      `,
    });
    console.log(`[Email/Customer] SUCCESS [${bookingRef}] -> ${customerEmail} (messageId: ${info?.messageId || 'n/a'})`);
  } catch (err) {
    console.error(`[Email/Customer] FAILED [${bookingRef}] -> ${customerEmail}:`, err?.code || '', err?.message || err);
  }
}

// 2. Independent Admin Alert Email sender (isolated try/catch + short timeouts)
async function sendAdminEmail(payload) {
  const {
    bookingRef,
    paymentId,
    paymentStatusLabel,
    isPaid,
    customerName,
    customerEmail,
    customerPhone,
    bikeModel,
    registrationNumber,
    serviceName,
    gst,
    slotDate,
    slotTime,
    address,
    locationMapUrl,
  } = payload;

  const adminEmail = process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL;
  if (!isValidEmail(adminEmail)) {
    console.warn(`[Email/Admin] Skipped [${bookingRef}]: invalid admin email.`);
    return;
  }

  let transporter = null;
  try {
    transporter = getMailTransporter();
  } catch (err) {
    console.error(`[Email/Admin] Transporter init error [${bookingRef}]:`, err?.code || '', err?.message || err);
    return;
  }

  if (!transporter || !process.env.SMTP_USER) {
    console.warn(`[Email/Admin] Skipped [${bookingRef}]: SMTP_USER/SMTP_PASS not configured.`);
    return;
  }

  try {
    const info = await transporter.sendMail({
      from: `"SCA SERVICE" <${process.env.SMTP_USER}>`,
      to: adminEmail,
      subject: `${isPaid ? 'NEW PAID BOOKING' : 'NEW PAY-LATER BOOKING'}: ${bookingRef} (${customerName})`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; border: 2px solid #111827; border-radius: 12px; overflow: hidden;">
          <div style="background: #111827; color: #FFFFFF; padding: 16px 20px;">
            <h2 style="margin: 0;">${escapeHtml(isPaid ? 'Paid Service Booking Alert' : 'Pay-After-Service Booking Alert')}</h2>
          </div>
          <div style="padding: 20px; color: #111827; font-size: 14px; line-height: 1.6;">
            <table style="width: 100%; border-collapse: collapse;">
              <tr><td style="padding: 6px 10px; font-weight: bold;">Booking ID:</td><td style="padding: 6px 10px;">${escapeHtml(bookingRef)}</td></tr>
              ${paymentId ? `<tr><td style="padding: 6px 10px; font-weight: bold;">Payment ID:</td><td style="padding: 6px 10px;">${escapeHtml(paymentId)}</td></tr>` : ''}
              <tr><td style="padding: 6px 10px; font-weight: bold;">Payment Status:</td><td style="padding: 6px 10px;">${escapeHtml(paymentStatusLabel)}</td></tr>
              <tr><td style="padding: 6px 10px; font-weight: bold;">Customer:</td><td style="padding: 6px 10px;">${escapeHtml(customerName)}</td></tr>
              <tr><td style="padding: 6px 10px; font-weight: bold;">Phone:</td><td style="padding: 6px 10px;">${escapeHtml(customerPhone)}</td></tr>
              <tr><td style="padding: 6px 10px; font-weight: bold;">Email:</td><td style="padding: 6px 10px;">${escapeHtml(customerEmail)}</td></tr>
              <tr><td style="padding: 6px 10px; font-weight: bold;">Vehicle:</td><td style="padding: 6px 10px;">${escapeHtml(bikeModel)}${registrationNumber ? ` (${escapeHtml(registrationNumber)})` : ''}</td></tr>
              <tr><td style="padding: 6px 10px; font-weight: bold;">Service:</td><td style="padding: 6px 10px;">${escapeHtml(serviceName)}</td></tr>
              <tr><td style="padding: 6px 10px; font-weight: bold;">Invoice Total:</td><td style="padding: 6px 10px;">&#8377;${fmtInr(gst.baseAmount)} + 18% GST (&#8377;${fmtInr(gst.gstAmount)}) = <strong>&#8377;${fmtInr(gst.totalAmount)}</strong></td></tr>
              <tr><td style="padding: 6px 10px; font-weight: bold;">Date &amp; Slot:</td><td style="padding: 6px 10px;">${escapeHtml(slotDate)} · ${escapeHtml(slotTime)}</td></tr>
              <tr><td style="padding: 6px 10px; font-weight: bold;">Address:</td><td style="padding: 6px 10px;">${escapeHtml(address)}</td></tr>
              ${locationMapUrl ? `<tr><td style="padding: 6px 10px; font-weight: bold;">Live Map:</td><td style="padding: 6px 10px;"><a href="${escapeHtml(locationMapUrl)}">Open in Google Maps</a></td></tr>` : ''}
            </table>
          </div>
        </div>
      `,
    });
    console.log(`[Email/Admin] SUCCESS [${bookingRef}] -> ${adminEmail} (messageId: ${info?.messageId || 'n/a'})`);
  } catch (err) {
    console.error(`[Email/Admin] FAILED [${bookingRef}] -> ${adminEmail}:`, err?.code || '', err?.message || err);
  }
}

// 3. Independent Traccar SMS sender (10s timeout + exact HTTP status & response log)
async function sendTraccarSms(payload) {
  const { bookingRef, isPaid, customerPhone, bikeModel, serviceName, gst, slotDate, slotTime } = payload;
  const traccarUrl = process.env.TRACCAR_SMS_URL || DEFAULT_TRACCAR_SMS_URL;
  const traccarToken = process.env.TRACCAR_SMS_TOKEN;
  const formattedPhone = formatIndianPhone(customerPhone);

  if (!traccarToken) {
    console.warn(`[Traccar SMS] Skipped [${bookingRef}]: TRACCAR_SMS_TOKEN is not set.`);
    return;
  }
  if (!formattedPhone) {
    console.warn(`[Traccar SMS] Skipped [${bookingRef}]: invalid phone number.`);
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(traccarUrl);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error(`Unsupported protocol: ${parsedUrl.protocol}`);
    }
  } catch (err) {
    console.error(`[Traccar SMS] Invalid TRACCAR_SMS_URL [${bookingRef}]:`, err?.message || err);
    return;
  }

  const smsMessage = isPaid
    ? `SCA SERVICE: PAID! ID: ${bookingRef}. Total: Rs.${fmtInr(gst.totalAmount)} (incl. 18% GST). ${serviceName} for ${bikeModel} on ${slotDate} (${slotTime}). Support: 9548984717`
    : `SCA SERVICE: Booking Confirmed (Pay After Service)! ID: ${bookingRef}. Total Due: Rs.${fmtInr(gst.totalAmount)} (incl. 18% GST). ${serviceName} for ${bikeModel} on ${slotDate} (${slotTime}). Support: 9548984717`;

  try {
    const smsRes = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: traccarToken,
      },
      body: JSON.stringify({
        to: formattedPhone,
        message: smsMessage,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const respText = await smsRes.text().catch(() => '');
    console.log(
      `[Traccar SMS] [${bookingRef}] HTTP ${smsRes.status} (${smsRes.ok ? 'OK' : 'ERROR'}) -> ${formattedPhone} | body: ${respText.slice(0, 400)}`
    );
  } catch (err) {
    console.error(
      `[Traccar SMS] FAILED [${bookingRef}] -> ${formattedPhone}:`,
      err?.name || '',
      err?.code || '',
      err?.message || err
    );
  }
}

// Launch all 3 notifications completely independently (fire-and-forget in parallel)
function queueNotificationsInBackground(payload) {
  setImmediate(() => {
    void sendCustomerEmail(payload);
  });
  setImmediate(() => {
    void sendAdminEmail(payload);
  });
  setImmediate(() => {
    void sendTraccarSms(payload);
  });
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'SCA-SERVICE-BOOKING',
  });
});

// Create Razorpay order for doorstep bike servicing (server computes 18% GST extra)
app.post('/api/service/create-order', async (req, res) => {
  try {
    const {
      baseAmount,
      amount,
      existingBookingRef,
      currency = 'INR',
      customerName,
      customerEmail,
      customerPhone,
      bikeModel,
      serviceName,
      slotDate,
      slotTime,
    } = req.body || {};

    const rawBase = Number(baseAmount ?? amount);
    if (!Number.isFinite(rawBase) || rawBase < 1 || rawBase > 500000) {
      return res.status(400).json({
        success: false,
        error: 'Invalid package base amount. Must be between ₹1 and ₹5,00,000.',
      });
    }

    const gst = computeGst(rawBase);
    const safeCurrency = currency === 'INR' ? 'INR' : 'INR';
    const receipt = sanitizeBookingRef(existingBookingRef);
    const razorpay = getRazorpayClient();

    const order = await razorpay.orders.create({
      amount: Math.round(gst.totalAmount * 100),
      currency: safeCurrency,
      receipt,
      notes: {
        source: 'SERVICE_BOOKING',
        website: 'service-booking.sahajcapitalautomobile.com',
        bookingRef: receipt,
        customerName: sanitizeText(customerName, 120),
        customerEmail: sanitizeText(customerEmail, 120),
        customerPhone: sanitizeText(customerPhone, 20),
        bikeModel: sanitizeText(bikeModel, 120),
        serviceName: sanitizeText(serviceName, 120),
        slotDate: sanitizeText(slotDate, 40),
        slotTime: sanitizeText(slotTime, 60),
        baseAmount: fmtInr(gst.baseAmount),
        gstRate: `${gst.gstRate}%`,
        gstAmount: fmtInr(gst.gstAmount),
        totalAmount: fmtInr(gst.totalAmount),
      },
    });

    return res.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
      receipt,
      baseAmount: gst.baseAmount,
      gstRate: gst.gstRate,
      gstAmount: gst.gstAmount,
      totalAmount: gst.totalAmount,
    });
  } catch (err) {
    console.error('create-order error:', err);
    return res.status(500).json({
      success: false,
      error: 'Unable to create payment order. Please try again.',
    });
  }
});

// Pay-Later / Book Now & Pay After Service endpoint (instant HTTP 200, non-blocking notifications)
app.post('/api/service/book-pay-later', (req, res) => {
  try {
    const {
      baseAmount,
      packagePrice,
      customerName,
      customerEmail,
      customerPhone,
      bikeModel,
      registrationNumber,
      serviceName,
      slotDate,
      slotTime,
      address,
      locationMapUrl,
    } = req.body || {};

    const rawBase = Number(baseAmount ?? packagePrice);
    if (!Number.isFinite(rawBase) || rawBase < 1 || rawBase > 500000) {
      return res.status(400).json({
        success: false,
        error: 'Invalid package base amount. Must be between ₹1 and ₹5,00,000.',
      });
    }

    const gst = computeGst(rawBase);
    const bookingRef = `SRV-${Date.now()}`;
    const safeName = sanitizeText(customerName || 'Customer', 120);
    const safeEmail = sanitizeText(customerEmail, 160);
    const safePhone = sanitizeText(customerPhone, 20);
    const safeBike = sanitizeText(bikeModel || 'Two-Wheeler', 120);
    const safeReg = sanitizeText(registrationNumber || '', 40);
    const safeService = sanitizeText(serviceName || 'Doorstep Bike Service', 160);
    const safeDate = sanitizeText(slotDate || '', 40);
    const safeTime = sanitizeText(slotTime || '', 60);
    const safeAddress = sanitizeText(address || '', 350);

    const invoice = buildInvoiceObject({
      bookingId: bookingRef,
      paymentId: '',
      isPaid: false,
      customerName: safeName,
      customerEmail: safeEmail,
      customerPhone: safePhone,
      bikeModel: safeBike,
      registrationNumber: safeReg,
      serviceName: safeService,
      gst,
      slotDate: safeDate,
      slotTime: safeTime,
      address: safeAddress,
    });

    // Fire-and-forget independent notifications in background — respond immediately!
    queueNotificationsInBackground({
      bookingRef,
      paymentId: '',
      paymentStatusLabel: 'PENDING - PAY AFTER SERVICE',
      isPaid: false,
      customerName: safeName,
      customerEmail: safeEmail,
      customerPhone: safePhone,
      bikeModel: safeBike,
      registrationNumber: safeReg,
      serviceName: safeService,
      gst,
      slotDate: safeDate,
      slotTime: safeTime,
      address: safeAddress,
      locationMapUrl: sanitizeText(locationMapUrl || '', 300),
    });

    return res.status(200).json({
      success: true,
      bookingId: bookingRef,
      bookingRef,
      invoice,
      paymentStatus: 'Pending',
      paymentMethod: 'Pay After Service',
      baseAmount: gst.baseAmount,
      gstRate: gst.gstRate,
      gstAmount: gst.gstAmount,
      totalAmount: gst.totalAmount,
      smsQueued: true,
    });
  } catch (err) {
    console.error('book-pay-later error:', err);
    return res.status(500).json({
      success: false,
      error: 'Unable to create booking. Please try again.',
    });
  }
});

// Verify Razorpay signature and immediately respond HTTP 200 (non-blocking Email/SMS)
app.post('/api/service/verify-and-notify', (req, res) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      bookingRef,
      customerName,
      customerEmail,
      customerPhone,
      bikeModel,
      registrationNumber,
      serviceName,
      packagePrice,
      baseAmount,
      slotDate,
      slotTime,
      address,
      locationMapUrl,
    } = req.body || {};

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        verified: false,
        error: 'Missing Razorpay payment verification parameters.',
      });
    }

    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      return res.status(500).json({
        success: false,
        verified: false,
        error: 'Server payment secret is not configured.',
      });
    }

    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${String(razorpay_order_id)}|${String(razorpay_payment_id)}`)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const receivedBuf = Buffer.from(String(razorpay_signature), 'utf8');

    const isValidSignature =
      expectedBuf.length === receivedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, receivedBuf);

    if (!isValidSignature) {
      return res.status(400).json({
        success: false,
        verified: false,
        error: 'Payment signature verification failed.',
      });
    }

    const safeBookingRef = sanitizeBookingRef(bookingRef);
    const safePaymentId = sanitizeText(razorpay_payment_id, 100);
    const rawBasePrice = Number(baseAmount ?? packagePrice);
    const gst = computeGst(Number.isFinite(rawBasePrice) ? rawBasePrice : 0);
    const safeName = sanitizeText(customerName || 'Customer', 120);
    const safeEmail = sanitizeText(customerEmail, 160);
    const safePhone = sanitizeText(customerPhone, 20);
    const safeBike = sanitizeText(bikeModel || 'Two-Wheeler', 120);
    const safeReg = sanitizeText(registrationNumber || '', 40);
    const safeService = sanitizeText(serviceName || 'Doorstep Bike Service', 160);
    const safeDate = sanitizeText(slotDate || '', 40);
    const safeTime = sanitizeText(slotTime || '', 60);
    const safeAddress = sanitizeText(address || '', 350);

    const invoice = buildInvoiceObject({
      bookingId: safeBookingRef,
      paymentId: safePaymentId,
      isPaid: true,
      customerName: safeName,
      customerEmail: safeEmail,
      customerPhone: safePhone,
      bikeModel: safeBike,
      registrationNumber: safeReg,
      serviceName: safeService,
      gst,
      slotDate: safeDate,
      slotTime: safeTime,
      address: safeAddress,
    });

    // Fire-and-forget independent notifications in background — respond HTTP 200 immediately!
    queueNotificationsInBackground({
      bookingRef: safeBookingRef,
      paymentId: safePaymentId,
      paymentStatusLabel: 'PAID (Online via Razorpay)',
      isPaid: true,
      customerName: safeName,
      customerEmail: safeEmail,
      customerPhone: safePhone,
      bikeModel: safeBike,
      registrationNumber: safeReg,
      serviceName: safeService,
      gst,
      slotDate: safeDate,
      slotTime: safeTime,
      address: safeAddress,
      locationMapUrl: sanitizeText(locationMapUrl || '', 300),
    });

    return res.status(200).json({
      success: true,
      verified: true,
      bookingId: safeBookingRef,
      bookingRef: safeBookingRef,
      paymentId: safePaymentId,
      invoice,
      baseAmount: gst.baseAmount,
      gstRate: gst.gstRate,
      gstAmount: gst.gstAmount,
      totalAmount: gst.totalAmount,
      smsSent: false,
      smsQueued: true,
    });
  } catch (err) {
    console.error('verify-and-notify error:', err);
    return res.status(500).json({
      success: false,
      verified: false,
      error: 'Payment verification error. Please contact support.',
    });
  }
});

// Handle CORS errors cleanly
app.use((err, _req, res, next) => {
  if (err && err.message && err.message.startsWith('Origin not allowed by CORS')) {
    return res.status(403).json({ success: false, error: err.message });
  }
  return next(err);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`SCA-SERVICE-BOOKING server running on port ${PORT}`);
});
