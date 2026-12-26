import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Download,
  ExternalLink,
  FileDown,
  Loader2,
  Mail,
  MapPin,
  Printer,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Ticket,
} from 'lucide-react';
import Footer from '../components/Footer.jsx';
import Navbar from '../components/Navbar.jsx';
import {
  api,
  downloadFileFromUrl,
  getPassPdfUrl,
  getQrPngUrl,
} from '../lib/api.js';
import { DEFAULT_EVENT_INFO } from '../lib/config.js';
import { downloadDataUrl, downloadEntryPassHtml } from '../lib/receipt.js';

const POLL_INTERVAL_MS = 15000;

export default function ConfirmationPage({ eventInfo = DEFAULT_EVENT_INFO }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialRegistration = location.state?.registration || null;
  const serverMessage = location.state?.message;
  const tokenFromUrl = searchParams.get('token') || '';
  const activeToken = tokenFromUrl || initialRegistration?.verifyToken || '';

  const [liveState, setLiveState] = useState({
    loading: !initialRegistration && Boolean(activeToken),
    refreshing: false,
    data: null,
    error: '',
    lastSyncedAt: null,
  });
  const [resendState, setResendState] = useState({ busy: false, ok: null, message: '' });
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  useEffect(() => {
    if (!tokenFromUrl && initialRegistration?.verifyToken) {
      navigate(`/confirmation?token=${encodeURIComponent(initialRegistration.verifyToken)}`, {
        replace: true,
        state: location.state,
      });
    }
  }, [tokenFromUrl, initialRegistration, navigate, location.state]);

  const fetchLiveStatus = useCallback(
    async ({ silent = false } = {}) => {
      if (!activeToken) return;
      setLiveState((prev) => ({
        ...prev,
        loading: silent ? prev.loading : !initialRegistration && !prev.data,
        refreshing: true,
        error: '',
      }));
      try {
        const res = await api.verifyByToken(activeToken);
        setLiveState({
          loading: false,
          refreshing: false,
          data: res.verification,
          error: '',
          lastSyncedAt: new Date(),
        });
      } catch (err) {
        setLiveState((prev) => ({
          ...prev,
          loading: false,
          refreshing: false,
          error: err.message || 'Could not sync latest status from server.',
        }));
      }
    },
    [activeToken, initialRegistration]
  );

  useEffect(() => {
    if (!activeToken) return;
    fetchLiveStatus();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchLiveStatus({ silent: true });
      }
    }, POLL_INTERVAL_MS);

    const handleRefreshEvent = () => {
      if (document.visibilityState === 'visible') {
        fetchLiveStatus({ silent: true });
      }
    };
    window.addEventListener('focus', handleRefreshEvent);
    document.addEventListener('visibilitychange', handleRefreshEvent);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleRefreshEvent);
      document.removeEventListener('visibilitychange', handleRefreshEvent);
    };
  }, [activeToken, fetchLiveStatus]);

  const registration = useMemo(() => {
    const live = liveState.data;
    if (!initialRegistration && !live) return null;
    const qrFallback = activeToken ? getQrPngUrl(activeToken) : '';
    if (!initialRegistration && live) {
      return {
        ...live,
        verifyToken: activeToken,
        qrCodeDataUrl: qrFallback,
        emailNotifications: { leader: live.emailDeliveryStatus || 'Pending' },
      };
    }
    if (!live) return initialRegistration;
    return {
      ...initialRegistration,
      registrationId: live.registrationId || initialRegistration.registrationId,
      teamName: live.teamName || initialRegistration.teamName,
      collegeName: live.collegeName || initialRegistration.collegeName,
      teamLeaderName: live.teamLeaderName || initialRegistration.teamLeaderName,
      secondMemberName:
        live.secondMemberName !== undefined
          ? live.secondMemberName
          : initialRegistration.secondMemberName,
      domain: live.domain || initialRegistration.domain,
      participantCount: live.participantCount || initialRegistration.participantCount,
      registrationStatus: live.registrationStatus || initialRegistration.registrationStatus || 'Confirmed',
      checkedIn: live.checkedIn,
      checkedInAt: live.checkedInAt,
      eventName: live.eventName || initialRegistration.eventName || eventInfo.name,
      eventDateLabel: live.eventDateLabel || initialRegistration.eventDateLabel || eventInfo.eventDateLabel,
      eventTiming: live.eventTiming || initialRegistration.eventTiming || eventInfo.eventTiming,
      venue: live.venue || initialRegistration.venue || eventInfo.venue,
      updatedAt: live.updatedAt,
      emailNotifications: {
        ...(initialRegistration.emailNotifications || {}),
        leader: live.emailDeliveryStatus || initialRegistration.emailNotifications?.leader || 'Pending',
      },
    };
  }, [initialRegistration, liveState.data, activeToken, eventInfo]);

  const handleDownloadPdf = async () => {
    if (!registration) return;
    if (!activeToken) {
      downloadEntryPassHtml(registration);
      return;
    }
    setDownloadingPdf(true);
    try {
      await downloadFileFromUrl(
        getPassPdfUrl(activeToken),
        `${registration.registrationId}-Entry-Pass.pdf`
      );
    } catch {
      downloadEntryPassHtml(registration);
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadQr = async () => {
    if (!registration) return;
    if (registration.qrCodeDataUrl?.startsWith('data:')) {
      downloadDataUrl(registration.qrCodeDataUrl, `${registration.registrationId}-QR.png`);
      return;
    }
    if (activeToken) {
      await downloadFileFromUrl(getQrPngUrl(activeToken), `${registration.registrationId}-QR.png`);
    }
  };

  const handleResendEmail = async () => {
    if (!activeToken) return;
    setResendState({ busy: true, ok: null, message: '' });
    try {
      const res = await api.resendParticipantPassEmail(activeToken);
      setResendState({ ok: true, busy: false, message: res.message });
      fetchLiveStatus({ silent: true });
    } catch (err) {
      setResendState({
        ok: false,
        busy: false,
        message: err.message || 'Unable to resend email right now. Please download your PDF pass directly.',
      });
    }
  };

  if (liveState.loading) {
    return (
      <div className="min-h-screen">
        <Navbar />
        <main className="mx-auto max-w-2xl px-4 py-24 text-center">
          <div className="cyber-card flex flex-col items-center p-10 text-electric-300">
            <Loader2 className="h-8 w-8 animate-spin" />
            <p className="mt-3 text-sm">Loading your digital entry pass…</p>
          </div>
        </main>
        <Footer eventInfo={eventInfo} />
      </div>
    );
  }

  if (!registration) {
    return (
      <div className="min-h-screen">
        <Navbar />
        <main className="mx-auto max-w-2xl px-4 py-24 text-center">
          <div className="cyber-card p-10">
            <h1 className="font-display text-2xl font-bold text-white">No Active Entry Pass</h1>
            <p className="mt-3 text-sm text-slate-400">
              {liveState.error ||
                'Complete the free registration form to generate your unique Registration ID and Digital Entry Pass.'}
            </p>
            <Link to="/register" className="btn-accent mt-6">
              Go to Registration
            </Link>
          </div>
        </main>
        <Footer eventInfo={eventInfo} />
      </div>
    );
  }

  const emailStatus = registration.emailNotifications?.leader || 'Pending';
  const emailNeedsRetry = emailStatus === 'Failed' || emailStatus === 'Skipped';

  return (
    <div className="min-h-screen">
      <Navbar />

      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        {/* Top Success Headline */}
        <div className="no-print mb-7 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/45 bg-emerald-500/15 px-4 py-1.5 text-xs font-bold uppercase tracking-[0.2em] text-emerald-300">
            <CheckCircle2 className="h-4 w-4" /> Registration Successful
          </div>
          <h1 className="mt-3 font-display text-3xl font-extrabold text-white sm:text-4xl">
            <span className="text-gradient-electric">MIC HACKSTORM 2027</span>
          </h1>
          <p className="mt-1.5 text-sm text-slate-300">
            {serverMessage || 'Your official digital entry pass is ready. Present the QR code at the venue entrance.'}
          </p>
        </div>

        {/* Premium Digital Event Ticket */}
        <div className="print-surface relative overflow-hidden rounded-3xl border-2 border-electric-400/50 bg-[#07112d] shadow-[0_20px_70px_rgba(0,170,255,0.22)]">
          {/* Circuit-board texture overlay */}
          <div className="circuit-overlay pointer-events-none absolute inset-0 opacity-60" />

          {/* Ticket Header */}
          <div className="relative border-b-2 border-storm-orange/80 bg-gradient-to-r from-[#040d26] via-[#091c48] to-[#040d26] p-6 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.22em] text-electric-300">
                  <Ticket className="h-3.5 w-3.5 text-storm-amber" /> Official Digital Entry Pass
                </div>
                <h2 className="mt-2 font-display text-2xl font-black tracking-wide text-white sm:text-3xl">
                  {registration.eventName || eventInfo.name}
                </h2>
                <p className="mt-1 text-xs font-semibold uppercase tracking-[0.18em] text-storm-amber">
                  REGISTRATION SUCCESSFUL • {eventInfo.college}
                </p>
              </div>

              <div className="flex flex-col items-start gap-2 sm:items-end">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-500/15 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" /> {registration.registrationStatus || 'Confirmed'}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-storm-amber/40 bg-storm-orange/15 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-storm-yellow">
                  Entry Fee: FREE
                </span>
              </div>
            </div>
          </div>

          {/* Ticket Body with Vertical Perforation on Desktop */}
          <div className="relative grid gap-0 md:grid-cols-12">
            {/* Left Details Side */}
            <div className="space-y-5 p-6 sm:p-8 md:col-span-7 md:border-r-2 md:border-dashed md:border-electric-400/30">
              {/* Highlighted Registration ID */}
              <div className="rounded-2xl border border-storm-yellow/40 bg-navy-950/90 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-[0.22em] text-slate-400">
                      Unique Registration ID
                    </div>
                    <div className="mt-0.5 font-mono text-2xl font-extrabold tracking-wider text-storm-yellow">
                      {registration.registrationId}
                    </div>
                  </div>
                  <div className="text-left sm:text-right">
                    <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                      Domain
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-electric-300">
                      {registration.domain}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid gap-3 text-sm sm:grid-cols-2">
                <div className="rounded-xl border border-white/10 bg-navy-950/60 p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-widest text-electric-300">
                    Participant Name
                  </div>
                  <div className="mt-1 font-semibold text-white">
                    {registration.teamLeaderName}
                  </div>
                  {registration.secondMemberName && (
                    <div className="mt-0.5 text-xs text-slate-300">
                      + {registration.secondMemberName}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-white/10 bg-navy-950/60 p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-widest text-electric-300">
                    Team Name
                  </div>
                  <div className="mt-1 font-semibold text-white">{registration.teamName}</div>
                  <div className="mt-0.5 text-xs text-slate-400">
                    {registration.participantCount} Participant{registration.participantCount > 1 ? 's' : ''}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-navy-950/60 p-3.5 sm:col-span-2">
                  <div className="text-[10px] font-semibold uppercase tracking-widest text-electric-300">
                    College Name
                  </div>
                  <div className="mt-1 font-semibold text-white">{registration.collegeName}</div>
                </div>

                <div className="rounded-xl border border-white/10 bg-navy-950/60 p-3.5">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-storm-amber">
                    <Calendar className="h-3.5 w-3.5" /> Event Date
                  </div>
                  <div className="mt-1 font-semibold text-white">
                    {registration.eventDateLabel || eventInfo.eventDateLabel}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-400">
                    {registration.eventTiming || eventInfo.eventTiming}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-navy-950/60 p-3.5">
                  <div className="text-[10px] font-semibold uppercase tracking-widest text-emerald-300">
                    Check-In Status
                  </div>
                  <div className={`mt-1 font-semibold ${registration.checkedIn ? 'text-emerald-400' : 'text-slate-200'}`}>
                    {registration.checkedIn ? 'Checked In' : 'Not Checked In Yet'}
                  </div>
                  {liveState.lastSyncedAt && (
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      Synced {liveState.lastSyncedAt.toLocaleTimeString('en-IN')}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-white/10 bg-navy-950/60 p-3.5 sm:col-span-2">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-storm-orange">
                    <MapPin className="h-3.5 w-3.5" /> Event Venue
                  </div>
                  <div className="mt-1 text-xs leading-relaxed text-slate-200">
                    {registration.venue || eventInfo.venue}
                  </div>
                </div>
              </div>

              {/* Email Delivery Status Box */}
              <div
                className={`no-print rounded-xl border p-4 text-xs ${
                  emailStatus === 'Sent'
                    ? 'border-emerald-400/35 bg-emerald-950/25'
                    : emailNeedsRetry
                      ? 'border-storm-amber/40 bg-storm-orange/10'
                      : 'border-electric-500/20 bg-navy-950/70'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-white">
                    <Mail className="h-4 w-4 text-electric-300" />
                    Email Entry Pass:{' '}
                    <span
                      className={
                        emailStatus === 'Sent'
                          ? 'text-emerald-300'
                          : emailNeedsRetry
                            ? 'text-storm-yellow'
                            : 'text-electric-300'
                      }
                    >
                      {emailStatus}
                    </span>
                  </div>
                  {activeToken && (
                    <button
                      type="button"
                      onClick={handleResendEmail}
                      disabled={resendState.busy}
                      className="inline-flex items-center gap-1 rounded-lg border border-electric-400/40 bg-electric-500/15 px-2.5 py-1 text-[11px] font-semibold text-electric-200 hover:bg-electric-500/25 disabled:opacity-50"
                    >
                      {resendState.busy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Send className="h-3 w-3" />
                      )}
                      {emailNeedsRetry ? 'Retry Email' : 'Resend Email'}
                    </button>
                  )}
                </div>
                {emailNeedsRetry && (
                  <p className="mt-1.5 text-[11px] text-slate-300">
                    Your registration is safely saved! Email delivery could not complete automatically,
                    so please download your PDF Entry Pass below or retry email delivery.
                  </p>
                )}
                {resendState.message && (
                  <p
                    className={`mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold ${
                      resendState.ok ? 'text-emerald-300' : 'text-storm-yellow'
                    }`}
                  >
                    {resendState.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {resendState.message}
                  </p>
                )}
              </div>
            </div>

            {/* Right QR Stub */}
            <div className="flex flex-col items-center justify-between bg-[#050c22]/90 p-6 text-center sm:p-8 md:col-span-5">
              <div className="w-full">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.2em] text-electric-300">
                  <ShieldCheck className="h-4 w-4" /> Scan at Entrance
                </div>

                <div className="mx-auto mt-5 flex h-56 w-56 items-center justify-center rounded-2xl border-4 border-electric-400/60 bg-white p-3 shadow-neon-blue">
                  {registration.qrCodeDataUrl ? (
                    <img
                      src={registration.qrCodeDataUrl}
                      alt="Unique entry pass QR code"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <QrCode className="h-24 w-24 text-navy-900" />
                  )}
                </div>

                <p className="mt-4 font-mono text-xs font-bold text-storm-yellow">
                  {registration.registrationId}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                  Contains only a signed, unique verification token — no personal data is stored
                  inside the QR code. Show this on your phone at college check-in.
                </p>
              </div>

              <div className="no-print mt-5 flex flex-wrap items-center justify-center gap-3">
                {activeToken && (
                  <button
                    type="button"
                    onClick={() => fetchLiveStatus({ silent: true })}
                    disabled={liveState.refreshing}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-navy-900 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:text-white"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${liveState.refreshing ? 'animate-spin' : ''}`}
                    />
                    Refresh Status
                  </button>
                )}
                {registration.verifyToken && (
                  <Link
                    to={`/verify/${registration.verifyToken}`}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-electric-300 hover:text-white"
                  >
                    Live Pass Link <ExternalLink className="h-3 w-3" />
                  </Link>
                )}
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="no-print relative flex flex-wrap items-center justify-center gap-3 border-t border-electric-500/20 bg-navy-950/90 p-5">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloadingPdf}
              className="btn-accent !text-xs"
            >
              {downloadingPdf ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileDown className="h-4 w-4" />
              )}
              Download Entry Pass
            </button>
            <button type="button" onClick={handleDownloadQr} className="btn-primary !text-xs">
              <Download className="h-4 w-4" /> Download QR Code
            </button>
            <button type="button" onClick={() => window.print()} className="btn-ghost !text-xs">
              <Printer className="h-4 w-4" /> Print
            </button>
            <Link to="/" className="btn-ghost !text-xs">
              <ArrowLeft className="h-4 w-4" /> Back to Homepage
            </Link>
          </div>
        </div>
      </main>

      <Footer eventInfo={eventInfo} />
    </div>
  );
}
