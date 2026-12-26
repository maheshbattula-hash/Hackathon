export function downloadDataUrl(dataUrl, filename) {
  if (!dataUrl) return;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function downloadEntryPassHtml(reg) {
  const esc = (v) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>MIC HACKSTORM 2027 Entry Pass - ${esc(reg.registrationId)}</title>
  <style>
    body { font-family: Inter, Arial, sans-serif; background: #03081a; color: #f8fafc; margin: 0; padding: 32px; }
    .card { max-width: 760px; margin: 0 auto; background: #07112d; border: 2px solid #29d8ff; border-radius: 16px; overflow: hidden; }
    .head { background: linear-gradient(120deg, #061333, #0b1f4d); padding: 24px 28px; display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #ff6a00; }
    .badge { background: rgba(52, 211, 153, 0.15); border: 1px solid #34d399; color: #34d399; font-weight: 700; font-size: 12px; padding: 6px 14px; border-radius: 999px; }
    .body { padding: 24px 28px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 14px; }
    td { padding: 10px 6px; border-bottom: 1px solid rgba(255,255,255,0.08); }
    td.k { color: #94a3b8; width: 40%; font-weight: 600; }
    .qr-wrap { text-align: center; margin-top: 22px; padding: 20px; background: #ffffff; border-radius: 12px; color: #040b1f; }
    .qr-wrap img { width: 190px; height: 190px; }
    .foot { background: #040a1e; padding: 14px 28px; font-size: 12px; color: #94a3b8; text-align: center; border-top: 1px solid rgba(41,216,255,0.2); }
  </style>
</head>
<body>
  <div class="card">
    <div class="head">
      <div>
        <div style="font-size:11px;letter-spacing:2px;color:#29d8ff;font-weight:700;">DVR &amp; DR. HS MIC COLLEGE OF TECHNOLOGY × DEVNOVATE</div>
        <h1 style="margin:6px 0 2px;font-size:24px;color:#fff;">MIC HACKSTORM 2027</h1>
        <div style="font-size:12px;color:#ffb81c;font-weight:600;">OFFICIAL DIGITAL ENTRY PASS • FREE ENTRY</div>
      </div>
      <div class="badge">${esc(reg.registrationStatus || 'Confirmed')}</div>
    </div>
    <div class="body">
      <table>
        <tr><td class="k">Registration ID</td><td style="font-family:monospace;font-weight:700;font-size:16px;color:#ffe01b;">${esc(reg.registrationId)}</td></tr>
        <tr><td class="k">Participant Name</td><td>${esc(reg.teamLeaderName || reg.teamLeader?.fullName)}</td></tr>
        ${reg.secondMemberName || reg.secondMember?.fullName ? `<tr><td class="k">Second Member</td><td>${esc(reg.secondMemberName || reg.secondMember?.fullName)}</td></tr>` : ''}
        <tr><td class="k">Team Name</td><td>${esc(reg.teamName)}</td></tr>
        <tr><td class="k">College</td><td>${esc(reg.collegeName)}</td></tr>
        <tr><td class="k">Selected Domain</td><td style="color:#29d8ff;"><strong>${esc(reg.domain)}</strong></td></tr>
        <tr><td class="k">Event Date</td><td>${esc(reg.eventDateLabel || 'Announcing Soon')}</td></tr>
        <tr><td class="k">Registration Fee</td><td style="color:#34d399;"><strong>FREE</strong></td></tr>
        <tr><td class="k">Registration Status</td><td>${esc(reg.registrationStatus || 'Confirmed')}</td></tr>
      </table>
      ${
        reg.qrCodeDataUrl
          ? `<div class="qr-wrap">
              <img src="${reg.qrCodeDataUrl}" alt="Verification QR" />
              <div style="margin-top:8px;font-size:12px;font-weight:600;">Present this QR pass at the entrance for check-in.</div>
            </div>`
          : ''
      }
    </div>
    <div class="foot">
      DVR &amp; Dr. HS MIC College of Technology, Kanchikacherla, NTR District, Andhra Pradesh – 521180<br/>
      Coordinators: B. Mahesh (8341457479) • B. Pavan (9347805071)
    </div>
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${reg.registrationId}-Entry-Pass.html`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
