/* YesPost accounts and payments.
   Live mode: Supabase (sign-in with Google, Apple or email; database) + Razorpay (card, UPI, netbanking, wallets).
   Demo mode (no keys in app/config.js): everything is pretend and stays in this browser. */
(() => {
const C = window.YP_CONFIG || {};
const LIVE = !!(C.supabaseUrl && C.supabaseAnonKey);

/* Same price rule as the main page: base + reels a day x reel + posts a day x post (rupees a month).
   The server works the amount out again by itself (supabase/functions/_shared/price.ts), so a changed page can't lower it. */
const PRICE = { base: 2000, reel: 2000, post: 1000, max: 5 };
const PLANS = [{ id: 'daily', name: 'Daily', r: 1, p: 1 }, { id: 'double', name: 'Double', r: 2, p: 2 }];
const cost = (r, p) => PRICE.base + r * PRICE.reel + p * PRICE.post;
const rs = n => '₹' + Math.round(n).toLocaleString('en-IN');
const planName = (r, p) => (PLANS.find(x => x.r === r && x.p === p) || { name: 'Your mix' }).name;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const perDay = (r, p) => [r && plural(r, 'reel'), p && plural(p, 'post')].filter(Boolean).join(' and ');
const clampPlan = (r, p) => {
  r = Math.max(0, Math.min(PRICE.max, Math.round(+r || 0)));
  p = Math.max(0, Math.min(PRICE.max, Math.round(+p || 0)));
  if (r + p < 1) { r = 1; p = 1; }
  return { r, p };
};
const fmtDate = d => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const here = file => new URL(file, location.href).href;
const safeNext = n => (n && /^[a-z]+\.html(\?[\w=&%.-]*)?(#[\w-]*)?$/i.test(n)) ? n : '';

let sb = null;
if (LIVE) {
  if (!window.supabase) throw new Error('Supabase script missing');
  sb = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true } });
}

/* ---------------- demo storage (this browser only) ---------------- */
const D = {
  get(k, f) { try { return JSON.parse(localStorage.getItem('yp_' + k)) ?? f; } catch { return f; } },
  set(k, v) { localStorage.setItem('yp_' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('yp_' + k); }
};
const demoWeek = () => {
  const W = [
    ['mon', 'Monday, but lighter.', 'Gravity took Monday off'], ['tue', 'There’s a galaxy in every cup', 'How far can we pull it?'],
    ['wed', 'What goes up must come with chutney', 'Samosa lift-off'], ['thu', 'Please dunk responsibly', 'The Dunk Finals'],
    ['fri', 'Filter coffee, now with a ring', 'The masala system'], ['sat', 'Bring a friend. Or three.', 'Cold coffee, the long way'],
    ['sun', 'One small sip', 'How many chais is too many?']
  ];
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() + ((8 - start.getDay()) % 7 || 7)); // next Monday
  const out = [];
  W.forEach(([d, post, reel], i) => {
    const day = new Date(start); day.setDate(start.getDate() + i);
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    out.push({ id: `${d}-post`, day: iso, slot: 'post', time: '11:00', title: post, media_url: `assets/week/${d === 'wed' ? 'wed-alt' : d + '-post'}.jpg?v=2`, status: 'waiting', note: '' });
    out.push({ id: `${d}-reel`, day: iso, slot: 'reel', time: '18:30', title: reel, media_url: `assets/week/${d}-reel.jpg?v=2`, video_url: `assets/week/${d}-reel.mp4?v=2`, status: 'waiting', note: '' });
  });
  return out;
};

/* ---------------- Razorpay loader ---------------- */
let rzpLoad;
const loadRazorpay = () => rzpLoad || (rzpLoad = new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js';
  s.onload = () => ok(window.Razorpay); s.onerror = () => { rzpLoad = null; no(new Error('Could not load the payment window. Check your internet and try again.')); };
  document.head.append(s);
}));

const fnErr = async (error, fallback) => {
  try { const j = await error.context.json(); return new Error(j.error || fallback); } catch { return new Error(fallback); }
};

/* ---------------- public API ---------------- */
const YP = {
  live: LIVE, PRICE, PLANS, cost, rs, planName, perDay, plural, clampPlan, fmtDate, esc, here, safeNext,

  async user() {
    if (LIVE) {
      const { data } = await sb.auth.getSession();
      const u = data.session?.user; if (!u) return null;
      const m = u.user_metadata || {};
      return { id: u.id, email: u.email || '', name: m.full_name || m.name || (u.email || '').split('@')[0] || 'there', provider: u.app_metadata?.provider || 'email' };
    }
    return D.get('user', null);
  },

  /* Google or Apple. In live mode the browser leaves for the provider and comes back to login.html. */
  async oauth(provider, next) {
    if (LIVE) {
      const back = here('login.html') + (next ? '?next=' + encodeURIComponent(next) : '');
      const { error } = await sb.auth.signInWithOAuth({ provider, options: { redirectTo: back } });
      if (error) throw new Error(error.message);
      return 'redirect';
    }
    D.set('user', { id: 'demo', email: '', name: 'Demo customer', provider });
    return 'done';
  },

  async signUp(name, email, password, next) {
    if (LIVE) {
      const back = here('login.html') + (next ? '?next=' + encodeURIComponent(next) : '');
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: name }, emailRedirectTo: back } });
      if (error) throw new Error(error.message);
      return data.session ? 'done' : 'check-email';
    }
    D.set('user', { id: 'demo', email, name: name || email.split('@')[0], provider: 'email' });
    return 'done';
  },

  async logIn(email, password) {
    if (LIVE) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message === 'Invalid login credentials' ? 'That email and password don’t match.' : error.message);
      return 'done';
    }
    const u = D.get('user', null);
    D.set('user', { id: 'demo', email, name: u?.name || email.split('@')[0], provider: 'email' });
    return 'done';
  },

  async resetPassword(email) {
    if (LIVE) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: here('login.html?mode=new-password') });
      if (error) throw new Error(error.message);
    }
  },

  async setPassword(password) {
    if (LIVE) { const { error } = await sb.auth.updateUser({ password }); if (error) throw new Error(error.message); }
  },

  onAuth(cb) { if (LIVE) sb.auth.onAuthStateChange((ev, s) => cb(ev, s)); },

  async logOut() {
    if (LIVE) await sb.auth.signOut(); else D.del('user');
  },

  /* The customer's plan: {r, p, often, amount, status, ends} or null */
  async subscription() {
    if (LIVE) {
      const { data, error } = await sb.from('subscriptions').select('*').maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const ends = data.current_period_end;
      return { r: data.reels_per_day, p: data.posts_per_day, often: data.approve_every, amount: data.amount_paise / 100, status: ends && new Date(ends) > new Date() ? data.status : 'expired', ends };
    }
    const s = D.get('sub', null);
    if (s && new Date(s.ends) < new Date()) s.status = 'expired';
    return s;
  },

  async payments() {
    if (LIVE) {
      const { data, error } = await sb.from('payments').select('*').eq('status', 'paid').order('paid_at', { ascending: false });
      if (error) throw new Error(error.message);
      return data.map(x => ({ at: x.paid_at, amount: x.amount_paise / 100, r: x.reels_per_day, p: x.posts_per_day, method: x.method || '', ref: x.razorpay_payment_id }));
    }
    return D.get('payments', []);
  },

  async profile() {
    if (LIVE) {
      const { data, error } = await sb.from('customers').select('*').maybeSingle();
      if (error) throw new Error(error.message);
      return data || {};
    }
    return D.get('profile', {});
  },

  async saveProfile(p) {
    const row = {
      business_name: (p.business_name || '').slice(0, 60), business_type: p.business_type || '', instagram: (p.instagram || '').replace(/^@/, '').slice(0, 40),
      language: p.language || 'English', goal: p.goal || '', notes: (p.notes || '').slice(0, 1000)
    };
    if (LIVE) {
      const u = await YP.user();
      const { error } = await sb.from('customers').upsert({ id: u.id, ...row });
      if (error) throw new Error(error.message);
      return;
    }
    D.set('profile', row);
  },

  /* Posts waiting for a yes, approved, or posted */
  async posts() {
    if (LIVE) {
      const { data, error } = await sb.from('posts').select('*').gte('day', new Date(Date.now() - 864e5 * 7).toISOString().slice(0, 10)).order('day').order('time');
      if (error) throw new Error(error.message);
      return data;
    }
    let p = D.get('posts', null);
    if (!p) { p = demoWeek(); D.set('posts', p); }
    return p;
  },

  async review(ids, status, note = '') {
    if (!['approved', 'change'].includes(status)) throw new Error('bad status');
    if (LIVE) {
      const { error } = await sb.from('posts').update({ status, note: note.slice(0, 500) }).in('id', ids).eq('status', 'waiting');
      if (error) throw new Error(error.message);
      return;
    }
    const p = D.get('posts', []);
    p.forEach(x => { if (ids.includes(x.id) && x.status === 'waiting') { x.status = status; x.note = note; } });
    D.set('posts', p);
  },

  /* Pay for one month of a plan. Resolves when the payment is confirmed, rejects with Error('closed') if the visitor shuts the window.
     demoSheet is a function the page gives us that shows the pretend payment window. */
  async pay({ r, p, often }, { demoSheet, onBusy } = {}) {
    ({ r, p } = clampPlan(r, p)); often = often === 'month' ? 'month' : 'week';
    const amount = cost(r, p);
    if (!LIVE) {
      const method = await demoSheet(amount);           // throws Error('closed') if cancelled
      const old = D.get('sub', null);
      const from = old && new Date(old.ends) > new Date() ? new Date(old.ends) : new Date();
      const ends = new Date(from); ends.setMonth(ends.getMonth() + 1);
      D.set('sub', { r, p, often, amount, status: 'active', ends: ends.toISOString() });
      const pays = D.get('payments', []); pays.unshift({ at: new Date().toISOString(), amount, r, p, method, ref: 'demo_' + Math.random().toString(36).slice(2, 10) }); D.set('payments', pays);
      return;
    }
    if (!C.razorpayKeyId) throw new Error('Payments aren’t switched on yet. Please try again later.');
    onBusy?.(true);
    const u = await YP.user();
    const [Rzp, made] = await Promise.all([loadRazorpay(), sb.functions.invoke('create-order', { body: { r, p, often } })]);
    if (made.error) { onBusy?.(false); throw await fnErr(made.error, 'Couldn’t start the payment. Please try again.'); }
    const o = made.data;
    return new Promise((ok, no) => {
      const rz = new Rzp({
        key: C.razorpayKeyId, order_id: o.order_id, amount: o.amount, currency: 'INR',
        name: 'YesPost', description: `${planName(r, p)}: ${perDay(r, p)} a day, 1 month`,
        prefill: { name: u?.name || '', email: u?.email || '' },
        notes: { plan: `${r} reels + ${p} posts a day` },
        theme: { color: '#ff5436', backdrop_color: '#000000' },
        modal: { ondismiss: () => { onBusy?.(false); no(new Error('closed')); }, confirm_close: true },
        handler: async resp => {
          const v = await sb.functions.invoke('verify-payment', { body: resp });
          onBusy?.(false);
          if (v.error) no(await fnErr(v.error, 'We got your payment but couldn’t confirm it yet. Refresh in a minute: it will show up.'));
          else ok();
        }
      });
      rz.on('payment.failed', e => { /* Razorpay shows its own message and lets them retry */ console.warn(e.error?.description); });
      onBusy?.(false);
      rz.open();
    });
  },

  /* ---------- small page helpers ---------- */
  toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 3200);
  },

  demoRibbon() {
    if (LIVE) return;
    const d = document.createElement('div'); d.className = 'demo';
    d.innerHTML = '<span><b>Demo mode.</b> Sign-in and payment are pretend: no money is taken and nothing leaves this browser.</span>';
    document.body.prepend(d);
  },

  /* Pretend payment window used only in demo mode. Never asks for card numbers. */
  demoSheet(amount) {
    return new Promise((ok, no) => {
      let dlg = document.getElementById('demoPay');
      if (!dlg) {
        dlg = document.createElement('dialog'); dlg.id = 'demoPay'; dlg.setAttribute('aria-labelledby', 'dpT');
        dlg.innerHTML = `<form method="dialog" class="sheet">
          <p class="eyebrow">Demo payment</p><h2 id="dpT"></h2>
          <p style="color:var(--dim);margin-top:8px;font-size:15px">When payments are live, a secure Razorpay window opens here instead, with all of these ways to pay.</p>
          <fieldset class="methods" style="border:0;padding:0;margin-top:20px"><legend class="sr">Pay with</legend>
            ${[['UPI', 'Any UPI app or ID'], ['Card', 'Debit or credit'], ['Netbanking', 'All major banks'], ['Wallet', 'Paytm and others']].map((m, i) => `<label><input type="radio" name="m" value="${m[0]}" ${i ? '' : 'checked'}><span>${m[0]}<small>${m[1]}</small></span></label>`).join('')}
          </fieldset>
          <div style="display:flex;gap:10px;margin-top:22px"><button class="btn wide" value="pay" id="dpGo"></button><button class="btn line" value="cancel" formnovalidate>Cancel</button></div>
          <p class="secure">${YP.lock}<span>Demo only. No money moves and no card details are asked for.</span></p></form>`;
        document.body.append(dlg);
      }
      dlg.querySelector('#dpT').textContent = 'Pay ' + rs(amount);
      dlg.querySelector('#dpGo').textContent = 'Complete demo payment';
      dlg.returnValue = '';
      dlg.onclose = () => {
        if (dlg.returnValue === 'pay') ok(dlg.querySelector('input[name=m]:checked').value + ' (demo)');
        else no(new Error('closed'));
      };
      dlg.showModal();
    });
  },

  lock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',

  /* Top bar shared by the app pages */
  async bar(el, { showUser = true } = {}) {
    const u = showUser ? await YP.user() : null;
    el.innerHTML = `<a class="logo" href="index.html"><i></i>YesPost</a>` + (u
      ? `<span class="who"><span class="av" aria-hidden="true">${esc((u.name || '?')[0].toUpperCase())}</span><span class="nm">${esc(u.name)}</span></span><button class="btn line sm" type="button" id="out">Log out</button>`
      : `<a href="index.html#pricing">Pricing</a>`);
    el.querySelector('#out')?.addEventListener('click', async () => { await YP.logOut(); location.href = 'index.html'; });
    return u;
  }
};
window.YP = YP;
})();
