import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileDown,
  Loader2,
  Lock,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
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

const POLL_INTERVAL_MS = 15000;

export default function VerifyPage({ eventInfo = DEFAULT_EVENT_INFO }) {
  const { token } = useParams();
  const [state, setState] = useState({
    loading: true,
    refreshing: false,
    data: null,
    error: '',
    refreshError: '',
    lastSyncedAt: null,
  });
  const [resendMsg, setResendMsg] = useState({ busy: false, ok: null, text: '' });

  const fetchVerification = useCallback(
    async ({ silent = false } = {}) => {
      if (!token) return;
      setState((prev) => ({
        ...prev,
        loading: silent ? prev.loading : !prev.data,
        refreshing: silent || Boolean(prev.data),
        refreshError: '',
      }));
      try {
        const res = await api.verifyByToken(token);
        setState({
          loading: false,
          refreshing: false,
          data: res.verification,
          error: '',
          refreshError: '',
          lastSyncedAt: new Date(),
        });
      } catch (err) {
        setState((prev) => ({
          ...prev,
          loading: false,
          refreshing: false,
          error: prev.data ? '' : err.message || 'INVALID QR CODE',
          refreshError: prev.data
            ? err.message || 'Could not refresh status. Showing last fetched values.'
            : '',
        }));
      }
    },
    [token]
  );

  useEffect(() => {
    fetchVerification();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchVerification({ silent: true });
      }
    }, POLL_INTERVAL_MS);

    const handleFocusOrVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchVerification({ silent: true });
      }
    };
    window.addEventListener('focus', handleFocusOrVisibility);
    document.addEventListener('visibilitychange', handleFocusOrVisibility);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocusOrVisibility);
      document.removeEventListener('visibilitychange', handleFocusOrVisibility);
    };
  }, [fetchVerification]);

  const handleResendEmail = async () => {
    if (!token) return;
    setResendMsg({ busy: true, ok: null, text: '' });
    try {
      const res = await api.resendParticipantPassEmail(token);
      setResendMsg({ busy: false, ok: true, text: res.message });
      fetchVerification({ silent: true });
    } catch (err) {
      setResendMsg({
        busy: false,
        ok: false,
        text: err.message || 'Unable to resend email right now.',
      });
    }
  };

  const v = state.data;

  const statusBadge = (status) => {
    if (status === 'Confirmed') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" /> {status}
        </span>
      );
    }
    if (status === 'Cancelled' || status === 'Rejected') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-red-400/40 bg-red-500/15 px-3 py-1 text-xs font-bold text-red-300">
          <XCircle className="h-3.5 w-3.5" /> {status}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-storm-yellow/40 bg-storm-orange/15 px-3 py-1 text-xs font-bold text-storm-yellow">
        <Clock className="h-3.5 w-3.5" /> {status}
      </span>
    );
  };

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-xl px-4 py-16 sm:px-6">
        <div className="cyber-card cyber-bracket p-7 sm:p-9">
          {state.loading ? (
            <div className="flex flex-col items-center py-12 text-electric-300">
              <Loader2 className="h-8 w-8 animate-spin" />
              <p className="mt-3 text-sm">Verifying digital entry pass…</p>
            </div>
          ) : state.error || !v ? (
            <div className="py-8 text-center">
              <AlertTriangle className="mx-auto h-12 w-12 text-red-400" />
              <h1 className="mt-4 font-display text-xl font-bold text-white">
                INVALID QR CODE
              </h1>
              <p className="mt-2 text-sm text-slate-400">{state.error}</p>
              <Link to="/" className="btn-ghost mt-6">
                Back to {eventInfo.name}
              </Link>
            </div>
          ) : (
            <div>
              <div className="text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-electric-400/40 bg-electric-500/15 shadow-neon-blue">
                  <ShieldCheck className="h-7 w-7 text-electric-300" />
                </div>
                <p className="mt-4 font-mono text-[11px] font-bold uppercase tracking-[0.25em] text-electric-300">
                  Official Digital Entry Pass
                </p>
                <h1 className="mt-1 font-display text-2xl font-extrabold text-white">
                  {v.eventName || eventInfo.name}
                </h1>
                <p className="mt-2 font-mono text-lg font-bold text-storm-yellow">
                  {v.registrationId}
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-[11px] text-slate-400">
                  {state.lastSyncedAt && (
                    <span>
                      Synced {state.lastSyncedAt.toLocaleTimeString('en-IN')}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => fetchVerification({ silent: true })}
                    disabled={state.refreshing}
                    className="inline-flex items-center gap-1 rounded-lg border border-electric-400/35 bg-electric-500/10 px-2.5 py-1 font-semibold text-electric-300 hover:bg-electric-500/20 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${state.refreshing ? 'animate-spin' : ''}`}
                    />
                    Refresh
                  </button>
                </div>
              </div>

              {state.refreshError && (
                <div className="mt-4 rounded-lg border border-storm-amber/40 bg-storm-orange/10 px-3 py-2 text-center text-[11px] text-storm-yellow">
                  {state.refreshError}
                </div>
              )}

              <div className="neon-divider my-6" />

              <div className="space-y-3 text-sm">
                {[
                  ['Team Name', v.teamName],
                  ['Team Leader', v.teamLeaderName],
                  v.secondMemberName ? ['Second Member', v.secondMemberName] : null,
                  v.collegeName ? ['College', v.collegeName] : null,
                  ['Selected Domain', v.domain],
                  ['Participants', `${v.participantCount}`],
                  ['Event Date', v.eventDateLabel || eventInfo.eventDateLabel],
                  ['Entry Fee', 'FREE'],
                ]
                  .filter(Boolean)
                  .map(([k, val]) => (
                    <div
                      key={k}
                      className="flex items-center justify-between gap-4 border-b border-white/5 pb-2.5"
                    >
                      <span className="text-slate-400">{k}</span>
                      <span className={`text-right font-semibold ${k === 'Entry Fee' ? 'text-emerald-400' : 'text-white'}`}>
                        {val}
                      </span>
                    </div>
                  ))}

                <div className="flex items-center justify-between gap-4 border-b border-white/5 pb-2.5">
                  <span className="text-slate-400">Registration Status</span>
                  {statusBadge(v.registrationStatus)}
                </div>

                <div className="flex items-center justify-between gap-4 pt-1">
                  <span className="text-slate-400">Check-In Status</span>
                  {v.checkedIn ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Checked In
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-slate-400">Not Checked In Yet</span>
                  )}
                </div>

                {v.checkedIn && v.checkedInAt && (
                  <div className="text-right text-[11px] text-emerald-300">
                    Checked in at: {new Date(v.checkedInAt).toLocaleString('en-IN')}
                  </div>
                )}
              </div>

              <div className="mt-6 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    downloadFileFromUrl(
                      getPassPdfUrl(token),
                      `${v.registrationId}-Entry-Pass.pdf`
                    )
                  }
                  className="btn-accent !px-4 !py-2 !text-xs"
                >
                  <FileDown className="h-3.5 w-3.5" /> Download Entry Pass
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadFileFromUrl(getQrPngUrl(token), `${v.registrationId}-QR.png`)
                  }
                  className="btn-primary !px-4 !py-2 !text-xs"
                >
                  <Download className="h-3.5 w-3.5" /> Download QR
                </button>
                <button
                  type="button"
                  onClick={handleResendEmail}
                  disabled={resendMsg.busy}
                  className="btn-ghost !px-4 !py-2 !text-xs"
                >
                  {resendMsg.busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Email Pass
                </button>
              </div>
              {resendMsg.text && (
                <p
                  className={`mt-2 text-center text-xs font-semibold ${
                    resendMsg.ok ? 'text-emerald-300' : 'text-storm-yellow'
                  }`}
                >
                  {resendMsg.text}
                </p>
              )}

              <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-electric-500/20 bg-navy-950/75 p-3.5 text-[11px] text-slate-400">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-electric-400" />
                <span>
                  Privacy protected: personal contact details are restricted to authorized
                  organizers only. Status refreshes automatically every 15 seconds.
                </span>
              </div>

              <div className="mt-6 text-center">
                <Link to="/admin/login" className="text-xs font-semibold text-electric-300 hover:underline">
                  Organizer? Sign in for full details &amp; check-in →
                </Link>
              </div>
            </div>
          )}
        </div>
      </main>
      <Footer eventInfo={eventInfo} />
    </div>
  );
}
