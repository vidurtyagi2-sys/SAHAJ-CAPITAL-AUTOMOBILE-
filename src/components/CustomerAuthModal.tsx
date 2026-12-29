import React, { useState } from 'react';
import {
  X,
  Mail,
  Lock,
  User,
  AlertCircle,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import { auth } from '../firebase';
import { api } from '../config/api';
import { CustomerAccount } from '../config/siteConfig';
import { BrandLogo } from './BrandLogo';
import { CallIcon } from './CallIcon';

interface CustomerAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (account: CustomerAccount) => void;
}

function getFriendlyAuthError(code?: string, fallback?: string): string {
  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-not-found':
    case 'auth/invalid-credential':
      return 'Incorrect email or password. Please try again or create an account.';
    case 'auth/wrong-password':
      return 'Incorrect password. Please try again.';
    case 'auth/email-already-in-use':
      return 'This email is already registered. Please switch to Login.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing.';
    case 'auth/cancelled-popup-request':
      return 'Previous Google sign-in attempt was cancelled. Please tap again.';
    case 'auth/network-request-failed':
      return 'Network is slow or disconnected. Please check your internet and try again.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by your browser. Please allow popups or use Email login.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in Firebase Authentication yet. Enable Email/Password & Google in Firebase Console → Build → Authentication → Sign-in method.';
    case 'auth/configuration-not-found':
      return 'Firebase Authentication is not activated yet for project sca-booking-9bbc3. Open Firebase Console → Build → Authentication → click "Get started", then enable Email/Password and Google sign-in.';
    case 'auth/unauthorized-domain':
      return 'This website domain is not authorized in Firebase Authentication. Add it in Firebase Console → Authentication → Settings → Authorized domains.';
    default:
      return fallback || 'Authentication failed. Please try again.';
  }
}

const formatLoginTime = () =>
  new Date().toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const readCachedCustomer = (uid: string, email: string): Partial<CustomerAccount> | null => {
  try {
    const raw = localStorage.getItem('sahaj_capital_customer_email_auth_v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CustomerAccount;
    if (
      parsed &&
      (parsed.id === uid ||
        parsed.email?.toLowerCase() === email.trim().toLowerCase())
    ) {
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
};

export const CustomerAuthModal: React.FC<CustomerAuthModalProps> = ({
  isOpen,
  onClose,
  onAuthSuccess,
}) => {
  const [loginMethod, setLoginMethod] = useState<'mobile' | 'email'>('mobile');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loadingMethod, setLoadingMethod] = useState<'google' | 'email' | 'mobile' | null>(null);
  const loading = loadingMethod !== null;

  if (!isOpen) return null;

  // Complete login IMMEDIATELY in memory — never block UI waiting on Firestore/RTDB!
  const finishLoginInstantAndSyncInBackground = (
    uid: string,
    userEmail: string,
    displayName?: string | null,
    overrideName?: string,
    overridePhone?: string
  ) => {
    const cleanEmail = userEmail.trim().toLowerCase();
    const cached = readCachedCustomer(uid, cleanEmail);

    const derivedName =
      (overrideName || '').trim() ||
      displayName ||
      cached?.name ||
      cleanEmail
        .split('@')[0]
        .replace(/[._-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());

    const cleanPhone =
      (overridePhone || '').replace(/\D/g, '').slice(-10) ||
      cached?.phoneNumber ||
      undefined;

    const instantAccount: CustomerAccount = {
      id: uid,
      name: derivedName,
      email: cleanEmail,
      phoneNumber: cleanPhone,
      address: cached?.address || undefined,
      loggedInAt: formatLoginTime(),
    };

    // 1. Immediately log the user in & close modal (0ms wait!)
    onAuthSuccess(instantAccount);
    setLoadingMethod(null);
    onClose();

    // 2. Background hydrate + persist profile (fire-and-forget, never blocks UX)
    void (async () => {
      try {
        const existing = await api.getCustomerProfile(uid).catch(() => null);
        const mergedAccount: CustomerAccount = {
          ...instantAccount,
          name: (overrideName || '').trim() || existing?.name || instantAccount.name,
          phoneNumber:
            (overridePhone || '').replace(/\D/g, '').slice(-10) ||
            existing?.phoneNumber ||
            instantAccount.phoneNumber,
          address: existing?.address || instantAccount.address,
        };
        if (
          existing &&
          (existing.phoneNumber !== instantAccount.phoneNumber ||
            existing.address !== instantAccount.address ||
            existing.name !== instantAccount.name)
        ) {
          onAuthSuccess(mergedAccount);
        }
        await api.saveCustomerProfile(mergedAccount);
      } catch {
        // Safe non-blocking fallback
      }
    })();
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setLoadingMethod('google');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      const user = cred.user;
      if (!user.email) {
        throw new Error('Could not retrieve email from Google account.');
      }
      finishLoginInstantAndSyncInBackground(
        user.uid,
        user.email,
        user.displayName
      );
    } catch (err: any) {
      setError(getFriendlyAuthError(err?.code, err?.message));
      setLoadingMethod(null);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.replace(/\D/g, '').slice(-10);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (mode === 'signup') {
      if (fullName.trim().length < 2) {
        setError('Please enter your full name.');
        return;
      }
      if (cleanPhone && !/^[6-9]\d{9}$/.test(cleanPhone)) {
        setError('Please enter a valid 10-digit Indian mobile number.');
        return;
      }
    }

    setLoadingMethod('email');
    try {
      if (mode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        if (fullName.trim()) {
          // Non-blocking profile display name update
          updateProfile(cred.user, { displayName: fullName.trim() }).catch(() => {});
        }
        finishLoginInstantAndSyncInBackground(
          cred.user.uid,
          cleanEmail,
          cred.user.displayName,
          fullName.trim(),
          cleanPhone
        );
      } else {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        finishLoginInstantAndSyncInBackground(
          cred.user.uid,
          cleanEmail,
          cred.user.displayName
        );
      }
    } catch (err: any) {
      setError(getFriendlyAuthError(err?.code, err?.message));
      setLoadingMethod(null);
    }
  };

  const handleMobileNameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanName = fullName.trim();
    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    const cleanEmail = email.trim().toLowerCase();

    if (cleanName.length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      setError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address or leave it blank.');
      return;
    }

    setLoadingMethod('mobile');
    const mobileUid = `SCA-MOB-${cleanPhone}`;
    const instantAccount: CustomerAccount = {
      id: mobileUid,
      name: cleanName,
      email: cleanEmail,
      phoneNumber: cleanPhone,
      loggedInAt: formatLoginTime(),
    };

    // Immediately log the user in & close modal (0ms wait)
    onAuthSuccess(instantAccount);
    setLoadingMethod(null);
    onClose();

    // Background hydrate saved address/email & persist profile (non-blocking)
    void (async () => {
      try {
        const existing = await api.getCustomerProfile(mobileUid).catch(() => null);
        const mergedAccount: CustomerAccount = {
          ...instantAccount,
          name: cleanName,
          phoneNumber: cleanPhone,
          email: cleanEmail || existing?.email || '',
          address: existing?.address || undefined,
        };
        if (
          existing &&
          (existing.address !== instantAccount.address ||
            (!cleanEmail && existing.email))
        ) {
          onAuthSuccess(mergedAccount);
        }
        await api.saveCustomerProfile(mergedAccount);
      } catch {
        // Safe non-blocking fallback
      }
    })();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Customer Login"
    >
      <div className="bg-white w-full max-w-md rounded-3xl border-2 border-[#DC2626] p-6 sm:p-8 shadow-2xl relative max-h-[92vh] overflow-y-auto text-black">
        <button
          type="button"
          onClick={() => {
            setLoadingMethod(null);
            onClose();
          }}
          aria-label="Close login modal"
          className="absolute top-4 right-4 w-9 h-9 rounded-xl border border-neutral-300 hover:bg-red-50 flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4 text-black" />
        </button>

        <div className="flex flex-col items-center text-center mb-5">
          <div className="mb-3">
            <BrandLogo variant="compact" showTagline={false} />
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-black">
            {mode === 'login' ? 'Customer Login' : 'Create Customer Account'}
          </h2>
          <p className="text-xs sm:text-sm font-medium text-neutral-600 mt-1">
            Fast 1-click sign-in to auto-fill details &amp; track bookings live.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 p-3 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Google Sign-In */}
        <button
          type="button"
          disabled={loading}
          onClick={handleGoogleSignIn}
          className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-white hover:bg-neutral-50 border-2 border-neutral-300 hover:border-[#DC2626] text-sm font-extrabold text-black flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-70"
        >
          {loadingMethod === 'google' ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-[#DC2626] shrink-0" />
              <span>Opening Google Sign-In...</span>
            </>
          ) : (
            <>
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              <span>Continue with Google</span>
            </>
          )}
        </button>

        <div className="flex items-center gap-3 my-4">
          <div className="flex-1 h-px bg-neutral-200" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
            or continue with
          </span>
          <div className="flex-1 h-px bg-neutral-200" />
        </div>

        {/* Login Method Switcher: Name & Mobile vs Email & Password */}
        <div
          role="tablist"
          aria-label="Customer login method"
          className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-neutral-100 border border-neutral-200 mb-4"
        >
          <button
            type="button"
            role="tab"
            aria-selected={loginMethod === 'mobile'}
            onClick={() => {
              setLoginMethod('mobile');
              setError('');
            }}
            className={`min-h-[38px] px-2.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
              loginMethod === 'mobile'
                ? 'bg-white text-[#DC2626] border border-[#DC2626]/40 shadow-2xs'
                : 'text-neutral-600 hover:text-black'
            }`}
          >
            Name &amp; Mobile
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={loginMethod === 'email'}
            onClick={() => {
              setLoginMethod('email');
              setError('');
            }}
            className={`min-h-[38px] px-2.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
              loginMethod === 'email'
                ? 'bg-white text-[#DC2626] border border-[#DC2626]/40 shadow-2xs'
                : 'text-neutral-600 hover:text-black'
            }`}
          >
            Email &amp; Password
          </button>
        </div>

        {loginMethod === 'mobile' ? (
          <form onSubmit={handleMobileNameSubmit} className="space-y-3.5">
            <div className="relative">
              <User className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full Name *"
                autoComplete="name"
                className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <div className="relative">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2">
                <CallIcon className="w-3.5 h-3.5" />
              </div>
              <input
                type="tel"
                required
                inputMode="numeric"
                maxLength={10}
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                placeholder="Mobile Number (10 digits) *"
                autoComplete="tel-national"
                className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black tabular-nums focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <div className="relative">
              <Mail className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email Address (Optional, for invoice)"
                autoComplete="email"
                className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[46px] rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-70"
            >
              {loadingMethod === 'mobile' && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Login with Name &amp; Mobile</span>
            </button>
          </form>
        ) : (
          <>
            <form onSubmit={handleEmailSubmit} className="space-y-3.5">
              {mode === 'signup' && (
                <>
                  <div className="relative">
                    <User className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Full Name"
                      className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                    />
                  </div>
                  <div className="relative">
                    <div className="absolute left-3.5 top-1/2 -translate-y-1/2">
                      <CallIcon className="w-3.5 h-3.5" />
                    </div>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                      placeholder="Mobile Number (10 digits, optional)"
                      className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black tabular-nums focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                    />
                  </div>
                </>
              )}

              <div className="relative">
                <Mail className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email Address"
                  autoComplete="email"
                  className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>

              <div className="relative">
                <Lock className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (min. 6 characters)"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[46px] rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-70"
              >
                {loadingMethod === 'email' && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{mode === 'login' ? 'Login' : 'Create Account'}</span>
              </button>
            </form>

            <div className="mt-4 text-center text-xs font-semibold text-neutral-600">
              {mode === 'login' ? (
                <>
                  New customer?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setError('');
                    }}
                    className="font-extrabold text-[#DC2626] hover:underline cursor-pointer"
                  >
                    Sign up here
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError('');
                    }}
                    className="font-extrabold text-[#DC2626] hover:underline cursor-pointer"
                  >
                    Login here
                  </button>
                </>
              )}
            </div>
          </>
        )}

        <p className="mt-4 pt-3 border-t border-neutral-200 text-[11px] font-semibold text-neutral-500 flex items-center justify-center gap-1.5 text-center">
          <ShieldCheck className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
          <span>
            {loginMethod === 'mobile'
              ? 'Fast doorstep login · Your details auto-fill & bookings sync by mobile'
              : 'Secured by Firebase Authentication · Passwords are never stored'}
          </span>
        </p>
      </div>
    </div>
  );
};
