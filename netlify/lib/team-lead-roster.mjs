// Team Leads who get a copy of their closing checklist when they submit the
// PM report. Names also fill the "Team Lead" dropdown on the PM report.
// Stored in Supabase (rally_team_lead_contacts, RLS on with no policies, so
// only the service key can read it) because this repo is public: emails must
// never be committed here or sent to the browser.
// Temporary until the Do List has real per-person logins.

const norm = value => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

export async function loadTeamLeads(fetchRows) {
  try {
    const rows = await fetchRows('/rest/v1/rally_team_lead_contacts?active=eq.true&select=name,email&order=name.asc');
    return Array.isArray(rows) ? rows.filter(row => row.name) : [];
  } catch (error) {
    // Table not created yet, or Supabase hiccup: fall back to the free-text field.
    console.warn('Team Lead contacts unavailable', error.message);
    return [];
  }
}

export function teamLeadEmail(leads, name) {
  const match = leads.find(lead => norm(lead.name) === norm(name));
  return match?.email || '';
}
