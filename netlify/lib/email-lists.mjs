// Email distribution lists kept in Supabase instead of in EmailJS templates
// (2026-12-30). The EmailJS dashboard's To/Cc fields ran out of room, and
// this repo is public, so addresses (some personal) can't live in the code.
//
// Table rally_email_recipients (RLS on, no policies: service key only):
//   list_key  'rally_shift_report' | 'henriettas_shift_report' | ...
//   email     address
//   field     'to' | 'cc'   (never bcc)
//   active    boolean
//
// Emails go through one EmailJS template whose To is {{to_email}} and whose
// Cc is {{cc_email}}. Until that template id is set, every helper here
// reports "not configured" so callers keep using their old send path.

// "Rally Shift Report" template, changed 2026-12-30 to To = {{to_email}},
// Cc = {{cc_email}} (no fixed names), so it can serve every list.
export const LIST_TEMPLATE_ID = process.env.EMAILJS_LIST_TEMPLATE_ID || 'template_0nxwpkt';
const EMAILJS_SERVICE_ID = process.env.EMAILJS_SERVICE_ID || 'service_yuz9zab';
const EMAILJS_PUBLIC_KEY = process.env.EMAILJS_PUBLIC_KEY || 'Xv8PW_nj-tZKsC279';

const uniq = list => [...new Map(list.map(email => [email.toLowerCase(), email])).values()];

export async function loadRecipients(fetchRows, listKey) {
  try {
    const rows = await fetchRows(`/rest/v1/rally_email_recipients?list_key=eq.${encodeURIComponent(listKey)}&active=eq.true&select=email,field&order=id.asc`);
    if (!Array.isArray(rows) || !rows.length) return null;
    const clean = field => uniq(rows.filter(r => r.field === field).map(r => String(r.email || '').trim()).filter(Boolean));
    const to = clean('to');
    const toSet = new Set(to.map(e => e.toLowerCase()));
    const cc = clean('cc').filter(e => !toSet.has(e.toLowerCase())); // nobody twice
    return to.length ? { to, cc } : null;
  } catch (error) {
    console.warn(`Email list ${listKey} unavailable`, error.message);
    return null;
  }
}

export async function sendTemplateEmail({ to, cc = [], subject, html }) {
  const response = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      service_id: EMAILJS_SERVICE_ID,
      template_id: LIST_TEMPLATE_ID,
      user_id: EMAILJS_PUBLIC_KEY,
      template_params: { subject, message: html, to_email: to.join(','), cc_email: cc.join(',') },
    }),
  });
  if (!response.ok) throw new Error(`Email failed (${response.status}): ${await response.text().catch(() => '')}`);
}

// Sends to a stored list. Returns false (without sending) when the list or
// template isn't set up, so the caller can fall back to its old path.
export async function sendToList(fetchRows, listKey, subject, html) {
  if (!LIST_TEMPLATE_ID) return false;
  const recipients = await loadRecipients(fetchRows, listKey);
  if (!recipients) return false;
  await sendTemplateEmail({ ...recipients, subject, html });
  return true;
}
