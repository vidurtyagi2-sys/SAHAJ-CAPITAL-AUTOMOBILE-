import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import Razorpay from 'razorpay';
import nodemailer from 'nodemailer';

const app = express();
const PORT = Number(process.env.PORT) || 10000;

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

function getRazorpayClient() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    throw new Error('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set on the server.');
  }
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

function getMailTransporter() {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) {
    return null;
  }
  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user, pass },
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
    const receipt = `SRV-${Date.now()}`;
    const razorpay = getRazorpayClient();

    const order = await razorpay.orders.create({
      amount: Math.round(gst.totalAmount * 100),
      currency: safeCurrency,
      receipt,
      notes: {
        source: 'SERVICE_BOOKING',
        website: 'service-booking.sahajcapitalautomobile.com',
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

// Verify Razorpay signature and send Customer Email, Admin Email, and Traccar SMS
app.post('/api/service/verify-and-notify', async (req, res) => {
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

    const safeBookingRef =
      typeof bookingRef === 'string' && /^SRV-[A-Z0-9-]+$/i.test(bookingRef.trim())
        ? bookingRef.trim()
        : `SRV-${Date.now()}`;

    const safeName = sanitizeText(customerName || 'Customer', 120);
    const safeEmail = sanitizeText(customerEmail, 160);
    const safePhone = sanitizeText(customerPhone, 20);
    const safeBike = sanitizeText(bikeModel || 'Two-Wheeler', 120);
    const safeReg = sanitizeText(registrationNumber || '', 40);
    const safeService = sanitizeText(serviceName || 'Doorstep Bike Service', 160);
    const rawBasePrice = Number(baseAmount ?? packagePrice);
    const gst = computeGst(Number.isFinite(rawBasePrice) ? rawBasePrice : 0);
    const safeDate = sanitizeText(slotDate || '', 40);
    const safeTime = sanitizeText(slotTime || '', 60);
    const safeAddress = sanitizeText(address || '', 350);
    const safePaymentId = sanitizeText(razorpay_payment_id, 100);

    // 1. Send Customer + Admin Emails via Nodemailer (Gmail SMTP)
    const transporter = getMailTransporter();
    if (transporter) {
      const fromAddress = `"SCA SERVICE" <${process.env.SMTP_USER}>`;

      if (isValidEmail(safeEmail)) {
        try {
          await transporter.sendMail({
            from: fromAddress,
            to: safeEmail,
            subject: `Booking Confirmed! ${safeBookingRef} — SCA SERVICE`,
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 2px solid #DC2626; border-radius: 12px; overflow: hidden;">
                <div style="background: #DC2626; color: #FFFFFF; padding: 20px; text-align: center;">
                  <h2 style="margin: 0;">SCA SERVICE — Booking Confirmed</h2>
                  <p style="margin: 6px 0 0; font-size: 13px;">SAHAJ CAPITAL AUTOMOBILE</p>
                </div>
                <div style="padding: 24px; color: #111827; font-size: 14px; line-height: 1.6;">
                  <p>Namaste <strong>${escapeHtml(safeName)}</strong>,</p>
                  <p>Your doorstep bike service booking has been confirmed and paid successfully.</p>
                  <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #F9FAFB; border-radius: 8px;">
                    <tr><td style="padding: 8px 12px; font-weight: bold;">Booking ID:</td><td style="padding: 8px 12px;">${escapeHtml(safeBookingRef)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold;">Payment ID:</td><td style="padding: 8px 12px;">${escapeHtml(safePaymentId)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold;">Service:</td><td style="padding: 8px 12px;">${escapeHtml(safeService)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold;">Base Price:</td><td style="padding: 8px 12px;">&#8377;${fmtInr(gst.baseAmount)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold;">CGST (9%):</td><td style="padding: 8px 12px;">&#8377;${fmtInr(gst.cgstAmount)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold;">SGST (9%):</td><td style="padding: 8px 12px;">&#8377;${fmtInr(gst.sgstAmount)}</td></tr>
                    <tr style="background: #FEF2F2;"><td style="padding: 8px 12px; font-weight: bold; color: #DC2626;">Total Paid (Incl. 18% GST):</td><td style="padding: 8px 12px; font-weight: bold; color: #DC2626;">&#8377;${fmtInr(gst.totalAmount)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold;">Bike Model:</td><td style="padding: 8px 12px;">${escapeHtml(safeBike)}${safeReg ? ` (${escapeHtml(safeReg)})` : ''}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold;">Date &amp; Slot:</td><td style="padding: 8px 12px;">${escapeHtml(safeDate)} at ${escapeHtml(safeTime)}</td></tr>
                    <tr><td style="padding: 8px 12px; font-weight: bold;">Address:</td><td style="padding: 8px 12px;">${escapeHtml(safeAddress)}</td></tr>
                  </table>
                  <p>Track your booking &amp; assigned mechanic live at <a href="https://service-booking.sahajcapitalautomobile.com" style="color: #DC2626; font-weight: bold;">service-booking.sahajcapitalautomobile.com</a>.</p>
                  <p>WhatsApp Support: <strong>+91 9548984717</strong></p>
                </div>
              </div>
            `,
          });
        } catch (emailErr) {
          console.error('Customer email failed:', emailErr);
        }
      }

      if (process.env.ADMIN_EMAIL && isValidEmail(process.env.ADMIN_EMAIL)) {
        try {
          await transporter.sendMail({
            from: fromAddress,
            to: process.env.ADMIN_EMAIL,
            subject: `NEW PAID BOOKING: ${safeBookingRef} (${safeName})`,
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 2px solid #111827; border-radius: 12px; overflow: hidden;">
                <div style="background: #111827; color: #FFFFFF; padding: 16px 20px;">
                  <h2 style="margin: 0;">New Paid Service Booking Alert</h2>
                </div>
                <div style="padding: 20px; color: #111827; font-size: 14px; line-height: 1.6;">
                  <table style="width: 100%; border-collapse: collapse;">
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Booking ID:</td><td style="padding: 6px 10px;">${escapeHtml(safeBookingRef)}</td></tr>
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Payment ID:</td><td style="padding: 6px 10px;">${escapeHtml(safePaymentId)}</td></tr>
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Customer:</td><td style="padding: 6px 10px;">${escapeHtml(safeName)}</td></tr>
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Phone:</td><td style="padding: 6px 10px;">${escapeHtml(safePhone)}</td></tr>
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Email:</td><td style="padding: 6px 10px;">${escapeHtml(safeEmail)}</td></tr>
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Bike:</td><td style="padding: 6px 10px;">${escapeHtml(safeBike)}${safeReg ? ` (${escapeHtml(safeReg)})` : ''}</td></tr>
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Service:</td><td style="padding: 6px 10px;">${escapeHtml(safeService)}</td></tr>
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Invoice Total:</td><td style="padding: 6px 10px;">&#8377;${fmtInr(gst.baseAmount)} + 18% GST (&#8377;${fmtInr(gst.gstAmount)}) = <strong>&#8377;${fmtInr(gst.totalAmount)}</strong></td></tr>
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Date &amp; Slot:</td><td style="padding: 6px 10px;">${escapeHtml(safeDate)} · ${escapeHtml(safeTime)}</td></tr>
                    <tr><td style="padding: 6px 10px; font-weight: bold;">Address:</td><td style="padding: 6px 10px;">${escapeHtml(safeAddress)}</td></tr>
                  </table>
                </div>
              </div>
            `,
          });
        } catch (adminErr) {
          console.error('Admin email failed:', adminErr);
        }
      }
    }

    // 2. Send automatic SMS via Traccar SMS Gateway (non-blocking if unreachable)
    let smsSent = false;
    const traccarUrl = process.env.TRACCAR_SMS_URL;
    const traccarToken = process.env.TRACCAR_SMS_TOKEN;
    const formattedPhone = formatIndianPhone(safePhone);

    if (traccarUrl && traccarToken && formattedPhone) {
      try {
        const parsedUrl = new URL(traccarUrl);
        if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
          const smsMessage = `SCA SERVICE: Booking Confirmed! ID: ${safeBookingRef}. Paid: Rs.${fmtInr(gst.totalAmount)} (incl. 18% GST). Service: ${safeService} for ${safeBike} on ${safeDate} at ${safeTime}. Support: 9548984717`;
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
            signal: AbortSignal.timeout(8000),
          });
          smsSent = smsRes.ok;
          if (!smsRes.ok) {
            console.warn('Traccar SMS gateway returned non-OK status:', smsRes.status);
          }
        }
      } catch (smsErr) {
        console.warn('Traccar SMS failed (continuing without blocking booking):', smsErr);
        smsSent = false;
      }
    }

    return res.json({
      success: true,
      verified: true,
      bookingRef: safeBookingRef,
      paymentId: safePaymentId,
      smsSent,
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
