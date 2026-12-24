import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import jsQR from 'jsqr';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  Loader2,
  LogOut,
  Mail,
  QrCode,
  RefreshCw,
  Save,
  ScanLine,
  Search,
  Send,
  Settings as SettingsIcon,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import LogoMark from '../components/LogoMark.jsx';
import { api, setAdminToken } from '../lib/api.js';
import { DEFAULT_EVENT_INFO } from '../lib/config.js';
import { downloadDataUrl, downloadReceiptHtml } from '../lib/receipt.js';

const TABS = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'registrations', label: 'Registrations', icon: Users },
  { id: 'checkin', label: 'QR & Check-In', icon: ScanLine },
  { id: 'emails', label: 'Email Logs', icon: Mail },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

export default function AdminDashboardPage({ admin, eventInfo = DEFAULT_EVENT_INFO }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState('overview');
  const [toast, setToast] = useState(null);

  const [stats, setStats] = useState(null);
  const [registrations, setRegistrations] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [filters, setFilters] = useState({
    search: '',
    domain: '',
    paymentStatus: '',
    registrationStatus: '',
    collegeCategory: '',
    page: 1,
  });
  const [loadingList, setLoadingList] = useState(false);

  // Detail modal
  const [detailModal, setDetailModal] = useState(null);
  const [screenshotUrl, setScreenshotUrl] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [selectedRegStatus, setSelectedRegStatus] = useState('Pending Payment Verification');
  const [actionBusy, setActionBusy] = useState(false);

  // Check-in scanner
  const [checkInInput, setCheckInInput] = useState('');
  const [checkInResult, setCheckInResult] = useState(null);
  const [checkInBusy, setCheckInBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraDevices, setCameraDevices] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const scanRafRef = useRef(null);
  const scanCanvasRef = useRef(null);
  const cameraStartingRef = useRef(false);
  const cameraActiveRef = useRef(false);

  // Settings & Email logs
  const [settings, setSettings] = useState(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [emailLogs, setEmailLogs] = useState([]);

  const showToast = useCallback((type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const loadStats = useCallback(async () => {
    try {
      const res = await api.getStats();
      setStats(res.stats);
    } catch (err) {
      showToast('error', err.message);
    }
  }, [showToast]);

  const loadRegistrations = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await api.getRegistrations({ ...filters, limit: 20 });
      setRegistrations(res.items || []);
      setPagination(res.pagination || { page: 1, pages: 1, total: 0 });
    } catch (err) {
      showToast('error', err.message);
    } finally {
      setLoadingList(false);
    }
  }, [filters, showToast]);

  const loadSettings = useCallback(async () => {
    try {
      const res = await api.getSettings();
      setSettings(res.settings);
    } catch (err) {
      showToast('error', err.message);
    }
  }, [showToast]);

  const loadEmailLogs = useCallback(async () => {
    try {
      const res = await api.getEmailLogs();
      setEmailLogs(res.logs || []);
    } catch (err) {
      showToast('error', err.message);
    }
  }, [showToast]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  useEffect(() => {
    if (tab === 'registrations') loadRegistrations();
    if (tab === 'settings' && !settings) loadSettings();
    if (tab === 'emails') loadEmailLogs();
  }, [tab, loadRegistrations, loadSettings, loadEmailLogs, settings]);

  // Clean up camera stream and animation loop safely
  const stopCamera = useCallback(() => {
    cameraActiveRef.current = false;
    cameraStartingRef.current = false;
    if (scanRafRef.current !== null) {
      cancelAnimationFrame(scanRafRef.current);
      scanRafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    setCameraStarting(false);
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (tab !== 'checkin') stopCamera();
    return stopCamera;
  }, [tab, stopCamera]);

  const handleLogout = async () => {
    try {
      await api.adminLogout();
    } catch {
      // ignore
    }
    setAdminToken('');
    navigate('/admin/login', { replace: true });
  };

  const openDetail = async (regId) => {
    try {
      setScreenshotUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return '';
      });
      setRejectReason('');
      const res = await api.getRegistrationDetail(regId);
      setDetailModal(res);
      setSelectedRegStatus(
        res.registration?.registrationStatus || 'Pending Payment Verification'
      );

      // Load screenshot securely if stored in MongoDB
      const shot = res.payment?.screenshot;
      if (shot?.storageProvider === 'mongodb' && shot.screenshotDocId) {
        const blob = await api.fetchScreenshotBlob(shot.screenshotDocId);
        setScreenshotUrl(URL.createObjectURL(blob));
      } else if (shot?.url && /^https?:\/\//.test(shot.url)) {
        setScreenshotUrl(shot.url);
      }
    } catch (err) {
      showToast('error', err.message);
    }
  };

  const closeDetail = () => {
    if (screenshotUrl && screenshotUrl.startsWith('blob:')) {
      URL.revokeObjectURL(screenshotUrl);
    }
    setScreenshotUrl('');
    setDetailModal(null);
  };

  const handleStatusUpdate = async ({ status, registrationStatus, confirmMessage }) => {
    const target = detailModal?.registration;
    if (!target?._id) return;
    if (confirmMessage && !window.confirm(confirmMessage)) return;

    setActionBusy(true);
    try {
      const payload = { notifyLeader: Boolean(status) };
      if (status) {
        payload.status = status;
        payload.rejectionReason = status === 'Rejected' ? rejectReason : '';
      }
      if (registrationStatus) {
        payload.registrationStatus = registrationStatus;
      }

      const res = await api.updatePaymentStatus(target._id, payload);
      if (!res?.success || !res?.registration) {
        throw new Error(res?.message || 'Status update was not confirmed by the server.');
      }

      // Sync detail modal directly from the persisted MongoDB document returned by the backend
      setDetailModal((prev) =>
        prev && prev.registration?._id === target._id
          ? {
              ...prev,
              registration: res.registration,
              payment: res.payment || prev.payment,
            }
          : prev
      );
      setSelectedRegStatus(
        res.registration.registrationStatus || 'Pending Payment Verification'
      );
      if (status !== 'Rejected') setRejectReason('');

      showToast('success', res.message || 'Status updated successfully.');
      await Promise.all([loadRegistrations(), loadStats()]);
    } catch (err) {
      showToast('error', err.message || 'Failed to update status.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleResendEmail = async (regId) => {
    setActionBusy(true);
    try {
      const res = await api.resendEmail(regId);
      showToast(
        'success',
        `Emails processed — Organizer: ${res.result.organizer}, Leader: ${res.result.leader}`
      );
      if (detailModal?.registration?._id === regId) {
        await openDetail(regId);
      }
      loadEmailLogs();
    } catch (err) {
      showToast('error', err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleLookupPass = async (identifierOverride, method = 'qr_scan') => {
    const target = (identifierOverride ?? checkInInput).trim();
    if (!target) {
      setCheckInResult({
        ok: false,
        mode: 'error',
        message: 'Enter a Registration ID or scan a QR code first.',
      });
      return;
    }
    setLookupBusy(true);
    setCheckInResult(null);
    try {
      const res = await api.lookupAttendance(target);
      setCheckInResult({
        ok: true,
        mode: 'lookup',
        method,
        rawIdentifier: target,
        message: res.message,
        registration: res.registration,
        attendance: res.attendance || null,
      });
    } catch (err) {
      setCheckInResult({
        ok: false,
        mode: 'error',
        code: err.code,
        message: err.message || 'No matching registration found.',
        registration: null,
        attendance: null,
      });
    } finally {
      setLookupBusy(false);
    }
  };

  const handleCheckIn = async (identifierOverride, method = 'manual_admin') => {
    const target = (identifierOverride ?? checkInInput).trim();
    if (!target) return;
    setCheckInBusy(true);
    try {
      const res = await api.checkInAttendance({ identifier: target, method });
      setCheckInResult({ ok: true, mode: 'checked_in', ...res });
      setCheckInInput('');
      loadStats();
    } catch (err) {
      setCheckInResult({
        ok: false,
        mode: 'error',
        code: err.code,
        message: err.message,
        registration: err.data?.registration || null,
        attendance: err.data?.attendance || null,
      });
    } finally {
      setCheckInBusy(false);
    }
  };

  const handleQrImageUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (decoded?.data) {
          setCheckInInput(decoded.data);
          handleLookupPass(decoded.data, 'qr_scan');
        } else {
          setCheckInResult({
            ok: false,
            mode: 'error',
            message: 'Could not detect a valid QR code in the uploaded image.',
          });
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setCheckInResult({
        ok: false,
        mode: 'error',
        message: 'Unable to read the uploaded image file.',
      });
    };
    img.src = objectUrl;
  };

  const describeCameraError = (err) => {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Camera permission denied. Allow camera access in your browser site settings and try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No camera device was found on this device. Use QR image upload or enter the Registration ID manually.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Camera is already in use by another application or browser tab. Close other apps using the camera and retry.';
    }
    if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
      return 'The selected camera is not available with the requested settings. Try choosing another camera.';
    }
    if (name === 'SecurityError') {
      return 'Camera access requires a secure HTTPS connection (or localhost).';
    }
    return err?.message || 'Unable to start camera preview. Use QR image upload or manual input.';
  };

  const refreshCameraDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      setCameraDevices(videoInputs);
      setSelectedCameraId((prev) => {
        if (prev && videoInputs.some((d) => d.deviceId === prev)) return prev;
        const rear = videoInputs.find((d) => /back|rear|environment/i.test(d.label));
        return rear?.deviceId || videoInputs[0]?.deviceId || '';
      });
    } catch {
      // ignore enumeration failures
    }
  }, []);

  const startScanLoop = useCallback(() => {
    if (scanRafRef.current !== null) {
      cancelAnimationFrame(scanRafRef.current);
      scanRafRef.current = null;
    }

    const tick = () => {
      if (!cameraActiveRef.current || !streamRef.current) return;
      const video = videoRef.current;
      if (video && video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0) {
        if (!scanCanvasRef.current) {
          scanCanvasRef.current = document.createElement('canvas');
        }
        const canvas = scanCanvasRef.current;
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (decoded?.data) {
            stopCamera();
            setCheckInInput(decoded.data);
            handleLookupPass(decoded.data, 'qr_scan');
            return;
          }
        }
      }
      scanRafRef.current = requestAnimationFrame(tick);
    };

    scanRafRef.current = requestAnimationFrame(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopCamera]);

  const startCamera = useCallback(
    async (deviceIdOverride) => {
      if (cameraStartingRef.current) return;

      setCameraError('');
      if (!window.isSecureContext) {
        const msg =
          'Camera access requires HTTPS (or localhost). Open this page over HTTPS to use the live scanner.';
        setCameraError(msg);
        showToast('error', msg);
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        const msg =
          'This browser does not support camera access. Use QR image upload or manual Registration ID lookup.';
        setCameraError(msg);
        showToast('error', msg);
        return;
      }

      // Always stop any previous stream before opening a new one
      stopCamera();
      cameraStartingRef.current = true;
      setCameraStarting(true);

      const targetDeviceId =
        typeof deviceIdOverride === 'string' ? deviceIdOverride : selectedCameraId;

      try {
        let stream;
        if (targetDeviceId) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: targetDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
              audio: false,
            });
          } catch (err) {
            if (err?.name === 'OverconstrainedError' || err?.name === 'NotFoundError') {
              stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } },
                audio: false,
              });
            } else {
              throw err;
            }
          }
        } else {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
              audio: false,
            });
          } catch (err) {
            if (err?.name === 'OverconstrainedError' || err?.name === 'ConstraintNotSatisfiedError') {
              stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            } else {
              throw err;
            }
          }
        }

        // Guard if user switched tabs or clicked Stop while waiting for permission prompt
        if (!cameraStartingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const activeTrack = stream.getVideoTracks()[0];
        const trackDeviceId = activeTrack?.getSettings?.().deviceId;
        if (trackDeviceId) setSelectedCameraId(trackDeviceId);

        const video = videoRef.current;
        if (!video) {
          throw new Error('Camera preview element is not ready. Please try again.');
        }

        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        video.muted = true;

        await new Promise((resolve, reject) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            video.onloadedmetadata = null;
            video.onerror = null;
            resolve();
          };
          const fail = (err) => {
            if (settled) return;
            settled = true;
            video.onloadedmetadata = null;
            video.onerror = null;
            reject(err);
          };
          if (video.readyState >= video.HAVE_METADATA) {
            finish();
          } else {
            video.onloadedmetadata = finish;
            setTimeout(finish, 1500);
          }
          video.onerror = () => fail(new Error('Failed to initialize video stream.'));
        });

        await video.play();

        cameraActiveRef.current = true;
        cameraStartingRef.current = false;
        setCameraStarting(false);
        setCameraActive(true);
        await refreshCameraDevices();
        startScanLoop();
      } catch (err) {
        stopCamera();
        const msg = describeCameraError(err);
        setCameraError(msg);
        showToast('error', msg);
      }
    },
    [selectedCameraId, stopCamera, showToast, refreshCameraDevices, startScanLoop]
  );

  const handleCameraChange = async (e) => {
    const newId = e.target.value;
    setSelectedCameraId(newId);
    if (cameraActive) {
      await startCamera(newId);
    }
  };

  const handleQrFileToSettings = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      showToast('error', 'Official Payment QR must be a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 1024 * 1024) {
      showToast('error', 'Payment QR image must be under 1 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSettings((prev) => ({ ...prev, paymentQrDataUrl: String(reader.result || '') }));
    };
    reader.readAsDataURL(file);
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await api.updateSettings({
        upiId: settings.upiId || '',
        upiPayeeName: settings.upiPayeeName || '',
        upiInstructions: settings.upiInstructions || '',
        paymentQrDataUrl: settings.paymentQrDataUrl || '',
        registrationDeadlineIso: settings.registrationDeadlineIso || '',
        registrationDeadlineLabel: settings.registrationDeadlineLabel || '',
        eventDateLabel: settings.eventDateLabel || '',
        eventTiming: settings.eventTiming || '',
        venue: settings.venue || '',
        organizerNotificationEmail: settings.organizerNotificationEmail || '',
        registrationsOpen: settings.registrationsOpen !== false,
        paymentProvider: settings.paymentProvider || 'manual_upi',
      });
      setSettings(res.settings);
      showToast('success', 'Settings saved and updated live.');
    } catch (err) {
      showToast('error', err.message);
    } finally {
      setSavingSettings(false);
    }
  };

  const badgeClass = (status) => {
    if (status === 'Verified' || status === 'Confirmed' || status === 'Sent')
      return 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300';
    if (status === 'Rejected' || status === 'Failed')
      return 'border-red-400/35 bg-red-500/15 text-red-300';
    return 'border-storm-yellow/35 bg-storm-orange/15 text-storm-yellow';
  };

  return (
    <div className="min-h-screen bg-navy-950">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 border-b border-electric-500/20 bg-navy-950/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4">
            <LogoMark compact />
            <div>
              <div className="font-display text-sm font-bold text-white">
                ADMIN COMMAND CENTER
              </div>
              <div className="text-[11px] text-slate-400">
                {admin?.name} • <span className="text-electric-300">{admin?.role}</span>
              </div>
            </div>
          </div>

          <button type="button" onClick={handleLogout} className="btn-ghost !px-4 !py-2 !text-xs">
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div className="fixed right-4 top-20 z-50 max-w-sm rounded-xl border border-white/15 bg-navy-900 px-4 py-3 text-xs font-semibold shadow-2xl">
          <div className={`flex items-center gap-2 ${toast.type === 'error' ? 'text-red-300' : 'text-emerald-300'}`}>
            {toast.type === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Tab Nav */}
        <div className="mb-8 flex flex-wrap gap-2">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold uppercase tracking-wider transition-all ${
                  active
                    ? 'border-electric-400 bg-electric-500/20 text-white shadow-neon-blue'
                    : 'border-white/10 bg-navy-900/70 text-slate-400 hover:border-electric-500/35 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" /> {t.label}
              </button>
            );
          })}
        </div>

        {/* OVERVIEW TAB */}
        {tab === 'overview' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h1 className="font-display text-2xl font-bold text-white">Event Analytics</h1>
              <button type="button" onClick={loadStats} className="btn-ghost !px-4 !py-2 !text-xs">
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </button>
            </div>

            {!stats ? (
              <div className="cyber-card flex items-center justify-center py-16 text-electric-300">
                <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading statistics…
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                  {[
                    { label: 'Total Registrations', value: stats.totalRegistrations, color: 'text-white' },
                    { label: 'Total Participants', value: stats.totalParticipants, color: 'text-electric-300' },
                    { label: 'Single Member Teams', value: stats.singleMemberTeams, color: 'text-slate-200' },
                    { label: 'Two Member Teams', value: stats.twoMemberTeams, color: 'text-storm-yellow' },
                    { label: 'Pending Payments', value: stats.pendingPayments, color: 'text-storm-amber' },
                    { label: 'Verified Payments', value: stats.verifiedPayments, color: 'text-emerald-400' },
                    { label: 'Rejected Payments', value: stats.rejectedPayments, color: 'text-red-400' },
                    { label: 'Checked-In Teams', value: stats.checkedInTeams, color: 'text-electric-300' },
                  ].map((card) => (
                    <div key={card.label} className="cyber-card p-5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {card.label}
                      </div>
                      <div className={`mt-2 font-display text-3xl font-extrabold ${card.color}`}>
                        {card.value}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="cyber-card p-6">
                    <h2 className="font-heading text-base font-bold text-white">
                      Domain-wise Registrations
                    </h2>
                    <div className="mt-5 space-y-4">
                      {stats.domains.map((d) => {
                        const pct =
                          stats.totalRegistrations > 0
                            ? Math.round((d.count / stats.totalRegistrations) * 100)
                            : 0;
                        return (
                          <div key={d.domain}>
                            <div className="flex justify-between text-xs mb-1.5">
                              <span className="font-semibold text-slate-200">{d.domain}</span>
                              <span className="font-mono text-electric-300">
                                {d.count} teams ({d.participants} participants)
                              </span>
                            </div>
                            <div className="h-2.5 w-full overflow-hidden rounded-full bg-navy-950">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-electric-500 to-storm-amber transition-all"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="cyber-card p-6 space-y-4">
                    <h2 className="font-heading text-base font-bold text-white">
                      Revenue &amp; Email Delivery Summary
                    </h2>
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div className="rounded-xl border border-white/10 bg-navy-950/75 p-4">
                        <div className="text-xs text-slate-400">Expected Fee Total</div>
                        <div className="mt-1 font-display text-2xl font-bold text-white">
                          ₹{stats.expectedRevenue}
                        </div>
                      </div>
                      <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/25 p-4">
                        <div className="text-xs text-emerald-300">Verified Revenue</div>
                        <div className="mt-1 font-display text-2xl font-bold text-emerald-400">
                          ₹{stats.verifiedRevenue}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-center text-xs">
                      {[
                        ['Sent', stats.emailSummary.Sent, 'text-emerald-300'],
                        ['Failed', stats.emailSummary.Failed, 'text-red-300'],
                        ['Skipped', stats.emailSummary.Skipped, 'text-storm-amber'],
                        ['Pending', stats.emailSummary.Pending, 'text-slate-300'],
                      ].map(([lbl, val, cls]) => (
                        <div key={lbl} className="rounded-lg border border-white/10 bg-navy-950/70 p-2.5">
                          <div className="text-[10px] uppercase text-slate-400">{lbl}</div>
                          <div className={`mt-1 font-mono text-base font-bold ${cls}`}>{val}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* REGISTRATIONS TAB */}
        {tab === 'registrations' && (
          <div className="space-y-5">
            <div className="cyber-card p-5">
              <div className="grid gap-3 md:grid-cols-12">
                <div className="relative md:col-span-3">
                  <Search className="absolute left-3 top-3.5 h-4 w-4 text-slate-500" />
                  <input
                    className="cyber-input !pl-9"
                    placeholder="Search ID, team, email, UTR…"
                    value={filters.search}
                    onChange={(e) => setFilters((p) => ({ ...p, search: e.target.value, page: 1 }))}
                  />
                </div>
                <select
                  className="cyber-input md:col-span-2"
                  value={filters.domain}
                  onChange={(e) => setFilters((p) => ({ ...p, domain: e.target.value, page: 1 }))}
                >
                  <option value="" className="bg-navy-950">All Domains</option>
                  {eventInfo.domains.map((d) => (
                    <option key={d} value={d} className="bg-navy-950">{d}</option>
                  ))}
                </select>
                <select
                  className="cyber-input md:col-span-2"
                  value={filters.paymentStatus}
                  onChange={(e) =>
                    setFilters((p) => ({ ...p, paymentStatus: e.target.value, page: 1 }))
                  }
                >
                  <option value="" className="bg-navy-950">All Payments</option>
                  <option value="Pending Verification" className="bg-navy-950">Pending Verification</option>
                  <option value="Verified" className="bg-navy-950">Verified</option>
                  <option value="Rejected" className="bg-navy-950">Rejected</option>
                </select>
                <select
                  className="cyber-input md:col-span-2"
                  value={filters.registrationStatus}
                  onChange={(e) =>
                    setFilters((p) => ({ ...p, registrationStatus: e.target.value, page: 1 }))
                  }
                >
                  <option value="" className="bg-navy-950">All Reg Status</option>
                  <option value="Pending Payment Verification" className="bg-navy-950">Pending Verification</option>
                  <option value="Confirmed" className="bg-navy-950">Confirmed</option>
                  <option value="Rejected" className="bg-navy-950">Rejected</option>
                </select>
                <select
                  className="cyber-input md:col-span-1"
                  value={filters.collegeCategory}
                  onChange={(e) =>
                    setFilters((p) => ({ ...p, collegeCategory: e.target.value, page: 1 }))
                  }
                >
                  <option value="" className="bg-navy-950">All</option>
                  <option value="MIC College" className="bg-navy-950">MIC</option>
                  <option value="Other College" className="bg-navy-950">Other</option>
                </select>
                <div className="flex gap-2 md:col-span-2">
                  <button
                    type="button"
                    onClick={() => api.downloadExport('csv', filters).catch((e) => showToast('error', e.message))}
                    className="btn-ghost flex-1 !px-2 !py-2 !text-[11px]"
                    title="Export CSV"
                  >
                    <Download className="h-3.5 w-3.5" /> CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => api.downloadExport('excel', filters).catch((e) => showToast('error', e.message))}
                    className="btn-primary flex-1 !px-2 !py-2 !text-[11px]"
                    title="Export Excel"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> XLSX
                  </button>
                </div>
              </div>
            </div>

            <div className="cyber-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-xs">
                  <thead className="border-b border-white/10 bg-navy-950/90 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-4 py-3.5">Reg ID</th>
                      <th className="px-4 py-3.5">Team / Leader</th>
                      <th className="px-4 py-3.5">Domain</th>
                      <th className="px-4 py-3.5">Size / Fee</th>
                      <th className="px-4 py-3.5">Txn ID</th>
                      <th className="px-4 py-3.5">Payment / Reg Status</th>
                      <th className="px-4 py-3.5">Email</th>
                      <th className="px-4 py-3.5">Check-In</th>
                      <th className="px-4 py-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {loadingList ? (
                      <tr>
                        <td colSpan={9} className="px-4 py-12 text-center text-electric-300">
                          <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                        </td>
                      </tr>
                    ) : registrations.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="px-4 py-12 text-center text-slate-400">
                          No registrations match your current filters.
                        </td>
                      </tr>
                    ) : (
                      registrations.map((r) => (
                        <tr key={r._id} className="hover:bg-navy-850/60">
                          <td className="px-4 py-3 font-mono font-bold text-storm-yellow">
                            {r.registrationId}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-white">{r.teamName}</div>
                            <div className="text-[11px] text-slate-400">
                              {r.teamLeader?.fullName} • {r.teamLeader?.email}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-electric-300">{r.domain}</td>
                          <td className="px-4 py-3">
                            <span className="font-semibold text-white">{r.participantCount}</span>{' '}
                            <span className="text-slate-400">/ ₹{r.registrationFee}</span>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-300">
                            {r.transactionId}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-col items-start gap-1">
                              <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badgeClass(r.paymentStatus)}`}>
                                Pay: {r.paymentStatus}
                              </span>
                              <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badgeClass(r.registrationStatus)}`}>
                                Reg: {r.registrationStatus}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${badgeClass(r.emailDeliveryStatus?.organizer?.status)}`}>
                              {r.emailDeliveryStatus?.organizer?.status || 'Pending'}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {r.attendance ? (
                              <span className="text-emerald-400 font-semibold">Checked In</span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => openDetail(r._id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-electric-400/35 bg-electric-500/10 px-2.5 py-1.5 font-semibold text-electric-300 hover:bg-electric-500/20"
                            >
                              <Eye className="h-3.5 w-3.5" /> View
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-white/10 px-4 py-3 text-xs text-slate-400">
                <span>
                  Total: <strong className="text-white">{pagination.total}</strong> registrations
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={filters.page <= 1}
                    onClick={() => setFilters((p) => ({ ...p, page: p.page - 1 }))}
                    className="rounded-lg border border-white/10 px-3 py-1 disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <span>
                    Page {pagination.page} / {pagination.pages}
                  </span>
                  <button
                    type="button"
                    disabled={filters.page >= pagination.pages}
                    onClick={() => setFilters((p) => ({ ...p, page: p.page + 1 }))}
                    className="rounded-lg border border-white/10 px-3 py-1 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* QR & CHECK-IN TAB */}
        {tab === 'checkin' && (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="cyber-card p-6 space-y-5">
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  QR Verification &amp; Attendance
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Scan a participant pass using your camera, upload a QR image, or enter a
                  Registration ID. Scanning verifies eligibility first without automatically marking
                  check-in.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleLookupPass(checkInInput, 'manual_admin');
                }}
                className="flex flex-col gap-2 sm:flex-row"
              >
                <input
                  className="cyber-input font-mono"
                  placeholder="MS27-1001-XXXX or verification URL/token"
                  value={checkInInput}
                  onChange={(e) => setCheckInInput(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={lookupBusy || checkInBusy}
                  className="btn-accent shrink-0 !text-xs"
                >
                  {lookupBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Verify Pass'}
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-3">
                {!cameraActive && !cameraStarting ? (
                  <button
                    type="button"
                    onClick={() => startCamera()}
                    className="btn-primary !text-xs"
                  >
                    <ScanLine className="h-4 w-4" /> Start Camera Scanner
                  </button>
                ) : (
                  <button type="button" onClick={stopCamera} className="btn-ghost !text-xs">
                    {cameraStarting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Cancel Camera
                      </>
                    ) : (
                      'Stop Camera'
                    )}
                  </button>
                )}

                <label className="btn-ghost !text-xs cursor-pointer">
                  <Upload className="h-4 w-4" /> Scan QR Image
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={handleQrImageUpload}
                  />
                </label>
              </div>

              {cameraDevices.length > 1 && (
                <div>
                  <label className="cyber-label">Select Camera</label>
                  <select
                    className="cyber-input !py-2 !text-xs"
                    value={selectedCameraId}
                    onChange={handleCameraChange}
                  >
                    {cameraDevices.map((dev, idx) => (
                      <option key={dev.deviceId || idx} value={dev.deviceId} className="bg-navy-950">
                        {dev.label || `Camera ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {cameraError && (
                <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-950/40 p-3 text-xs text-red-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                  <span>{cameraError}</span>
                </div>
              )}

              {/* Always keep <video> mounted on the Check-In tab so srcObject attaches immediately */}
              <div
                className={`relative overflow-hidden rounded-xl border border-electric-400/40 bg-black ${
                  cameraActive || cameraStarting ? 'block' : 'hidden'
                }`}
              >
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="aspect-[4/3] w-full bg-black object-cover sm:aspect-video"
                />
                {cameraStarting && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-navy-950/80 text-xs text-electric-300">
                    <Loader2 className="h-6 w-6 animate-spin" />
                    <span className="mt-2">Requesting camera preview…</span>
                  </div>
                )}
                {cameraActive && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="h-44 w-44 rounded-2xl border-2 border-electric-400/80 shadow-[0_0_0_9999px_rgba(2,5,19,0.35)] sm:h-52 sm:w-52" />
                  </div>
                )}
              </div>
              {cameraActive && (
                <p className="text-[11px] text-electric-300">
                  Point the camera at the participant&apos;s QR pass. Detection happens automatically.
                </p>
              )}
            </div>

            <div className="cyber-card p-6">
              <h3 className="font-heading text-base font-bold text-white">
                Verification &amp; Check-In Status
              </h3>
              {!checkInResult ? (
                <div className="mt-8 text-center text-sm text-slate-500">
                  <QrCode className="mx-auto h-12 w-12 opacity-40" />
                  <p className="mt-3">Scan or enter a participant pass to verify details.</p>
                </div>
              ) : (
                <div
                  className={`mt-4 rounded-xl border p-5 ${
                    checkInResult.mode === 'checked_in'
                      ? 'border-emerald-400/40 bg-emerald-950/30'
                      : checkInResult.mode === 'lookup' &&
                          checkInResult.registration?.eligibilityStatus === 'eligible'
                        ? 'border-emerald-400/40 bg-emerald-950/25'
                        : checkInResult.mode === 'lookup' &&
                            checkInResult.registration?.eligibilityStatus === 'pending_verification'
                          ? 'border-storm-amber/40 bg-storm-orange/15'
                          : 'border-red-400/40 bg-red-950/30'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {checkInResult.mode === 'checked_in' ||
                    (checkInResult.mode === 'lookup' &&
                      checkInResult.registration?.eligibilityStatus === 'eligible') ? (
                      <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400" />
                    ) : checkInResult.mode === 'lookup' &&
                      checkInResult.registration?.eligibilityStatus === 'pending_verification' ? (
                      <Clock className="mt-0.5 h-6 w-6 shrink-0 text-storm-yellow" />
                    ) : (
                      <XCircle className="mt-0.5 h-6 w-6 shrink-0 text-red-400" />
                    )}
                    <div>
                      <div className="font-heading text-base font-bold text-white">
                        {checkInResult.mode === 'checked_in'
                          ? 'Check-In Approved'
                          : checkInResult.mode === 'lookup'
                            ? checkInResult.registration?.eligibilityStatus === 'eligible'
                              ? 'Pass Valid — Eligible for Check-In'
                              : checkInResult.registration?.eligibilityStatus === 'pending_verification'
                                ? 'Pass Found — Payment Pending'
                                : checkInResult.registration?.eligibilityStatus === 'already_checked_in'
                                  ? 'Already Checked In'
                                  : 'Check-In Blocked'
                            : 'Check-In Blocked'}
                      </div>
                      <p className="mt-1 text-xs text-slate-200">{checkInResult.message}</p>
                    </div>
                  </div>
                  {checkInResult.registration && (
                    <div className="mt-4 space-y-1.5 border-t border-white/10 pt-3 text-xs text-slate-200">
                      <div>
                        ID:{' '}
                        <strong className="font-mono text-storm-yellow">
                          {checkInResult.registration.registrationId}
                        </strong>
                      </div>
                      <div>Team: <strong>{checkInResult.registration.teamName}</strong></div>
                      <div>Domain: <strong>{checkInResult.registration.domain}</strong></div>
                      <div>
                        Leader: <strong>{checkInResult.registration.teamLeaderName}</strong>
                        {checkInResult.registration.teamLeaderEmail && (
                          <span className="text-slate-400">
                            {' '}({checkInResult.registration.teamLeaderEmail})
                          </span>
                        )}
                      </div>
                      {checkInResult.registration.secondMemberName && (
                        <div>
                          2nd Member: <strong>{checkInResult.registration.secondMemberName}</strong>
                          {checkInResult.registration.secondMemberEmail && (
                            <span className="text-slate-400">
                              {' '}({checkInResult.registration.secondMemberEmail})
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badgeClass(checkInResult.registration.paymentStatus)}`}
                        >
                          Pay: {checkInResult.registration.paymentStatus}
                        </span>
                        {checkInResult.registration.registrationStatus && (
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badgeClass(checkInResult.registration.registrationStatus)}`}
                          >
                            Reg: {checkInResult.registration.registrationStatus}
                          </span>
                        )}
                      </div>
                      {checkInResult.attendance?.checkedInAt && (
                        <div className="text-[11px] text-slate-400">
                          Checked in at:{' '}
                          {new Date(checkInResult.attendance.checkedInAt).toLocaleString('en-IN')}
                        </div>
                      )}
                    </div>
                  )}

                  {checkInResult.mode === 'lookup' &&
                    checkInResult.registration?.eligible &&
                    !checkInResult.registration?.checkedIn && (
                      <div className="mt-4 flex flex-wrap gap-2 border-t border-white/10 pt-3">
                        <button
                          type="button"
                          disabled={checkInBusy}
                          onClick={() =>
                            handleCheckIn(
                              checkInResult.rawIdentifier ||
                                checkInResult.registration.registrationId,
                              checkInResult.method || 'qr_scan'
                            )
                          }
                          className="btn-accent !px-4 !py-2 !text-xs"
                        >
                          {checkInBusy ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" /> Checking In…
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="h-4 w-4" /> Confirm Check-In
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCheckInResult(null)}
                          className="btn-ghost !px-3 !py-2 !text-xs"
                        >
                          Clear
                        </button>
                      </div>
                    )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* EMAIL LOGS TAB */}
        {tab === 'emails' && (
          <div className="cyber-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-white/10 p-5">
              <h2 className="font-display text-lg font-bold text-white">Email Delivery Audit Log</h2>
              <button type="button" onClick={loadEmailLogs} className="btn-ghost !px-3 !py-1.5 !text-xs">
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="border-b border-white/10 bg-navy-950/80 text-[11px] uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Reg ID</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Recipient</th>
                    <th className="px-4 py-3">Provider</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Attempts</th>
                    <th className="px-4 py-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {emailLogs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                        No email logs yet.
                      </td>
                    </tr>
                  ) : (
                    emailLogs.map((log) => (
                      <tr key={log._id}>
                        <td className="px-4 py-3 font-mono text-storm-yellow">{log.registrationId}</td>
                        <td className="px-4 py-3 capitalize text-slate-300">{log.recipientType}</td>
                        <td className="px-4 py-3 text-slate-200">{log.to}</td>
                        <td className="px-4 py-3 uppercase text-slate-400">{log.provider}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${badgeClass(log.status)}`}>
                            {log.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-300">{log.attempts}</td>
                        <td className="px-4 py-3 text-[11px] text-slate-400 max-w-xs truncate">
                          {log.lastError || (log.sentAt ? new Date(log.sentAt).toLocaleString('en-IN') : '—')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SETTINGS TAB */}
        {tab === 'settings' && (
          <div className="cyber-card p-6 sm:p-8">
            <h2 className="font-display text-xl font-bold text-white">
              Event, Payment &amp; Email Configuration
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Configure your official UPI ID, payment QR code, deadlines, and notification target.
              Changes go live immediately across the registration site.
            </p>

            {!settings ? (
              <div className="py-12 text-center text-electric-300">
                <Loader2 className="mx-auto h-6 w-6 animate-spin" />
              </div>
            ) : (
              <form onSubmit={handleSaveSettings} className="mt-6 grid gap-5 md:grid-cols-2">
                <div>
                  <label className="cyber-label">Official UPI ID</label>
                  <input
                    className="cyber-input font-mono"
                    placeholder="yourcollege@upi"
                    value={settings.upiId || ''}
                    onChange={(e) => setSettings((p) => ({ ...p, upiId: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="cyber-label">UPI Payee Name</label>
                  <input
                    className="cyber-input"
                    value={settings.upiPayeeName || ''}
                    onChange={(e) => setSettings((p) => ({ ...p, upiPayeeName: e.target.value }))}
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="cyber-label">UPI Payment Instructions</label>
                  <textarea
                    rows={3}
                    className="cyber-input"
                    value={settings.upiInstructions || ''}
                    onChange={(e) => setSettings((p) => ({ ...p, upiInstructions: e.target.value }))}
                  />
                </div>

                <div className="md:col-span-2 rounded-xl border border-electric-500/25 bg-navy-950/70 p-4">
                  <label className="cyber-label">Official Payment QR Code Image</label>
                  <div className="flex flex-wrap items-center gap-4 mt-2">
                    {settings.paymentQrDataUrl ? (
                      <img
                        src={settings.paymentQrDataUrl}
                        alt="Configured Payment QR"
                        className="h-28 w-28 rounded-lg bg-white p-1.5 object-contain"
                      />
                    ) : (
                      <div className="flex h-28 w-28 items-center justify-center rounded-lg border border-dashed border-slate-600 text-[10px] text-slate-400">
                        No QR Uploaded
                      </div>
                    )}
                    <div className="space-y-2">
                      <label className="btn-ghost !text-xs cursor-pointer">
                        <Upload className="h-3.5 w-3.5" /> Upload QR Image (PNG/JPG/WebP)
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={handleQrFileToSettings}
                        />
                      </label>
                      {settings.paymentQrDataUrl && (
                        <button
                          type="button"
                          onClick={() => setSettings((p) => ({ ...p, paymentQrDataUrl: '' }))}
                          className="block text-xs text-red-400 hover:underline"
                        >
                          Remove QR Image
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="cyber-label">Registration Deadline (Label)</label>
                  <input
                    className="cyber-input"
                    value={settings.registrationDeadlineLabel || ''}
                    onChange={(e) =>
                      setSettings((p) => ({ ...p, registrationDeadlineLabel: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <label className="cyber-label">Registration Deadline (ISO Timestamp)</label>
                  <input
                    className="cyber-input font-mono"
                    value={settings.registrationDeadlineIso || ''}
                    onChange={(e) =>
                      setSettings((p) => ({ ...p, registrationDeadlineIso: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <label className="cyber-label">Event Date Label</label>
                  <input
                    className="cyber-input"
                    value={settings.eventDateLabel || ''}
                    onChange={(e) => setSettings((p) => ({ ...p, eventDateLabel: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="cyber-label">Event Timing</label>
                  <input
                    className="cyber-input"
                    value={settings.eventTiming || ''}
                    onChange={(e) => setSettings((p) => ({ ...p, eventTiming: e.target.value }))}
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="cyber-label">Venue Address</label>
                  <input
                    className="cyber-input"
                    value={settings.venue || ''}
                    onChange={(e) => setSettings((p) => ({ ...p, venue: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="cyber-label">Organizer Notification Email</label>
                  <input
                    type="email"
                    className="cyber-input"
                    value={settings.organizerNotificationEmail || ''}
                    onChange={(e) =>
                      setSettings((p) => ({ ...p, organizerNotificationEmail: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <label className="cyber-label">Payment Verification Provider</label>
                  <select
                    className="cyber-input"
                    value={settings.paymentProvider || 'manual_upi'}
                    onChange={(e) => setSettings((p) => ({ ...p, paymentProvider: e.target.value }))}
                  >
                    <option value="manual_upi" className="bg-navy-950">Manual UPI (Admin Verification)</option>
                    <option value="razorpay" className="bg-navy-950">Razorpay API</option>
                    <option value="cashfree" className="bg-navy-950">Cashfree API</option>
                  </select>
                </div>

                <div className="md:col-span-2 flex items-center gap-3">
                  <input
                    id="reg-open-toggle"
                    type="checkbox"
                    checked={settings.registrationsOpen !== false}
                    onChange={(e) =>
                      setSettings((p) => ({ ...p, registrationsOpen: e.target.checked }))
                    }
                    className="h-4 w-4 accent-electric-500"
                  />
                  <label htmlFor="reg-open-toggle" className="text-sm font-semibold text-white">
                    Accepting New Registrations
                  </label>
                </div>

                <div className="md:col-span-2 pt-2">
                  <button type="submit" disabled={savingSettings} className="btn-accent">
                    {savingSettings ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Saving…
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4" /> Save Configuration
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </main>

      {/* REGISTRATION DETAIL MODAL */}
      {detailModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="cyber-card max-h-[90vh] w-full max-w-4xl overflow-y-auto p-6 sm:p-8">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <div className="font-mono text-sm font-bold text-storm-yellow">
                  {detailModal.registration.registrationId}
                </div>
                <h2 className="font-display text-2xl font-bold text-white">
                  {detailModal.registration.teamName}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeDetail}
                className="rounded-lg border border-white/10 p-2 text-slate-300 hover:bg-navy-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-6 grid gap-6 md:grid-cols-12">
              <div className="space-y-4 text-xs md:col-span-7">
                <div className="rounded-xl border border-white/10 bg-navy-950/75 p-4 space-y-2">
                  <div className="font-bold uppercase tracking-wider text-electric-300">Team Info</div>
                  <div>College: <strong className="text-white">{detailModal.registration.collegeName}</strong> ({detailModal.registration.collegeCategory})</div>
                  <div>Dept / Year: <strong className="text-white">{detailModal.registration.department} • {detailModal.registration.yearOfStudy}</strong></div>
                  <div>Domain: <strong className="text-storm-yellow">{detailModal.registration.domain}</strong></div>
                  <div>Participants: <strong className="text-white">{detailModal.registration.participantCount}</strong> • Fee: <strong className="text-storm-yellow">₹{detailModal.registration.registrationFee}</strong></div>
                </div>

                <div className="rounded-xl border border-white/10 bg-navy-950/75 p-4 space-y-1.5">
                  <div className="font-bold uppercase tracking-wider text-electric-300">Team Leader</div>
                  <div>Name: <strong className="text-white">{detailModal.registration.teamLeader.fullName}</strong></div>
                  <div>Email: <strong className="text-white">{detailModal.registration.teamLeader.email}</strong></div>
                  <div>Mobile: <strong className="text-white">{detailModal.registration.teamLeader.mobile}</strong></div>
                  <div>College ID: <strong className="text-slate-300">{detailModal.registration.teamLeader.collegeId || '—'}</strong></div>
                </div>

                {detailModal.registration.hasSecondMember && detailModal.registration.secondMember && (
                  <div className="rounded-xl border border-white/10 bg-navy-950/75 p-4 space-y-1.5">
                    <div className="font-bold uppercase tracking-wider text-storm-amber">Second Member</div>
                    <div>Name: <strong className="text-white">{detailModal.registration.secondMember.fullName}</strong></div>
                    <div>Email: <strong className="text-white">{detailModal.registration.secondMember.email}</strong></div>
                    <div>Mobile: <strong className="text-white">{detailModal.registration.secondMember.mobile}</strong></div>
                    <div>College ID: <strong className="text-slate-300">{detailModal.registration.secondMember.collegeId || '—'}</strong></div>
                  </div>
                )}

                <div className="rounded-xl border border-electric-500/25 bg-navy-950/80 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold uppercase tracking-wider text-electric-300">
                      Payment &amp; Registration Status
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badgeClass(detailModal.registration.paymentStatus)}`}>
                        Pay: {detailModal.registration.paymentStatus}
                      </span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badgeClass(detailModal.registration.registrationStatus)}`}>
                        Reg: {detailModal.registration.registrationStatus}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-navy-900/70 px-3 py-2 text-[11px] text-slate-300">
                    Updating:{' '}
                    <strong className="font-mono text-storm-yellow">
                      {detailModal.registration.registrationId}
                    </strong>{' '}
                    — <strong className="text-white">{detailModal.registration.teamName}</strong>
                    {detailModal.registration.updatedAt && (
                      <div className="mt-0.5 text-slate-500">
                        Last saved: {new Date(detailModal.registration.updatedAt).toLocaleString('en-IN')}
                      </div>
                    )}
                  </div>
                  <div>Transaction ID: <strong className="font-mono text-white">{detailModal.registration.transactionId}</strong></div>
                  {detailModal.payment?.providerResponseSummary && (
                    <div className="text-slate-400">{detailModal.payment.providerResponseSummary}</div>
                  )}

                  <input
                    className="cyber-input !py-2 !text-xs"
                    placeholder="Optional rejection reason (sent to leader if rejected)"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleStatusUpdate({ status: 'Verified' })}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 font-bold text-navy-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      {actionBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}{' '}
                      Verify Payment
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        handleStatusUpdate({
                          status: 'Rejected',
                          confirmMessage: `Reject payment and registration for ${detailModal.registration.teamName} (${detailModal.registration.registrationId})?`,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-500 px-3 py-2 font-bold text-white hover:bg-red-400 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Reject Payment
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        handleStatusUpdate({
                          status: 'Pending Verification',
                          confirmMessage: `Set payment back to Pending Verification for ${detailModal.registration.teamName} (${detailModal.registration.registrationId})?`,
                        })
                      }
                      className="btn-ghost !px-3 !py-2 !text-xs"
                    >
                      <Clock className="h-3.5 w-3.5" /> Set Pending
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleResendEmail(detailModal.registration._id)}
                      className="btn-ghost !px-3 !py-2 !text-xs"
                    >
                      <Send className="h-3.5 w-3.5" /> Resend Emails
                    </button>
                  </div>

                  <div className="border-t border-white/10 pt-3">
                    <label className="cyber-label !text-[10px]">
                      Update Registration Status Directly
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <select
                        className="cyber-input !py-2 !text-xs"
                        value={selectedRegStatus}
                        onChange={(e) => setSelectedRegStatus(e.target.value)}
                      >
                        <option value="Pending Payment Verification" className="bg-navy-950">
                          Pending Payment Verification
                        </option>
                        <option value="Confirmed" className="bg-navy-950">
                          Confirmed
                        </option>
                        <option value="Rejected" className="bg-navy-950">
                          Rejected
                        </option>
                      </select>
                      <button
                        type="button"
                        disabled={
                          actionBusy ||
                          selectedRegStatus === detailModal.registration.registrationStatus
                        }
                        onClick={() =>
                          handleStatusUpdate({
                            registrationStatus: selectedRegStatus,
                            confirmMessage: `Change registration status to "${selectedRegStatus}" for ${detailModal.registration.teamName} (${detailModal.registration.registrationId})?`,
                          })
                        }
                        className="btn-primary shrink-0 !px-3 !py-2 !text-xs"
                      >
                        {actionBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}{' '}
                        Save Status
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-4 md:col-span-5">
                <div className="rounded-xl border border-white/10 bg-navy-950/75 p-4 text-center">
                  <div className="text-xs font-bold uppercase tracking-wider text-electric-300 mb-3">
                    Payment Screenshot
                  </div>
                  {screenshotUrl ? (
                    <a href={screenshotUrl} target="_blank" rel="noreferrer">
                      <img
                        src={screenshotUrl}
                        alt="Payment proof"
                        className="mx-auto max-h-56 rounded-lg border border-white/10 object-contain"
                      />
                    </a>
                  ) : (
                    <p className="py-6 text-xs text-slate-500">No screenshot preview available.</p>
                  )}
                </div>

                <div className="rounded-xl border border-white/10 bg-navy-950/75 p-4 text-center">
                  <div className="text-xs font-bold uppercase tracking-wider text-electric-300 mb-2">
                    Unique QR Pass
                  </div>
                  {detailModal.registration.qrCodeDataUrl && (
                    <img
                      src={detailModal.registration.qrCodeDataUrl}
                      alt="Registration QR"
                      className="mx-auto h-40 w-40 rounded-lg bg-white p-2"
                    />
                  )}
                  <div className="mt-3 flex justify-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        downloadDataUrl(
                          detailModal.registration.qrCodeDataUrl,
                          `${detailModal.registration.registrationId}-QR.png`
                        )
                      }
                      className="btn-ghost !px-3 !py-1.5 !text-[11px]"
                    >
                      <Download className="h-3.5 w-3.5" /> QR
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadReceiptHtml(detailModal.registration)}
                      className="btn-primary !px-3 !py-1.5 !text-[11px]"
                    >
                      <Download className="h-3.5 w-3.5" /> Receipt
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
