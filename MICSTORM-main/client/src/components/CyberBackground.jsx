import React from 'react';

export default function CyberBackground() {
  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
      {/* Subtle luminous grid & cyber starfield */}
      <div className="circuit-overlay absolute inset-0" />
      <div className="starfield-overlay absolute inset-0 opacity-75" />

      {/* Soft radial energy glows (avoids heavy GPU blur filters that can hide cards on some browsers) */}
      <div
        className="absolute -left-48 -top-48 h-[760px] w-[760px] rounded-full animate-aurora-drift"
        style={{
          background:
            'radial-gradient(circle at center, rgba(0, 170, 255, 0.2), rgba(99, 102, 241, 0.11) 38%, transparent 70%)',
        }}
      />
      <div
        className="absolute -right-44 top-[2%] h-[720px] w-[720px] rounded-full animate-pulse-glow"
        style={{
          background:
            'radial-gradient(circle at center, rgba(255, 94, 0, 0.2), rgba(255, 153, 0, 0.1) 38%, transparent 70%)',
        }}
      />
      <div
        className="absolute left-[8%] top-[44%] h-[640px] w-[640px] rounded-full animate-pulse-glow"
        style={{
          background:
            'radial-gradient(circle at center, rgba(99, 102, 241, 0.16), transparent 68%)',
        }}
      />
      <div
        className="absolute -bottom-48 right-[5%] h-[700px] w-[700px] rounded-full animate-aurora-drift"
        style={{
          background:
            'radial-gradient(circle at center, rgba(41, 216, 255, 0.18), rgba(0, 119, 230, 0.08) 42%, transparent 70%)',
        }}
      />

      {/* Subtle horizon accent line */}
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-electric-400/60 to-transparent" />
    </div>
  );
}
