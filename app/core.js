/* YesPost accounts: sign-in, plan requests, posts and the owner page, all stored in Supabase.
   Payments are agreed with each customer directly for now. */
(() => {
const C = window.YP_CONFIG || {};
const LIVE = !!(C.supabaseUrl && C.supabaseAnonKey);

/* Same price rule as the main page: base + reels a day x reel + posts a day x post (rupees a month).
   The server works the amount out again by itself (request_plan in supabase/schema.sql), so a changed page can't lower it. */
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
const lastDay = ends => fmtDate(new Date(ends) - 1);   // plans end at midnight, so the last day is the one before
const fmtDate = d => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const here = file => new URL(file, location.href).href;
const safeNext = n => (n && /^[a-z]+\.html(\?[\w=&%.-]*)?(#[\w-]*)?$/i.test(n)) ? n : '';

/* Back from Meta's login page. Take the code out of the address before Supabase mistakes it for its own. */
const backUrl = new URL(location.href), backState = backUrl.searchParams.get('state') || '';
let igBack = null;
if (/dashboard\.html$/.test(backUrl.pathname) && backState.startsWith('ig_')) {
  igBack = { code: backUrl.searchParams.get('code') || '', state: backState };
  history.replaceState(null, '', backUrl.pathname);
}

/* Instagram takes JPG pictures from 4:5 to 1.91:1 (stories are taller), and MP4 without an edit list. */
async function forInstagram(file, slot) {
  if (file.type === 'video/mp4') {
    const b = new Uint8Array(await file.arrayBuffer()), v = new DataView(b.buffer);
    const walk = (o, e) => { while (o + 8 <= e) { let n = v.getUint32(o), h = 8; const t = String.fromCharCode(...b.subarray(o + 4, o + 8));
      if (n === 1) { n = Number(v.getBigUint64(o + 8)); h = 16; } if (n === 0) n = e - o; if (n < h) return;
      if (t === 'moov' || t === 'trak') walk(o + h, Math.min(e, o + n)); if (t === 'edts') b.set([102, 114, 101, 101], o + 4); o += n; } };
    walk(0, b.length); return new File([b], file.name, { type: 'video/mp4' });
  }
  const img = await createImageBitmap(file), ratio = img.width / img.height;
  if (slot === 'post' && (ratio < 0.795 || ratio > 1.92)) throw new Error('Instagram needs posts between 4:5 (tall) and 1.91:1 (wide). This one is ' + img.width + ' × ' + img.height + '.');
  if (file.type === 'image/jpeg' && file.size < 8e6 && img.width <= 2160) return file;
  const k = Math.min(1, 1440 / img.width), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return new File([await new Promise(r => c.toBlob(r, 'image/jpeg', .93))], 'picture.jpg', { type: 'image/jpeg' });
}

let sb = null;
if (LIVE) {
  if (!window.supabase) throw new Error('Supabase script missing');
  sb = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true } });
}

const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const rpc = async (name, args) => ok(await sb.rpc(name, args));
const back = next => here('login.html') + (next ? '?next=' + encodeURIComponent(next) : '');

/* Kinds of business, for the billing page and the dashboard. "Other" opens a box to explain it. */
const KINDS = {
  'Food and drink': ['Café', 'Restaurant', 'Cloud kitchen', 'Bakery', 'Sweet shop', 'Ice cream and desserts', 'Food truck', 'Catering'],
  'Beauty and fitness': ['Salon', 'Barber shop', 'Spa', 'Makeup artist', 'Tattoo studio', 'Gym', 'Yoga studio', 'Dance studio'],
  'Shops': ['Clothing store', 'Boutique', 'Jewellery', 'Footwear', 'Grocery store', 'Mobiles and electronics', 'Furniture and home decor', 'Gifts and flowers', 'Books and stationery', 'Pet shop', 'Online store'],
  'Health': ['Dental clinic', 'Doctor or clinic', 'Physiotherapy', 'Pharmacy', 'Optician'],
  'Learning': ['Coaching centre', 'School', 'Playschool', 'Music or art classes', 'Study abroad consultant'],
  'Home and vehicles': ['Real estate', 'Interior designer', 'Builder or architect', 'Cleaning and repairs', 'Car or bike showroom', 'Garage'],
  'Travel and events': ['Hotel or homestay', 'Travel agency', 'Event planner', 'Wedding services', 'Photographer'],
  'Professional services': ['Accountant or tax', 'Lawyer', 'Insurance or finance', 'IT or marketing agency', 'Manufacturer or wholesaler', 'NGO'],
};
/* Fills the list, shows the box for "Other", and returns a function that sets both */
function kinds(select, box, field) {
  select.innerHTML = '<option value="">Choose one</option>' + Object.entries(KINDS).map(([g, l]) => `<optgroup label="${g}">${l.map(x => `<option>${x}</option>`).join('')}</optgroup>`).join('') + '<option value="Other">Other: explain it yourself</option>';
  const show = () => { field.hidden = !(box.required = select.value === 'Other'); };
  select.addEventListener('change', () => { show(); if (!field.hidden) box.focus(); });
  return (kind, about) => {
    if (kind && ![...select.options].some(o => o.value === kind)) select.add(new Option(kind, kind), 1);
    select.value = kind || ''; box.value = about || ''; show();
  };
}

/* ---------------- public API ---------------- */
const YP = {
  live: LIVE, kinds, trial: !!C.trial?.open || new URLSearchParams(location.search).has('try-trial'), has: { google: !!C.google, apple: !!C.apple, emails: !!C.emails }, PRICE, PLANS, cost, rs, planName, perDay, plural, clampPlan, fmtDate, lastDay, esc, here, safeNext,

  async user() {
    if (!LIVE) return null;
    const { data } = await sb.auth.getSession();
    const u = data.session?.user; if (!u) return null;
    const m = u.user_metadata || {};
    return { id: u.id, email: u.email || '', name: m.full_name || m.name || (u.email || '').split('@')[0] || 'there' };
  },

  /* Google or Apple: the browser leaves for the provider and comes back to login.html */
  async oauth(provider, next) {
    const { error } = await sb.auth.signInWithOAuth({ provider, options: { redirectTo: back(next) } });
    if (error) throw new Error(error.message);
  },

  async signUp(name, email, password, next) {
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: name }, emailRedirectTo: back(next) } });
    if (error) throw new Error(/already registered/i.test(error.message) ? 'That email already has an account. Log in instead.' : error.message);
    return data.session ? 'done' : 'check-email';
  },

  async logIn(email, password) {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(/invalid login credentials/i.test(error.message) ? 'That email and password don’t match.' : error.message);
  },

  async resetPassword(email) { ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: here('login.html?mode=new-password') })); },
  async setPassword(password) { ok(await sb.auth.updateUser({ password })); },
  async logOut() { if (LIVE) await sb.auth.signOut(); },

  /* The customer's plan: {r, p, often, status, ends, next} or null. A changed plan takes over on its start date. */
  async subscription() {
    const d = ok(await sb.from('subscriptions').select('*').maybeSingle());
    if (!d) return null;
    const nx = d.next_from ? { r: d.next_reels, p: d.next_posts, often: d.next_often, from: d.next_from } : null, begun = nx && new Date(nx.from) <= new Date();
    const now = begun ? nx : { r: d.reels_per_day, p: d.posts_per_day, often: d.approve_every };
    return { r: now.r, p: now.p, often: now.often, next: begun ? null : nx, ends: d.current_period_end, status: new Date(d.current_period_end) > new Date() ? d.status : 'expired', trial: !!d.trial, bought: d.bought_at };
  },

  /* A plan the customer asked for that isn't switched on yet: {r, p, often, amount, at} or null */
  async request() {
    const d = ok(await sb.from('plan_requests').select('*').maybeSingle());
    return d && { r: d.reels_per_day, p: d.posts_per_day, often: d.approve_every, amount: d.amount_paise / 100, at: d.created_at, trial: !!d.trial };
  },
  async requestPlan({ r, p, often }) { ({ r, p } = clampPlan(r, p)); await rpc('request_plan', { p_reels: r, p_posts: p, p_often: often === 'month' ? 'month' : 'week' }); },

  /* The free 2 days, once per business. canTrial() is '' when it's available, or the reason it isn't. */
  canTrial: () => rpc('trial_check'),
  requestTrial: () => rpc('request_trial'),
  // One free post before paying
  sample: { open: !!C.sample?.open, get: () => rpc('sample_get'), ask: () => rpc('sample_ask') },
  whatsapp: text => C.whatsapp ? `https://wa.me/${C.whatsapp}?text=${encodeURIComponent(text || 'Hi, I have a question about YesPost.')}` : '',

  async payments() {
    return ok(await sb.from('payments').select('*').eq('status', 'paid').order('paid_at', { ascending: false }))
      .map(x => ({ at: x.paid_at, amount: x.amount_paise / 100, r: x.reels_per_day, p: x.posts_per_day, method: x.method || '', ref: x.razorpay_payment_id }));
  },

  async profile() { return ok(await sb.from('customers').select('*').maybeSingle()) || {}; },
  async saveProfile(p) {
    const u = await YP.user(), s = (k, n) => String(p[k] || '').trim().slice(0, n);
    ok(await sb.from('customers').upsert({ id: u.id, business_name: s('business_name', 60), business_type: s('business_type', 40), about: s('about', 600), instagram: s('instagram', 41).replace(/^@/, '').slice(0, 40),
      language: s('language', 20) || 'English', goal: s('goal', 40), phone: s('phone', 20), notes: s('notes', 1000) }));
  },

  /* Posts waiting for a yes, approved, or posted */
  async posts() { return ok(await sb.from('posts').select('*').gte('day', new Date(Date.now() - 864e5 * 7).toISOString().slice(0, 10)).order('day').order('time')); },
  async review(ids, status, note = '') { ok(await sb.from('posts').update({ status, note: note.slice(0, 500) }).in('id', ids).eq('status', 'waiting')); },

  /* The customer's own Instagram. They log in on Meta's page; this site never sees their password or the access key. */
  ig: {
    open: !!C.instagram?.open || new URLSearchParams(location.search).has('try-instagram'),   // the second part is for testing before launch
    status: () => rpc('ig_status'),
    async connect() {
      const state = await rpc('ig_connect_start');
      location.href = 'https://www.facebook.com/v27.0/dialog/oauth?' + new URLSearchParams({ client_id: C.instagram.app, config_id: C.instagram.config, redirect_uri: here('dashboard.html'),
        response_type: 'code', override_default_response_type: 'true', prompt: 'login', state });
    },
    /* Finishes a connection if the customer has just come back. Returns null, {handle} or {error}. */
    async finish() {
      if (!igBack) return null; const b = igBack; igBack = null;
      if (!b.code) return { error: 'You closed Instagram’s page before finishing. Nothing was connected.' };
      const { data, error } = await sb.functions.invoke('instagram-connect', { body: b });
      return error ? { error: 'We couldn’t reach Instagram. Please try again.' } : data;
    },
    disconnect: () => rpc('ig_disconnect'),
    retry: post => rpc('ig_retry', { p_post: post })
  },

  /* Automatic replies to comments and DMs. The AI only uses the facts the customer writes here. */
  inbox: {
    open: !!C.inbox?.open || new URLSearchParams(location.search).has('try-inbox'),
    get: () => rpc('inbox_get'),
    save: (dms, comments, facts) => rpc('inbox_save', { p_dms: dms, p_comments: comments, p_facts: facts }),
    say: (id, text) => rpc('inbox_say', { p_thread: id, p_body: text }),
    auto: (id, on) => rpc('inbox_auto', { p_thread: id, p_on: on })
  },

  /* Ideas, links and pictures the customer shares. All optional. Pictures are private. */
  ideas: {
    get: () => rpc('ideas_get'),
    save: p => rpc('ideas_save', { p }),
    add: (kind, text) => rpc('ideas_add', { p_kind: kind, p_text: text }),
    async upload(file) {
      let img; try { img = await createImageBitmap(file); } catch { throw new Error('That file isn’t a picture we can open. Use a JPG or PNG, or a screenshot.'); }
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);   // redrawn, so a photo's hidden location is dropped
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .88)), name = crypto.randomUUID() + '.jpg';
      const { error } = await sb.storage.from('ideas').upload(`${(await YP.user()).id}/${name}`, b, { contentType: 'image/jpeg' });
      if (error) throw new Error(/row-level|policy/i.test(error.message) ? 'There’s no room for more pictures. Remove one first.' : 'The picture didn’t upload. Please try again.');
      return name;
    },
    async view(names) {
      if (!names.length) return {};
      const me = (await YP.user()).id, d = ok(await sb.storage.from('ideas').createSignedUrls(names.map(n => `${me}/${n}`), 3600));
      return Object.fromEntries(d.map((x, i) => [names[i], x.signedUrl || '']));
    },
    async remove(name) { ok(await sb.storage.from('ideas').remove([`${(await YP.user()).id}/${name}`])); }
  },

  /* The chat assistant. It only suggests; the page does the work with the customer's own login. */
  chat: {
    open: !!C.chat?.open || new URLSearchParams(location.search).has('try-chat'),
    async say(chat) { const { data, error } = await sb.functions.invoke('assistant', { body: { chat } }); if (error || data?.error) throw new Error(data?.error || 'I couldn’t answer just now. Please try again in a minute.'); return data; }
  },

  /* Owner page. The database refuses all of these for anyone who isn't the owner. */
  owner: {
    is: () => rpc('is_owner'),
    customers: () => rpc('owner_customers_list'),
    accept: (user, method, ref) => rpc('owner_accept', { p_user: user, p_method: method, p_ref: ref }),
    decline: user => rpc('owner_decline', { p_user: user }),
    startTrial: user => rpc('owner_start_trial', { p_user: user }),
    posts: user => rpc('owner_posts', { p_user: user }),
    savePost: x => rpc('owner_save_post', { p_id: x.id || null, p_user: x.user, p_day: x.day, p_time: x.time, p_slot: x.slot, p_title: x.title, p_caption: x.caption, p_media: x.media, p_video: x.video || null }),
    markPosted: id => rpc('owner_mark_posted', { p_id: id }),
    deletePost: id => rpc('owner_delete_post', { p_id: id }),
    instagram: () => rpc('owner_instagram'),
    async upload(user, file, slot) {
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4' }[file.type];
      if (!ext) throw new Error('Use a JPG, PNG, WebP or MP4 file.');
      if (file.size > 50 * 1048576) throw new Error('That file is over 50 MB.');
      file = await forInstagram(file, slot);
      const path = `${user}/${crypto.randomUUID()}.${file.type === 'video/mp4' ? 'mp4' : 'jpg'}`;
      ok(await sb.storage.from('posts').upload(path, file, { contentType: file.type, cacheControl: '31536000' }));
      return sb.storage.from('posts').getPublicUrl(path).data.publicUrl;
    }
  },

  /* ---------- small page helpers ---------- */
  toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 3200);
  },

  lock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',

  /* Top bar shared by the app pages */
  async bar(el, { showUser = true } = {}) {
    const u = showUser ? await YP.user() : null;
    el.innerHTML = `<a class="logo" href="index.html"><i></i>YesPost</a>` + (u
      ? `<span class="who"><span class="av" aria-hidden="true">${esc((u.name || '?')[0].toUpperCase())}</span><span class="nm">${esc(u.name)}</span></span><button class="btn line sm" type="button" id="out">Log out</button>`
      : `<a href="index.html#pricing">Pricing</a>`);
    // A way to reach a person, at the bottom of every page that has the bar
    if (C.whatsapp && !document.getElementById('help')) document.querySelector('main')?.insertAdjacentHTML('afterend', `<p id="help">Stuck, or have a question? <a href="${YP.whatsapp()}" target="_blank" rel="noopener">Message Arihan on WhatsApp</a></p>`);
    el.querySelector('#out')?.addEventListener('click', async () => { await YP.logOut(); location.href = 'index.html'; });
    return u;
  }
};
window.YP = YP;
})();
