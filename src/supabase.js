import { createClient } from "@supabase/supabase-js";

// Public Supabase URL & Publishable key (safe for browser with RLS enabled)
const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL || "https://zfudfjbjahneuubdnekb.supabase.co";
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_rTG6r23tBQ3nmJc2fBno-A_yqBStPVs";

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;
