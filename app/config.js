/* Connects the site to the YesPost database (Supabase → Project settings → API keys).
   Both values are meant to be public. Never put a secret or service_role key in this file.
   While they are empty, the login page says sign-up isn't open yet. */
window.YP_CONFIG = {
  supabaseUrl: 'https://qojurcxbjqblfjyprnox.supabase.co',
  supabaseAnonKey: 'sb_publishable_N4rqvrUrjBh4TwzpBfYXww_Y_HRM-cB',      // the "publishable" (or anon public) key
  google: true,             // true once Google sign-in is set up in Supabase
  apple: false,             // true once Apple sign-in is set up in Supabase
  // Customers connecting their own Instagram. Turn open on after Meta approves the app (App Review). Both numbers are public.
  instagram: { open: false, app: '2210148096269861', config: '2445477602657672' },
  // Automatic replies to comments and DMs. Turn open on after SETUP.md 1e is done, then run: node tools/policies.mjs
  inbox: { open: false },
  // The chat assistant on the dashboard. Turn open on after SETUP.md 1f is done, then run: node tools/policies.mjs
  chat: { open: false },
  // The free 2-day trial. Turn open on once customers can add a payment method, then run: node tools/policies.mjs
  trial: { open: false },
  emails: true              // true once Supabase has its own email sender (custom SMTP), for password resets
};
