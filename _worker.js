const DEFAULT_SETTINGS = {
  shopName: "My Shop",
  tagline: "Fresh goods, fair prices — message us to order",
  phone: "",
  telegram: "",
  instagram: "",
  password: "admin123"
};

const MAX_ATTEMPTS = 5;
const LOCK_MS = 30000;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

async function getSettings(env) {
  const raw = await env.SHOP_KV.get('settings');
  return raw ? JSON.parse(raw) : DEFAULT_SETTINGS;
}

async function handleShop(env) {
  const settings = await getSettings(env);
  const productsRaw = await env.SHOP_KV.get('products');
  const products = productsRaw ? JSON.parse(productsRaw) : [];
  const { password, ...publicOnly } = settings;
  return json({ settings: publicOnly, products });
}

async function handleLogin(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Bad request' }, 400); }
  const password = body && body.password;

  const stateRaw = await env.SHOP_KV.get('login_state');
  const state = stateRaw ? JSON.parse(stateRaw) : { count: 0, lockUntil: 0 };
  const now = Date.now();

  if (state.lockUntil > now) {
    return json({ ok: false, locked: true, lockedSeconds: Math.ceil((state.lockUntil - now) / 1000) });
  }

  const settings = await getSettings(env);
  const real = settings.password || DEFAULT_SETTINGS.password;

  if (password === real) {
    await env.SHOP_KV.put('login_state', JSON.stringify({ count: 0, lockUntil: 0 }), { expirationTtl: 3600 });
    return json({ ok: true, settings });
  }

  const nextCount = (state.count || 0) + 1;
  let nextState = { count: nextCount, lockUntil: 0 };
  if (nextCount >= MAX_ATTEMPTS) nextState = { count: 0, lockUntil: now + LOCK_MS };
  await env.SHOP_KV.put('login_state', JSON.stringify(nextState), { expirationTtl: 3600 });

  if (nextState.lockUntil > now) {
    return json({ ok: false, locked: true, lockedSeconds: Math.ceil((nextState.lockUntil - now) / 1000) });
  }
  return json({ ok: false, error: 'Incorrect password.' });
}

async function handleSaveSettings(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Bad request' }, 400); }
  const { password, settings } = body || {};

  const current = await getSettings(env);
  const real = current.password || DEFAULT_SETTINGS.password;
  if (password !== real) return json({ ok: false, error: 'Unauthorized' }, 401);
  if (!settings || typeof settings !== 'object' || !settings.shopName || !settings.password) {
    return json({ ok: false, error: 'Missing required settings fields' }, 400);
  }

  await env.SHOP_KV.put('settings', JSON.stringify(settings));
  return json({ ok: true });
}

async function handleSaveProducts(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'Bad request' }, 400); }
  const { password, products } = body || {};

  const current = await getSettings(env);
  const real = current.password || DEFAULT_SETTINGS.password;
  if (password !== real) return json({ ok: false, error: 'Unauthorized' }, 401);
  if (!Array.isArray(products)) return json({ ok: false, error: 'products must be an array' }, 400);

  await env.SHOP_KV.put('products', JSON.stringify(products));
  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/shop' && request.method === 'GET') return handleShop(env);
    if (path === '/api/login' && request.method === 'POST') return handleLogin(request, env);
    if (path === '/api/settings' && request.method === 'POST') return handleSaveSettings(request, env);
    if (path === '/api/products' && request.method === 'POST') return handleSaveProducts(request, env);

    // Everything else: serve the static site (index.html, etc.)
    return env.ASSETS.fetch(request);
  }
};
