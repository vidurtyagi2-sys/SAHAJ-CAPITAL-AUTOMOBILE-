import React, { useState, useEffect } from 'react';
import {
  Lock,
  User,
  Eye,
  EyeOff,
  LogOut,
  ClipboardList,
  PhoneCall,
  MessageCircle,
  Search,
  Calendar,
  MapPin,
  Car,
  Wrench,
  Trash2,
  ArrowLeft,
  ShieldCheck,
  AlertCircle,
  Download,
  UserPlus,
  Users,
  KeyRound,
  CheckCircle2,
  Bell,
  BellRing,
  RefreshCw,
  Pencil,
  RotateCcw,
  FileText,
  ExternalLink,
  X,
  Clock,
  Stamp,
  Upload,
  Loader2,
} from 'lucide-react';
import {
  BUSINESS_CONFIG,
  BookingRecord,
  BookingStatus,
  BOOKING_STATUS_OPTIONS,
  StaffAccount,
  SocialLinks,
  MechanicRecord,
  BookingPushAlert,
  AssignedMechanic,
  SERVICE_PACKAGES,
  SERVICE_TYPES,
  PREFERRED_TIME_SLOTS,
  VEHICLE_TYPES,
  calculateServiceGst,
  formatINR,
} from '../config/siteConfig';
import { BrandLogo } from './BrandLogo';
import { WhatsAppIcon } from './WhatsAppIcon';
import { CallIcon } from './CallIcon';
import { AdminTeamIcon } from './AdminTeamIcon';
import {
  FacebookIcon,
  InstagramIcon,
  YouTubeIcon,
  LinkedInIcon,
} from './SocialMediaIcons';
import { AdminPushNotificationSystem } from './AdminPushNotificationSystem';
import { getSafeGoogleMapsUrl, getSafeImageUrl } from '../utils/safeUrl';
const TaxInvoiceView = React.lazy(() =>
  import('./TaxInvoiceView').then((m) => ({ default: m.TaxInvoiceView }))
);
import { getGoogleMapsLocationUrl } from '../utils/razorpay';
import { API_BASE_URL, api } from '../config/api';

interface AdminPortalViewProps {
  bookings: BookingRecord[];
  onUpdateBookingStatus: (bookingId: string, newStatus: BookingStatus) => void;
  onUpdateBooking?: (
    bookingId: string,
    updates: Partial<BookingRecord>
  ) => Promise<void> | void;
  onDeleteBooking: (bookingId: string) => void;
  onRestoreBooking?: (bookingId: string) => Promise<void> | void;
  onPermanentlyDeleteBooking?: (bookingId: string) => Promise<void> | void;
  onExitAdmin: () => void;
  socialLinks: SocialLinks;
  onUpdateSocialLinks: (updated: SocialLinks) => void;
  mechanics: MechanicRecord[];
  onAddMechanic: (mechanic: MechanicRecord) => void;
  onDeleteMechanic: (mechanicId: string) => void;
  onAssignMechanic: (bookingId: string, mechanicId: string) => void;
  onAssignMechanicDetails?: (
    bookingId: string,
    mechanic: AssignedMechanic
  ) => Promise<void> | void;
  notifications: BookingPushAlert[];
  onMarkNotificationAsRead: (id: string) => void;
  onMarkAllNotificationsAsRead: () => void;
  onDeleteNotification: (id: string) => Promise<void>;
  onClearAllNotifications: () => Promise<void>;
  isPushingActive: boolean;
  latestActiveAlert: BookingPushAlert | null;
  onDismissToast: () => void;
  onRefreshData?: () => void;
  isRefreshing?: boolean;
}

const LEGACY_ADMIN_SESSION_KEY = 'sca_service_admin_session_user_v1';
const LEGACY_STAFF_STORAGE_KEY = 'sca_service_staff_accounts_v1';

interface LoggedInUser {
  name: string;
  loginId: string;
  role: string;
  isOwner?: boolean;
}

export const AdminPortalView: React.FC<AdminPortalViewProps> = ({
  bookings,
  onUpdateBookingStatus,
  onUpdateBooking,
  onDeleteBooking,
  onRestoreBooking,
  onPermanentlyDeleteBooking,
  onExitAdmin,
  socialLinks,
  onUpdateSocialLinks,
  mechanics,
  onAddMechanic,
  onDeleteMechanic,
  onAssignMechanic,
  onAssignMechanicDetails,
  notifications,
  onMarkNotificationAsRead,
  onMarkAllNotificationsAsRead,
  onDeleteNotification,
  onClearAllNotifications,
  isPushingActive,
  latestActiveAlert,
  onDismissToast,
  onRefreshData,
  isRefreshing = false,
}) => {
  // Server-managed Staff Accounts (no plaintext passwords ever returned or stored in browser)
  const [staffAccounts, setStaffAccounts] = useState<StaffAccount[]>([]);
  const [isLoadingStaff, setIsLoadingStaff] = useState(false);

  // Purge any legacy browser-stored plaintext session/staff keys on mount
  useEffect(() => {
    try {
      sessionStorage.removeItem(LEGACY_ADMIN_SESSION_KEY);
      localStorage.removeItem(LEGACY_STAFF_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Logged-in Admin or Staff Session (signed Bearer token held strictly in JS memory)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<LoggedInUser | null>(null);

  // Login Form State
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Dashboard Active Section ('bookings' | 'mechanics' | 'staff' | 'social' | 'invoice-stamp' | 'recycle-bin')
  const [activeAdminSection, setActiveAdminSection] = useState<
    'bookings' | 'mechanics' | 'staff' | 'social' | 'invoice-stamp' | 'recycle-bin'
  >('bookings');

  // Authorized Signatory Stamp Settings State
  const [savedStampUrl, setSavedStampUrl] = useState('');
  const [stampUrlInput, setStampUrlInput] = useState('');
  const [stampPreviewError, setStampPreviewError] = useState(false);
  const [stampSaving, setStampSaving] = useState(false);
  const [stampMsg, setStampMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    api.getInvoiceSettings().then((settings) => {
      if (!active) return;
      const url = getSafeImageUrl(settings.signatoryStampUrl);
      setSavedStampUrl(url);
      setStampUrlInput(url.startsWith('data:') ? '' : url);
    });
    const unsub = api.subscribeInvoiceSettings((settings) => {
      const url = getSafeImageUrl(settings.signatoryStampUrl);
      setSavedStampUrl(url);
      setStampPreviewError(false);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleStampFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setStampMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
      setStampMsg({
        type: 'error',
        text: 'Please upload a valid PNG, JPG, or WebP image file.',
      });
      e.target.value = '';
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setStampMsg({
        type: 'error',
        text: 'Image is too large. Please select a file under 4 MB.',
      });
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      const img = new Image();
      img.onload = async () => {
        try {
          const maxW = 600;
          const maxH = 260;
          let targetW = img.naturalWidth || maxW;
          let targetH = img.naturalHeight || maxH;
          const ratio = Math.min(maxW / targetW, maxH / targetH, 1);
          targetW = Math.max(1, Math.round(targetW * ratio));
          targetH = Math.max(1, Math.round(targetH * ratio));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas unavailable');
          ctx.clearRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);

          // Keep transparent PNG background intact for real stamp look
          let optimizedDataUrl = canvas.toDataURL('image/png');
          if (optimizedDataUrl.length > 350000) {
            optimizedDataUrl = canvas.toDataURL('image/webp', 0.85);
          }

          setStampSaving(true);
          await api.saveSignatoryStampUrl(optimizedDataUrl);
          setSavedStampUrl(optimizedDataUrl);
          setStampUrlInput('');
          setStampPreviewError(false);
          setStampMsg({
            type: 'success',
            text: 'Authorized Signatory stamp saved! It now appears on all invoices and PDF downloads.',
          });
        } catch {
          setStampMsg({
            type: 'error',
            text: 'Could not save the stamp image to Firebase. Please try again or paste an HTTPS image URL.',
          });
        } finally {
          setStampSaving(false);
          e.target.value = '';
        }
      };
      img.onerror = () => {
        setStampMsg({
          type: 'error',
          text: 'Could not read the selected image file.',
        });
        e.target.value = '';
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleSaveStampUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setStampMsg(null);
    const cleaned = getSafeImageUrl(stampUrlInput);
    if (!cleaned || (!cleaned.startsWith('https://') && !cleaned.startsWith('http://'))) {
      setStampMsg({
        type: 'error',
        text: 'Please enter a valid HTTPS image URL (e.g., Cloudinary URL).',
      });
      return;
    }
    setStampSaving(true);
    try {
      await api.saveSignatoryStampUrl(cleaned);
      setSavedStampUrl(cleaned);
      setStampPreviewError(false);
      setStampMsg({
        type: 'success',
        text: 'Authorized Signatory stamp URL saved! All invoices will show this stamp.',
      });
    } catch {
      setStampMsg({
        type: 'error',
        text: 'Failed to save stamp URL. Please check your connection and try again.',
      });
    } finally {
      setStampSaving(false);
    }
  };

  const handleRemoveStamp = async () => {
    setStampMsg(null);
    setStampSaving(true);
    try {
      await api.saveSignatoryStampUrl('');
      setSavedStampUrl('');
      setStampUrlInput('');
      setStampPreviewError(false);
      setStampMsg({
        type: 'success',
        text: 'Reset to the official default Authorized Signatory stamp & signature.',
      });
    } catch {
      setStampMsg({
        type: 'error',
        text: 'Failed to remove stamp. Please try again.',
      });
    } finally {
      setStampSaving(false);
    }
  };

  // Mechanic Management Form State
  const [mechName, setMechName] = useState('');
  const [mechPhone, setMechPhone] = useState('');
  const [mechSpecialization, setMechSpecialization] = useState(
    'Royal Enfield, Classic 350 & Heavy Cruiser'
  );
  const [mechExperience, setMechExperience] = useState('5 Years');
  const [mechStatus, setMechStatus] = useState<'Available' | 'On Duty' | 'Inactive'>('Available');
  const [mechSuccessMsg, setMechSuccessMsg] = useState('');
  const [mechErrorMsg, setMechErrorMsg] = useState('');

  // Assign Mechanic Modal State (per booking)
  const [assignModalBooking, setAssignModalBooking] =
    useState<BookingRecord | null>(null);
  const [assignName, setAssignName] = useState('');
  const [assignPhone, setAssignPhone] = useState('');
  const [assignExperience, setAssignExperience] = useState('');
  const [assignNote, setAssignNote] = useState('');
  const [assignError, setAssignError] = useState('');
  const [assignSaving, setAssignSaving] = useState(false);
  const [assignToast, setAssignToast] = useState('');

  useEffect(() => {
    if (!assignToast) return;
    const t = setTimeout(() => setAssignToast(''), 3200);
    return () => clearTimeout(t);
  }, [assignToast]);

  const openAssignModal = (booking: BookingRecord) => {
    setAssignModalBooking(booking);
    setAssignName(
      booking.assignedMechanic?.name || booking.assignedMechanicName || ''
    );
    setAssignPhone(
      (booking.assignedMechanic?.phone || booking.assignedMechanicPhone || '')
        .replace(/\D/g, '')
        .slice(-10)
    );
    setAssignExperience(booking.assignedMechanic?.experience || '');
    setAssignNote(booking.assignedMechanic?.note || '');
    setAssignError('');
    setAssignSaving(false);
  };

  const handleSaveAssignedMechanic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalBooking || assignSaving) return;
    setAssignError('');

    const cleanName = assignName.trim();
    const cleanPhone = assignPhone.replace(/\D/g, '').slice(-10);

    if (cleanName.length < 2) {
      setAssignError('Please enter the mechanic name (at least 2 letters).');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      setAssignError('Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    const targetBookingId = assignModalBooking.bookingId;
    const details: AssignedMechanic = {
      name: cleanName,
      phone: cleanPhone,
      experience: assignExperience.trim() || undefined,
      note: assignNote.trim() || undefined,
      assignedAt: new Date().toISOString(),
    };

    setAssignSaving(true);
    try {
      if (onAssignMechanicDetails) {
        await onAssignMechanicDetails(targetBookingId, details);
      }
      setAssignModalBooking(null);
      setAssignToast(`Mechanic "${cleanName}" assigned to ${targetBookingId}.`);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not save assigned mechanic. Please try again.';
      setAssignError(message);
    } finally {
      setAssignSaving(false);
    }
  };

  const handleCreateMechanic = (e: React.FormEvent) => {
    e.preventDefault();
    setMechErrorMsg('');
    setMechSuccessMsg('');

    const cleanName = mechName.trim();
    const cleanPhone = mechPhone.trim();

    if (!cleanName || cleanName.length < 2) {
      setMechErrorMsg('Please enter mechanic full name.');
      return;
    }

    if (!cleanPhone || cleanPhone.length !== 10) {
      setMechErrorMsg('Please enter a valid 10-digit mobile number.');
      return;
    }

    const newMechanic: MechanicRecord = {
      id: `mech-${Date.now()}`,
      name: cleanName,
      phoneNumber: cleanPhone,
      specialization: mechSpecialization,
      experienceYears: mechExperience,
      status: mechStatus,
      joinedDate: new Date().toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
    };

    onAddMechanic(newMechanic);
    setMechName('');
    setMechPhone('');
    setMechSuccessMsg(
      `Mechanic "${newMechanic.name}" added successfully! You can now assign them to any service booking.`
    );
  };

  // Social Media Links Form State
  const [fbInput, setFbInput] = useState(socialLinks.facebook);
  const [igInput, setIgInput] = useState(socialLinks.instagram);
  const [ytInput, setYtInput] = useState(socialLinks.youtube);
  const [liInput, setLiInput] = useState(socialLinks.linkedin);
  const [socialSavedMsg, setSocialSavedMsg] = useState('');

  const handleSaveSocialLinks = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSocialLinks({
      facebook: fbInput.trim() || 'https://www.facebook.com/',
      instagram: igInput.trim() || 'https://www.instagram.com/',
      youtube: ytInput.trim() || 'https://www.youtube.com/',
      linkedin: liInput.trim() || 'https://www.linkedin.com/',
    });
    setSocialSavedMsg(
      'Facebook, Instagram, YouTube, and LinkedIn links saved! The footer icons now open your updated links.'
    );
  };

  // Bookings Filter State
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [permanentDeleteConfirmId, setPermanentDeleteConfirmId] = useState<string | null>(null);

  // Invoice Modal State
  const [invoiceModalBooking, setInvoiceModalBooking] = useState<BookingRecord | null>(null);

  // Full Edit Booking Modal State
  const [editModalBooking, setEditModalBooking] = useState<BookingRecord | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [editDraft, setEditDraft] = useState({
    customerName: '',
    customerEmail: '',
    phoneNumber: '',
    vehicleType: 'Motorcycle',
    brand: '',
    model: '',
    registrationNumber: '',
    service: 'General Service',
    packageId: 'basic-bike-service',
    packageName: '',
    baseAmount: '299',
    paymentStatus: 'Pending' as 'Paid' | 'Pending',
    paymentMethod: 'Pay After Service' as 'Online (Razorpay)' | 'Pay After Service',
    paymentId: '',
    status: 'New' as BookingStatus,
    date: '',
    time: '',
    address: '',
    locationAddress: '',
    locationLat: '',
    locationLng: '',
    specialRequest: '',
  });

  const openEditModal = (booking: BookingRecord) => {
    setEditModalBooking(booking);
    setEditError('');
    setEditDraft({
      customerName: booking.customerName || '',
      customerEmail: booking.customerEmail || '',
      phoneNumber: booking.phoneNumber || '',
      vehicleType: booking.vehicleType || 'Motorcycle',
      brand: booking.brand || '',
      model: booking.model || '',
      registrationNumber: booking.registrationNumber || '',
      service: booking.service || 'General Service',
      packageId: booking.packageId || 'basic-bike-service',
      packageName: booking.packageName || '',
      baseAmount: String(booking.baseAmount ?? booking.packagePrice ?? 0),
      paymentStatus: booking.paymentStatus === 'Paid' ? 'Paid' : 'Pending',
      paymentMethod:
        booking.paymentMethod ||
        (booking.paymentStatus === 'Paid' ? 'Online (Razorpay)' : 'Pay After Service'),
      paymentId: booking.paymentId || '',
      status: booking.status || 'New',
      date: booking.date || '',
      time: booking.time || '',
      address: booking.address || '',
      locationAddress: booking.customerLocation?.address || '',
      locationLat:
        typeof (booking.customerLocation?.latitude ?? booking.customerLocation?.lat) === 'number'
          ? String(booking.customerLocation?.latitude ?? booking.customerLocation?.lat)
          : '',
      locationLng:
        typeof (booking.customerLocation?.longitude ?? booking.customerLocation?.lng) === 'number'
          ? String(booking.customerLocation?.longitude ?? booking.customerLocation?.lng)
          : '',
      specialRequest: booking.specialRequest || '',
    });
  };

  const handleSaveEditedBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editModalBooking) return;
    setEditError('');

    const cleanName = editDraft.customerName.trim();
    const cleanPhone = editDraft.phoneNumber.replace(/\D/g, '').slice(-10);
    const parsedBase = Number(editDraft.baseAmount);

    if (cleanName.length < 2) {
      setEditError('Please enter a valid customer name.');
      return;
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      setEditError('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (!Number.isFinite(parsedBase) || parsedBase < 0) {
      setEditError('Please enter a valid base price.');
      return;
    }

    const gst = calculateServiceGst(parsedBase);
    const latNum = editDraft.locationLat.trim() ? Number(editDraft.locationLat) : undefined;
    const lngNum = editDraft.locationLng.trim() ? Number(editDraft.locationLng) : undefined;
    const hasCoords =
      typeof latNum === 'number' &&
      Number.isFinite(latNum) &&
      typeof lngNum === 'number' &&
      Number.isFinite(lngNum);

    const updatedLocation =
      editDraft.locationAddress.trim() || hasCoords
        ? {
            address:
              editDraft.locationAddress.trim() ||
              editDraft.address.trim() ||
              'Updated by Admin',
            latitude: hasCoords ? latNum : undefined,
            longitude: hasCoords ? lngNum : undefined,
            lat: hasCoords ? latNum : undefined,
            lng: hasCoords ? lngNum : undefined,
            mapsLink: hasCoords
              ? `https://www.google.com/maps?q=${latNum},${lngNum}`
              : editDraft.locationAddress.trim()
              ? `https://www.google.com/maps?q=${encodeURIComponent(editDraft.locationAddress.trim())}`
              : undefined,
            source: (hasCoords
              ? 'gps'
              : editModalBooking.customerLocation?.source || 'manual') as 'gps' | 'manual',
            capturedAt:
              editModalBooking.customerLocation?.capturedAt ||
              new Date().toISOString(),
          }
        : undefined;

    const updates: Partial<BookingRecord> = {
      customerName: cleanName,
      customerEmail: editDraft.customerEmail.trim() || undefined,
      phoneNumber: cleanPhone,
      vehicleType: editDraft.vehicleType,
      brand: editDraft.brand.trim(),
      model: editDraft.model.trim(),
      registrationNumber: editDraft.registrationNumber.trim().toUpperCase(),
      service: editDraft.service,
      packageId: editDraft.packageId,
      packageName: editDraft.packageName.trim(),
      packagePrice: gst.baseAmount,
      baseAmount: gst.baseAmount,
      gstRate: gst.gstRate,
      gstAmount: gst.gstAmount,
      totalAmount: gst.totalAmount,
      paymentStatus: editDraft.paymentStatus,
      paymentMethod: editDraft.paymentMethod,
      paymentId: editDraft.paymentId.trim() || undefined,
      paidAt:
        editDraft.paymentStatus === 'Paid'
          ? editModalBooking.paidAt || new Date().toISOString()
          : undefined,
      status: editDraft.status,
      date: editDraft.date,
      time: editDraft.time,
      address: editDraft.address.trim(),
      customerLocation: updatedLocation,
      specialRequest: editDraft.specialRequest.trim(),
    };

    setEditSaving(true);
    try {
      if (onUpdateBooking) {
        await onUpdateBooking(editModalBooking.bookingId, updates);
      }
      setEditModalBooking(null);
    } catch {
      setEditError('Failed to save changes. Please try again.');
    } finally {
      setEditSaving(false);
    }
  };

  // Create Staff ID Form State
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffLoginId, setNewStaffLoginId] = useState('');
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [showNewStaffPassword, setShowNewStaffPassword] = useState(false);
  const [newStaffRole, setNewStaffRole] = useState('Service Manager / Staff');
  const [staffFormError, setStaffFormError] = useState('');
  const [staffSuccessMsg, setStaffSuccessMsg] = useState('');
  const [isSavingStaff, setIsSavingStaff] = useState(false);

  const fetchStaffAccountsFromServer = async (token: string) => {
    setIsLoadingStaff(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/staff`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setAuthToken(null);
        setCurrentUser(null);
        setStaffAccounts([]);
        setLoginError('Your session expired. Please sign in again.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data?.staffAccounts)) {
        setStaffAccounts(data.staffAccounts);
      }
    } catch {
      // Keep current list on transient network failure
    } finally {
      setIsLoadingStaff(false);
    }
  };

  useEffect(() => {
    if (authToken) {
      void fetchStaffAccountsFromServer(authToken);
    }
  }, [authToken]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedId = loginId.trim();
    const trimmedPassword = password.trim();
    if (!trimmedId || !trimmedPassword) {
      setLoginError('Please enter both your Admin/Staff Login ID and Password.');
      return;
    }

    setIsLoggingIn(true);
    setLoginError('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loginId: trimmedId, password: trimmedPassword }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.success || !data?.token || !data?.user) {
        if (typeof data?.error === 'string' && data.error.trim()) {
          setLoginError(data.error.trim());
        } else if (res.status === 404) {
          setLoginError(
            'Admin login route not found on the backend. Please redeploy the latest server.js on Render.'
          );
        } else if (res.status === 429) {
          setLoginError(
            'Too many login attempts. Please wait 15 minutes and try again.'
          );
        } else if (res.status === 503) {
          setLoginError(
            'Admin login is not configured on Render yet. Please verify ADMIN_EMAIL and ADMIN_PASSWORD.'
          );
        } else {
          setLoginError(
            'Email or password did not match. Please double-check your Admin Email/ID and Password and try again.'
          );
        }
        return;
      }

      const userObj: LoggedInUser = {
        name: String(data.user.name || 'Admin'),
        loginId: String(data.user.loginId || trimmedId),
        role: String(data.user.role || 'Staff'),
        isOwner: Boolean(data.user.isOwner),
      };
      setAuthToken(String(data.token));
      setCurrentUser(userObj);
      setPassword('');
      setLoginError('');
    } catch {
      setLoginError(
        'Could not reach the authentication server. Please check your internet connection and try again.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = () => {
    const tokenToRevoke = authToken;
    setAuthToken(null);
    setCurrentUser(null);
    setStaffAccounts([]);
    setLoginId('');
    setPassword('');
    setStaffFormError('');
    setStaffSuccessMsg('');
    if (tokenToRevoke) {
      fetch(`${API_BASE_URL}/api/admin/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenToRevoke}` },
      }).catch(() => {
        // Ignore network errors during logout
      });
    }
  };

  const handleGenerateRandomStaffCredentials = () => {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$';
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const numBytes = new Uint16Array(1);
    crypto.getRandomValues(numBytes);
    const randomNum = 100 + (numBytes[0] % 900);
    const generatedPass = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    setNewStaffLoginId(`staff${randomNum}@sca`);
    setNewStaffPassword(generatedPass);
    setShowNewStaffPassword(true);
    setStaffFormError('');
  };

  const handleCreateStaffAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffFormError('');
    setStaffSuccessMsg('');

    if (!authToken || !currentUser?.isOwner) {
      setStaffFormError('Only the Owner account can create new Staff IDs.');
      return;
    }

    const cleanName = newStaffName.trim();
    const cleanId = newStaffLoginId.trim();
    const cleanPass = newStaffPassword.trim();

    if (!cleanName) {
      setStaffFormError('Please enter the staff member name.');
      return;
    }
    if (!cleanId || cleanId.length < 3) {
      setStaffFormError(
        'Please enter a Staff Login ID / Username (at least 3 characters).'
      );
      return;
    }
    if (!cleanPass || cleanPass.length < 6) {
      setStaffFormError(
        'Please enter a Staff Password (at least 6 characters).'
      );
      return;
    }

    setIsSavingStaff(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/staff`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name: cleanName,
          loginId: cleanId,
          password: cleanPass,
          role: newStaffRole,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        handleLogout();
        setLoginError('Your session expired. Please sign in again.');
        return;
      }
      if (!res.ok || !data?.staff) {
        setStaffFormError(data?.error || 'Could not create staff account.');
        return;
      }

      setStaffAccounts((prev) => [data.staff as StaffAccount, ...prev]);
      setNewStaffName('');
      setNewStaffLoginId('');
      setNewStaffPassword('');
      setShowNewStaffPassword(false);
      setStaffSuccessMsg(
        `Staff ID "${data.staff.loginId}" created for ${data.staff.name}. Share the password now — for security, it is hashed on the server and cannot be viewed again.`
      );
    } catch {
      setStaffFormError(
        'Could not connect to the backend server to save this Staff ID.'
      );
    } finally {
      setIsSavingStaff(false);
    }
  };

  const handleDeleteStaff = async (id: string) => {
    if (!authToken || !currentUser?.isOwner) return;
    setStaffFormError('');
    setStaffSuccessMsg('');
    try {
      const res = await fetch(
        `${API_BASE_URL}/api/admin/staff/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      if (res.status === 401) {
        handleLogout();
        setLoginError('Your session expired. Please sign in again.');
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setStaffFormError(data?.error || 'Could not remove staff account.');
        return;
      }
      setStaffAccounts((prev) => prev.filter((s) => s.id !== id));
    } catch {
      setStaffFormError('Could not reach the backend server to remove this Staff ID.');
    }
  };

  const handleExportCSV = () => {
    const activeOnly = bookings.filter((b) => !b.isDeleted);
    if (activeOnly.length === 0) return;
    const headers = [
      'Booking ID',
      'Customer Name',
      'Customer Email',
      'Phone Number',
      'Vehicle Type',
      'Brand',
      'Model',
      'Registration No',
      'Service',
      'Package',
      'Base Price (INR)',
      'GST 18% (INR)',
      'Total Payable (INR)',
      'Payment Status',
      'Payment Method',
      'Payment ID',
      'Preferred Date',
      'Preferred Time',
      'Address',
      'Special Request',
      'Status',
      'Created Date',
    ];
    const rows = activeOnly.map((b) => {
      const gst = calculateServiceGst(b.baseAmount ?? b.packagePrice);
      return [
        b.bookingId,
        `"${b.customerName.replace(/"/g, '""')}"`,
        `"${(b.customerEmail || '').replace(/"/g, '""')}"`,
        b.phoneNumber,
        b.vehicleType,
        b.brand,
        `"${b.model.replace(/"/g, '""')}"`,
        b.registrationNumber,
        b.service,
        `"${b.packageName.replace(/"/g, '""')}"`,
        gst.baseAmount,
        b.gstAmount ?? gst.gstAmount,
        b.totalAmount ?? gst.totalAmount,
        b.paymentStatus || 'Pending',
        b.paymentMethod || 'Pay After Service',
        b.paymentId || '',
        b.date,
        b.time,
        `"${b.address.replace(/"/g, '""')}"`,
        `"${(b.specialRequest || '').replace(/"/g, '""')}"`,
        b.status,
        `"${b.createdDate}"`,
      ];
    });

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `SCA-SERVICE-Bookings-${new Date().toISOString().split('T')[0]}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // ============================================================================
  // SCREEN A: DEDICATED ADMIN & STAFF LOGIN PORTAL (NO VISIBLE CREDENTIALS)
  // ============================================================================
  if (!currentUser) {
    return (
      <div className="min-h-[80vh] flex flex-col items-center justify-center py-8 px-4 text-black">
        <div className="w-full max-w-md bg-white rounded-3xl border-2 border-[#DC2626] p-6 sm:p-8 shadow-lg">
          {/* Top Back Button */}
          <div className="flex items-center justify-between mb-6">
            <button
              type="button"
              onClick={onExitAdmin}
              className="inline-flex items-center gap-1.5 text-xs font-extrabold text-black hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-[#DC2626]" />
              <span>Back to Customer App</span>
            </button>
            <span className="text-xs font-extrabold text-black flex items-center gap-1">
              <ShieldCheck className="w-4 h-4 text-[#DC2626]" />
              <span>Authorized Access</span>
            </span>
          </div>

          {/* Official Brand Logo */}
          <div className="flex justify-center mb-5">
            <BrandLogo variant="card" showTagline={false} />
          </div>

          <div className="text-center mb-6">
            <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center mx-auto mb-3 p-2">
              <AdminTeamIcon className="w-full h-full" />
            </div>
            <h1 className="text-2xl font-extrabold text-black flex items-center justify-center gap-2">
              <AdminTeamIcon className="w-6 h-6" />
              <span>{BUSINESS_CONFIG.appName} — Admin &amp; Staff Login</span>
            </h1>
            <p className="text-xs sm:text-sm font-medium text-black mt-1">
              Enter your Admin or Staff Login ID and Password to access the full
              booking dashboard.
            </p>
          </div>

          {loginError && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-2xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="adminLoginId"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Admin / Staff Login ID
              </label>
              <div className="relative">
                <div className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none flex items-center">
                  <AdminTeamIcon className="w-4 h-4" />
                </div>
                <input
                  id="adminLoginId"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  value={loginId}
                  onChange={(e) => {
                    setLoginId(e.target.value);
                    if (loginError) setLoginError('');
                  }}
                  placeholder="Enter your Admin Email or Staff ID"
                  className="w-full min-h-[48px] pl-10 pr-4 py-2.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="adminPassword"
                className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#DC2626] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="adminPassword"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (loginError) setLoginError('');
                  }}
                  placeholder="Enter your password"
                  className="w-full min-h-[48px] pl-10 pr-11 py-2.5 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-black hover:text-[#DC2626] cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full min-h-[50px] py-3 px-6 rounded-xl bg-[#DC2626] hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.99] border border-red-800 text-black font-extrabold text-sm uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm"
            >
              {isLoggingIn ? (
                <RefreshCw className="w-4 h-4 text-black animate-spin" />
              ) : (
                <Lock className="w-4 h-4 text-black" />
              )}
              <span>{isLoggingIn ? 'VERIFYING...' : 'LOGIN TO DASHBOARD'}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ============================================================================
  // SCREEN B: FULL ADMIN & STAFF DASHBOARD
  // ============================================================================
  const activeBookings = bookings.filter((b) => !b.isDeleted);
  const recycledBookings = bookings.filter((b) => Boolean(b.isDeleted));

  const filteredBookings = activeBookings.filter((b) => {
    const matchesStatus = statusFilter === 'All' || b.status === statusFilter;
    const q = searchQuery.toLowerCase().trim();
    const matchesQuery =
      !q ||
      b.bookingId.toLowerCase().includes(q) ||
      b.customerName.toLowerCase().includes(q) ||
      (b.customerEmail && b.customerEmail.toLowerCase().includes(q)) ||
      b.phoneNumber.includes(q) ||
      b.registrationNumber.toLowerCase().includes(q) ||
      b.model.toLowerCase().includes(q);
    return matchesStatus && matchesQuery;
  });

  const countByStatus = (status: BookingStatus) =>
    activeBookings.filter((b) => b.status === status).length;

  return (
    <div className="py-5 sm:py-8 space-y-6 pb-12 text-black">
      {/* Top Admin Header Bar */}
      <div className="bg-white rounded-3xl border-2 border-[#DC2626] p-5 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <BrandLogo variant="compact" showTagline={false} />
          <div>
            <div className="flex items-center gap-2 text-xs font-extrabold text-black uppercase tracking-wider mb-0.5">
              <ClipboardList className="w-4 h-4 text-[#DC2626]" />
              <span>FULL ADMIN &amp; STAFF DASHBOARD</span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-extrabold text-black">
                {BUSINESS_CONFIG.appName} — Control Panel
              </h1>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-300">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>Firebase RTDB Live</span>
              </span>
            </div>
            <p className="text-xs sm:text-sm text-black font-medium mt-0.5">
              Logged in: <strong>{currentUser.name}</strong> (
              {currentUser.loginId} · {currentUser.role})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onRefreshData && (
            <button
              type="button"
              onClick={onRefreshData}
              disabled={isRefreshing}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-neutral-300 hover:border-[#DC2626] bg-white hover:bg-red-50 text-black text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-all shadow-2xs"
              title="Sync with live customer database"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#DC2626] ${
                  isRefreshing ? 'animate-spin' : ''
                }`}
              />
              <span>{isRefreshing ? 'Syncing...' : 'Live Sync'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCSV}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 border border-[#DC2626] text-black font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#DC2626]" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={onExitAdmin}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-neutral-400 hover:bg-neutral-100 text-black font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-black" />
            <span>Customer View</span>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#DC2626] hover:bg-red-700 border border-red-800 text-black font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5 text-black" />
            <span>Logout</span>
          </button>
        </div>
      </div>

      {/* Dashboard Mode Switcher: 1. Bookings Dashboard | 2. Manage / Generate Staff IDs */}
      <div className="flex flex-wrap items-center gap-2 p-1.5 bg-white rounded-2xl border border-neutral-300">
        <button
          type="button"
          onClick={() => setActiveAdminSection('bookings')}
          className={`flex-1 sm:flex-initial min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeAdminSection === 'bookings'
              ? 'bg-[#DC2626] text-black border border-red-800 shadow-xs'
              : 'text-black hover:bg-red-50'
          }`}
        >
          <ClipboardList className="w-4 h-4 text-black" />
          <span>All Service Bookings ({activeBookings.length})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveAdminSection('mechanics');
            setMechSuccessMsg('');
            setMechErrorMsg('');
          }}
          className={`flex-1 sm:flex-initial min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeAdminSection === 'mechanics'
              ? 'bg-[#DC2626] text-black border border-red-800 shadow-xs'
              : 'text-black hover:bg-red-50'
          }`}
        >
          <Wrench className="w-4 h-4 text-black" />
          <span>Add &amp; Assign Mechanics ({mechanics.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminSection('staff')}
          className={`flex-1 sm:flex-initial min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeAdminSection === 'staff'
              ? 'bg-[#DC2626] text-black border border-red-800 shadow-xs'
              : 'text-black hover:bg-red-50'
          }`}
        >
          <UserPlus className="w-4 h-4 text-black" />
          <span>Generate &amp; Manage Staff IDs ({staffAccounts.length})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveAdminSection('social');
            setSocialSavedMsg('');
          }}
          className={`flex-1 sm:flex-initial min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeAdminSection === 'social'
              ? 'bg-[#DC2626] text-black border border-red-800 shadow-xs'
              : 'text-black hover:bg-red-50'
          }`}
        >
          <FacebookIcon className="w-4 h-4" />
          <InstagramIcon className="w-4 h-4" />
          <YouTubeIcon className="w-4 h-4" />
          <LinkedInIcon className="w-4 h-4" />
          <span>Social Media Links</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveAdminSection('invoice-stamp');
            setStampMsg(null);
          }}
          className={`flex-1 sm:flex-initial min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeAdminSection === 'invoice-stamp'
              ? 'bg-[#DC2626] text-black border border-red-800 shadow-xs'
              : 'text-black hover:bg-red-50'
          }`}
        >
          <Stamp className="w-4 h-4 text-black" />
          <span>Invoice Stamp</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminSection('recycle-bin')}
          className={`flex-1 sm:flex-initial min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
            activeAdminSection === 'recycle-bin'
              ? 'bg-black text-white border border-black shadow-xs'
              : 'text-black hover:bg-neutral-100 border border-neutral-300'
          }`}
        >
          <Trash2
            className={`w-4 h-4 ${
              activeAdminSection === 'recycle-bin' ? 'text-white' : 'text-[#DC2626]'
            }`}
          />
          <span>Recycle Bin ({recycledBookings.length})</span>
        </button>
      </div>

      {/* ==================================================================== */}
      {/* TAB: ADD & MANAGE WORKSHOP MECHANICS                                  */}
      {/* ==================================================================== */}
      {activeAdminSection === 'mechanics' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Add Mechanic Form */}
          <div className="lg:col-span-5 bg-white rounded-3xl border border-neutral-300 p-6 sm:p-7 shadow-xs space-y-5">
            <div className="flex items-center gap-3 pb-4 border-b border-neutral-200">
              <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center">
                <Wrench className="w-5 h-5 text-[#DC2626]" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-black">
                  Add New Mechanic
                </h2>
                <p className="text-xs font-medium text-black">
                  Register your workshop technicians so you can assign them to bookings
                </p>
              </div>
            </div>

            {mechSuccessMsg && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <span>{mechSuccessMsg}</span>
              </div>
            )}

            {mechErrorMsg && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <span>{mechErrorMsg}</span>
              </div>
            )}

            <form onSubmit={handleCreateMechanic} className="space-y-4">
              <div>
                <label
                  htmlFor="mechNameInput"
                  className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
                >
                  Mechanic Full Name <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  id="mechNameInput"
                  type="text"
                  required
                  value={mechName}
                  onChange={(e) => {
                    setMechName(e.target.value);
                    if (mechErrorMsg) setMechErrorMsg('');
                  }}
                  placeholder="e.g. Ramesh Kumar"
                  className="w-full min-h-[46px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>

              <div>
                <label
                  htmlFor="mechPhoneInput"
                  className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
                >
                  Mobile Number (10 digits) <span className="text-[#DC2626]">*</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-neutral-500 font-mono">
                    +91
                  </span>
                  <input
                    id="mechPhoneInput"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={mechPhone}
                    onChange={(e) => {
                      setMechPhone(e.target.value.replace(/\D/g, ''));
                      if (mechErrorMsg) setMechErrorMsg('');
                    }}
                    placeholder="9876543210"
                    className="w-full min-h-[46px] pl-12 pr-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-mono font-bold placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="mechSpecializationSelect"
                  className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
                >
                  Vehicle Specialization
                </label>
                <select
                  id="mechSpecializationSelect"
                  value={mechSpecialization}
                  onChange={(e) => setMechSpecialization(e.target.value)}
                  className="w-full min-h-[46px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-xs sm:text-sm text-black font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                >
                  <option value="Royal Enfield, Classic 350 & Heavy Cruiser">
                    Royal Enfield, Classic 350 &amp; Heavy Cruiser
                  </option>
                  <option value="KTM Duke, Apache RTR & Sports Bikes">
                    KTM Duke, Apache RTR &amp; Sports Bikes
                  </option>
                  <option value="Hero Splendor, Honda & Commuter Two-Wheelers">
                    Hero Splendor, Honda &amp; Commuter Two-Wheelers
                  </option>
                  <option value="Honda Activa, Scooters & Automatic Bikes">
                    Honda Activa, Scooters &amp; Automatic Bikes
                  </option>
                  <option value="Multi-brand Two-Wheelers & Major Overhauls">
                    Multi-brand Two-Wheelers &amp; Major Overhauls
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="mechExpInput"
                    className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
                  >
                    Experience
                  </label>
                  <select
                    id="mechExpInput"
                    value={mechExperience}
                    onChange={(e) => setMechExperience(e.target.value)}
                    className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-xs text-black font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  >
                    <option value="3 Years">3 Years</option>
                    <option value="5 Years">5 Years</option>
                    <option value="8 Years">8 Years</option>
                    <option value="10+ Years">10+ Years</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="mechStatusInput"
                    className="block text-xs sm:text-sm font-extrabold text-black mb-1.5"
                  >
                    Current Status
                  </label>
                  <select
                    id="mechStatusInput"
                    value={mechStatus}
                    onChange={(e) => setMechStatus(e.target.value as 'Available' | 'On Duty' | 'Inactive')}
                    className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-xs text-black font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  >
                    <option value="Available">Available</option>
                    <option value="On Duty">On Duty</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                className="w-full min-h-[48px] py-3 px-5 rounded-xl bg-[#DC2626] hover:bg-red-700 border border-red-800 text-black font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
              >
                <Wrench className="w-4 h-4 text-black" />
                <span>Add Mechanic</span>
              </button>
            </form>
          </div>

          {/* Right Column: Mechanics Directory */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-neutral-300 p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-neutral-200 mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center">
                    <Users className="w-5 h-5 text-[#DC2626]" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold text-black">
                      Workshop Mechanics Directory ({mechanics.length})
                    </h2>
                    <p className="text-xs font-medium text-black">
                      Technicians available to be assigned on incoming customer bookings
                    </p>
                  </div>
                </div>
              </div>

              {mechanics.length === 0 ? (
                <div className="py-12 text-center bg-neutral-50 rounded-2xl border border-neutral-200 p-6">
                  <Wrench className="w-8 h-8 text-[#DC2626] mx-auto mb-2" />
                  <p className="text-sm font-extrabold text-black">
                    No Mechanics Added Yet
                  </p>
                  <p className="text-xs font-medium text-black mt-1 max-w-sm mx-auto">
                    Use the form on the left to add mechanics with their contact and vehicle specialization.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {mechanics.map((mech) => {
                    const assignedCount = activeBookings.filter(
                      (b) => b.assignedMechanicId === mech.id
                    ).length;

                    return (
                      <div
                        key={mech.id}
                        className="p-4 rounded-2xl bg-neutral-50 border border-neutral-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-extrabold text-black">
                              {mech.name}
                            </span>
                            <span className="text-xs font-mono font-bold text-black bg-white px-2 py-0.5 rounded border border-neutral-300">
                              +91 {mech.phoneNumber}
                            </span>
                            <span
                              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                                mech.status === 'Available'
                                  ? 'bg-green-100 text-green-800 border-green-300'
                                  : mech.status === 'On Duty'
                                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                                  : 'bg-neutral-200 text-neutral-700 border-neutral-300'
                              }`}
                            >
                              {mech.status}
                            </span>
                          </div>

                          <p className="text-xs font-semibold text-neutral-700">
                            <strong>Specialization:</strong> {mech.specialization} ({mech.experienceYears || 'Experienced'})
                          </p>

                          <div className="flex items-center gap-3 text-xs text-neutral-600">
                            <span className="font-extrabold text-black">
                              Assigned Bookings: <strong className="text-[#DC2626] font-mono">{assignedCount}</strong>
                            </span>
                            <span>·</span>
                            <span>Added: {mech.joinedDate}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 self-start sm:self-center">
                          <a
                            href={`tel:+91${mech.phoneNumber}`}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl border border-neutral-300 hover:border-[#DC2626] bg-white hover:bg-red-50 text-black text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs"
                            title="Call Mechanic"
                          >
                            <CallIcon className="w-3.5 h-3.5" />
                            <span>Call</span>
                          </a>

                          <a
                            href={`https://wa.me/91${mech.phoneNumber}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[36px] px-3 py-1.5 rounded-xl border border-neutral-300 hover:border-[#25D366] bg-white hover:bg-green-50 text-black text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs"
                            title="WhatsApp Mechanic"
                          >
                            <WhatsAppIcon className="w-3.5 h-3.5" />
                            <span>WhatsApp</span>
                          </a>

                          <button
                            type="button"
                            onClick={() => onDeleteMechanic(mech.id)}
                            className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-neutral-300 hover:border-[#DC2626] bg-white hover:bg-red-50 text-black text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                            title="Remove Mechanic"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-[#DC2626]" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="mt-6 pt-4 border-t border-neutral-200 text-xs font-semibold text-black flex items-center justify-between">
              <span>
                Assign any of these mechanics directly from the Bookings tab.
              </span>
              <button
                type="button"
                onClick={() => setActiveAdminSection('bookings')}
                className="font-extrabold underline hover:text-[#DC2626] cursor-pointer"
              >
                Go to Bookings &rarr;
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: FACEBOOK, INSTAGRAM, YOUTUBE & LINKEDIN LINKS                 */}
      {/* ==================================================================== */}
      {activeAdminSection === 'social' && (
        <div className="bg-white rounded-3xl border border-neutral-300 p-6 sm:p-8 max-w-2xl">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex items-center gap-1.5">
              <FacebookIcon className="w-6 h-6" />
              <InstagramIcon className="w-6 h-6" />
              <YouTubeIcon className="w-6 h-6" />
              <LinkedInIcon className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-black">
                Add / Update Social Media Links
              </h2>
              <p className="text-xs font-medium text-black">
                Paste your official Facebook, Instagram, YouTube, and LinkedIn
                links below for the bottom footer icons.
              </p>
            </div>
          </div>

          {socialSavedMsg && (
            <div className="mb-4 p-3.5 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
              <span>{socialSavedMsg}</span>
            </div>
          )}

          <form onSubmit={handleSaveSocialLinks} className="space-y-4">
            <div>
              <label
                htmlFor="fbLinkInput"
                className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                <FacebookIcon className="w-4 h-4" />
                <span>Facebook Page Link</span>
              </label>
              <input
                id="fbLinkInput"
                type="url"
                value={fbInput}
                onChange={(e) => {
                  setFbInput(e.target.value);
                  if (socialSavedMsg) setSocialSavedMsg('');
                }}
                placeholder="https://www.facebook.com/yourpage"
                className="w-full min-h-[46px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <div>
              <label
                htmlFor="igLinkInput"
                className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                <InstagramIcon className="w-4 h-4" />
                <span>Instagram Profile Link</span>
              </label>
              <input
                id="igLinkInput"
                type="url"
                value={igInput}
                onChange={(e) => {
                  setIgInput(e.target.value);
                  if (socialSavedMsg) setSocialSavedMsg('');
                }}
                placeholder="https://www.instagram.com/yourhandle"
                className="w-full min-h-[46px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <div>
              <label
                htmlFor="ytLinkInput"
                className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                <YouTubeIcon className="w-4 h-4" />
                <span>YouTube Channel Link</span>
              </label>
              <input
                id="ytLinkInput"
                type="url"
                value={ytInput}
                onChange={(e) => {
                  setYtInput(e.target.value);
                  if (socialSavedMsg) setSocialSavedMsg('');
                }}
                placeholder="https://www.youtube.com/@yourchannel"
                className="w-full min-h-[46px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <div>
              <label
                htmlFor="liLinkInput"
                className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-black mb-1.5"
              >
                <LinkedInIcon className="w-4 h-4" />
                <span>LinkedIn Company / Profile Link</span>
              </label>
              <input
                id="liLinkInput"
                type="url"
                value={liInput}
                onChange={(e) => {
                  setLiInput(e.target.value);
                  if (socialSavedMsg) setSocialSavedMsg('');
                }}
                placeholder="https://www.linkedin.com/company/yourcompany"
                className="w-full min-h-[46px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>

            <button
              type="submit"
              className="min-h-[48px] px-6 py-3 rounded-xl bg-[#DC2626] hover:bg-red-700 border border-red-800 text-black font-extrabold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
            >
              <CheckCircle2 className="w-4 h-4 text-black" />
              <span>Save Social Media Links</span>
            </button>
          </form>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB: AUTHORIZED SIGNATORY STAMP (INVOICE SETTINGS)                   */}
      {/* ==================================================================== */}
      {activeAdminSection === 'invoice-stamp' && (
        <div className="bg-white rounded-3xl border border-neutral-300 p-6 max-w-2xl space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
              <Stamp className="w-5 h-5 text-[#DC2626]" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-black">
                Authorized Signatory Stamp &amp; Signature
              </h2>
              <p className="text-xs font-medium text-neutral-700 mt-0.5">
                Upload a transparent PNG/JPG/WebP stamp image or paste a Cloudinary HTTPS URL. It automatically appears on every printed invoice and downloaded PDF for both Admin and Customer views.
              </p>
            </div>
          </div>

          {stampMsg && (
            <div
              className={`p-3.5 rounded-xl border text-xs font-bold flex items-start gap-2 ${
                stampMsg.type === 'success'
                  ? 'bg-green-50 border-green-500 text-green-900'
                  : 'bg-red-50 border-[#DC2626] text-black'
              }`}
            >
              {stampMsg.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
              )}
              <span>{stampMsg.text}</span>
            </div>
          )}

          {/* Live Invoice Footer Preview */}
          <div className="rounded-2xl border border-dashed border-neutral-300 bg-neutral-50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                Live Invoice Footer Preview
              </p>
              <p className="text-xs text-neutral-600 mt-1">
                {savedStampUrl && !stampPreviewError
                  ? 'Custom stamp is active and synced across all devices.'
                  : 'Official default stamp & signature is active on all invoices.'}
              </p>
            </div>
            <div className="flex flex-col items-end shrink-0 bg-white border border-neutral-200 rounded-xl px-5 py-3">
              <span className="text-[11px] font-extrabold text-neutral-900">
                For {BUSINESS_CONFIG.gstBillingAddress.name}
              </span>
              <div className="h-[72px] flex items-center justify-end my-1">
                {savedStampUrl && !stampPreviewError ? (
                  <img
                    src={savedStampUrl}
                    alt="Authorized Signatory Stamp Preview"
                    crossOrigin="anonymous"
                    onError={() => setStampPreviewError(true)}
                    className="max-h-[68px] w-auto object-contain"
                  />
                ) : (
                  <img
                    src={BUSINESS_CONFIG.defaultSignatoryStampUrl}
                    alt="Authorized Signatory Stamp Preview"
                    crossOrigin="anonymous"
                    className="max-h-[68px] w-auto object-contain mix-blend-multiply brightness-[1.72] contrast-[1.55] saturate-[1.25]"
                  />
                )}
              </div>
              <span className="text-[11px] font-bold text-neutral-800">
                Authorized Signatory
              </span>
            </div>
          </div>

          {/* Direct File Upload */}
          <div className="space-y-2">
            <label
              htmlFor="signatoryStampUpload"
              className="block text-xs sm:text-sm font-extrabold text-black"
            >
              Upload Stamp Image (Recommended — PNG with transparent background)
            </label>
            <label
              htmlFor="signatoryStampUpload"
              className={`min-h-[48px] px-5 py-3 rounded-xl border-2 border-dashed border-[#DC2626] bg-red-50/50 hover:bg-red-50 text-black font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors ${
                stampSaving ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
              }`}
            >
              <Upload className="w-4 h-4 text-[#DC2626]" />
              <span>{stampSaving ? 'Saving Stamp...' : 'Choose Stamp Image File'}</span>
            </label>
            <input
              id="signatoryStampUpload"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleStampFileChange}
              disabled={stampSaving}
              className="sr-only"
            />
          </div>

          {/* Or Paste Cloudinary / HTTPS Image URL */}
          <form onSubmit={handleSaveStampUrl} className="space-y-3 pt-3 border-t border-neutral-200">
            <label
              htmlFor="signatoryStampUrlInput"
              className="block text-xs sm:text-sm font-extrabold text-black"
            >
              Or Paste Cloudinary / HTTPS Image URL
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="signatoryStampUrlInput"
                type="url"
                value={stampUrlInput}
                onChange={(e) => {
                  setStampUrlInput(e.target.value);
                  if (stampMsg) setStampMsg(null);
                }}
                placeholder="https://res.cloudinary.com/.../authorized-signatory.png"
                className="flex-1 min-h-[46px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
              <button
                type="submit"
                disabled={stampSaving}
                className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#DC2626] hover:bg-red-700 disabled:opacity-60 text-white font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{stampSaving ? 'Saving...' : 'Save URL'}</span>
              </button>
            </div>
          </form>

          {savedStampUrl && (
            <div className="pt-2 border-t border-neutral-200">
              <button
                type="button"
                onClick={handleRemoveStamp}
                disabled={stampSaving}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-neutral-300 hover:bg-red-50 text-xs font-extrabold text-[#DC2626] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset to Default Stamp</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: GENERATE & MANAGE STAFF IDs                                   */}
      {/* ==================================================================== */}
      {activeAdminSection === 'staff' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Create New Staff ID Form */}
          <div className="lg:col-span-5 bg-white rounded-3xl border border-neutral-300 p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center">
                  <UserPlus className="w-5 h-5 text-[#DC2626]" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold text-black">
                    Generate New Staff ID
                  </h2>
                  <p className="text-xs font-medium text-black">
                    Staff will get full access to this Admin Dashboard
                  </p>
                </div>
              </div>
            </div>

            {staffFormError && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <span>{staffFormError}</span>
              </div>
            )}

            {staffSuccessMsg && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <span>{staffSuccessMsg}</span>
              </div>
            )}

            {!currentUser.isOwner ? (
              <div className="p-4 rounded-2xl bg-neutral-50 border border-neutral-200 text-xs font-semibold text-black flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <span>
                  Only the <strong>Owner</strong> account can create or remove Staff Login IDs.
                </span>
              </div>
            ) : (
              <form onSubmit={handleCreateStaffAccount} className="space-y-4">
                <div>
                  <label
                    htmlFor="staffName"
                    className="block text-xs font-extrabold text-black mb-1"
                  >
                    Staff Member Name <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    id="staffName"
                    type="text"
                    value={newStaffName}
                    onChange={(e) => setNewStaffName(e.target.value)}
                    placeholder="e.g. Rahul Kumar"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="staffLoginId"
                      className="block text-xs font-extrabold text-black"
                    >
                      Staff Login ID / Username{' '}
                      <span className="text-[#DC2626]">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleGenerateRandomStaffCredentials}
                      className="text-[11px] font-extrabold text-black underline hover:text-[#DC2626] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3 text-[#DC2626]" />
                      <span>Auto-Generate ID &amp; Pass</span>
                    </button>
                  </div>
                  <input
                    id="staffLoginId"
                    type="text"
                    value={newStaffLoginId}
                    onChange={(e) => setNewStaffLoginId(e.target.value)}
                    placeholder="e.g. rahul@sca or 9876543210"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-mono text-black font-bold placeholder:font-sans placeholder:font-normal placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="staffPassword"
                    className="block text-xs font-extrabold text-black mb-1"
                  >
                    Staff Password (min 6 chars){' '}
                    <span className="text-[#DC2626]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="staffPassword"
                      type={showNewStaffPassword ? 'text' : 'password'}
                      value={newStaffPassword}
                      onChange={(e) => setNewStaffPassword(e.target.value)}
                      placeholder="Enter password for staff"
                      className="w-full min-h-[44px] pl-3.5 pr-11 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm font-mono text-black font-bold placeholder:font-sans placeholder:font-normal placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewStaffPassword(!showNewStaffPassword)}
                      aria-label={showNewStaffPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-black hover:text-[#DC2626] cursor-pointer"
                    >
                      {showNewStaffPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] font-medium text-neutral-600 mt-1">
                    Passwords are hashed on the server and cannot be viewed after saving.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="staffRole"
                    className="block text-xs font-extrabold text-black mb-1"
                  >
                    Designation / Role
                  </label>
                  <select
                    id="staffRole"
                    value={newStaffRole}
                    onChange={(e) => setNewStaffRole(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-neutral-300 bg-neutral-50 focus:bg-white text-sm text-black font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  >
                    <option value="Service Manager / Staff">
                      Service Manager / Staff (Full Dashboard Access)
                    </option>
                    <option value="Workshop Supervisor">
                      Workshop Supervisor (Full Dashboard Access)
                    </option>
                    <option value="Senior Mechanic">
                      Senior Mechanic (Full Dashboard Access)
                    </option>
                    <option value="Support Executive">
                      Support Executive (Full Dashboard Access)
                    </option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={isSavingStaff}
                  className="w-full min-h-[48px] py-3 px-5 rounded-xl bg-[#DC2626] hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed border border-red-800 text-black font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
                >
                  {isSavingStaff ? (
                    <RefreshCw className="w-4 h-4 text-black animate-spin" />
                  ) : (
                    <UserPlus className="w-4 h-4 text-black" />
                  )}
                  <span>{isSavingStaff ? 'Saving Staff ID...' : 'Create Staff Login ID'}</span>
                </button>
              </form>
            )}
          </div>

          {/* Right Column: Active Staff Accounts Directory */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-neutral-300 p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-neutral-200 mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center">
                    <Users className="w-5 h-5 text-[#DC2626]" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold text-black">
                      Active Staff Login IDs ({staffAccounts.length})
                    </h2>
                    <p className="text-xs font-medium text-black">
                      Staff passwords are securely hashed on the server and never displayed
                    </p>
                  </div>
                </div>
              </div>

              {isLoadingStaff ? (
                <div className="py-12 text-center bg-neutral-50 rounded-2xl border border-neutral-200 p-6">
                  <RefreshCw className="w-6 h-6 text-[#DC2626] mx-auto mb-2 animate-spin" />
                  <p className="text-xs font-bold text-black">Loading staff accounts...</p>
                </div>
              ) : staffAccounts.length === 0 ? (
                <div className="py-12 text-center bg-neutral-50 rounded-2xl border border-neutral-200 p-6">
                  <Users className="w-8 h-8 text-[#DC2626] mx-auto mb-2" />
                  <p className="text-sm font-extrabold text-black">
                    No Staff IDs Created Yet
                  </p>
                  <p className="text-xs font-medium text-black mt-1 max-w-sm mx-auto">
                    Use the form on the left to generate a Login ID and Password
                    for your workshop manager or staff members.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {staffAccounts.map((staff) => (
                    <div
                      key={staff.id}
                      className="p-4 rounded-2xl bg-neutral-50 border border-neutral-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-extrabold text-black">
                            {staff.name}
                          </span>
                          <span className="text-xs font-bold text-black">
                            · {staff.role}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <span className="font-mono font-bold text-black bg-white px-2.5 py-1 rounded-lg border border-neutral-300">
                            Login ID: {staff.loginId}
                          </span>
                          <span className="font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 inline-flex items-center gap-1">
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>Password securely hashed</span>
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold text-black block">
                          Created: {staff.createdAt} · Full Admin Dashboard
                          Access
                        </span>
                      </div>

                      {currentUser.isOwner && (
                        <button
                          type="button"
                          onClick={() => handleDeleteStaff(staff.id)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-neutral-300 hover:border-[#DC2626] bg-white hover:bg-red-50 text-black text-xs font-extrabold inline-flex items-center gap-1.5 self-start sm:self-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-[#DC2626]" />
                          <span>Remove ID</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-6 pt-4 border-t border-neutral-200 text-xs font-semibold text-black flex items-center justify-between">
              <span>
                Every generated Staff ID can view and manage the complete
                Bookings Dashboard.
              </span>
              <button
                type="button"
                onClick={() => setActiveAdminSection('bookings')}
                className="font-extrabold underline hover:text-[#DC2626] cursor-pointer"
              >
                View Bookings →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 1: ALL SERVICE BOOKINGS DASHBOARD                                */}
      {/* ==================================================================== */}
      {activeAdminSection === 'bookings' && (
        <>
          {/* Summary Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl border border-neutral-300 p-4">
              <span className="text-xs font-bold text-black block">
                Total Bookings
              </span>
              <span className="text-2xl font-extrabold text-black tabular-nums mt-0.5 block">
                {activeBookings.length}
              </span>
            </div>
            <div className="bg-red-50/70 rounded-2xl border border-red-200 p-4">
              <span className="text-xs font-bold text-black block">
                New / Confirmed
              </span>
              <span className="text-2xl font-extrabold text-black tabular-nums mt-0.5 block">
                {countByStatus('New') + countByStatus('Confirmed')}
              </span>
            </div>
            <div className="bg-white rounded-2xl border border-neutral-300 p-4">
              <span className="text-xs font-bold text-black block">
                Assigned / In Progress
              </span>
              <span className="text-2xl font-extrabold text-black tabular-nums mt-0.5 block">
                {countByStatus('Assigned') + countByStatus('In Progress')}
              </span>
            </div>
            <div className="bg-white rounded-2xl border border-neutral-300 p-4">
              <span className="text-xs font-bold text-black block">
                Completed
              </span>
              <span className="text-2xl font-extrabold text-black tabular-nums mt-0.5 block">
                {countByStatus('Completed')}
              </span>
            </div>
          </div>

          {/* Search & Status Filter Bar */}
          <div className="bg-white rounded-2xl border border-neutral-300 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 lg:pb-0">
              {(['All', ...BOOKING_STATUS_OPTIONS] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-[#DC2626] text-black border border-red-800'
                      : 'bg-neutral-100 text-black hover:bg-red-50'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="w-4 h-4 text-[#DC2626] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, name, phone, reg no..."
                className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-neutral-300 text-xs sm:text-sm text-black font-medium placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
              />
            </div>
          </div>

          {/* Bookings List */}
          {filteredBookings.length === 0 ? (
            <div className="bg-white rounded-3xl border border-neutral-300 p-10 text-center">
              <p className="text-base font-extrabold text-black">
                No bookings match your current filter.
              </p>
              <p className="text-xs sm:text-sm text-black font-medium mt-1">
                When customers submit bookings from the Book Now screen, they
                appear here automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredBookings.map((booking) => (
                <div
                  key={booking.bookingId}
                  className="bg-white rounded-2xl border border-neutral-300 p-5 sm:p-6 transition-all"
                >
                  {/* Top Row: ID, Created Date, Status Selector & Delete */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-neutral-200">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-black font-semibold">
                      <span className="font-mono font-extrabold text-sm text-black tabular-nums">
                        {booking.bookingId}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Created: {booking.createdDate}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-extrabold text-black">
                        Status: {booking.status}
                      </span>
                      {booking.paymentStatus === 'Paid' ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-400 text-emerald-900 font-mono text-[11px] font-extrabold inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            PAID{booking.paymentId ? ` (${booking.paymentId})` : ''}
                          </span>
                        </>
                      ) : (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="px-2 py-0.5 rounded-md bg-amber-100 border border-amber-400 text-amber-900 text-[11px] font-extrabold inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            PENDING - {booking.paymentMethod || 'Pay After Service'}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setInvoiceModalBooking(booking)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-neutral-300 hover:border-[#DC2626] hover:bg-red-50 text-black text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                        title="View / Print Tax Invoice"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#DC2626]" />
                        <span>Invoice</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditModal(booking)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                        title="Edit booking details"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>

                      <label
                        htmlFor={`status-${booking.bookingId}`}
                        className="text-xs font-extrabold text-black sr-only sm:not-sr-only"
                      >
                        Status:
                      </label>
                      <select
                        id={`status-${booking.bookingId}`}
                        value={booking.status}
                        onChange={(e) =>
                          onUpdateBookingStatus(
                            booking.bookingId,
                            e.target.value as BookingStatus
                          )
                        }
                        className="min-h-[38px] px-3 py-1.5 rounded-xl border border-neutral-300 bg-red-50/60 text-xs font-extrabold text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                      >
                        {BOOKING_STATUS_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>

                      {deleteConfirmId === booking.bookingId ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteBooking(booking.bookingId);
                              setDeleteConfirmId(null);
                            }}
                            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#DC2626] text-white text-xs font-extrabold cursor-pointer"
                          >
                            Move to Bin
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmId(null)}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-neutral-300 text-black text-xs font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(booking.bookingId)}
                          aria-label={`Move booking ${booking.bookingId} to Recycle Bin`}
                          title="Move to Recycle Bin"
                          className="min-h-[38px] min-w-[38px] rounded-xl border border-neutral-300 hover:border-[#DC2626] hover:bg-red-50 flex items-center justify-center text-black cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4 text-[#DC2626]" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Details Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 py-4">
                    {/* Customer & Contact */}
                    <div>
                      <span className="text-xs font-bold text-black block">
                        Customer Details
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="text-sm font-extrabold text-black">
                          {booking.customerName}
                        </span>
                        {booking.customerId && (
                          <span className="px-2 py-0.5 rounded-md bg-neutral-100 border border-neutral-300 text-black text-[11px] font-mono font-bold">
                            ID: {booking.customerId}
                          </span>
                        )}
                      </div>
                      {booking.customerEmail && (
                        <span className="text-xs font-bold text-black block mt-0.5 break-all">
                          Email: {booking.customerEmail}
                        </span>
                      )}
                      <span className="text-xs font-mono font-bold text-black tabular-nums inline-flex items-center gap-1.5 mt-0.5">
                        <CallIcon className="w-3.5 h-3.5" />
                        <span>+91 {booking.phoneNumber}</span>
                      </span>
                      <div className="flex items-center gap-2 mt-2">
                        <a
                          href={`tel:+91${booking.phoneNumber}`}
                          className="text-xs font-extrabold text-black hover:underline inline-flex items-center gap-1.5"
                        >
                          <CallIcon className="w-3.5 h-3.5" />
                          <span>Call</span>
                        </a>
                        <span className="text-black">·</span>
                        <a
                          href={`https://wa.me/91${booking.phoneNumber}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-extrabold text-black hover:underline inline-flex items-center gap-1.5"
                        >
                          <WhatsAppIcon className="w-4 h-4" />
                          <span>WhatsApp</span>
                        </a>
                      </div>
                    </div>

                    {/* Vehicle & Service */}
                    <div>
                      <span className="text-xs font-bold text-black block">
                        Vehicle &amp; Service Package
                      </span>
                      <span className="text-sm font-extrabold text-black flex items-center gap-1.5 mt-0.5">
                        <Car className="w-4 h-4 text-[#DC2626] shrink-0" />
                        <span>
                          {booking.brand} {booking.model} ({booking.vehicleType}
                          )
                        </span>
                      </span>
                      <span className="text-xs font-mono font-bold text-black block mt-0.5">
                        Reg: {booking.registrationNumber}
                      </span>
                      <span className="text-xs font-extrabold text-black flex items-center gap-1 mt-1">
                        <Wrench className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                        <span>
                          {booking.service} · {booking.packageName}
                        </span>
                      </span>
                      {(() => {
                        const gst = calculateServiceGst(
                          booking.baseAmount ?? booking.packagePrice
                        );
                        const total = booking.totalAmount ?? gst.totalAmount;
                        return (
                          <span className="text-[11px] font-bold text-neutral-700 block mt-0.5 tabular-nums">
                            Base {formatINR(gst.baseAmount)} + 18% GST (
                            {formatINR(booking.gstAmount ?? gst.gstAmount)}) ={' '}
                            <strong className="text-[#DC2626]">
                              {formatINR(total)}
                            </strong>
                          </span>
                        );
                      })()}
                    </div>

                    {/* Schedule & Address */}
                    <div>
                      <span className="text-xs font-bold text-black block">
                        Preferred Slot &amp; Address
                      </span>
                      <span className="text-sm font-extrabold text-black flex items-center gap-1.5 mt-0.5 tabular-nums">
                        <Calendar className="w-4 h-4 text-[#DC2626] shrink-0" />
                        <span>
                          {booking.date} · {booking.time}
                        </span>
                      </span>
                      <span className="text-xs font-medium text-black flex items-start gap-1.5 mt-1">
                        <MapPin className="w-3.5 h-3.5 text-[#DC2626] shrink-0 mt-0.5" />
                        <span>{booking.address}</span>
                      </span>
                      {(() => {
                        const loc = booking.customerLocation;
                        const lat = loc?.latitude ?? loc?.lat;
                        const lng = loc?.longitude ?? loc?.lng;
                        const readableAddr = loc?.address || booking.address;
                        const mapUrl = getSafeGoogleMapsUrl(
                          loc?.mapsLink ||
                            getGoogleMapsLocationUrl(lat, lng) ||
                            (readableAddr
                              ? `https://www.google.com/maps?q=${encodeURIComponent(readableAddr)}`
                              : '')
                        );

                        return (
                          <div className="mt-2 p-2.5 rounded-xl bg-neutral-50 border border-neutral-200 space-y-1.5">
                            <span className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-600 block">
                              {loc
                                ? `Captured Location (${loc.source === 'gps' ? 'Live GPS' : 'Manual Area'})`
                                : 'Service Location'}
                            </span>
                            {readableAddr && (
                              <span className="text-[11px] font-semibold text-black block leading-snug">
                                {readableAddr}
                              </span>
                            )}
                            {mapUrl && (
                              <a
                                href={mapUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white text-[11px] font-extrabold transition-colors"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Open in Google Maps</span>
                              </a>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Special Request Footer */}
                  <div className="pt-3 border-t border-neutral-200 text-xs font-medium text-black">
                    <strong className="font-extrabold text-black">
                      Special Request:
                    </strong>{' '}
                    {booking.specialRequest}
                  </div>

                  {/* Mechanic Assignment Row */}
                  {(() => {
                    const assignedName =
                      booking.assignedMechanic?.name ||
                      booking.assignedMechanicName;
                    const assignedPhone = (
                      booking.assignedMechanic?.phone ||
                      booking.assignedMechanicPhone ||
                      ''
                    )
                      .replace(/\D/g, '')
                      .slice(-10);
                    const assignedExp = booking.assignedMechanic?.experience;
                    const assignedNote = booking.assignedMechanic?.note;
                    const custPhone = String(booking.phoneNumber || '')
                      .replace(/\D/g, '')
                      .slice(-10);
                    const notifyMsg = `SCA SERVICE: Mechanic assigned for Booking ${booking.bookingId}!\nMechanic: ${assignedName}${assignedPhone ? ` (+91 ${assignedPhone})` : ''}${assignedExp ? `\nExperience: ${assignedExp}` : ''}${assignedNote ? `\nETA/Note: ${assignedNote}` : ''}\nVehicle: ${booking.brand} ${booking.model}`;

                    return (
                      <div className="mt-3 pt-3 border-t border-neutral-200 flex flex-col gap-3 bg-red-50/60 p-3.5 rounded-xl border border-red-200">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                          <div className="flex items-start gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-white border border-[#DC2626] flex items-center justify-center shrink-0 mt-0.5">
                              <Wrench className="w-4 h-4 text-[#DC2626]" />
                            </div>
                            <div>
                              <span className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-600 block">
                                Assigned Mechanic for Doorstep Service
                              </span>
                              {assignedName ? (
                                <div className="space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-extrabold text-black">
                                      {assignedName}
                                    </span>
                                    {assignedPhone && (
                                      <span className="text-xs font-mono font-bold text-neutral-800">
                                        (+91 {assignedPhone})
                                      </span>
                                    )}
                                    <span className="px-2 py-0.5 rounded-md bg-green-100 text-green-800 border border-green-300 text-[10px] font-extrabold">
                                      Mechanic Assigned
                                    </span>
                                  </div>
                                  {(assignedExp || assignedNote) && (
                                    <p className="text-xs font-semibold text-neutral-700">
                                      {assignedExp ? `Exp: ${assignedExp}` : ''}
                                      {assignedExp && assignedNote ? ' · ' : ''}
                                      {assignedNote ? `ETA/Note: ${assignedNote}` : ''}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs font-bold text-[#DC2626]">
                                  No mechanic assigned yet — assign to update customer live
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openAssignModal(booking)}
                              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
                            >
                              <Wrench className="w-3.5 h-3.5" />
                              <span>
                                {assignedName ? 'Edit Mechanic' : 'Assign Mechanic'}
                              </span>
                            </button>

                            {assignedPhone && (
                              <>
                                <a
                                  href={`tel:+91${assignedPhone}`}
                                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white border border-neutral-300 hover:border-[#DC2626] text-black text-xs font-extrabold inline-flex items-center gap-1 shadow-2xs"
                                  title={`Call mechanic ${assignedName}`}
                                >
                                  <CallIcon className="w-3.5 h-3.5" />
                                  <span>Call Mech</span>
                                </a>
                                <a
                                  href={`https://wa.me/91${assignedPhone}?text=${encodeURIComponent(
                                    `Hello ${assignedName}, new doorstep booking assigned to you!\n\nBooking ID: ${booking.bookingId}\nCustomer: ${booking.customerName} (+91 ${custPhone})\nVehicle: ${booking.brand} ${booking.model} (${booking.registrationNumber})\nService: ${booking.service} - ${booking.packageName}\nSlot: ${booking.date} (${booking.time})\nAddress: ${booking.address}`
                                  )}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-extrabold inline-flex items-center gap-1 shadow-2xs"
                                  title="Send job details to mechanic on WhatsApp"
                                >
                                  <WhatsAppIcon className="w-3.5 h-3.5" />
                                  <span>Mech WA</span>
                                </a>
                              </>
                            )}
                          </div>
                        </div>

                        {assignedName && custPhone && (
                          <div className="pt-2.5 border-t border-red-200/80 flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-extrabold text-black mr-1">
                              Notify Customer:
                            </span>
                            <a
                              href={`https://wa.me/91${custPhone}?text=${encodeURIComponent(
                                notifyMsg
                              )}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#25D366] hover:bg-[#1faa53] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs"
                            >
                              <WhatsAppIcon className="w-3.5 h-3.5" />
                              <span>Notify Customer (WhatsApp)</span>
                            </a>
                            <a
                              href={`sms:+91${custPhone}?body=${encodeURIComponent(
                                notifyMsg
                              )}`}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-black hover:bg-neutral-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>Send SMS</span>
                            </a>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* ==================================================================== */}
      {/* TAB: RECYCLE BIN (SOFT-DELETED BOOKINGS)                             */}
      {/* ==================================================================== */}
      {activeAdminSection === 'recycle-bin' && (
        <div className="space-y-4">
          <div className="bg-white rounded-3xl border border-neutral-300 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-[#DC2626]" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-black">
                  Recycle Bin ({recycledBookings.length})
                </h2>
                <p className="text-xs font-medium text-neutral-600">
                  Deleted bookings are stored safely here. Restore them anytime or delete permanently.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveAdminSection('bookings')}
              className="min-h-[40px] px-4 rounded-xl border border-neutral-300 hover:bg-neutral-100 text-xs font-extrabold text-black cursor-pointer self-start sm:self-center"
            >
              &larr; Back to Active Bookings
            </button>
          </div>

          {recycledBookings.length === 0 ? (
            <div className="bg-white rounded-3xl border border-neutral-300 p-10 text-center space-y-2">
              <Trash2 className="w-8 h-8 text-neutral-400 mx-auto" />
              <p className="text-base font-extrabold text-black">
                Recycle Bin is Empty
              </p>
              <p className="text-xs text-neutral-600 font-medium">
                When you delete a booking from the Active Bookings tab, it will move here first.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {recycledBookings.map((booking) => {
                const gst = calculateServiceGst(
                  booking.baseAmount ?? booking.packagePrice
                );
                const total = booking.totalAmount ?? gst.totalAmount;
                return (
                  <div
                    key={booking.bookingId}
                    className="bg-white rounded-2xl border border-neutral-300 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-extrabold text-sm text-black">
                          {booking.bookingId}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-neutral-100 border border-neutral-300 text-neutral-700 font-bold text-[11px]">
                          Deleted:{' '}
                          {booking.deletedAt
                            ? new Date(booking.deletedAt).toLocaleString('en-IN')
                            : 'Recently'}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold border ${
                            booking.paymentStatus === 'Paid'
                              ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                              : 'bg-amber-100 border-amber-300 text-amber-900'
                          }`}
                        >
                          {booking.paymentStatus === 'Paid' ? 'PAID' : 'PENDING'}
                        </span>
                      </div>
                      <p className="text-sm font-extrabold text-black">
                        {booking.customerName} (+91 {booking.phoneNumber}) ·{' '}
                        {booking.brand} {booking.model}
                      </p>
                      <p className="text-xs font-semibold text-neutral-700">
                        {booking.packageName} · Slot: {booking.date} ({booking.time}) · Total:{' '}
                        <strong className="text-[#DC2626] tabular-nums">
                          {formatINR(total)}
                        </strong>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onRestoreBooking?.(booking.bookingId)}
                        className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restore Booking</span>
                      </button>

                      {permanentDeleteConfirmId === booking.bookingId ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onPermanentlyDeleteBooking?.(booking.bookingId);
                              setPermanentDeleteConfirmId(null);
                            }}
                            className="min-h-[40px] px-3.5 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white text-xs font-extrabold cursor-pointer"
                          >
                            Yes, Delete Forever
                          </button>
                          <button
                            type="button"
                            onClick={() => setPermanentDeleteConfirmId(null)}
                            className="min-h-[40px] px-3 rounded-xl border border-neutral-300 text-black text-xs font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPermanentDeleteConfirmId(booking.bookingId)}
                          className="min-h-[40px] px-3.5 rounded-xl border border-[#DC2626] bg-red-50 hover:bg-red-100 text-[#DC2626] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete Permanently</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Real-time Push Notification Floating Side Button, Toast & Drawer System */}
      <AdminPushNotificationSystem
        notifications={notifications}
        onMarkAsRead={onMarkNotificationAsRead}
        onMarkAllAsRead={onMarkAllNotificationsAsRead}
        onDeleteAlert={onDeleteNotification}
        onClearAll={onClearAllNotifications}
        mechanics={mechanics}
        onAssignMechanic={onAssignMechanic}
        onNavigateToBookingTab={() => setActiveAdminSection('bookings')}
        isPushingActive={isPushingActive}
        latestActiveAlert={latestActiveAlert}
        onDismissToast={onDismissToast}
        onRefreshData={onRefreshData}
      />

      {/* Assign Mechanic Success Toast */}
      {assignToast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-green-600 text-white text-xs sm:text-sm font-extrabold shadow-xl flex items-center gap-2 max-w-sm"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{assignToast}</span>
        </div>
      )}

      {/* Assign Mechanic Modal */}
      {assignModalBooking && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Assign Mechanic"
        >
          <div className="bg-white w-full max-w-md rounded-3xl border-2 border-[#DC2626] p-6 shadow-2xl space-y-4 text-black max-h-[90vh] overflow-y-auto">
            <div className="border-b border-neutral-200 pb-3">
              <h3 className="text-lg font-extrabold text-black">
                Assign Mechanic
              </h3>
              <p className="text-xs font-semibold text-neutral-600">
                Booking{' '}
                <span className="font-mono font-extrabold text-[#DC2626]">
                  {assignModalBooking.bookingId}
                </span>{' '}
                · {assignModalBooking.brand} {assignModalBooking.model}
              </p>
            </div>

            {mechanics.length > 0 && (
              <div>
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-500 block mb-1.5">
                  Quick Select from Team
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {mechanics.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setAssignName(m.name);
                        setAssignPhone(
                          (m.phoneNumber || '').replace(/\D/g, '').slice(-10)
                        );
                        setAssignExperience(m.experienceYears || '');
                        if (assignError) setAssignError('');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 border border-[#DC2626] text-xs font-extrabold text-black cursor-pointer"
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {assignError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <span>{assignError}</span>
              </div>
            )}

            <form onSubmit={handleSaveAssignedMechanic} noValidate className="space-y-3">
              <div>
                <label className="block text-xs font-extrabold text-black mb-1">
                  Mechanic Name <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={assignName}
                  onChange={(e) => {
                    setAssignName(e.target.value);
                    if (assignError) setAssignError('');
                  }}
                  placeholder="Enter mechanic full name"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-neutral-300 text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>

              <div>
                <label className="block text-xs font-extrabold text-black mb-1">
                  Mechanic Mobile Number <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  required
                  value={assignPhone}
                  onChange={(e) => {
                    setAssignPhone(e.target.value.replace(/\D/g, '').slice(0, 10));
                    if (assignError) setAssignError('');
                  }}
                  placeholder="10-digit mobile number"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-neutral-300 text-sm font-medium text-black tabular-nums focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>

              <div>
                <label className="block text-xs font-extrabold text-black mb-1">
                  Experience (Optional)
                </label>
                <input
                  type="text"
                  value={assignExperience}
                  onChange={(e) => setAssignExperience(e.target.value)}
                  placeholder="e.g. 6 Years"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-neutral-300 text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>

              <div>
                <label className="block text-xs font-extrabold text-black mb-1">
                  ETA / Note for Customer (Optional)
                </label>
                <input
                  type="text"
                  value={assignNote}
                  onChange={(e) => setAssignNote(e.target.value)}
                  placeholder="e.g. Reaching in 30 mins with genuine kit"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-neutral-300 text-sm font-medium text-black focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setAssignSaving(false);
                    setAssignError('');
                    setAssignModalBooking(null);
                  }}
                  className="min-h-[44px] rounded-xl border border-neutral-300 hover:bg-neutral-100 text-xs font-extrabold text-black cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assignSaving}
                  className="min-h-[44px] rounded-xl bg-[#DC2626] hover:bg-red-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-70 inline-flex items-center justify-center gap-1.5"
                >
                  {assignSaving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save &amp; Notify Live</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAX INVOICE MODAL */}
      {invoiceModalBooking && (
        <div
          className="invoice-modal-overlay fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto print:bg-white print:p-0"
          role="dialog"
          aria-modal="true"
          aria-label="Tax Invoice"
        >
          <div className="invoice-modal-panel bg-white w-full max-w-3xl rounded-3xl border-2 border-[#DC2626] p-4 sm:p-6 shadow-2xl max-h-[92vh] overflow-y-auto print:border-0 print:rounded-none print:shadow-none print:max-h-none print:overflow-visible print:p-0">
            <React.Suspense
              fallback={
                <div className="p-8 text-center text-xs font-extrabold text-neutral-600">
                  Loading Tax Invoice...
                </div>
              }
            >
              <TaxInvoiceView
                booking={invoiceModalBooking}
                compactModal
                signatoryStampUrl={savedStampUrl}
                onClose={() => setInvoiceModalBooking(null)}
              />
            </React.Suspense>
          </div>
        </div>
      )}

      {/* FULL EDIT BOOKING / ORDER MODAL */}
      {editModalBooking && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Booking"
        >
          <div className="bg-white w-full max-w-2xl rounded-3xl border-2 border-[#DC2626] p-5 sm:p-6 shadow-2xl space-y-4 text-black max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-black">
                  Edit Booking / Order
                </h3>
                <p className="text-xs font-semibold text-neutral-600">
                  Order ID:{' '}
                  <span className="font-mono font-extrabold text-[#DC2626]">
                    {editModalBooking.bookingId}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditModalBooking(null)}
                className="min-h-[38px] min-w-[38px] rounded-xl border border-neutral-300 flex items-center justify-center hover:bg-neutral-100 cursor-pointer"
                aria-label="Close edit modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 border border-[#DC2626] text-xs font-bold text-black flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEditedBooking} className="space-y-4">
              {/* Customer Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={editDraft.customerName}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, customerName: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Mobile Number *
                  </label>
                  <input
                    type="tel"
                    maxLength={10}
                    required
                    value={editDraft.phoneNumber}
                    onChange={(e) =>
                      setEditDraft({
                        ...editDraft,
                        phoneNumber: e.target.value.replace(/\D/g, ''),
                      })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={editDraft.customerEmail}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, customerEmail: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
              </div>

              {/* Vehicle Fields */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Vehicle Type
                  </label>
                  <select
                    value={editDraft.vehicleType}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, vehicleType: e.target.value })
                    }
                    className="w-full min-h-[40px] px-2.5 rounded-xl border border-neutral-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  >
                    {VEHICLE_TYPES.map((vt) => (
                      <option key={vt} value={vt}>
                        {vt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Brand
                  </label>
                  <input
                    type="text"
                    value={editDraft.brand}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, brand: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Model
                  </label>
                  <input
                    type="text"
                    value={editDraft.model}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, model: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Reg No
                  </label>
                  <input
                    type="text"
                    value={editDraft.registrationNumber}
                    onChange={(e) =>
                      setEditDraft({
                        ...editDraft,
                        registrationNumber: e.target.value.toUpperCase(),
                      })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
              </div>

              {/* Service & Package */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Service Type
                  </label>
                  <select
                    value={editDraft.service}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, service: e.target.value })
                    }
                    className="w-full min-h-[40px] px-2.5 rounded-xl border border-neutral-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  >
                    {SERVICE_TYPES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Service Package
                  </label>
                  <select
                    value={editDraft.packageId}
                    onChange={(e) => {
                      const pkg = SERVICE_PACKAGES.find((p) => p.id === e.target.value);
                      if (pkg) {
                        setEditDraft({
                          ...editDraft,
                          packageId: pkg.id,
                          packageName: pkg.name,
                          baseAmount: String(pkg.price),
                        });
                      }
                    }}
                    className="w-full min-h-[40px] px-2.5 rounded-xl border border-neutral-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  >
                    {SERVICE_PACKAGES.map((pkg) => (
                      <option key={pkg.id} value={pkg.id}>
                        {pkg.name} (₹{pkg.price} + 18% GST)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Pricing & Live 18% GST */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-red-50/60 border border-red-200">
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Base Price (₹ before GST)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editDraft.baseAmount}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, baseAmount: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 bg-white text-sm font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
                <div className="flex flex-col justify-center text-xs space-y-0.5 tabular-nums">
                  {(() => {
                    const gst = calculateServiceGst(Number(editDraft.baseAmount) || 0);
                    return (
                      <>
                        <span className="font-semibold text-neutral-700">
                          CGST (9%): {formatINR(gst.cgstAmount)} · SGST (9%):{' '}
                          {formatINR(gst.sgstAmount)}
                        </span>
                        <span className="font-extrabold text-black">
                          Total GST (18%): {formatINR(gst.gstAmount)}
                        </span>
                        <span className="text-sm font-extrabold text-[#DC2626]">
                          Grand Total: {formatINR(gst.totalAmount)}
                        </span>
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Payment & Booking Status */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Payment Status
                  </label>
                  <select
                    value={editDraft.paymentStatus}
                    onChange={(e) =>
                      setEditDraft({
                        ...editDraft,
                        paymentStatus: e.target.value as 'Paid' | 'Pending',
                      })
                    }
                    className="w-full min-h-[40px] px-2.5 rounded-xl border border-neutral-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Paid">Paid</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Payment Method
                  </label>
                  <select
                    value={editDraft.paymentMethod}
                    onChange={(e) =>
                      setEditDraft({
                        ...editDraft,
                        paymentMethod: e.target.value as
                          | 'Online (Razorpay)'
                          | 'Pay After Service',
                      })
                    }
                    className="w-full min-h-[40px] px-2.5 rounded-xl border border-neutral-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  >
                    <option value="Pay After Service">Pay After Service</option>
                    <option value="Online (Razorpay)">Online (Razorpay)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Payment ID
                  </label>
                  <input
                    type="text"
                    value={editDraft.paymentId}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, paymentId: e.target.value })
                    }
                    placeholder="pay_..."
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Booking Status
                  </label>
                  <select
                    value={editDraft.status}
                    onChange={(e) =>
                      setEditDraft({
                        ...editDraft,
                        status: e.target.value as BookingStatus,
                      })
                    }
                    className="w-full min-h-[40px] px-2.5 rounded-xl border border-neutral-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  >
                    {BOOKING_STATUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Date, Time & Address */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Service Date
                  </label>
                  <input
                    type="date"
                    value={editDraft.date}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, date: e.target.value })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Time Slot
                  </label>
                  <select
                    value={editDraft.time}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, time: e.target.value })
                    }
                    className="w-full min-h-[40px] px-2.5 rounded-xl border border-neutral-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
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
                <label className="block text-[11px] font-extrabold text-black mb-1">
                  Service Address / Landmark
                </label>
                <input
                  type="text"
                  value={editDraft.address}
                  onChange={(e) =>
                    setEditDraft({ ...editDraft, address: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>

              {/* Captured GPS Location */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Captured Location Area
                  </label>
                  <input
                    type="text"
                    value={editDraft.locationAddress}
                    onChange={(e) =>
                      setEditDraft({
                        ...editDraft,
                        locationAddress: e.target.value,
                      })
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Latitude
                  </label>
                  <input
                    type="text"
                    value={editDraft.locationLat}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, locationLat: e.target.value })
                    }
                    placeholder="28.63..."
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-black mb-1">
                    Longitude
                  </label>
                  <input
                    type="text"
                    value={editDraft.locationLng}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, locationLng: e.target.value })
                    }
                    placeholder="77.43..."
                    className="w-full min-h-[40px] px-3 rounded-xl border border-neutral-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-extrabold text-black mb-1">
                  Notes / Special Request
                </label>
                <textarea
                  rows={2}
                  value={editDraft.specialRequest}
                  onChange={(e) =>
                    setEditDraft({ ...editDraft, specialRequest: e.target.value })
                  }
                  className="w-full p-3 rounded-xl border border-neutral-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#DC2626]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditModalBooking(null)}
                  className="min-h-[44px] rounded-xl border border-neutral-300 hover:bg-neutral-100 text-xs font-extrabold text-black cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="min-h-[44px] rounded-xl bg-[#DC2626] hover:bg-red-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-70"
                >
                  {editSaving ? 'Saving Changes...' : 'Save All Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
