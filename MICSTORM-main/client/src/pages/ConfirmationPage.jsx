import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileDown,
  Loader2,
  Mail,
  Printer,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import Footer from '../components/Footer.jsx';
import Navbar from '../components/Navbar.jsx';
import { api } from '../lib/api.js';
import { DEFAULT_EVENT_INFO } from '../lib/config.js';
import { downloadDataUrl, downloadReceiptHtml } from '../lib/receipt.js';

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

  // Ensure token is present in URL so refreshing /confirmation re-fetches live MongoDB status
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

  // Always prefer live MongoDB values over the initial navigation snapshot
  const registration = useMemo(() => {
    const live = liveState.data;
    if (!initialRegistration && !live) return null;
    if (!initialRegistration && live) {
      return {
        ...live,
        verifyToken: activeToken,
        qrCodeDataUrl: `${(import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '')}/qr/${encodeURIComponent(activeToken)}.png`,
      };
    }
    if (!live) return initialRegistration;
    return {
      ...initialRegistration,
      registrationId: live.registrationId || initialRegistration.registrationId,
      teamName: live.teamName || initialRegistration.teamName,
      teamLeaderName: live.teamLeaderName || initialRegistration.teamLeaderName,
      secondMemberName:
        live.secondMemberName !== undefined
          ? live.secondMemberName
          : initialRegistration.secondMemberName,
      domain: live.domain || initialRegistration.domain,
      participantCount: live.participantCount || initialRegistration.participantCount,
      paymentStatus: live.paymentStatus || initialRegistration.paymentStatus,
      registrationStatus: live.registrationStatus || initialRegistration.registrationStatus,
      checkedIn: live.checkedIn,
      checkedInAt: live.checkedInAt,
      updatedAt: live.updatedAt,
    };
  }, [initialRegistration, liveState.data, activeToken]);

  if (liveState.loading) {
    return (
      <div className="min-h-screen">
        <Navbar />
        <main className="mx-auto max-w-2xl px-4 py-24 text-center">
          <div className="cyber-card flex flex-col items-center p-10 text-electric-300">
            <Loader2 className="h-8 w-8 animate-spin" />
            <p className="mt-3 text-sm">Loading latest registration status…</p>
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
            <h1 className="font-display text-2xl font-bold text-white">No Active Confirmation</h1>
            <p className="mt-3 text-sm text-slate-400">
              {liveState.error ||
                'Complete the registration form to generate your unique Registration ID, QR pass, and receipt.'}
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

  const isVerified = registration.paymentStatus === 'Verified';
  const isRejected =
    registration.paymentStatus === 'Rejected' || registration.registrationStatus === 'Rejected';
  const isConfirmed = registration.registrationStatus === 'Confirmed';

  const statusColor = (val) => {
    if (val === 'Verified' || val === 'Confirmed') return 'text-emerald-400';
    if (val === 'Rejected') return 'text-red-400';
    return 'text-storm-yellow';
  };

  return (
    <div className="min-h-screen">
      <Navbar />

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="print-surface cyber-card cyber-bracket overflow-hidden">
          {/* Top banner */}
          <div className="border-b border-electric-500/25 bg-gradient-to-r from-navy-900 via-navy-850 to-navy-900 p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wider ${
                    isRejected
                      ? 'border-red-400/40 bg-red-500/15 text-red-300'
                      : isVerified && isConfirmed
                        ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-storm-yellow/40 bg-storm-orange/15 text-storm-yellow'
                  }`}
                >
                  {isRejected ? (
                    <>
                      <XCircle className="h-3.5 w-3.5" /> Registration Rejected
                    </>
                  ) : isVerified && isConfirmed ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Verified &amp; Confirmed
                    </>
                  ) : (
                    <>
                      <Clock className="h-3.5 w-3.5" /> Application Saved
                    </>
                  )}
                </div>
                <h1 className="mt-3 font-display text-2xl font-extrabold text-white sm:text-3xl">
                  {eventInfo.name} Confirmation
                </h1>
                <p className="mt-1 text-sm text-slate-300">
                  {serverMessage || 'Live registration status synced directly from the database.'}
                </p>
                {activeToken && (
                  <div className="no-print mt-3 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                    {liveState.lastSyncedAt && (
                      <span>
                        Last synced {liveState.lastSyncedAt.toLocaleTimeString('en-IN')}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => fetchLiveStatus({ silent: true })}
                      disabled={liveState.refreshing}
                      className="inline-flex items-center gap-1 rounded-lg border border-electric-400/35 bg-electric-500/10 px-2.5 py-1 font-semibold text-electric-300 hover:bg-electric-500/20 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${liveState.refreshing ? 'animate-spin' : ''}`}
                      />
                      Refresh Status
                    </button>
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-storm-yellow/40 bg-navy-950/90 px-4 py-3 text-center">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                  Registration ID
                </div>
                <div className="mt-0.5 font-mono text-lg font-extrabold text-storm-yellow">
                  {registration.registrationId}
                </div>
              </div>
            </div>
          </div>

          {liveState.error && (
            <div className="no-print mx-6 mt-4 rounded-xl border border-storm-amber/35 bg-storm-orange/10 px-4 py-2 text-xs text-storm-yellow sm:mx-8">
              {liveState.error}
            </div>
          )}

          {/* Body */}
          <div className="grid gap-8 p-6 sm:p-8 md:grid-cols-12">
            <div className="space-y-3 text-sm md:col-span-7">
              {[
                ['Team Name', registration.teamName],
                registration.collegeName
                  ? [
                      'College',
                      registration.collegeCategory
                        ? `${registration.collegeName} (${registration.collegeCategory})`
                        : registration.collegeName,
                    ]
                  : null,
                registration.department
                  ? ['Department / Year', `${registration.department} • ${registration.yearOfStudy}`]
                  : null,
                ['Selected Domain', registration.domain],
                ['Team Leader', registration.teamLeaderName],
                registration.secondMemberName ? ['Second Member', registration.secondMemberName] : null,
                ['Participants', `${registration.participantCount}`],
                registration.registrationFee !== undefined
                  ? ['Registration Fee', `₹${registration.registrationFee}`]
                  : null,
                registration.transactionIdMasked
                  ? ['Transaction Ref (Masked)', registration.transactionIdMasked]
                  : null,
                ['Registration Status', registration.registrationStatus],
                ['Payment Status', registration.paymentStatus],
                registration.checkedIn !== undefined
                  ? ['Event Check-In', registration.checkedIn ? 'Checked In' : 'Not Checked In Yet']
                  : null,
              ]
                .filter(Boolean)
                .map(([label, value]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between gap-4 border-b border-white/5 pb-2.5"
                  >
                    <span className="text-slate-400">{label}</span>
                    <span
                      className={`text-right font-semibold ${
                        label === 'Payment Status' || label === 'Registration Status'
                          ? statusColor(value)
                          : label === 'Event Check-In' && value === 'Checked In'
                            ? 'text-emerald-400'
                            : 'text-white'
                      }`}
                    >
                      {value}
                    </span>
                  </div>
                ))}

              {registration.emailNotifications && (
                <div className="mt-4 rounded-xl border border-electric-500/20 bg-navy-950/75 p-4 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-electric-300">
                    <Mail className="h-3.5 w-3.5" /> Email Notification Status
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-slate-300">
                    <div>
                      Organizer:{' '}
                      <strong className="text-white">
                        {registration.emailNotifications?.organizer || 'Logged'}
                      </strong>
                    </div>
                    <div>
                      Team Leader:{' '}
                      <strong className="text-white">
                        {registration.emailNotifications?.leader || 'Logged'}
                      </strong>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Unique QR Pass */}
            <div className="flex flex-col items-center justify-between rounded-2xl border border-electric-400/30 bg-navy-950/90 p-5 text-center md:col-span-5">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-electric-300">
                  <ShieldCheck className="h-4 w-4" /> Unique Check-In Pass
                </div>
                {registration.qrCodeDataUrl && (
                  <img
                    src={registration.qrCodeDataUrl}
                    alt="Unique registration verification QR code"
                    className="mx-auto mt-4 h-48 w-48 rounded-xl bg-white p-2.5 shadow-neon-blue"
                  />
                )}
                <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
                  Contains only your Registration ID and secure verification token — zero personal
                  data stored inside the QR code. Status refreshes automatically every 15 seconds.
                </p>
              </div>

              {registration.verifyToken && (
                <Link
                  to={`/verify/${registration.verifyToken}`}
                  className="no-print mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-storm-yellow hover:text-white"
                >
                  Open Live Verification Page <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          </div>

          {isRejected ? (
            <div className="mx-6 mb-6 flex items-start gap-2.5 rounded-xl border border-red-400/35 bg-red-950/35 p-4 text-xs text-red-200 sm:mx-8">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>
                Your registration or payment was marked as <strong>Rejected</strong>. Please contact
                the event coordinators with your Registration ID{' '}
                <strong className="font-mono">{registration.registrationId}</strong> if you believe
                this is an error.
              </span>
            </div>
          ) : !isVerified ? (
            <div className="mx-6 mb-6 flex items-start gap-2.5 rounded-xl border border-storm-amber/35 bg-storm-orange/10 p-4 text-xs text-slate-200 sm:mx-8">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-storm-yellow" />
              <span>
                Your payment status is currently <strong>{registration.paymentStatus}</strong>. Once
                the organizing team verifies your transaction ID and screenshot, your pass status
                will update automatically here.
              </span>
            </div>
          ) : (
            <div className="mx-6 mb-6 flex items-start gap-2.5 rounded-xl border border-emerald-400/35 bg-emerald-950/30 p-4 text-xs text-emerald-200 sm:mx-8">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                Your payment is <strong>Verified</strong> and registration status is{' '}
                <strong>{registration.registrationStatus}</strong>. Present this QR pass at check-in.
              </span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="no-print flex flex-wrap items-center justify-center gap-3 border-t border-white/10 bg-navy-950/60 p-5">
            {registration.qrCodeDataUrl && (
              <button
                type="button"
                onClick={() =>
                  downloadDataUrl(
                    registration.qrCodeDataUrl,
                    `${registration.registrationId}-QR.png`
                  )
                }
                className="btn-primary !text-xs"
              >
                <Download className="h-4 w-4" /> Download QR
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadReceiptHtml(registration)}
              className="btn-accent !text-xs"
            >
              <FileDown className="h-4 w-4" /> Download Receipt
            </button>
            <button type="button" onClick={() => window.print()} className="btn-ghost !text-xs">
              <Printer className="h-4 w-4" /> Print Receipt
            </button>
          </div>
        </div>

        <div className="no-print mt-6 text-center">
          <Link to="/" className="text-xs font-semibold uppercase tracking-widest text-slate-400 hover:text-electric-300">
            ← Return to {eventInfo.name} Home
          </Link>
        </div>
      </main>

      <Footer eventInfo={eventInfo} />
    </div>
  );
}
