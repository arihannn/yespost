/* ------------------------------------------------------------------
   Connect the site to real accounts and payments.

   While these are empty the site runs in DEMO MODE: sign-in and payment
   are pretend, nothing leaves the visitor's browser, and every page says so.

   Fill them in from:
     supabaseUrl, supabaseAnonKey  Supabase → Project settings → API
     razorpayKeyId                 Razorpay → Account & Settings → API keys
                                   (rzp_test_... while testing, rzp_live_... after approval)

   All three are meant to be public. Never put a SECRET key in this file:
   the Razorpay key secret and the webhook secret go in Supabase's function
   secrets only (see SETUP.md).
------------------------------------------------------------------ */
window.YP_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  razorpayKeyId: ''
};
