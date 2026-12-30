// The airline portal's server (docs/airline-security-plan.md). Deploy: supabase functions deploy airline
// Everything it does is in shared/server/, where the tests run it. The keys come from Supabase itself.
import { createAirlineHandler } from '../../../shared/server/airlineHandler.js';
import { createDb } from '../../../shared/server/supabaseDb.js';

const db = createDb({ url: Deno.env.get('SUPABASE_URL')!, key: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')! });
// PORTAL_ORIGIN = the website's address, e.g. https://example.com
Deno.serve(createAirlineHandler({ db, origin: Deno.env.get('PORTAL_ORIGIN') || '*' }));
