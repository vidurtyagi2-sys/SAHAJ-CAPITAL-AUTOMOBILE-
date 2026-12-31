import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Razorpay from 'razorpay';
import nodemailer from 'nodemailer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 10000;
const DEFAULT_ADMIN_EMAIL = 'sahajcapitalautomobile@zohomail.in';

app.disable('x-powered-by');
app.set('trust proxy', 1);

const ALLOWED_ORIGINS = new Set([
  'https://service-booking.sahajcapitalautomobile.com',
  'https://sahajcapitalautomobile.com',
  'https://www.sahajcapitalautomobile.com',
  'https://vidurtyagi2-sys.github.io',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
]);

// Security response headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (req.secure || forwardedProto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser health checks/server calls and strictly allowlisted origins
      if (!origin || ALLOWED_ORIGINS.has(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

app.use(express.json({ limit: '64kb' }));

// Lightweight in-memory sliding-window rate limiter (zero extra dependencies)
const rateLimitBuckets = new Map();

function createRateLimiter({ windowMs, max, label }) {
  return (req, res, next) => {
    const clientKey = `${label}:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
    const now = Date.now();
    const entry = rateLimitBuckets.get(clientKey);

    if (!entry || now >= entry.resetAt) {
      rateLimitBuckets.set(clientKey, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (entry.count >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        error: 'Too many requests. Please wait a few minutes and try again.',
      });
    }

    entry.count += 1;
    return next();
  };
}

// Periodically prune expired rate limit entries to prevent memory growth
const rateCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitBuckets.entries()) {
    if (now >= entry.resetAt) {
      rateLimitBuckets.delete(key);
    }
  }
}, 5 * 60 * 1000);
if (typeof rateCleanupTimer.unref === 'function') {
  rateCleanupTimer.unref();
}

const createOrderLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 15,
  label: 'create-order',
});
const payLaterLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 8,
  label: 'pay-later',
});
const verifyPaymentLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 20,
  label: 'verify-payment',
});
const adminLoginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  label: 'admin-login',
});

// ============================================================================
// Admin & Staff Auth (Server-side verification + scrypt hashing + signed tokens)
// ============================================================================
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
if (!process.env.ADMIN_SESSION_SECRET) {
  console.warn(
    '[Admin Auth] ADMIN_SESSION_SECRET is not set. Using an ephemeral in-memory signing key; admin sessions will reset on restart.'
  );
}
const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const revokedSessionJtis = new Map(); // jti -> expEpochSec

const sessionCleanupTimer = setInterval(() => {
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of revokedSessionJtis.entries()) {
    if (exp <= nowSec) revokedSessionJtis.delete(jti);
  }
}, 15 * 60 * 1000);
if (typeof sessionCleanupTimer.unref === 'function') {
  sessionCleanupTimer.unref();
}

function getSessionSecret() {
  const envSecret = String(process.env.ADMIN_SESSION_SECRET || '').trim();
  return envSecret || EPHEMERAL_SESSION_SECRET;
}

function hashPasswordScrypt(plainPassword) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plainPassword), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordScrypt(plainPassword, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[a-f0-9]+$/i.test(expectedHex)) return false;
  try {
    const derived = crypto.scryptSync(String(plainPassword), salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function verifySecretStringTimingSafe(provided, configured) {
  const providedDigest = crypto.createHash('sha256').update(String(provided)).digest();
  const configuredDigest = crypto.createHash('sha256').update(String(configured)).digest();
  return crypto.timingSafeEqual(providedDigest, configuredDigest);
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(str) {
  const normalized = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64').toString('utf8');
}

function issueAdminSessionToken(user) {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + SESSION_TTL_SECONDS;
  const payload = {
    sub: String(user.loginId),
    name: String(user.name),
    role: String(user.role),
    isOwner: Boolean(user.isOwner),
    iat: nowSec,
    exp,
    jti: crypto.randomBytes(16).toString('hex'),
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', getSessionSecret()).update(encodedPayload).digest()
  );
  return { token: `${encodedPayload}.${signature}`, expiresAt: exp * 1000, payload };
}

function verifyAdminSessionToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, receivedSig] = parts;
  if (!encodedPayload || !receivedSig) return null;

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', getSessionSecret()).update(encodedPayload).digest()
  );
  const recvBuf = Buffer.from(receivedSig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (recvBuf.length !== expBuf.length || !crypto.timingSafeEqual(recvBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encodedPayload));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload || typeof payload !== 'object' || !payload.sub || !payload.exp || !payload.jti) {
      return null;
    }
    if (Number(payload.exp) <= nowSec) return null;
    if (revokedSessionJtis.has(payload.jti)) return null;
    return payload;
  } catch {
    return null;
  }
}

function extractBearerToken(req) {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return '';
  return authHeader.slice(7).trim();
}

function requireAdminAuth(req, res, next) {
  const token = extractBearerToken(req);
  const payload = verifyAdminSessionToken(token);
  if (!payload) {
    return res.status(401).json({
      success: false,
      error: 'Session expired or unauthorized. Please sign in again.',
    });
  }
  req.adminUser = {
    name: payload.name,
    loginId: payload.sub,
    role: payload.role,
    isOwner: Boolean(payload.isOwner),
  };
  req.adminTokenPayload = payload;
  return next();
}

function requireOwner(req, res, next) {
  if (!req.adminUser || !req.adminUser.isOwner) {
    return res.status(403).json({
      success: false,
      error: 'Only the Owner account can manage staff logins.',
    });
  }
  return next();
}

// Server-side hashed staff account store (outside public/, never returns passwordHash)
const STAFF_STORE_PATH = process.env.STAFF_STORE_PATH
  ? path.resolve(process.env.STAFF_STORE_PATH)
  : path.join(__dirname, '.data', 'staff-accounts.json');

function readStaffStore() {
  try {
    if (!fs.existsSync(STAFF_STORE_PATH)) return [];
    const raw = fs.readFileSync(STAFF_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('[Staff Store] Read error:', err && err.message ? err.message : err);
    return [];
  }
}

function writeStaffStore(list) {
  const dir = path.dirname(STAFF_STORE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const tmpPath = `${STAFF_STORE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(list, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, STAFF_STORE_PATH);
}

function toPublicStaffAccount(record) {
  return {
    id: String(record.id || ''),
    name: String(record.name || ''),
    loginId: String(record.loginId || ''),
    role: String(record.role || 'Service Manager / Staff'),
    createdAt: String(record.createdAt || ''),
  };
}

function normalizeEnvValue(rawValue) {
  let val = String(rawValue ?? '').trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function getConfiguredOwnerIdentifiers() {
  const primary = normalizeEnvValue(process.env.ADMIN_EMAIL).toLowerCase();
  const list = new Set(['admin', '9548984717', '09548984717']);
  if (primary) {
    list.add(primary);
  }
  return { primary, list };
}

// Helpers
function sanitizeText(value, maxLen = 250) {
  return String(value ?? '')
    .trim()
    .slice(0, maxLen);
}

// Strip CR/LF control characters to prevent email header injection
function sanitizeHeaderText(value, maxLen = 160) {
  return String(value ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

// Only allow HTTPS Google Maps links in admin notification emails
function sanitizeGoogleMapsUrl(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const isAllowed =
      host === 'www.google.com' ||
      host === 'google.com' ||
      host === 'maps.google.com' ||
      host === 'maps.app.goo.gl' ||
      host === 'goo.gl';
    return parsed.protocol === 'https:' && isAllowed ? parsed.toString().slice(0, 300) : '';
  } catch {
    return '';
  }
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

const KNOWN_BASE_PRICES = new Set([1, 299, 399, 499, 599, 999]);
const KNOWN_PACKAGE_CATALOG = {
  'basic-bike-service': 299,
  'classic-bike-service': 399,
  'premium-bike-service': 499,
  'royal-bike-service': 599,
  'sports-bike-service': 999,
  'test-booking-1rs': 1,
};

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
    return ref.trim().slice(0, 60);
  }
  return `SRV-${Date.now()}`;
}

// Bounded in-memory idempotency registries (prevents duplicate orders/emails/SMS on retries & double-clicks)
const MAX_IDEMPOTENCY_ENTRIES = 5000;
const ORDER_REUSE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const BOOKING_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const recentOrdersByKey = new Map();
const processedPayLaterByRef = new Map();
const processedPaymentsByKey = new Map();
const sentNotificationsByKey = new Map();

function pruneIdempotencyMap(map, ttlMs) {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (!v || now - v.createdAt > ttlMs) {
      map.delete(k);
    }
  }
  while (map.size > MAX_IDEMPOTENCY_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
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

function getAdminAlertEmail() {
  return (
    normalizeEnvValue(process.env.ADMIN_ALERT_EMAIL) ||
    normalizeEnvValue(process.env.ADMIN_BCC_EMAIL) ||
    DEFAULT_ADMIN_EMAIL
  );
}

function resolveSmtpHost(user) {
  const explicit = normalizeEnvValue(process.env.SMTP_HOST);
  if (explicit) return explicit;
  const lower = String(user || '').toLowerCase();
  if (lower.endsWith('@zohomail.in') || lower.endsWith('@zoho.in')) {
    return 'smtp.zoho.in';
  }
  if (lower.endsWith('@zohomail.com') || lower.endsWith('@zoho.com')) {
    return 'smtp.zoho.com';
  }
  return 'smtp.gmail.com';
}

function getMailTransporter() {
  const user = normalizeEnvValue(process.env.SMTP_USER);
  const pass = normalizeEnvValue(process.env.SMTP_PASS);
  if (!user || !pass) {
    return null;
  }
  const smtpPort = Number(normalizeEnvValue(process.env.SMTP_PORT)) || 465;
  const host = resolveSmtpHost(user);
  return nodemailer.createTransport({
    host,
    port: smtpPort,
    secure: smtpPort === 465,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    family: 4,
  });
}

const REGISTERED_GST_BILLING_ADDRESS =
  '82, Gali No. 3, Khasra No. 529, Ram Shyam Enclave, Chipiyana Buzurg, Ghaziabad, Uttar Pradesh – 201009, India';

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
    sellerName: 'SAHAJ CAPITAL AUTOMOBILE',
    sellerBillingAddress: REGISTERED_GST_BILLING_ADDRESS,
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

  const smtpUser = normalizeEnvValue(process.env.SMTP_USER);
  if (!transporter || !smtpUser) {
    console.warn(`[Email/Customer] Skipped [${bookingRef}]: SMTP_USER/SMTP_PASS not configured.`);
    return false;
  }

  try {
    const info = await transporter.sendMail({
      from: `"SCA SERVICE" <${smtpUser}>`,
      to: customerEmail,
      subject: sanitizeHeaderText(`${isPaid ? 'PAID Invoice' : 'Booking Confirmed (Pay Later)'}: ${bookingRef} — SCA SERVICE`, 180),
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; border: 2px solid #DC2626; border-radius: 12px; overflow: hidden;">
          <div style="background: #DC2626; color: #FFFFFF; padding: 20px; text-align: center;">
            <h2 style="margin: 0;">SAHAJ CAPITAL AUTOMOBILE</h2>
            <p style="margin: 6px 0 0; font-size: 12px;">Tax Invoice &amp; Booking Confirmation</p>
            <p style="margin: 4px 0 0; font-size: 11px; opacity: 0.95;">Registered GST Billing Address: ${escapeHtml(REGISTERED_GST_BILLING_ADDRESS)}</p>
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
            <hr style="border: 0; border-top: 1px solid #E5E7EB; margin: 16px 0;" />
            <p style="margin: 0; font-size: 11px; color: #6B7280;"><strong>Registered GST Billing Address:</strong><br/>SAHAJ CAPITAL AUTOMOBILE<br/>82, Gali No. 3, Khasra No. 529,<br/>Ram Shyam Enclave, Chipiyana Buzurg,<br/>Ghaziabad, Uttar Pradesh – 201009, India</p>
          </div>
        </div>
      `,
    });
    console.log(`[Email/Customer] SUCCESS [${bookingRef}] -> ${customerEmail} (messageId: ${info?.messageId || 'n/a'})`);
    return true;
  } catch (err) {
    console.error(`[Email/Customer] FAILED [${bookingRef}] -> ${customerEmail} (host: ${resolveSmtpHost(smtpUser)}):`, err?.code || '', err?.responseCode || '', err?.message || err);
    return false;
  }
}

// 2. Independent Admin Alert Email sender (always targets ADMIN_ALERT_EMAIL / sahajcapitalautomobile@zohomail.in, NOT login ADMIN_EMAIL)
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

  const adminEmail = getAdminAlertEmail();
  if (!isValidEmail(adminEmail)) {
    console.warn(`[Email/Admin] Skipped [${bookingRef}]: invalid ADMIN_ALERT_EMAIL.`);
    return false;
  }

  let transporter = null;
  try {
    transporter = getMailTransporter();
  } catch (err) {
    console.error(`[Email/Admin] Transporter init error [${bookingRef}]:`, err?.code || '', err?.message || err);
    return false;
  }

  const smtpUser = normalizeEnvValue(process.env.SMTP_USER);
  if (!transporter || !smtpUser) {
    console.warn(`[Email/Admin] Skipped [${bookingRef}]: SMTP_USER/SMTP_PASS not configured.`);
    return false;
  }

  try {
    const info = await transporter.sendMail({
      from: `"SCA SERVICE" <${smtpUser}>`,
      to: adminEmail,
      subject: sanitizeHeaderText(`${isPaid ? 'NEW PAID BOOKING' : 'NEW PAY-LATER BOOKING'}: ${bookingRef} (${customerName})`, 180),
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
    return true;
  } catch (err) {
    console.error(`[Email/Admin] FAILED [${bookingRef}] -> ${adminEmail} (host: ${resolveSmtpHost(smtpUser)}):`, err?.code || '', err?.responseCode || '', err?.message || err);
    return false;
  }
}

// 3. Independent Traccar SMS sender (normalized env vars, 10s timeout + exact HTTP status & response log)
async function sendTraccarSms(payload) {
  const { bookingRef, isPaid, customerPhone, bikeModel, serviceName, gst, slotDate, slotTime } = payload;
  const traccarUrl = normalizeEnvValue(process.env.TRACCAR_SMS_URL) || DEFAULT_TRACCAR_SMS_URL;
  const traccarToken = normalizeEnvValue(process.env.TRACCAR_SMS_TOKEN);
  const traccarDeviceId = normalizeEnvValue(process.env.TRACCAR_DEVICE_ID);
  const formattedPhone = formatIndianPhone(customerPhone);

  if (!traccarToken) {
    console.warn(`[Traccar SMS] Skipped [${bookingRef}]: TRACCAR_SMS_TOKEN is not set in Render.`);
    return false;
  }
  if (!formattedPhone) {
    console.warn(`[Traccar SMS] Skipped [${bookingRef}]: invalid customer phone number.`);
    return false;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(traccarUrl);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      throw new Error(`Unsupported protocol: ${parsedUrl.protocol}`);
    }
  } catch (err) {
    console.error(`[Traccar SMS] Invalid TRACCAR_SMS_URL [${bookingRef}]:`, err?.message || err);
    return false;
  }

  const smsMessage = isPaid
    ? `SCA SERVICE: PAID! ID: ${bookingRef}. Total: Rs.${fmtInr(gst.totalAmount)} (incl. 18% GST). ${serviceName} for ${bikeModel} on ${slotDate} (${slotTime}). Support: 9548984717`
    : `SCA SERVICE: Booking Confirmed (Pay After Service)! ID: ${bookingRef}. Total Due: Rs.${fmtInr(gst.totalAmount)} (incl. 18% GST). ${serviceName} for ${bikeModel} on ${slotDate} (${slotTime}). Support: 9548984717`;

  const smsBody = {
    to: formattedPhone,
    message: smsMessage,
  };
  if (traccarDeviceId) {
    smsBody.deviceId = traccarDeviceId;
  }

  try {
    const smsRes = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: traccarToken,
      },
      body: JSON.stringify(smsBody),
      signal: AbortSignal.timeout(10000),
    });
    const respText = await smsRes.text().catch(() => '');
    console.log(
      `[Traccar SMS] [${bookingRef}] HTTP ${smsRes.status} (${smsRes.ok ? 'OK' : 'ERROR'}) -> ${formattedPhone} | body: ${respText.slice(0, 400)}`
    );
    return smsRes.ok;
  } catch (err) {
    console.error(
      `[Traccar SMS] FAILED [${bookingRef}] -> ${formattedPhone}:`,
      err?.name || '',
      err?.code || '',
      err?.message || err
    );
    return false;
  }
}

// Build exact notification payload matching EmailJS template & Make.com HTTP module
function buildBookingNotificationPayload(booking) {
  const bookingSlot = [booking.slotDate, booking.slotTime]
    .map((v) => sanitizeText(v, 80))
    .filter(Boolean)
    .join(' · ');

  return {
    booking_id: sanitizeText(booking.bookingRef, 60),
    customer_name: sanitizeText(booking.customerName || 'Customer', 120),
    customer_phone: sanitizeText(booking.customerPhone || '', 20),
    to_email: sanitizeText(booking.customerEmail || '', 160),
    service_name: sanitizeText(booking.serviceName || 'Doorstep Bike Service', 160),
    booking_slot: bookingSlot,
    payment_status: sanitizeText(
      booking.paymentStatusLabel || (booking.isPaid ? 'PAID' : 'PENDING - PAY AFTER SERVICE'),
      80
    ),
    total_amount: fmtInr(booking.gst?.totalAmount ?? booking.totalAmount ?? 0),
    service_address: sanitizeText(booking.address || '', 350),
  };
}

// 4. Independent Make.com Webhook sender (env-only URL, HTTPS-validated, 10s timeout + HTTP status/body log)
async function sendMakeWebhook(bookingRef, notificationPayload) {
  const rawWebhookUrl = normalizeEnvValue(process.env.MAKE_WEBHOOK_URL);
  if (!rawWebhookUrl) {
    console.warn(`[Make.com] Skipped [${bookingRef}]: MAKE_WEBHOOK_URL is not configured in Render.`);
    return false;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(rawWebhookUrl);
    if (parsedUrl.protocol !== 'https:') {
      throw new Error(`Unsupported protocol: ${parsedUrl.protocol}`);
    }
  } catch (err) {
    console.error(`[Make.com] Invalid MAKE_WEBHOOK_URL [${bookingRef}]:`, err?.message || err);
    return false;
  }

  try {
    const res = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(notificationPayload),
      signal: AbortSignal.timeout(10000),
    });
    const respText = await res.text().catch(() => '');
    console.log(
      `[Make.com] [${bookingRef}] HTTP ${res.status} (${res.ok ? 'OK' : 'ERROR'}) | body: ${respText.slice(0, 300)}`
    );
    return res.ok;
  } catch (err) {
    console.error(
      `[Make.com] FAILED [${bookingRef}]:`,
      err?.name || '',
      err?.code || '',
      err?.message || err
    );
    return false;
  }
}

// 5. Independent EmailJS REST API sender (env-only credentials, 10s timeout + HTTP status/body log)
async function sendEmailJsNotification(bookingRef, notificationPayload, label = 'Customer') {
  const serviceId = normalizeEnvValue(process.env.EMAILJS_SERVICE_ID);
  const templateId = normalizeEnvValue(process.env.EMAILJS_TEMPLATE_ID);
  const publicKey = normalizeEnvValue(process.env.EMAILJS_PUBLIC_KEY);
  const privateKey = normalizeEnvValue(process.env.EMAILJS_PRIVATE_KEY);

  if (!serviceId || !templateId || !publicKey) {
    console.warn(
      `[EmailJS/${label}] Skipped [${bookingRef}]: missing EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, or EMAILJS_PUBLIC_KEY in Render.`
    );
    return false;
  }

  if (!isValidEmail(notificationPayload.to_email)) {
    console.warn(`[EmailJS/${label}] Skipped [${bookingRef}]: invalid or empty to_email.`);
    return false;
  }

  const body = {
    service_id: serviceId,
    template_id: templateId,
    user_id: publicKey,
    template_params: notificationPayload,
  };
  if (privateKey) {
    body.accessToken = privateKey;
  }

  try {
    const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const respText = await res.text().catch(() => '');
    console.log(
      `[EmailJS/${label}] [${bookingRef}] HTTP ${res.status} (${res.ok ? 'OK' : 'ERROR'}) | body: ${respText.slice(0, 300)}`
    );
    return res.ok;
  } catch (err) {
    console.error(
      `[EmailJS/${label}] FAILED [${bookingRef}]:`,
      err?.name || '',
      err?.code || '',
      err?.message || err
    );
    return false;
  }
}

// Single deduplicated booking notification dispatcher:
// 1) Make.com webhook FIRST (with direct EmailJS fallback ONLY if Make.com is unconfigured or fails — zero duplicate emails)
// 2) Zoho/Gmail SMTP customer email fallback ONLY if both Make.com and EmailJS fail/skip
// 3) Admin alert copy to ADMIN_ALERT_EMAIL (default sahajcapitalautomobile@zohomail.in) via EmailJS fallback or SMTP
// 4) Traccar SMS in parallel
// Awaited inside route handlers so Render never kills outbound calls before completion (frontend already shows slip instantly).
async function sendBookingNotifications(booking) {
  const bookingRef = sanitizeText(booking?.bookingRef || '', 60);
  const statusKey = booking?.isPaid ? 'PAID' : 'PENDING';
  const dedupeKey = `${bookingRef}:${statusKey}`;

  pruneIdempotencyMap(sentNotificationsByKey, BOOKING_IDEMPOTENCY_TTL_MS);
  if (bookingRef && sentNotificationsByKey.has(dedupeKey)) {
    console.log(`[Notifications] Skipped duplicate dispatch for ${dedupeKey}`);
    return { duplicate: true };
  }

  // Reserve key while in flight; release ONLY if every channel fails so retries can recover
  if (bookingRef) {
    sentNotificationsByKey.set(dedupeKey, { createdAt: Date.now() });
  }

  const notificationPayload = buildBookingNotificationPayload(booking);
  const adminAlertEmail = getAdminAlertEmail();

  console.log(
    `[Notifications] START [${dedupeKey}] customerEmail=${notificationPayload.to_email ? 'yes' : 'empty'} phone=${notificationPayload.customer_phone ? 'yes' : 'empty'}`
  );

  const emailFlowTask = (async () => {
    // Primary: Make.com webhook
    const makeOk = await sendMakeWebhook(bookingRef, notificationPayload);
    if (makeOk) {
      console.log(
        `[Notifications] [${dedupeKey}] Make.com accepted — skipping direct EmailJS customer fallback to prevent duplicates.`
      );
      // Still send Admin SMTP alert if SMTP is configured (separate from Make.com customer flow)
      const adminSmtpOk = await sendAdminEmail(booking);
      return { makeOk: true, emailJsCustomerOk: false, smtpCustomerOk: false, adminSmtpOk };
    }

    // Fallback: Direct EmailJS (Customer + Admin copy if distinct)
    const emailJsCustomerOk = await sendEmailJsNotification(
      bookingRef,
      notificationPayload,
      'Customer'
    );
    const smtpCustomerOk = emailJsCustomerOk ? false : await sendCustomerEmail(booking);

    let adminEmailOk = false;
    if (isValidEmail(adminAlertEmail)) {
      if (adminAlertEmail.toLowerCase() !== notificationPayload.to_email.toLowerCase()) {
        adminEmailOk = await sendEmailJsNotification(
          bookingRef,
          { ...notificationPayload, to_email: adminAlertEmail },
          'Admin'
        );
      } else {
        adminEmailOk = emailJsCustomerOk;
      }
      if (!adminEmailOk) {
        adminEmailOk = await sendAdminEmail(booking);
      }
    }

    return { makeOk: false, emailJsCustomerOk, smtpCustomerOk, adminEmailOk };
  })();

  const [emailResult, smsResult] = await Promise.allSettled([
    emailFlowTask,
    sendTraccarSms(booking),
  ]);

  const emailSummary =
    emailResult.status === 'fulfilled'
      ? emailResult.value
      : { makeOk: false, emailJsCustomerOk: false, smtpCustomerOk: false, adminEmailOk: false };
  const smsOk = smsResult.status === 'fulfilled' && Boolean(smsResult.value);

  const anySucceeded = Boolean(
    emailSummary.makeOk ||
      emailSummary.emailJsCustomerOk ||
      emailSummary.smtpCustomerOk ||
      emailSummary.adminSmtpOk ||
      emailSummary.adminEmailOk ||
      smsOk
  );

  if (!anySucceeded && bookingRef) {
    // Allow subsequent retries to re-attempt if every single provider failed
    sentNotificationsByKey.delete(dedupeKey);
  }

  console.log(
    `[Notifications] DONE [${dedupeKey}] anySucceeded=${anySucceeded} make=${Boolean(emailSummary.makeOk)} emailJsCustomer=${Boolean(emailSummary.emailJsCustomerOk)} smtpCustomer=${Boolean(emailSummary.smtpCustomerOk)} admin=${Boolean(emailSummary.adminSmtpOk || emailSummary.adminEmailOk)} sms=${smsOk}`
  );

  return {
    duplicate: false,
    anySucceeded,
    makeOk: Boolean(emailSummary.makeOk),
    emailJsCustomerOk: Boolean(emailSummary.emailJsCustomerOk),
    smtpCustomerOk: Boolean(emailSummary.smtpCustomerOk),
    adminOk: Boolean(emailSummary.adminSmtpOk || emailSummary.adminEmailOk),
    smsOk,
  };
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'SCA-SERVICE-BOOKING',
  });
});

// Safe non-secret notification readiness check (booleans only — NEVER returns keys/tokens/URLs/emails)
app.get('/api/health/notifications', (_req, res) => {
  const smtpUser = normalizeEnvValue(process.env.SMTP_USER);
  const smtpPass = normalizeEnvValue(process.env.SMTP_PASS);
  res.json({
    status: 'ok',
    makeConfigured: Boolean(normalizeEnvValue(process.env.MAKE_WEBHOOK_URL)),
    emailJsConfigured: Boolean(
      normalizeEnvValue(process.env.EMAILJS_SERVICE_ID) &&
        normalizeEnvValue(process.env.EMAILJS_TEMPLATE_ID) &&
        normalizeEnvValue(process.env.EMAILJS_PUBLIC_KEY)
    ),
    emailJsHasPrivateKey: Boolean(normalizeEnvValue(process.env.EMAILJS_PRIVATE_KEY)),
    smtpConfigured: Boolean(smtpUser && smtpPass),
    smtpHostResolved: smtpUser ? resolveSmtpHost(smtpUser) : 'unconfigured',
    traccarConfigured: Boolean(normalizeEnvValue(process.env.TRACCAR_SMS_TOKEN)),
    traccarCustomUrlSet: Boolean(normalizeEnvValue(process.env.TRACCAR_SMS_URL)),
    traccarHasDeviceId: Boolean(normalizeEnvValue(process.env.TRACCAR_DEVICE_ID)),
    adminAlertEmailSet: isValidEmail(getAdminAlertEmail()),
  });
});

// ============================================================================
// Admin & Staff Authentication Routes
// ============================================================================
app.post('/api/admin/login', adminLoginLimiter, (req, res) => {
  try {
    const rawLoginId = sanitizeText(req.body?.loginId, 160);
    const rawPassword = String(req.body?.password ?? '').trim();
    if (!rawLoginId || !rawPassword || rawPassword.length > 256) {
      return res.status(400).json({
        success: false,
        error: 'Please enter both Login ID and Password.',
      });
    }

    const normalizedId = rawLoginId.toLowerCase();
    const { primary: ownerEmail, list: ownerIds } = getConfiguredOwnerIdentifiers();
    const configuredAdminPassword = normalizeEnvValue(process.env.ADMIN_PASSWORD);

    // 1. Check Owner credentials (strictly from ADMIN_EMAIL / ADMIN_PASSWORD env vars)
    if (ownerIds.has(normalizedId)) {
      const missingVars = [];
      if (!ownerEmail) missingVars.push('ADMIN_EMAIL');
      if (!configuredAdminPassword) missingVars.push('ADMIN_PASSWORD');
      if (missingVars.length > 0) {
        return res.status(503).json({
          success: false,
          error: `Admin login is not configured on Render yet: missing ${missingVars.join(' and ')} environment variable${missingVars.length > 1 ? 's' : ''}.`,
        });
      }
      if (verifySecretStringTimingSafe(rawPassword, configuredAdminPassword)) {
        const user = {
          name: 'Owner / Super Admin',
          loginId: ownerEmail,
          role: 'Owner',
          isOwner: true,
        };
        const { token, expiresAt } = issueAdminSessionToken(user);
        return res.status(200).json({ success: true, token, expiresAt, user });
      }
      return res.status(401).json({
        success: false,
        error: 'Email or password did not match. Please double-check your Admin Email and Password and try again.',
      });
    }

    // 2. Check server-stored scrypt-hashed Staff credentials
    const staffList = readStaffStore();
    const matchedStaff = staffList.find(
      (s) => String(s.loginId || '').trim().toLowerCase() === normalizedId
    );
    if (matchedStaff && verifyPasswordScrypt(rawPassword, matchedStaff.passwordHash)) {
      const user = {
        name: String(matchedStaff.name),
        loginId: String(matchedStaff.loginId),
        role: String(matchedStaff.role || 'Service Manager / Staff'),
        isOwner: false,
      };
      const { token, expiresAt } = issueAdminSessionToken(user);
      return res.status(200).json({ success: true, token, expiresAt, user });
    }

    // 3. If env vars aren't configured at all yet, guide the owner clearly instead of a vague 401
    if (!ownerEmail || !configuredAdminPassword) {
      const missingVars = [];
      if (!ownerEmail) missingVars.push('ADMIN_EMAIL');
      if (!configuredAdminPassword) missingVars.push('ADMIN_PASSWORD');
      return res.status(503).json({
        success: false,
        error: `Admin login is not configured on Render yet: missing ${missingVars.join(' and ')} environment variable${missingVars.length > 1 ? 's' : ''}.`,
      });
    }

    return res.status(401).json({
      success: false,
      error: 'Email or password did not match. Please double-check your Admin Email/ID and Password and try again.',
    });
  } catch (err) {
    console.error('[Admin Auth] login error:', err && err.message ? err.message : err);
    return res.status(500).json({
      success: false,
      error: 'Login service encountered an error. Please try again.',
    });
  }
});

app.get('/api/admin/session', requireAdminAuth, (req, res) => {
  return res.status(200).json({
    success: true,
    user: req.adminUser,
    expiresAt: Number(req.adminTokenPayload.exp) * 1000,
  });
});

app.post('/api/admin/logout', requireAdminAuth, (req, res) => {
  revokedSessionJtis.set(req.adminTokenPayload.jti, Number(req.adminTokenPayload.exp));
  return res.status(200).json({ success: true });
});

app.get('/api/admin/staff', requireAdminAuth, (_req, res) => {
  const staffList = readStaffStore().map(toPublicStaffAccount);
  return res.status(200).json({ success: true, staffAccounts: staffList });
});

app.post('/api/admin/staff', requireAdminAuth, requireOwner, (req, res) => {
  try {
    const cleanName = sanitizeText(req.body?.name, 100);
    const cleanId = sanitizeText(req.body?.loginId, 120);
    const cleanPass = String(req.body?.password ?? '');
    const allowedRoles = new Set([
      'Service Manager / Staff',
      'Workshop Supervisor',
      'Senior Mechanic',
      'Support Executive',
    ]);
    const requestedRole = sanitizeText(req.body?.role, 80);
    const safeRole = allowedRoles.has(requestedRole)
      ? requestedRole
      : 'Service Manager / Staff';

    if (!cleanName) {
      return res.status(400).json({
        success: false,
        error: 'Please enter the staff member name.',
      });
    }
    if (!cleanId || cleanId.length < 3) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a Staff Login ID / Username (at least 3 characters).',
      });
    }
    if (!cleanPass || cleanPass.length < 6 || cleanPass.length > 256) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a Staff Password (at least 6 characters).',
      });
    }

    const { list: ownerIds } = getConfiguredOwnerIdentifiers();
    const staffList = readStaffStore();
    const lowerId = cleanId.toLowerCase();
    const exists = staffList.some((s) => String(s.loginId || '').toLowerCase() === lowerId);

    if (exists || ownerIds.has(lowerId)) {
      return res.status(409).json({
        success: false,
        error: 'This Login ID already exists. Please choose a different Staff ID.',
      });
    }

    const newRecord = {
      id: `STF-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      name: cleanName,
      loginId: cleanId,
      passwordHash: hashPasswordScrypt(cleanPass),
      role: safeRole,
      createdAt: new Date().toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
    };

    writeStaffStore([newRecord, ...staffList]);
    return res.status(201).json({
      success: true,
      staff: toPublicStaffAccount(newRecord),
    });
  } catch (err) {
    console.error('[Admin Auth] create staff error:', err && err.message ? err.message : err);
    return res.status(500).json({
      success: false,
      error: 'Could not save staff account. Please try again.',
    });
  }
});

app.delete('/api/admin/staff/:id', requireAdminAuth, requireOwner, (req, res) => {
  try {
    const targetId = sanitizeText(req.params?.id, 120);
    if (!targetId) {
      return res.status(400).json({ success: false, error: 'Missing staff account ID.' });
    }
    const staffList = readStaffStore();
    const updated = staffList.filter((s) => String(s.id) !== targetId);
    if (updated.length === staffList.length) {
      return res.status(404).json({ success: false, error: 'Staff account not found.' });
    }
    writeStaffStore(updated);
    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[Admin Auth] delete staff error:', err && err.message ? err.message : err);
    return res.status(500).json({
      success: false,
      error: 'Could not delete staff account. Please try again.',
    });
  }
});

// Create Razorpay order for doorstep bike servicing (server computes 18% GST extra)
app.post('/api/service/create-order', createOrderLimiter, async (req, res) => {
  try {
    const {
      baseAmount,
      amount,
      packageId,
      existingBookingRef,
      idempotencyKey,
      currency = 'INR',
      customerName,
      customerEmail,
      customerPhone,
      bikeModel,
      serviceName,
      slotDate,
      slotTime,
    } = req.body || {};

    let rawBase = Number(baseAmount ?? amount);
    if (
      typeof packageId === 'string' &&
      Object.prototype.hasOwnProperty.call(KNOWN_PACKAGE_CATALOG, packageId)
    ) {
      const catalogPrice = KNOWN_PACKAGE_CATALOG[packageId];
      if (!Number.isFinite(rawBase) || Math.abs(rawBase - catalogPrice) > 0.01) {
        console.warn(`[Security] Overriding tampered baseAmount (${rawBase}) with catalog price (${catalogPrice}) for ${packageId}`);
      }
      rawBase = catalogPrice;
    } else if (Number.isFinite(rawBase) && !KNOWN_BASE_PRICES.has(Math.round(rawBase))) {
      console.warn(`[Security] Non-catalog baseAmount received on create-order: ₹${rawBase}`);
    }

    if (!Number.isFinite(rawBase) || rawBase < 1 || rawBase > 500000) {
      return res.status(400).json({
        success: false,
        error: 'Invalid package base amount. Must be between ₹1 and ₹5,00,000.',
      });
    }

    const gst = computeGst(rawBase);
    const safeCurrency = currency === 'INR' ? 'INR' : 'INR';
    const rawKey = typeof idempotencyKey === 'string' && idempotencyKey.trim()
      ? idempotencyKey.trim()
      : existingBookingRef;
    const receipt = sanitizeBookingRef(rawKey);

    // Reuse existing Razorpay order if identical checkout attempt retries within 10 minutes
    pruneIdempotencyMap(recentOrdersByKey, ORDER_REUSE_TTL_MS);
    const cachedOrder = recentOrdersByKey.get(receipt);
    if (
      cachedOrder &&
      Date.now() - cachedOrder.createdAt <= ORDER_REUSE_TTL_MS &&
      Math.abs(cachedOrder.baseAmount - gst.baseAmount) < 0.01
    ) {
      return res.json({
        ...cachedOrder.response,
        reused: true,
      });
    }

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

    const responsePayload = {
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
      receipt,
      baseAmount: gst.baseAmount,
      gstRate: gst.gstRate,
      gstAmount: gst.gstAmount,
      totalAmount: gst.totalAmount,
    };

    recentOrdersByKey.set(receipt, {
      createdAt: Date.now(),
      baseAmount: gst.baseAmount,
      response: responsePayload,
    });

    return res.json(responsePayload);
  } catch (err) {
    console.error('create-order error:', err);
    return res.status(500).json({
      success: false,
      error: 'Unable to create payment order. Please try again.',
    });
  }
});

// Pay-Later / Book Now & Pay After Service endpoint (awaits notifications cleanly; frontend shows slip immediately!)
app.post('/api/service/book-pay-later', payLaterLimiter, async (req, res) => {
  try {
    const {
      bookingRef: clientBookingRef,
      idempotencyKey,
      baseAmount,
      packagePrice,
      packageId,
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

    let rawBase = Number(baseAmount ?? packagePrice);
    if (
      typeof packageId === 'string' &&
      Object.prototype.hasOwnProperty.call(KNOWN_PACKAGE_CATALOG, packageId)
    ) {
      const catalogPrice = KNOWN_PACKAGE_CATALOG[packageId];
      if (!Number.isFinite(rawBase) || Math.abs(rawBase - catalogPrice) > 0.01) {
        console.warn(`[Security] Overriding tampered pay-later baseAmount (${rawBase}) with catalog price (${catalogPrice}) for ${packageId}`);
      }
      rawBase = catalogPrice;
    } else if (Number.isFinite(rawBase) && !KNOWN_BASE_PRICES.has(Math.round(rawBase))) {
      console.warn(`[Security] Non-catalog baseAmount received on book-pay-later: ₹${rawBase}`);
    }

    if (!Number.isFinite(rawBase) || rawBase < 1 || rawBase > 500000) {
      return res.status(400).json({
        success: false,
        error: 'Invalid package base amount. Must be between ₹1 and ₹5,00,000.',
      });
    }

    const bookingRef = sanitizeBookingRef(clientBookingRef || idempotencyKey);

    // Atomic duplicate-booking guard: return existing record without re-sending Email/SMS
    pruneIdempotencyMap(processedPayLaterByRef, BOOKING_IDEMPOTENCY_TTL_MS);
    const existingPayLater = processedPayLaterByRef.get(bookingRef);
    if (existingPayLater) {
      return res.status(200).json({
        ...existingPayLater.response,
        duplicate: true,
      });
    }

    const gst = computeGst(rawBase);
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

    const responsePayload = {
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
    };

    processedPayLaterByRef.set(bookingRef, {
      createdAt: Date.now(),
      response: responsePayload,
    });

    // Await bounded notification dispatch so Render never kills outbound Make.com/EmailJS/Traccar calls mid-flight
    const notificationStatus = await sendBookingNotifications({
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
      locationMapUrl: sanitizeGoogleMapsUrl(locationMapUrl),
    });

    return res.status(200).json({
      ...responsePayload,
      smsSent: Boolean(notificationStatus?.smsOk),
      notifications: notificationStatus,
    });
  } catch (err) {
    console.error('book-pay-later error:', err);
    return res.status(500).json({
      success: false,
      error: 'Unable to create booking. Please try again.',
    });
  }
});

// Verify Razorpay signature and await bounded notifications (frontend already shows slip immediately!)
app.post('/api/service/verify-and-notify', verifyPaymentLimiter, async (req, res) => {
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

    if (
      !razorpay_order_id ||
      !razorpay_payment_id ||
      !razorpay_signature ||
      !/^order_[A-Za-z0-9]+$/.test(String(razorpay_order_id)) ||
      !/^pay_[A-Za-z0-9]+$/.test(String(razorpay_payment_id)) ||
      !/^[a-f0-9]{64}$/i.test(String(razorpay_signature))
    ) {
      return res.status(400).json({
        success: false,
        verified: false,
        error: 'Missing or invalid Razorpay payment verification parameters.',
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
    const safeOrderId = sanitizeText(razorpay_order_id, 100);

    // Prevent duplicate notifications / double-processing if the same payment retries
    pruneIdempotencyMap(processedPaymentsByKey, BOOKING_IDEMPOTENCY_TTL_MS);
    const existingPayment =
      processedPaymentsByKey.get(`pay:${safePaymentId}`) ||
      processedPaymentsByKey.get(`ord:${safeOrderId}`);
    if (existingPayment) {
      return res.status(200).json({
        ...existingPayment.response,
        duplicate: true,
      });
    }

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

    const responsePayload = {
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
    };

    const cacheRecord = { createdAt: Date.now(), response: responsePayload };
    processedPaymentsByKey.set(`pay:${safePaymentId}`, cacheRecord);
    processedPaymentsByKey.set(`ord:${safeOrderId}`, cacheRecord);

    // Await bounded notification dispatch so Render never kills outbound Make.com/EmailJS/Traccar calls mid-flight
    const notificationStatus = await sendBookingNotifications({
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
      locationMapUrl: sanitizeGoogleMapsUrl(locationMapUrl),
    });

    return res.status(200).json({
      ...responsePayload,
      smsSent: Boolean(notificationStatus?.smsOk),
      notifications: notificationStatus,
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

// Return JSON 404 for unknown routes instead of default HTML error responses
app.use((_req, res) => {
  return res.status(404).json({ success: false, error: 'Route not found.' });
});

// Handle CORS, malformed JSON, and unexpected errors without leaking stack traces
app.use((err, _req, res, _next) => {
  if (err && err.message && err.message.startsWith('Origin not allowed by CORS')) {
    return res.status(403).json({ success: false, error: 'Origin not allowed.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: 'Invalid JSON request body.' });
  }
  console.error('Unhandled server error:', err && err.message ? err.message : err);
  return res.status(500).json({ success: false, error: 'Internal server error.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`SCA-SERVICE-BOOKING server running on port ${PORT}`);
});
