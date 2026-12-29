'use strict';

const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const Eligibility = require('../../eligibility');
const COUNTRIES = require('../../countries');

const CAPACITY = 64;
const COOKIE = 'snap_wr_admin';
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const MAX_BODY_BYTES = 16_384;
const GENERIC_SAVE_MESSAGE = 'Registration could not be completed.';
const CAPACITY_MESSAGE = 'რეგისტრაციის ადგილები სრულად შევსებულია';

const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const supabaseKey = process.env.SUPABASE_SECRET_KEY || '';
const adminPassword = process.env.ADMIN_PASSWORD || '';
const sessionSecret = process.env.SESSION_SECRET || '';
const rateBuckets = new Map();

const supabase = supabaseUrl && supabaseKey
  ? createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

function json(statusCode, payload, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  };
}

function text(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
function parseBody(event) {
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body || '', 'base64').toString('utf8')
    : (event.body || '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) throw new Error('too_large');
  const value = JSON.parse(raw || '{}');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_json');
  return value;
}
function isValidEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value); }
function isValidPhone(value) {
  const digits = String(value).replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}
function validOrigin(event) {
  const headers = event.headers || {};
  const origin = headers.origin || headers.Origin;
  if (!origin) return true;
  const host = headers['x-forwarded-host'] || headers.host;
  const proto = headers['x-forwarded-proto'] || 'https';
  if (!host) return false;
  return origin === `${proto}://${host}` || origin === `https://${host}`;
}
function cookieValue(event) {
  const headers = event.headers || {};
  const raw = headers.cookie || headers.Cookie || '';
  const part = raw.split(';').map(x => x.trim()).find(x => x.startsWith(`${COOKIE}=`));
  return part ? decodeURIComponent(part.slice(COOKIE.length + 1)) : '';
}
function sign(value) {
  return crypto.createHmac('sha256', sessionSecret).update(value).digest('base64url');
}
function createSession() {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}
function authenticated(event) {
  if (Buffer.byteLength(sessionSecret, 'utf8') < 32) return false;
  const token = cookieValue(event);
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return false;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isInteger(data.exp) && data.exp > Math.floor(Date.now() / 1000);
  } catch { return false; }
}
function cookie(token, maxAge) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}
function filters(url) {
  return {
    q: text(url.searchParams.get('q'), 100).replace(/[,.()"'\\%*]/g, ' '),
    citizenship: text(url.searchParams.get('citizenship'), 80),
    from: text(url.searchParams.get('from'), 10),
    to: text(url.searchParams.get('to'), 10),
    sort: text(url.searchParams.get('sort'), 20),
  };
}
function mapRow(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    phone: row.phone_number,
    email: row.email,
    dateOfBirth: row.date_of_birth,
    citizenship: row.citizenship,
    gender: row.gender,
    registeredAt: row.created_at,
    status: row.registration_status,
  };
}
async function countConfirmed() {
  if (!supabase) throw new Error('storage_unavailable');
  const { data, error } = await supabase.rpc('confirmed_registration_count');
  if (error) throw error;
  return Number(data) || 0;
}
function capacityPublic(taken) { return { ok: true, full: taken >= CAPACITY }; }
function capacityAdmin(taken) {
  return { taken, capacity: CAPACITY, remaining: Math.max(0, CAPACITY - taken), status: taken >= CAPACITY ? 'FULL' : 'OPEN' };
}
function csvEscape(value) {
  let s = String(value ?? '');
  if (/^[\s]*[=+@-]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csv(records) {
  const headers = ['#', 'Full Name', 'Phone Number', 'Email', 'Date of Birth', 'Citizenship', 'Gender', 'Registration Date', 'Registration Status'];
  const rows = records.map((r, i) => [i + 1, r.fullName, r.phone, r.email, r.dateOfBirth, r.citizenship, r.gender, r.registeredAt, r.status].map(csvEscape).join(','));
  return `\uFEFF${[headers.join(','), ...rows].join('\r\n')}`;
}
function xmlEscape(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function excel(records) {
  const headers = ['#', 'Full Name', 'Phone Number', 'Email', 'Date of Birth', 'Citizenship', 'Gender', 'Registration Date', 'Registration Status'];
  const row = (values) => `<Row>${values.map(v => `<Cell><Data ss:Type="String">${xmlEscape(v)}</Data></Cell>`).join('')}</Row>`;
  const body = [row(headers), ...records.map((r, i) => row([i + 1, r.fullName, r.phone, r.email, r.dateOfBirth, r.citizenship, r.gender, r.registeredAt, r.status]))].join('');
  return `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Registrations"><Table>${body}</Table></Worksheet></Workbook>`;
}
async function getRegistrations(f) {
  let query = supabase.from('tournament_registrations').select('*').eq('registration_status', 'confirmed')
    .order(f.sort === 'name' ? 'full_name' : 'created_at', { ascending: f.sort === 'name' });
  if (f.citizenship) query = query.eq('citizenship', f.citizenship);
  if (f.from) query = query.gte('created_at', `${f.from}T00:00:00.000Z`);
  if (f.to) query = query.lte('created_at', `${f.to}T23:59:59.999Z`);
  if (f.q) query = query.or(`full_name.ilike.%${f.q}%,phone_number.ilike.%${f.q}%,email.ilike.%${f.q}%`);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map(mapRow);
}
function rateLimited(event, bucket, limit, windowMs) {
  const headers = event.headers || {};
  const ip = headers['x-nf-client-connection-ip'] || headers['x-forwarded-for'] || 'unknown';
  const key = `${bucket}:${String(ip).split(',')[0].trim()}`;
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || now - current.startedAt >= windowMs) {
    rateBuckets.set(key, { startedAt: now, count: 1 });
    return false;
  }
  current.count += 1;
  return current.count > limit;
}
function pathFromEvent(event) {
  const raw = event.rawUrl || `https://${(event.headers || {}).host || 'localhost'}${event.path || '/'}`;
  const pathname = new URL(raw).pathname;
  const marker = '/.netlify/functions/api';
  if (pathname.startsWith(marker)) return pathname.slice(marker.length) || '/';
  if (pathname.startsWith('/api/')) return pathname.slice(4);
  return pathname;
}

exports.handler = async (event) => {
  const method = event.httpMethod || 'GET';
  const path = pathFromEvent(event);
  const url = new URL(event.rawUrl || `https://${(event.headers || {}).host || 'localhost'}${event.path || '/'}`);
  const adminRoute = path.startsWith('/admin/');

  if (method === 'OPTIONS') return json(204, {});
  if ((method === 'POST' || method === 'PUT' || method === 'DELETE') && !validOrigin(event)) {
    return json(403, { ok: false, message: 'Request blocked.' });
  }
  if (!supabase && path !== '/health') return json(503, { ok: false, message: 'Registration service is not configured.' });

  try {
    if (method === 'GET' && path === '/health') {
      await countConfirmed();
      return json(200, { ok: true });
    }
    if (method === 'GET' && path === '/capacity') {
      return json(200, capacityPublic(await countConfirmed()));
    }
    if (method === 'POST' && path === '/registrations') {
      if (rateLimited(event, 'registration', 12, 10 * 60 * 1000)) return json(429, { ok: false, message: 'Too many registration attempts. Try again later.' });
      let payload;
      try { payload = parseBody(event); } catch (e) {
        return json(400, { ok: false, message: e.message === 'too_large' ? 'Request too large.' : 'Invalid registration request.' });
      }
      const fullName = text(payload.fullName, 120);
      const phone = text(payload.phone, 32);
      const email = text(payload.email, 254).toLowerCase();
      const dateOfBirth = text(payload.dateOfBirth, 10);
      const citizenship = text(payload.citizenship, 80);
      const gender = text(payload.gender, 16);
      const errors = {};
      if (fullName.length < 2) errors.fullName = 'Please enter your full name.';
      if (!isValidPhone(phone)) errors.phone = 'Please enter a valid phone number.';
      if (!isValidEmail(email)) errors.email = 'Please enter a valid email address.';
      if (!Eligibility.parseIsoDate(dateOfBirth)) errors.dateOfBirth = 'Please enter a valid date of birth.';
      if (!citizenship || !COUNTRIES.includes(citizenship)) errors.citizenship = 'Please select your citizenship.';
      if (gender !== 'Female' && gender !== 'Male') errors.gender = 'Please select your gender.';
      const eligibility = Eligibility.evaluateEligibility({ dateOfBirth, citizenship });
      if (Object.keys(errors).length) return json(400, { ok: false, errors });
      if (!eligibility.eligible) return json(403, { ok: false, code: 'ineligible', message: Eligibility.REJECTION_MESSAGE });
      const { error } = await supabase.rpc('register_participant', {
        p_full_name: fullName,
        p_phone_number: phone,
        p_email: email,
        p_date_of_birth: dateOfBirth,
        p_citizenship: citizenship,
        p_gender: gender,
      });
      if (error) {
        const message = `${error.message || ''} ${error.details || ''} ${error.code || ''}`;
        if (message.includes('capacity_full')) return json(409, { ok: false, code: 'capacity_full', message: CAPACITY_MESSAGE });
        if (message.includes('ineligible')) return json(403, { ok: false, code: 'ineligible', message: Eligibility.REJECTION_MESSAGE });
        if (message.includes('23505') || message.includes('duplicate')) return json(409, { ok: false, code: 'duplicate', message: GENERIC_SAVE_MESSAGE });
        console.error('Supabase registration RPC failed:', error.code || 'unknown');
        return json(500, { ok: false, message: 'Registration could not be saved.' });
      }
      return json(201, { ok: true, full: (await countConfirmed()) >= CAPACITY });
    }
    if (method === 'GET' && path === '/registrations') {
      return json(401, { ok: false, message: 'Authentication required.' });
    }
    if (method === 'POST' && path === '/admin/login') {
      if (rateLimited(event, 'admin-login', 8, 15 * 60 * 1000)) return json(429, { ok: false, message: 'Too many login attempts. Try again later.' });
      if (adminPassword.length < 12 || Buffer.byteLength(sessionSecret, 'utf8') < 32) return json(503, { ok: false, message: 'Admin access is not configured securely.' });
      let payload;
      try { payload = parseBody(event); } catch { return json(400, { ok: false, message: 'Invalid login request.' }); }
      const supplied = Buffer.from(String(payload.password || ''));
      const expected = Buffer.from(adminPassword);
      const valid = supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
      if (!valid) return json(401, { ok: false, message: 'Invalid password.' });
      return json(200, { ok: true }, { 'Set-Cookie': cookie(createSession(), SESSION_TTL_SECONDS) });
    }
    if (method === 'POST' && path === '/admin/logout') {
      return json(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    }
    if (method === 'GET' && path === '/admin/session') {
      return json(200, { ok: true, authenticated: authenticated(event) });
    }
    if (adminRoute) {
      if (!authenticated(event)) return json(401, { ok: false, message: 'Authentication required.' });
      if (method === 'GET' && path === '/admin/registrations') {
        const records = await getRegistrations(filters(url));
        const taken = await countConfirmed();
        return json(200, { ok: true, total: records.length, records, capacity: capacityAdmin(taken) });
      }
      if (method === 'GET' && path === '/admin/export.csv') {
        const records = await getRegistrations(filters(url));
        return { statusCode: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="tournament-registrations.csv"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, body: csv(records) };
      }
      if (method === 'GET' && path === '/admin/export.xls') {
        const records = await getRegistrations(filters(url));
        return { statusCode: 200, headers: { 'Content-Type': 'application/vnd.ms-excel; charset=utf-8', 'Content-Disposition': 'attachment; filename="tournament-registrations.xls"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, body: excel(records) };
      }
    }
    return json(404, { ok: false, message: 'Not found.' });
  } catch (error) {
    console.error('API request failed:', error && error.message ? error.message : 'unknown');
    return json(500, { ok: false, message: 'Request failed.' });
  }
};
