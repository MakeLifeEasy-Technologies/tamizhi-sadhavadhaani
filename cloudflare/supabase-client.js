import { createClient } from "@supabase/supabase-js";

const url = window.TAMIZHI_SUPABASE_URL;
const publishableKey = window.TAMIZHI_SUPABASE_PUBLISHABLE_KEY;

if (url && publishableKey) {
  window.TamizhiSupabase = createClient(url, publishableKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce",
      persistSession: true,
    },
  });
}
