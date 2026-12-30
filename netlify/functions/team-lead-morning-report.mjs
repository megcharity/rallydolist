// Sends the morning Daily Checklist Report to the Team Lead who closed the
// night before, so they can see their close results and walkthrough grade.
// Called by the manager app right after Manager Opening is signed off.
//
// The manager app has no server login, so this only sends when the facts
// check out in the database: this morning's Manager Opening is signed off,
// last night's close was a Team Lead close, that Team Lead has an email on
// file (rally_team_lead_contacts), and nothing was sent for that close yet.
// It never sends anywhere else, and at most once per close.
import { loadTeamLeads, teamLeadEmail } from '../lib/team-lead-roster.mjs';
import { previousDate } from '../lib/team-lead-dates.mjs';
import { LIST_TEMPLATE_ID } from '../lib/email-lists.mjs';

const SUPABASE_URL = 'https://dndnkvxefjgcufllkkpj.supabase.co';
const EMAILJS_SERVICE_ID = process.env.EMAILJS_SERVICE_ID || 'service_yuz9zab';
const EMAILJS_PUBLIC_KEY = process.env.EMAILJS_PUBLIC_KEY || 'Xv8PW_nj-tZKsC279';
// The To/Cc list template (To = {{to_email}}, Cc = {{cc_email}}, left
// empty here) so this goes to the Team Lead only. Until that exists,
// "Rally Inventory", which honors {{to_email}} but always Ccs Ally.
const EMAILJS_TEMPLATE_ID = LIST_TEMPLATE_ID || 'template_mau6cu9';
const MAX_HTML = 60000;
const SENT_KEY = '_morning_report_sent_at';

async function supabaseFetch(path, { method = 'GET', body, serviceKey } = {}) {
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      ...(method === 'PATCH' ? { Prefer: 'return=representation' } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Supabase request failed (${response.status}): ${text}`);
  return text ? JSON.parse(text) : null;
}

const todayEastern = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

export default async function handler(request) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405, headers });
  const serviceKey = process.env.RALLY_SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return Response.json({ error: 'Not configured' }, { status: 503, headers });

  const body = await request.json().catch(() => ({}));
  const date = String(body?.date || '');
  const html = String(body?.html || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: 'Bad date' }, { status: 400, headers });
  // Only this morning's (or, just past midnight, yesterday's) report.
  const today = todayEastern();
  if (date !== today && date !== previousDate(today)) return Response.json({ error: 'Old date' }, { status: 400, headers });
  if (!html || html.length > MAX_HTML) return Response.json({ error: 'Bad report' }, { status: 400, headers });
  const closeDate = previousDate(date);

  try {
    const [opening, closing, entries] = await Promise.all([
      supabaseFetch(`/rest/v1/rally_checklist?shift=eq.manager_opening&date=eq.${date}&signed_off_at=not.is.null&select=id&limit=1`, { serviceKey }),
      supabaseFetch(`/rest/v1/rally_checklist?shift=eq.teamlead_closing&date=eq.${closeDate}&signed_off_at=not.is.null&select=manager_name&order=signed_off_at.desc&limit=1`, { serviceKey }),
      supabaseFetch(`/rest/v1/rally_team_lead_entries?report_date=eq.${closeDate}&shift=eq.pm&select=data&limit=1`, { serviceKey }),
    ]);
    if (!opening?.length) return Response.json({ sent: false, reason: 'Opening not signed off' }, { status: 409, headers });
    const closer = closing?.[0]?.manager_name;
    if (!closer) return Response.json({ sent: false, reason: 'No Team Lead close' }, { status: 200, headers });
    const to = teamLeadEmail(await loadTeamLeads(path => supabaseFetch(path, { serviceKey })), closer);
    if (!to) return Response.json({ sent: false, reason: 'No email on file' }, { status: 200, headers });
    const entry = entries?.[0];
    if (!entry) return Response.json({ sent: false, reason: 'No Team Lead entry' }, { status: 200, headers });
    const data = entry.data && typeof entry.data === 'object' ? entry.data : {};
    if (data[SENT_KEY]) return Response.json({ sent: false, reason: 'Already sent' }, { status: 200, headers });

    // Claim the send first so two openings can't both send it.
    const claimed = await supabaseFetch(
      `/rest/v1/rally_team_lead_entries?report_date=eq.${closeDate}&shift=eq.pm&data->>${SENT_KEY}=is.null&select=report_date`,
      { method: 'PATCH', body: { data: { ...data, [SENT_KEY]: new Date().toISOString() } }, serviceKey },
    );
    if (!claimed?.length) return Response.json({ sent: false, reason: 'Already sent' }, { status: 200, headers });

    const response = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: EMAILJS_SERVICE_ID,
        template_id: EMAILJS_TEMPLATE_ID,
        user_id: EMAILJS_PUBLIC_KEY,
        template_params: { subject: `Daily Checklist Report - ${date}`, message: html, to_email: to, cc_email: '' },
      }),
    });
    if (!response.ok) {
      // Release the claim so a retry can send it.
      await supabaseFetch(`/rest/v1/rally_team_lead_entries?report_date=eq.${closeDate}&shift=eq.pm`, {
        method: 'PATCH', body: { data }, serviceKey,
      });
      throw new Error(`Email failed (${response.status}): ${await response.text().catch(() => '')}`);
    }
    return Response.json({ sent: true, to: closer }, { status: 200, headers });
  } catch (error) {
    console.error('Team Lead morning report failed', error);
    return Response.json({ error: error.message }, { status: 500, headers });
  }
}
