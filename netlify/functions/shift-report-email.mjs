// Sends the Rally and Henrietta's shift report emails to their stored
// distribution lists (netlify/lib/email-lists.mjs), everyone on To or Cc.
// Called by the Rally Do List and by the Henrietta's page (another site,
// hence CORS) right after a report is submitted.
//
// It only sends a report that is marked submitted in the database for a
// recent date, and only with that report's own subject line. If the list or
// template isn't set up it answers 503 and the page falls back to its old
// EmailJS send, so a report is never lost.
import { sendToList } from '../lib/email-lists.mjs';

const SUPABASE_URL = 'https://dndnkvxefjgcufllkkpj.supabase.co';
const MAX_HTML = 60000;
const ALLOWED_ORIGINS = ['https://rallydolist.netlify.app', 'https://rallyportal.netlify.app'];

const REPORTS = {
  rally: {
    listKey: 'rally_shift_report',
    subjectPrefix: 'Rally Shift Report - ',
    rowPath: date => `/rest/v1/rally_shift_reports?date=eq.${date}&select=data&order=id.desc&limit=1`,
    isSubmitted: data => !!data?.pm_submitted,
  },
  henriettas: {
    listKey: 'henriettas_shift_report',
    subjectPrefix: "Henrietta's Shift Report - ",
    rowPath: date => `/rest/v1/h_shift_reports?date=eq.${date}&venue=eq.henriettas&select=data&order=id.desc&limit=1`,
    isSubmitted: data => !!data?.submitted,
  },
};

async function supabaseGet(path, serviceKey) {
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Supabase request failed (${response.status}): ${text}`);
  return text ? JSON.parse(text) : null;
}

const daysAgoEastern = days => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(Date.now() - days * 86400000));

export default async function handler(request) {
  const origin = request.headers.get('origin') || '';
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
    Vary: 'Origin',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405, headers });
  const serviceKey = process.env.RALLY_SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return Response.json({ error: 'Not configured' }, { status: 503, headers });

  const body = await request.json().catch(() => ({}));
  const report = REPORTS[body?.report];
  const date = String(body?.date || '');
  const subject = String(body?.subject || '');
  const html = String(body?.html || '');
  if (!report) return Response.json({ error: 'Unknown report' }, { status: 400, headers });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > daysAgoEastern(-1) || date < daysAgoEastern(8)) {
    return Response.json({ error: 'Bad date' }, { status: 400, headers });
  }
  if (!subject.startsWith(report.subjectPrefix) || subject.length > 120) return Response.json({ error: 'Bad subject' }, { status: 400, headers });
  if (!html || html.length > MAX_HTML) return Response.json({ error: 'Bad report' }, { status: 400, headers });

  try {
    const rows = await supabaseGet(report.rowPath(date), serviceKey);
    if (!report.isSubmitted(rows?.[0]?.data)) return Response.json({ error: 'Report not submitted' }, { status: 409, headers });
    const sent = await sendToList(path => supabaseGet(path, serviceKey), report.listKey, subject, html);
    if (!sent) return Response.json({ error: 'List not set up' }, { status: 503, headers });
    return Response.json({ sent: true }, { status: 200, headers });
  } catch (error) {
    console.error('Shift report email failed', error);
    return Response.json({ error: error.message }, { status: 500, headers });
  }
}
