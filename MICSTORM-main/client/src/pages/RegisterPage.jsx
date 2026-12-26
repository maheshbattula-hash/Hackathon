import React, { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Loader2,
  QrCode,
  ShieldAlert,
  Ticket,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import Footer from '../components/Footer.jsx';
import Navbar from '../components/Navbar.jsx';
import { api } from '../lib/api.js';
import { DEFAULT_EVENT_INFO } from '../lib/config.js';

const STEPS = [
  { id: 1, title: 'Team Info', icon: Users },
  { id: 2, title: 'Team Leader', icon: User },
  { id: 3, title: '2nd Member & Submit', icon: UserPlus },
];

const YEARS = ['1st Year', '2nd Year', '3rd Year', '4th Year', 'PG / Other'];
const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_RX = /^(?:\+?91[\s-]?)?[6-9]\d{9}$/;

export default function RegisterPage({ eventInfo = DEFAULT_EVENT_INFO }) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const submittingRef = useRef(false);

  const initialDomain = eventInfo.domains.includes(searchParams.get('domain'))
    ? searchParams.get('domain')
    : '';

  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const [form, setForm] = useState({
    teamName: '',
    collegeName: '',
    collegeCategory: 'MIC College',
    department: '',
    yearOfStudy: '3rd Year',
    domain: initialDomain,
    teamLeader: { fullName: '', email: '', mobile: '', collegeId: '' },
    hasSecondMember: false,
    secondMember: { fullName: '', email: '', mobile: '', collegeId: '' },
  });

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => ({ ...prev, [key]: '' }));
    setErrorBanner('');
  };

  const updateMember = (role, key, value) => {
    setForm((prev) => ({ ...prev, [role]: { ...prev[role], [key]: value } }));
    setFieldErrors((prev) => ({ ...prev, [`${role}.${key}`]: '' }));
    setErrorBanner('');
  };

  const validateStep = (targetStep) => {
    const errs = {};
    if (targetStep === 1) {
      if (form.teamName.trim().length < 2) errs.teamName = 'Enter a valid team name (min 2 chars).';
      if (form.collegeName.trim().length < 2) errs.collegeName = 'Enter your college / institution name.';
      if (form.department.trim().length < 2) errs.department = 'Enter your department / branch.';
      if (!form.yearOfStudy) errs.yearOfStudy = 'Select your year of study.';
      if (!eventInfo.domains.includes(form.domain)) errs.domain = 'Please select one hackathon domain.';
    }

    if (targetStep === 2) {
      if (form.teamLeader.fullName.trim().length < 2)
        errs['teamLeader.fullName'] = 'Team leader full name is required.';
      if (!EMAIL_RX.test(form.teamLeader.email.trim()))
        errs['teamLeader.email'] = 'Enter a valid email address.';
      if (!MOBILE_RX.test(form.teamLeader.mobile.trim()))
        errs['teamLeader.mobile'] = 'Enter a valid 10-digit Indian mobile number.';
    }

    if (targetStep === 3 && form.hasSecondMember) {
      if (form.secondMember.fullName.trim().length < 2)
        errs['secondMember.fullName'] = 'Second member full name is required.';
      if (!EMAIL_RX.test(form.secondMember.email.trim()))
        errs['secondMember.email'] = 'Enter a valid email address.';
      else if (
        form.secondMember.email.trim().toLowerCase() ===
        form.teamLeader.email.trim().toLowerCase()
      ) {
        errs['secondMember.email'] = 'Second member email must differ from team leader email.';
      }
      if (!MOBILE_RX.test(form.secondMember.mobile.trim()))
        errs['secondMember.mobile'] = 'Enter a valid 10-digit Indian mobile number.';
    }

    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleNext = () => {
    if (validateStep(step)) {
      setStep((s) => Math.min(3, s + 1));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleBack = () => {
    setStep((s) => Math.max(1, s - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setErrorBanner('');

    for (const s of [1, 2, 3]) {
      if (!validateStep(s)) {
        setStep(s);
        return;
      }
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        teamName: form.teamName.trim(),
        collegeName: form.collegeName.trim(),
        collegeCategory: form.collegeCategory,
        department: form.department.trim(),
        yearOfStudy: form.yearOfStudy,
        domain: form.domain,
        teamLeader: {
          fullName: form.teamLeader.fullName.trim(),
          email: form.teamLeader.email.trim().toLowerCase(),
          mobile: form.teamLeader.mobile.trim(),
          collegeId: form.teamLeader.collegeId.trim(),
        },
        hasSecondMember: form.hasSecondMember,
        secondMember: form.hasSecondMember
          ? {
              fullName: form.secondMember.fullName.trim(),
              email: form.secondMember.email.trim().toLowerCase(),
              mobile: form.secondMember.mobile.trim(),
              collegeId: form.secondMember.collegeId.trim(),
            }
          : null,
      };

      const result = await api.submitRegistration(payload);
      const confirmUrl = result.registration?.verifyToken
        ? `/confirmation?token=${encodeURIComponent(result.registration.verifyToken)}`
        : '/confirmation';

      navigate(confirmUrl, {
        replace: true,
        state: { registration: result.registration, message: result.message },
      });
    } catch (err) {
      setErrorBanner(
        err.message || 'Unable to submit registration. Please verify your details and try again.'
      );
      if (Array.isArray(err.errors)) {
        const mapped = {};
        err.errors.forEach((item) => {
          if (item.field) mapped[item.field] = item.message;
        });
        setFieldErrors((prev) => ({ ...prev, ...mapped }));
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (eventInfo.registrationsOpen === false) {
    return (
      <div className="min-h-screen">
        <Navbar />
        <main className="mx-auto max-w-2xl px-4 py-24 text-center">
          <div className="cyber-card p-10">
            <ShieldAlert className="mx-auto h-12 w-12 text-storm-orange" />
            <h1 className="mt-4 font-display text-2xl font-bold text-white">
              Registrations Closed
            </h1>
            <p className="mt-2 text-sm text-slate-300">
              Registrations for {eventInfo.name} are currently closed. Please contact the student
              coordinators if you need assistance.
            </p>
            <Link to="/" className="btn-primary mt-6">
              Back to Home
            </Link>
          </div>
        </main>
        <Footer eventInfo={eventInfo} />
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <Navbar />

      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="mb-8 text-center">
          <p className="font-mono text-xs font-semibold uppercase tracking-[0.25em] text-electric-400">
            // Official Free Registration Portal
          </p>
          <h1 className="mt-2 font-display text-3xl font-extrabold text-white sm:text-4xl">
            Register for <span className="text-gradient-storm">{eventInfo.name}</span>
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            {eventInfo.college} × {eventInfo.partner} • Deadline: {eventInfo.registrationDeadlineLabel}
          </p>
        </div>

        {/* Free Entry Banner */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-400/35 bg-gradient-to-r from-navy-900/95 via-navy-850/90 to-navy-900/95 px-5 py-4 shadow-neon-card">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Ticket className="h-5 w-5" />
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Active Registration Type
              </div>
              <div className="font-heading text-sm font-bold text-white">
                {form.hasSecondMember ? 'Duo Team (2 Participants)' : 'Individual (1 Participant)'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-950/40 px-4 py-2">
            <QrCode className="h-4 w-4 text-emerald-300" />
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Entry Fee:
            </span>
            <span className="font-display text-lg font-extrabold text-emerald-400">
              FREE
            </span>
          </div>
        </div>

        {/* Multi-Step Progress Indicator */}
        <div className="mb-8 grid grid-cols-3 gap-2 sm:gap-3">
          {STEPS.map((s) => {
            const Icon = s.icon;
            const active = step === s.id;
            const done = step > s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (s.id < step) setStep(s.id);
                }}
                className={`flex flex-col items-center rounded-xl border px-2 py-3 text-center transition-all sm:flex-row sm:justify-center sm:gap-2.5 ${
                  active
                    ? 'border-electric-400 bg-electric-500/15 text-white shadow-neon-blue'
                    : done
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 cursor-pointer'
                      : 'border-white/10 bg-navy-900/50 text-slate-500 cursor-default'
                }`}
              >
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold ${
                    done
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : active
                        ? 'bg-electric-400 text-navy-950'
                        : 'bg-navy-800 text-slate-400'
                  }`}
                >
                  {done ? <Check className="h-4 w-4" /> : <Icon className="h-3.5 w-3.5" />}
                </span>
                <span className="mt-1 text-[10px] font-bold uppercase tracking-wider sm:mt-0 sm:text-xs">
                  {s.title}
                </span>
              </button>
            );
          })}
        </div>

        {errorBanner && (
          <div className="mb-6 flex items-start gap-3 rounded-xl border border-red-500/50 bg-red-950/50 p-4 text-sm text-red-200">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
            <div>{errorBanner}</div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="cyber-card cyber-bracket p-6 sm:p-8">
          {/* STEP 1 — TEAM INFORMATION */}
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  Step 1 — Team Information
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Provide your team name, institution details, and choose one preferred domain.
                </p>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="cyber-label">Team Name *</label>
                  <input
                    className="cyber-input"
                    placeholder="e.g., Cyber Stormers"
                    value={form.teamName}
                    onChange={(e) => updateField('teamName', e.target.value)}
                    maxLength={80}
                  />
                  {fieldErrors.teamName && (
                    <p className="mt-1 text-xs text-red-400">{fieldErrors.teamName}</p>
                  )}
                </div>

                <div>
                  <label className="cyber-label">College Category *</label>
                  <div className="grid grid-cols-2 gap-2.5">
                    {['MIC College', 'Other College'].map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          updateField('collegeCategory', cat);
                          if (cat === 'MIC College' && !form.collegeName) {
                            updateField('collegeName', eventInfo.college);
                          }
                        }}
                        className={`rounded-xl border px-3 py-3 text-xs font-bold uppercase tracking-wider transition-all ${
                          form.collegeCategory === cat
                            ? 'border-electric-400 bg-electric-500/20 text-white'
                            : 'border-white/10 bg-navy-950/70 text-slate-400 hover:border-electric-500/40'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="cyber-label">Year of Study *</label>
                  <select
                    className="cyber-input"
                    value={form.yearOfStudy}
                    onChange={(e) => updateField('yearOfStudy', e.target.value)}
                  >
                    {YEARS.map((y) => (
                      <option key={y} value={y} className="bg-navy-950">
                        {y}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="cyber-label">College / Institution Name *</label>
                  <input
                    className="cyber-input"
                    placeholder="Enter full college or university name"
                    value={form.collegeName}
                    onChange={(e) => updateField('collegeName', e.target.value)}
                    maxLength={150}
                  />
                  {fieldErrors.collegeName && (
                    <p className="mt-1 text-xs text-red-400">{fieldErrors.collegeName}</p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="cyber-label">Department / Branch *</label>
                  <input
                    className="cyber-input"
                    placeholder="e.g., CSE, AI & DS, IT, ECE, Cybersecurity"
                    value={form.department}
                    onChange={(e) => updateField('department', e.target.value)}
                    maxLength={100}
                  />
                  {fieldErrors.department && (
                    <p className="mt-1 text-xs text-red-400">{fieldErrors.department}</p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="cyber-label">Selected Domain *</label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {eventInfo.domains.map((dom) => {
                      const active = form.domain === dom;
                      return (
                        <button
                          key={dom}
                          type="button"
                          onClick={() => updateField('domain', dom)}
                          className={`flex items-center justify-between rounded-xl border px-4 py-3.5 text-left text-sm font-semibold transition-all ${
                            active
                              ? 'border-storm-yellow bg-storm-orange/15 text-white shadow-neon-orange'
                              : 'border-electric-500/20 bg-navy-950/75 text-slate-300 hover:border-electric-400/50'
                          }`}
                        >
                          <span>{dom}</span>
                          {active && <CheckCircle2 className="h-4 w-4 text-storm-yellow" />}
                        </button>
                      );
                    })}
                  </div>
                  {fieldErrors.domain && (
                    <p className="mt-1 text-xs text-red-400">{fieldErrors.domain}</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* STEP 2 — TEAM LEADER */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  Step 2 — Team Leader Details
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Your unique QR Digital Entry Pass (PDF &amp; PNG) will be sent automatically to this email address.
                </p>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="cyber-label">Full Name *</label>
                  <input
                    className="cyber-input"
                    placeholder="Enter team leader full name"
                    value={form.teamLeader.fullName}
                    onChange={(e) => updateMember('teamLeader', 'fullName', e.target.value)}
                  />
                  {fieldErrors['teamLeader.fullName'] && (
                    <p className="mt-1 text-xs text-red-400">
                      {fieldErrors['teamLeader.fullName']}
                    </p>
                  )}
                </div>

                <div>
                  <label className="cyber-label">Email Address *</label>
                  <input
                    type="email"
                    className="cyber-input"
                    placeholder="leader@college.edu"
                    value={form.teamLeader.email}
                    onChange={(e) => updateMember('teamLeader', 'email', e.target.value)}
                  />
                  {fieldErrors['teamLeader.email'] && (
                    <p className="mt-1 text-xs text-red-400">{fieldErrors['teamLeader.email']}</p>
                  )}
                </div>

                <div>
                  <label className="cyber-label">Mobile Number *</label>
                  <input
                    type="tel"
                    className="cyber-input"
                    placeholder="10-digit mobile number"
                    value={form.teamLeader.mobile}
                    onChange={(e) => updateMember('teamLeader', 'mobile', e.target.value)}
                  />
                  {fieldErrors['teamLeader.mobile'] && (
                    <p className="mt-1 text-xs text-red-400">{fieldErrors['teamLeader.mobile']}</p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="cyber-label">College ID / Roll Number (Optional)</label>
                  <input
                    className="cyber-input"
                    placeholder="Optional student ID or roll number"
                    value={form.teamLeader.collegeId}
                    onChange={(e) => updateMember('teamLeader', 'collegeId', e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          {/* STEP 3 — SECOND MEMBER (OPTIONAL) & CONFIRM */}
          {step === 3 && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  Step 3 — Second Member (Optional) &amp; Confirm
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Maximum team size is 2. Registration is completely FREE — your unique QR Digital Entry Pass will be generated immediately upon submission.
                </p>
              </div>

              <div className="rounded-2xl border border-electric-500/25 bg-navy-950/75 p-5">
                <p className="font-heading text-base font-bold text-white">
                  Are you registering with another participant?
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => updateField('hasSecondMember', false)}
                    className={`rounded-xl border p-4 text-left transition-all ${
                      !form.hasSecondMember
                        ? 'border-electric-400 bg-electric-500/20 shadow-neon-blue'
                        : 'border-white/10 bg-navy-900/70 hover:border-electric-500/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-heading text-sm font-bold text-white">
                        No, register individually.
                      </span>
                      <span className="font-mono text-sm font-bold text-emerald-400">FREE</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      1 participant only. Instant QR pass generated right away.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => updateField('hasSecondMember', true)}
                    className={`rounded-xl border p-4 text-left transition-all ${
                      form.hasSecondMember
                        ? 'border-storm-yellow bg-storm-orange/15 shadow-neon-orange'
                        : 'border-white/10 bg-navy-900/70 hover:border-storm-amber/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-heading text-sm font-bold text-white">
                        Yes, add a second member.
                      </span>
                      <span className="font-mono text-sm font-bold text-emerald-400">FREE</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      2 participants total. Fill teammate details below.
                    </p>
                  </button>
                </div>
              </div>

              {form.hasSecondMember && (
                <div className="grid gap-5 rounded-2xl border border-electric-500/20 bg-navy-900/50 p-5 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="cyber-label">Second Member Full Name *</label>
                    <input
                      className="cyber-input"
                      placeholder="Enter teammate full name"
                      value={form.secondMember.fullName}
                      onChange={(e) => updateMember('secondMember', 'fullName', e.target.value)}
                    />
                    {fieldErrors['secondMember.fullName'] && (
                      <p className="mt-1 text-xs text-red-400">
                        {fieldErrors['secondMember.fullName']}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="cyber-label">Second Member Email *</label>
                    <input
                      type="email"
                      className="cyber-input"
                      placeholder="member2@college.edu"
                      value={form.secondMember.email}
                      onChange={(e) => updateMember('secondMember', 'email', e.target.value)}
                    />
                    {fieldErrors['secondMember.email'] && (
                      <p className="mt-1 text-xs text-red-400">
                        {fieldErrors['secondMember.email']}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="cyber-label">Second Member Mobile Number *</label>
                    <input
                      type="tel"
                      className="cyber-input"
                      placeholder="10-digit mobile number"
                      value={form.secondMember.mobile}
                      onChange={(e) => updateMember('secondMember', 'mobile', e.target.value)}
                    />
                    {fieldErrors['secondMember.mobile'] && (
                      <p className="mt-1 text-xs text-red-400">
                        {fieldErrors['secondMember.mobile']}
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <label className="cyber-label">Second Member College ID (Optional)</label>
                    <input
                      className="cyber-input"
                      placeholder="Optional student ID or roll number"
                      value={form.secondMember.collegeId}
                      onChange={(e) => updateMember('secondMember', 'collegeId', e.target.value)}
                    />
                  </div>
                </div>
              )}

              {/* Ready Summary */}
              <div className="rounded-2xl border border-emerald-400/30 bg-emerald-950/20 p-4 text-xs text-slate-200">
                <div className="flex items-center gap-2 font-bold uppercase tracking-wider text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" /> Ready to Generate Your Digital Entry Pass
                </div>
                <p className="mt-1.5 leading-relaxed text-slate-300">
                  Team <strong className="text-white">{form.teamName || '—'}</strong> • Domain:{' '}
                  <strong className="text-electric-300">{form.domain || '—'}</strong> • Leader:{' '}
                  <strong className="text-white">{form.teamLeader.fullName || '—'}</strong> (
                  {form.teamLeader.email || '—'}) • Fee:{' '}
                  <strong className="text-emerald-400">FREE</strong>
                </p>
              </div>
            </div>
          )}

          {/* NAVIGATION BUTTONS */}
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-6">
            {step > 1 ? (
              <button type="button" onClick={handleBack} className="btn-ghost" disabled={submitting}>
                <ArrowLeft className="h-4 w-4" /> Previous
              </button>
            ) : (
              <Link to="/" className="btn-ghost">
                <ArrowLeft className="h-4 w-4" /> Home
              </Link>
            )}

            {step < 3 ? (
              <button type="button" onClick={handleNext} className="btn-primary">
                Continue <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button type="submit" disabled={submitting} className="btn-accent !px-8">
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Generating Entry Pass…
                  </>
                ) : (
                  <>
                    Complete Free Registration <CheckCircle2 className="h-4 w-4" />
                  </>
                )}
              </button>
            )}
          </div>
        </form>
      </main>

      <Footer eventInfo={eventInfo} />
    </div>
  );
}
