interface ImportMetaEnv {
  /** Supabase Realtime, for live updates and cursors; without them the app polls. */
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
