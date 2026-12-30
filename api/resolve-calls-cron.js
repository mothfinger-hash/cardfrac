// api/resolve-calls-cron.js
// Daily resolver for the "Call It" prediction game. For every OPEN card_call
// whose 7-day window has passed, the resolve_due_card_calls() RPC reads the
// live catalog price, compares it to the server-stamped entry_price, and marks
// the call won / lost / void + awards points. All logic + the anti-cheat
// boundary live in the RPC (SQL Migrations/migration_call_it_phase2.sql) —
// clients can never run a mass resolve; only the service role can.
//
// "Points, not payouts." No money — nothing here touches Stripe. See CLAUDE.md.
//
// Env (Vercel): SUPABASE_URL, SUPABASE_SERVICE_KEY, CRON_SECRET (optional).
// Vercel sends `Authorization: Bearer $CRON_SECRET` on scheduled runs; ?secret=
// is accepted for manual testing. Schedule: vercel.json cron.

const { createClient } = require('@supabase/supabase-js');

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const jobResponse = require('./_lib/job-health');
module.exports = async function handler(req, res) {
  const finish = jobResponse(sb,res,'resolve-calls');
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const ok = req.headers.authorization === 'Bearer ' + secret
      || String((req.query && req.query.secret) || '') === secret;
    if (!ok) return res.status(401).json({ error: 'unauthorized' });
  }

  try {
    const { data, error } = await sb.rpc('resolve_due_card_calls');
    if (error) {
      console.error('[resolve-calls-cron] RPC error', error.message);
      return finish(500, { error: error.message });
    }
    // TABLE-returning RPC comes back as a single-row array.
    const row = (Array.isArray(data) ? data[0] : data) || {};
    return finish(200, {
      ok: true,
      resolved: row.resolved || 0,
      won: row.won || 0,
      lost: row.lost || 0,
      voided: row.voided || 0
    });
  } catch (e) {
    console.error('[resolve-calls-cron]', e && e.message);
    return finish(500, { error: String((e && e.message) || e) });
  }
};
