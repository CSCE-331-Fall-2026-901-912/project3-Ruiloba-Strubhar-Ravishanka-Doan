import fs from "node:fs";
import { createHash } from "node:crypto";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pkg from 'pg';
const { Pool } = pkg;
import {
  addDrinkInventoryNeeds,
  addOrderPackagingNeeds,
  createInventoryNeeds,
  deductInventory,
} from './inventory.js';

const app = express();
const port = process.env.PORT || 3000;
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const buildDirectory = path.join(currentDirectory, "dist");

// Load .env variables using built-in Node fs (no external dotenv package needed)
try {
  const envPath = path.join(currentDirectory, ".env");
  if (fs.existsSync(envPath)) {
    const envLines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of envLines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
} catch (envErr) {
  console.error("Env file read warning:", envErr.message);
}

const googleClientId = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '';

app.use(express.json());

// PostgreSQL Connection Pool Configuration Matrix
const pool = new Pool({
  host: process.env.PGHOST || 'csce-315-db.engr.tamu.edu',
  port: 5432,
  database: process.env.PGDATABASE || 'squad_12_db',
  user: process.env.PGUSER || 'squad_12',
  password: process.env.PG_PASSWORD || process.env.PGPASSWORD || 'Boba26$$$$',
  ssl: {
    rejectUnauthorized: false
  }
});

// Ensure rewards_members table exists matching the required schema
async function ensureRewardsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS rewards_members (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      email VARCHAR(255) UNIQUE NOT NULL,
      password VARCHAR(255) NOT NULL,
      points INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function ensureOrderIdempotencyTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS order_request_keys (
      request_key UUID PRIMARY KEY,
      request_hash CHAR(64) NOT NULL,
      response_status SMALLINT NOT NULL,
      response_body JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

// Health check checkpoint
app.get("/api/health", (_request, response) => {
  response.json({ status: "ok" });
});

// GET API: Expose public Google Client ID to frontend rewards sign-in modal
app.get('/api/rewards/config', (_req, res) => {
  res.json({ googleClientId });
});

// POST API: Rewards member login or account creation
app.post('/api/rewards/auth', async (req, res) => {
  const { mode = 'login', email, password, googleCredential } = req.body || {};

  try {
    let resolvedEmail = String(email || '').trim().toLowerCase();
    let resolvedPassword = String(password || '').trim();

    if (googleCredential) {
      const tokenRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(googleCredential)}`);
      if (!tokenRes.ok) {
        return res.status(401).json({ error: 'Invalid Google authentication token.' });
      }
      const tokenInfo = await tokenRes.json();
      if (!tokenInfo?.email) {
        return res.status(400).json({ error: 'Google account did not provide an email address.' });
      }
      if (googleClientId && tokenInfo.aud && tokenInfo.aud !== googleClientId) {
        return res.status(401).json({ error: 'Google token audience mismatch.' });
      }
      resolvedEmail = String(tokenInfo.email).trim().toLowerCase();
      resolvedPassword = resolvedPassword || `google_oauth_${tokenInfo.sub || resolvedEmail}`;
    }

    if (!resolvedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedEmail)) {
      return res.status(400).json({ error: 'Please enter a valid Google email address.' });
    }
    if (!resolvedPassword) {
      return res.status(400).json({ error: 'Please enter your password.' });
    }

    await ensureRewardsTable();

    const existing = await pool.query(
      'SELECT id, email, password, points, created_at FROM rewards_members WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [resolvedEmail]
    );

    if (mode === 'signup') {
      if (existing.rowCount > 0) {
        return res.status(409).json({
          code: 'email_exists',
          error: 'This email is already used. Please log in or use a different email address.',
        });
      }
      try {
        const inserted = await pool.query(
          `INSERT INTO rewards_members (email, password, points)
           VALUES ($1, $2, 0)
           RETURNING id, email, points, created_at`,
          [resolvedEmail, resolvedPassword]
        );
        return res.status(201).json({ user: inserted.rows[0] });
      } catch (insertErr) {
        if (insertErr?.code === '23505') {
          return res.status(409).json({
            code: 'email_exists',
            error: 'This email is already used. Please log in or use a different email address.',
          });
        }
        throw insertErr;
      }
    }

    // Default: login mode
    if (existing.rowCount === 0) {
      if (googleCredential) {
        const inserted = await pool.query(
          `INSERT INTO rewards_members (email, password, points)
           VALUES ($1, $2, 0)
           RETURNING id, email, points, created_at`,
          [resolvedEmail, resolvedPassword]
        );
        return res.status(201).json({ user: inserted.rows[0] });
      }
      return res.status(404).json({
        code: 'email_not_found',
        error: 'This email does not exist. Please check your email or create a new account.',
      });
    }

    const member = existing.rows[0];
    if (!googleCredential && member.password !== resolvedPassword) {
      return res.status(401).json({
        code: 'wrong_password',
        error: 'Wrong password. Please try again.',
      });
    }

    return res.json({
      user: {
        id: member.id,
        email: member.email,
        points: Math.max(0, Math.min(1000, Number(member.points) || 0)),
        created_at: member.created_at,
      },
    });
  } catch (err) {
    console.error('Rewards auth failure:', err);
    return res.status(500).json({ error: 'Failed to authenticate rewards account.' });
  }
});

// PUT API: Persist finalized points changes (clamped between 0 and 1000)
app.put('/api/rewards/points', async (req, res) => {
  const { email, points } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const clampedPoints = Math.max(0, Math.min(1000, Math.round(Number(points) || 0)));

  if (!cleanEmail) {
    return res.status(400).json({ error: 'Member email is required.' });
  }

  try {
    const result = await pool.query(
      `UPDATE rewards_members
       SET points = $1
       WHERE LOWER(email) = LOWER($2)
       RETURNING id, email, points, created_at`,
      [clampedPoints, cleanEmail]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Rewards member not found.' });
    }

    return res.json({ user: result.rows[0] });
  } catch (err) {
    console.error('Rewards points update failure:', err);
    return res.status(500).json({ error: 'Failed to update points in database.' });
  }
});

// GET API: Fetch menu items for the website and kiosk
app.get(['/api/menu', '/api/kiosk/menu'], async (req, res) => {
  try {
    /* 🌟 FIXED: Unified into a single route handler that joins against 'M_cups' 
       to bypass the string name/underscore formatting mismatch between tables */
    const query = `
      SELECT m.*, COALESCE(i.supply_qty, 100) as inventory_count 
      FROM menu m
      LEFT JOIN inventory i ON i.supply_name = 'M_cups'
    `;
    const result = await pool.query(query);
    //res.json(result.rows);
    if (req.path === '/api/kiosk/menu') {
      const drinks = result.rows.filter(
        item =>
          item.item_category === 'base_drink' ||
          item.item_category === 'seasonal_drink'
      );

      const toppings = result.rows.filter(
        item => item.item_category === 'topping'
      );

      const food = result.rows.filter(
        item => item.item_category === 'food'
      );

      res.json({ drinks, toppings, food });
    } else {
      res.json(result.rows);
    }
  } catch (err) {
    console.error("Database selection runtime failure:", err);
    res.status(500).json({ error: 'Failed to retrieve menu rows' });
  }
});

// Unsplash photo lookup for kiosk drinks. Keep the Access Key on the server.
// Search results are cached for 24 hours to reduce API calls.
const unsplashCache = new Map();
const UNSPLASH_CACHE_MS = 24 * 60 * 60 * 1000;
app.get('/api/kiosk/drink-photo', async (req, res) => {
  const name = String(req.query.name || '').trim();
  if (!name || name.length > 100) return res.status(400).json({ error: 'Invalid drink name' });
  if (!process.env.UNSPLASH_ACCESS_KEY) return res.status(503).json({ error: 'Unsplash Access Key is not configured' });
  const key = name.toLowerCase();
  const cached = unsplashCache.get(key);
  if (cached && Date.now() - cached.time < UNSPLASH_CACHE_MS) return res.json(cached.data);
  try {
    // Search by flavor/type first, avoiding brand names which rarely match stock photos.
    const cleaned = name.replace(/kung fu|wow|cap/gi, '').trim();
    const query = /tea|slush|lemonade|chocolate|cocoa|mango|berry|taro|cream/i.test(cleaned)
      ? `${cleaned} bubble tea drink` : `${cleaned} boba drink`;
    const url = new URL('https://api.unsplash.com/search/photos');
    url.searchParams.set('query', query);
    url.searchParams.set('per_page', '10');
    url.searchParams.set('orientation', 'portrait');
    const upstream = await fetch(url, {
      headers: { Authorization: `Client-ID ${process.env.UNSPLASH_ACCESS_KEY}`, 'Accept-Version': 'v1' },
      signal: AbortSignal.timeout(8000)
    });
    if (!upstream.ok) throw new Error(`Unsplash returned ${upstream.status}`);
    const body = await upstream.json();
    const photos = (body.results || []).filter(photo => photo.urls?.small && photo.user?.name);
    const photo = photos[0];
    const data = photo ? {
      imageUrl: photo.urls.small,
      photographer: photo.user.name,
      photographerUrl: photo.user.links?.html || null,
      photoUrl: photo.links?.html || null,
      alt: photo.alt_description || 'Representative beverage photo'
    } : { imageUrl: null };
    unsplashCache.set(key, { time: Date.now(), data });
    res.json(data);
  } catch (error) {
    console.error('Unsplash photo lookup failed:', error.message);
    res.status(502).json({ error: 'Drink photo temporarily unavailable' });
  }
});

// Validate the requested options against the menu item's permitted temperature.
function normalizeBaseType(value) { return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, ''); }
function isSlushBaseType(value) { return normalizeBaseType(value).includes('slush'); }
function isSmoothieBaseType(value) { return normalizeBaseType(value).includes('smoothie'); }
function isMilkTeaBaseType(value) { return normalizeBaseType(value).includes('milktea'); }
function isFixedIceBaseType(value) { return isSlushBaseType(value) || isSmoothieBaseType(value); }

function drinkCustomization(menuTemperature, selection, baseItemType) {
  const allowed = String(menuTemperature || 'User Preference').toLowerCase().trim();
  const requested = String(selection.temperature || (allowed === 'hot' ? 'hot' : 'iced')).toLowerCase().trim();
  if (!['hot', 'iced'].includes(requested) || (allowed === 'hot' && requested !== 'hot') || (allowed === 'iced' && requested !== 'iced')) {
    throw new Error('Invalid temperature selection');
  }
  const rawSweetness = String(selection.sweetnessLevel ?? '100').replace('%', '').trim();
  const sweetness = Number(rawSweetness);
  const maxSweetness = isMilkTeaBaseType(baseItemType) ? 150 : 100;
  if (!Number.isInteger(sweetness) || sweetness < 0 || sweetness > maxSweetness) {
    throw new Error('Invalid sweetness level');
  }
  const hasFixedIce = isFixedIceBaseType(baseItemType);
  const rawIce = String(selection.iceLevel ?? 'Regular').trim();
  const normalizedIce = rawIce
    ? rawIce.charAt(0).toUpperCase() + rawIce.slice(1).toLowerCase()
    : 'Regular';
  const ice = requested === 'iced'
    ? (hasFixedIce ? 'Regular' : (['None', 'Less', 'Regular', 'More'].includes(normalizedIce) ? normalizedIce : null))
    : 'none';
  if (requested === 'iced' && ice === null) {
    throw new Error('Invalid ice level');
  }
  return {
    temperature: requested === 'hot' ? 'hot' : 'iced',
    iceLevel: ice,
    sweetnessLevel: `${sweetness}%`
  };
}

const noDrinkCustomization = { temperature: 'none', iceLevel: 'none', sweetnessLevel: 'none' };

function getOrderRequestIdentity(req) {
  const key = String(req.get('Idempotency-Key') || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
    return null;
  }
  const requestHash = createHash('sha256')
    .update(JSON.stringify({ path: req.path, body: req.body ?? {} }))
    .digest('hex');
  return { key, requestHash };
}

async function replayOrderRequest(client, identity, res) {
  const result = await client.query(
    'SELECT request_hash, response_status, response_body FROM order_request_keys WHERE request_key=$1',
    [identity.key]
  );
  if (!result.rowCount) return false;
  if (result.rows[0].request_hash.trim() !== identity.requestHash) {
    await client.query('ROLLBACK');
    res.status(409).json({ error: 'This order request key was already used for a different order.' });
    return true;
  }
  await client.query('COMMIT');
  res.status(result.rows[0].response_status).json(result.rows[0].response_body);
  return true;
}

async function saveOrderRequest(client, identity, status, body) {
  await client.query(
    `INSERT INTO order_request_keys(request_key,request_hash,response_status,response_body)
     VALUES ($1,$2,$3,$4)`,
    [identity.key, identity.requestHash, status, body]
  );
}

// POST API: Finalizes item orders inside a safe transaction boundary
app.post('/api/orders', async (req, res) => {
  const { items, subtotal, tax, tip, total, payType } = req.body;
  if (!["mobile", "cash", "card"].includes(payType)) {
    return res.status(400).json({ error: "Please select Mobile, Cash, or Card." });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "Please add a drink." });
  }
  const requestIdentity = getOrderRequestIdentity(req);
  if (!requestIdentity) return res.status(400).json({ error: 'A valid Idempotency-Key is required.' });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [3312026]);
    if (await replayOrderRequest(client, requestIdentity, res)) return;
    const inventoryNeeds = createInventoryNeeds();
    let drinkCount = 0;

    // Generate the next incremental order identity signature securely
    const idResult = await client.query('SELECT MAX(orderid) FROM order_history');

    // Safely parse the MAX string mapping from row object arrays
    const maxId = idResult.rows[0] ? idResult.rows[0].max : null;
    const newOrderId = maxId ? parseInt(maxId, 10) + 1 : 1;

    const currentTime = new Date();
    const serverName = "Cashier Portal";
    const fallbackPhone = "000-000-0000";


    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const isFirstItemRow = (i === 0);
      const itemId = Number(item.id ?? item.itemid ?? item.drinkId);
      const drinkName = item.drink_name || item.item_name || item.drinkName;
      const menuRow = Number.isInteger(itemId) && itemId > 0
        ? await client.query('SELECT item_name, temperature, base_item_type, item_category FROM menu WHERE itemid = $1', [itemId])
        : await client.query('SELECT item_name, temperature, base_item_type, item_category FROM menu WHERE LOWER(item_name) = LOWER($1) LIMIT 1', [drinkName]);
      if (!menuRow.rows.length) throw new Error('Drink not found');
      const menuItem = menuRow.rows[0];
      const isFood = menuItem.item_category === 'food';
      const selectedToppings = isFood
        ? []
        : (Array.isArray(item.toppings)
          ? item.toppings
          : (Array.isArray(item.topping) ? item.topping : String(item.topping || '').split(',').map(value => value.trim()).filter(Boolean)));
      if (!isFood) {
        const quantity = Number(item.quantity);
        if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error('Invalid drink quantity');
        const size = String(item.size || '').toUpperCase();
        if (!['M', 'L'].includes(size)) throw new Error('Invalid drink selection');
        drinkCount += addDrinkInventoryNeeds(inventoryNeeds, menuItem, size, quantity, selectedToppings);
      }
      const customization = isFood
        ? noDrinkCustomization
        : drinkCustomization(menuItem.temperature, item, menuItem.base_item_type);
      const toppingLabel = selectedToppings.join(', ') || 'None';

      const insertQuery = `
        INSERT INTO order_history (
          orderid, item_cost_subtotal, phone_number, pay_type, time, 
          drink_name, topping, item_quantity, item_size, tips, tax, total, server, temperature, ice_level, sweetness_level
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      `;

      const values = [
        newOrderId,
        parseFloat((item.item_cost * item.quantity).toFixed(2)),
        fallbackPhone,
        payType,
        currentTime,
        drinkName,
        toppingLabel,
        item.quantity,
        isFood ? null : item.size,
        isFirstItemRow ? parseFloat(tip || 0) : null,
        isFirstItemRow ? parseFloat(tax || 0) : null,
        isFirstItemRow ? parseFloat(total || 0) : null,
        serverName, customization.temperature, customization.iceLevel, customization.sweetnessLevel
      ];

      await client.query(insertQuery, values);
    }
    addOrderPackagingNeeds(inventoryNeeds, drinkCount);
    await deductInventory(client, inventoryNeeds);

    const responseBody = { success: true, orderId: newOrderId };
    await saveOrderRequest(client, requestIdentity, 201, responseBody);
    await client.query('COMMIT');
    res.status(201).json(responseBody);
  } catch (err) {
    if (client) await client.query('ROLLBACK');
    console.error("Order processing pipeline failure:", err);
    const clientError = err.message?.startsWith('Insufficient stock') || err.message === 'Invalid drink quantity' || err.message === 'Invalid drink selection';
    res.status(clientError ? 400 : 500).json({ error: clientError ? err.message : 'Order processing pipeline failure' });
  } finally {
    client.release();
  }
});

// Helper: normalize date range for report queries
function reportDateRange(req) {
  const today = new Date().toISOString().slice(0, 10);
  const defaultStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const start = (req.query.start || req.query.startDate || defaultStart);
  const end = (req.query.end || req.query.endDate || today);
  return { start, end };
}

// POST API: Add a new menu item
app.post('/api/menu', async (req, res) => {
  const { item_name, item_cal, item_cost, item_category, base_item_type, temperature, description } = req.body || {};
  const isFoodOrTopping = item_category === 'topping' || item_category === 'food';
  if (!String(description || '').trim() || String(description).length > 500) return res.status(400).json({ error: 'Description must contain 1–500 characters' });
  if (!isFoodOrTopping && !['Hot', 'Iced', 'User Preference'].includes(temperature)) return res.status(400).json({ error: 'Select a valid temperature' });
  if (!item_name || !item_category) {
    return res.status(400).json({ error: 'item_name and item_category are required' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO menu (item_name, item_cal, item_cost, item_category, base_item_type, temperature, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [String(item_name).trim(), Number(item_cal) || 0, Number(item_cost) || 0, String(item_category).trim(), isFoodOrTopping ? null : (base_item_type ? String(base_item_type).trim() : null), isFoodOrTopping ? "none" : temperature, String(description).trim()]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Menu insert failure:', err);
    res.status(500).json({ error: 'Failed to add menu item' });
  }
});

// PUT API: Update an existing menu item
app.put('/api/menu/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid item id' });
  const { item_name, item_cal, item_cost, item_category, base_item_type, temperature, description } = req.body || {};
  const fields = [];
  const values = [];
  let idx = 1;
  if (item_name !== undefined) { fields.push(`item_name = $${idx++}`); values.push(String(item_name).trim()); }
  if (item_cal !== undefined) { fields.push(`item_cal = $${idx++}`); values.push(Number(item_cal) || 0); }
  if (item_cost !== undefined) { fields.push(`item_cost = $${idx++}`); values.push(Number(item_cost) || 0); }
  if (item_category !== undefined) { fields.push(`item_category = $${idx++}`); values.push(String(item_category).trim()); }
  if (base_item_type !== undefined) { fields.push(`base_item_type = $${idx++}`); values.push(base_item_type === null || base_item_type === '' ? null : String(base_item_type).trim()); }
  const isFoodOrTopping = item_category === 'topping' || item_category === 'food';
  if (temperature !== undefined && !['Hot', 'Iced', 'User Preference', 'none'].includes(temperature)) return res.status(400).json({ error: 'Invalid temperature' });
  if (temperature !== undefined) { fields.push(`temperature = $${idx++}`); values.push(isFoodOrTopping ? "none" : temperature); }
  else if (isFoodOrTopping) { fields.push(`temperature = $${idx++}`); values.push("none"); }
  if (description !== undefined) { if (!String(description).trim() || String(description).length > 500) return res.status(400).json({ error: 'Description must contain 1–500 characters' }); fields.push(`description = $${idx++}`); values.push(String(description).trim()); }
  if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });
  values.push(id);
  try {
    const result = await pool.query(`UPDATE menu SET ${fields.join(', ')} WHERE itemid = $${idx} RETURNING *`, values);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Menu item not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Menu update failure:', err);
    res.status(500).json({ error: 'Failed to update menu item' });
  }
});

// DELETE API: Remove a menu item
app.delete('/api/menu/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid item id' });
  try {
    const result = await pool.query('DELETE FROM menu WHERE itemid = $1 RETURNING itemid', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Menu item not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('Menu delete failure:', err);
    res.status(500).json({ error: 'Failed to delete menu item' });
  }
});

// GET API: Sales summary report
app.get('/api/reports/sales-summary', async (req, res) => {
  const { start, end } = reportDateRange(req);
  try {
    const result = await pool.query(
      `SELECT COUNT(DISTINCT orderid) AS orders,
              COALESCE(SUM(total) FILTER (WHERE total IS NOT NULL), 0) AS revenue,
              COALESCE(SUM(item_cost_subtotal), 0) AS item_revenue,
              COALESCE(SUM(tax) FILTER (WHERE tax IS NOT NULL), 0) AS tax,
              COALESCE(SUM(tips) FILTER (WHERE tips IS NOT NULL), 0) AS tips
       FROM order_history
       WHERE time::date BETWEEN $1::date AND $2::date`,
      [start, end]
    );
    const row = result.rows[0] || {};
    const orders = Number(row.orders) || 0;
    const revenue = Number(row.revenue) || 0;
    res.json({
      startDate: start,
      endDate: end,
      totalOrders: orders,
      totalRevenue: revenue,
      itemRevenue: Number(row.item_revenue) || 0,
      tax: Number(row.tax) || 0,
      tips: Number(row.tips) || 0,
      averageOrder: orders ? revenue / orders : 0,
    });
  } catch (err) {
    console.error('Sales summary failure:', err);
    res.status(500).json({ error: 'Failed to generate sales summary' });
  }
});

// GET API: Sales by day report (for visualization)
app.get('/api/reports/sales-by-day', async (req, res) => {
  const { start, end } = reportDateRange(req);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) ||
    start > end || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) {
    return res.status(400).json({ error: 'Please choose a valid date range.' });
  }
  try {
    const result = await pool.query(
      `SELECT TO_CHAR(days.day, 'YYYY-MM-DD') AS date,
              COUNT(DISTINCT orders.orderid) AS orders,
              COALESCE(SUM(orders.total), 0) AS revenue,
              COALESCE(SUM(orders.item_cost_subtotal), 0) AS item_revenue
       FROM generate_series($1::date, $2::date, INTERVAL '1 day') AS days(day)
       LEFT JOIN order_history orders ON orders.time::date = days.day::date
       GROUP BY days.day
       ORDER BY days.day`,
      [start, end]
    );
    res.json(result.rows.map(row => ({
      date: row.date,
      orders: Number(row.orders) || 0,
      revenue: Number(row.revenue) || 0,
      itemRevenue: Number(row.item_revenue) || 0,
    })));
  } catch (err) {
    console.error('Sales by day failure:', err);
    res.status(500).json({ error: 'Failed to generate sales by day report' });
  }
});

// GET API: Top selling items report
app.get('/api/reports/top-items', async (req, res) => {
  const { start, end } = reportDateRange(req);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);
  try {
    const result = await pool.query(
      `SELECT drink_name,
              COALESCE(SUM(item_quantity), 0) AS quantity,
              COALESCE(SUM(item_cost_subtotal), 0) AS revenue
       FROM order_history
       WHERE time::date BETWEEN $1::date AND $2::date
       GROUP BY drink_name
       ORDER BY quantity DESC
       LIMIT $3`,
      [start, end, limit]
    );
    res.json(result.rows.map(r => ({
      name: r.drink_name,
      quantity: Number(r.quantity) || 0,
      revenue: Number(r.revenue) || 0,
    })));
  } catch (err) {
    console.error('Top items failure:', err);
    res.status(500).json({ error: 'Failed to generate top items report' });
  }
});

// GET API: Payment method breakdown report
app.get('/api/reports/payment-methods', async (req, res) => {
  const { start, end } = reportDateRange(req);
  try {
    const result = await pool.query(
      `SELECT pay_type,
              COUNT(DISTINCT orderid) AS orders,
              COALESCE(SUM(total) FILTER (WHERE total IS NOT NULL), 0) AS revenue
       FROM order_history
       WHERE time::date BETWEEN $1::date AND $2::date
         AND LOWER(pay_type) NOT IN ('kiosk', 'counter')
       GROUP BY pay_type
       ORDER BY revenue DESC`,
      [start, end]
    );
    res.json(result.rows.map(r => ({
      payType: r.pay_type,
      orders: Number(r.orders) || 0,
      revenue: Number(r.revenue) || 0,
    })));
  } catch (err) {
    console.error('Payment methods failure:', err);
    res.status(500).json({ error: 'Failed to generate payment methods report' });
  }
});

// GET API: Employee/server performance report
app.get('/api/reports/employee-performance', async (req, res) => {
  const { start, end } = reportDateRange(req);
  try {
    const result = await pool.query(
      `SELECT server,
              COUNT(DISTINCT orderid) AS orders,
              COALESCE(SUM(total) FILTER (WHERE total IS NOT NULL), 0) AS revenue
       FROM order_history
       WHERE time::date BETWEEN $1::date AND $2::date
       GROUP BY server
       ORDER BY revenue DESC`,
      [start, end]
    );
    res.json(result.rows.map(r => ({
      server: r.server,
      orders: Number(r.orders) || 0,
      revenue: Number(r.revenue) || 0,
    })));
  } catch (err) {
    console.error('Employee performance failure:', err);
    res.status(500).json({ error: 'Failed to generate employee performance report' });
  }
});

// GET API: Inventory report
app.get('/api/reports/inventory', async (_req, res) => {
  try {
    const result = await pool.query('SELECT * FROM inventory ORDER BY supply_qty ASC, supply_name ASC');
    res.json(result.rows.map(r => ({
      supplyId: r.supply_id,
      name: r.supply_name,
      qty: Number(r.supply_qty) || 0,
      units: r.supply_order_units,
      cost: Number(r.supply_cost) || 0,
      changeType: r.change_type,
      recordedAt: r.recorded_at,
    })));
  } catch (err) {
    console.error('Inventory report failure:', err);
    res.status(500).json({ error: 'Failed to generate inventory report' });
  }
});

// Inventory mutations use a transaction so stock and audit history cannot diverge.
const inventoryFields = (body) => {
  const name = String(body.supply_name || '').trim();
  const units = String(body.supply_order_units || '').trim();
  const cost = Number(body.supply_cost);
  if (!name || name.length > 100 || !units || units.length > 50 || !Number.isFinite(cost) || cost < 0) throw new Error('Provide a valid supply name, units and nonnegative cost.');
  return { name, units, cost };
};
const validQty = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 && value !== '' && value != null;
async function inventoryTransaction(fn) {
  const client = await pool.connect();
  try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
  catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}
const inventoryFailure = (res, e) => { console.error('Inventory operation:', e); res.status(e.message?.includes('valid') || e.message?.includes('quantity') || e.message?.includes('stock') ? 400 : 500).json({ error: e.message }); };
app.get('/api/inventory', async (_req, res) => {
  try { const r = await pool.query('SELECT * FROM inventory WHERE is_active = TRUE ORDER BY supply_name'); res.json(r.rows); }
  catch (e) { inventoryFailure(res, e); }
});
app.post('/api/inventory', async (req, res) => {
  try {
    const f = inventoryFields(req.body); if (!validQty(req.body.supply_qty)) throw new Error('Invalid quantity');
    const row = await inventoryTransaction(async c => {
      const r = await c.query(`INSERT INTO inventory (supply_id,supply_name,supply_qty,supply_order_units,supply_cost,change_type,recorded_at,is_active) VALUES ((SELECT COALESCE(MAX(supply_id),0)+1 FROM inventory),$1,$2,$3,$4,'added item',NOW(),TRUE) RETURNING *`, [f.name, Number(req.body.supply_qty), f.units, f.cost]);
      await c.query(`INSERT INTO inventory_history(supply_id,quantity_change,quantity_after,change_type,recorded_at) VALUES ($1,$2,$2,'added item',NOW())`, [r.rows[0].supply_id, r.rows[0].supply_qty]); return r.rows[0];
    }); res.status(201).json(row);
  } catch (e) { inventoryFailure(res, e); }
});
app.put('/api/inventory/:id', async (req, res) => {
  try {
    const f = inventoryFields(req.body); const row = await inventoryTransaction(async c => {
      const r = await c.query(`UPDATE inventory SET supply_name=$1,supply_order_units=$2,supply_cost=$3,change_type='edited item',recorded_at=NOW() WHERE supply_id=$4 AND is_active=TRUE RETURNING *`, [f.name, f.units, f.cost, req.params.id]);
      if (!r.rowCount) throw new Error('Supply not found'); await c.query(`INSERT INTO inventory_history(supply_id,quantity_change,quantity_after,change_type,recorded_at) VALUES ($1,0,$2,'edited item',NOW())`, [req.params.id, r.rows[0].supply_qty]); return r.rows[0];
    }); res.json(row);
  } catch (e) { inventoryFailure(res, e); }
});
app.delete('/api/inventory/:id', async (req, res) => {
  try { await inventoryTransaction(async c => { const r = await c.query(`UPDATE inventory SET is_active=FALSE,change_type='deleted item',recorded_at=NOW() WHERE supply_id=$1 AND is_active=TRUE RETURNING supply_qty`, [req.params.id]); if (!r.rowCount) throw new Error('Supply not found'); await c.query(`INSERT INTO inventory_history(supply_id,quantity_change,quantity_after,change_type,recorded_at) VALUES ($1,0,$2,'deleted item',NOW())`, [req.params.id, r.rows[0].supply_qty]); }); res.json({ success: true }); } catch (e) { inventoryFailure(res, e); }
});
app.post('/api/inventory/:id/stock', async (req, res) => {
  try {
    const { action = 'restock', quantity } = req.body || {}; if (action !== 'restock' || !validQty(quantity)) throw new Error('Invalid restock quantity or action');
    const row = await inventoryTransaction(async c => {
      const locked = await c.query('SELECT * FROM inventory WHERE supply_id=$1 AND is_active=TRUE FOR UPDATE', [req.params.id]); if (!locked.rowCount) throw new Error('Supply not found');
      const old = locked.rows[0].supply_qty; const after = old + Number(quantity);
      const change = after - old;
      const updated = await c.query('UPDATE inventory SET supply_qty=$1,change_type=$2,recorded_at=NOW() WHERE supply_id=$3 RETURNING *', [after, action, req.params.id]);
      await c.query('INSERT INTO inventory_history(supply_id,quantity_change,quantity_after,change_type,recorded_at) VALUES ($1,$2,$3,$4,NOW())', [req.params.id, change, after, action]); return updated.rows[0];
    }); res.json(row);
  } catch (e) { inventoryFailure(res, e); }
});
app.get('/api/reports/inventory-history', async (req, res) => {
  try { const { start, end } = reportDateRange(req); const r = await pool.query(`SELECT h.history_id,h.supply_id,COALESCE(i.supply_name,'Deleted supply') AS supply_name,h.quantity_change,h.quantity_after,h.change_type,h.recorded_at FROM inventory_history h LEFT JOIN inventory i ON i.supply_id=h.supply_id WHERE h.recorded_at >= $1::date AND h.recorded_at < ($2::date + INTERVAL '1 day') ORDER BY h.recorded_at DESC,h.history_id DESC`, [start, end]); res.json(r.rows); } catch (e) { inventoryFailure(res, e); }
});

// Customer kiosk checkout (separate from the cashier endpoint)
app.post('/api/kiosk/orders', async (req, res) => {
  const { items, tip = 0, payType, discountAmount = 0 } = req.body || {};
  if (!['mobile', 'cash', 'card'].includes(payType)) return res.status(400).json({ error: 'Please select Mobile, Cash, or Card.' });
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) return res.status(400).json({ error: 'Please add a drink.' });
  const requestIdentity = getOrderRequestIdentity(req);
  if (!requestIdentity) return res.status(400).json({ error: 'A valid Idempotency-Key is required.' });
  const tipCents = Math.round(Number(tip) * 100);
  if (!Number.isSafeInteger(tipCents) || tipCents < 0 || tipCents > 100000) return res.status(400).json({ error: 'Invalid tip.' });
  const rawDiscountCents = Math.max(0, Math.round(Number(discountAmount || 0) * 100));
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [3312026]);
    if (await replayOrderRequest(client, requestIdentity, res)) return;
    const idResult = await client.query('SELECT COALESCE(MAX(orderid), 0) AS max_id FROM order_history');
    const orderId = Number(idResult.rows[0].max_id) + 1;
    let subtotalCents = 0;
    let drinkCount = 0;
    const inventoryNeeds = createInventoryNeeds();
    const lines = [];
    for (const item of items) {
      const drinkId = Number(item.drinkId), quantity = Number(item.quantity);
      const size = item.size;
      const rawToppingIds = Array.isArray(item.toppingIds) ? item.toppingIds : (item.toppingId == null ? [] : [item.toppingId]);
      const toppingIds = [...new Set(rawToppingIds.map(Number))];
      if (!Number.isSafeInteger(drinkId) || drinkId < 1 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100 || toppingIds.some(id => !Number.isSafeInteger(id) || id < 1)) throw new Error('Invalid drink selection');
      const drinkResult = await client.query("SELECT item_name, item_cost, temperature, base_item_type, item_category FROM menu WHERE itemid = $1 AND item_category IN ('base_drink', 'seasonal_drink', 'food')", [drinkId]);
      if (!drinkResult.rows.length) throw new Error('Drink not found');
      const drink = drinkResult.rows[0];
      const isFood = drink.item_category === 'food';
      if (isFood && toppingIds.length) throw new Error('Toppings are not available for food');
      if (!isFood && !['M', 'L'].includes(size)) throw new Error('Invalid drink selection');
      const customization = isFood ? noDrinkCustomization : drinkCustomization(drink.temperature, item, drink.base_item_type);
      let toppingNames = [], toppingCents = 0;
      if (!isFood) {
        for (const toppingId of toppingIds) {
          const toppingResult = await client.query("SELECT item_name, item_cost FROM menu WHERE itemid = $1 AND item_category = 'topping'", [toppingId]);
          if (!toppingResult.rows.length) throw new Error('Topping not found');
          toppingNames.push(toppingResult.rows[0].item_name);
          toppingCents += Math.round(Number(toppingResult.rows[0].item_cost) * 100);
        }
      }
      const toppingName = toppingNames.length ? toppingNames.join(', ') : 'None';
      if (!isFood) {
        drinkCount += addDrinkInventoryNeeds(inventoryNeeds, drink, size, quantity, toppingNames);
      }
      const lineCents = (Math.round(Number(drink.item_cost) * 100) + toppingCents + (!isFood && size === 'L' ? 50 : 0)) * quantity;
      if (!Number.isSafeInteger(lineCents) || lineCents < 0) throw new Error('Invalid price');
      subtotalCents += lineCents;
      lines.push({ drinkName: drink.item_name, toppingName, quantity, size: isFood ? null : size, lineSubtotal: lineCents / 100, ...customization });
    }
    const taxCents = Math.round(subtotalCents * 0.0825);
    const appliedDiscountCents = Math.min(rawDiscountCents, subtotalCents + taxCents);
    const totalCents = Math.max(0, subtotalCents + taxCents - appliedDiscountCents + tipCents);
    addOrderPackagingNeeds(inventoryNeeds, drinkCount);
    await deductInventory(client, inventoryNeeds);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], last = i === lines.length - 1;
      await client.query(`INSERT INTO order_history (orderid, item_cost_subtotal, phone_number, pay_type, time, drink_name, topping, item_quantity, item_size, tips, tax, total, server, temperature, ice_level, sweetness_level)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [orderId, line.lineSubtotal, '000-000-0000', payType, new Date(), line.drinkName, line.toppingName, line.quantity, line.size, last ? tipCents / 100 : null, last ? taxCents / 100 : null, last ? totalCents / 100 : null, 'customer-kiosk', line.temperature, line.iceLevel, line.sweetnessLevel]);
    }
    const responseBody = {
      success: true,
      orderId,
      items: lines,
      subtotal: subtotalCents / 100,
      tax: taxCents / 100,
      discountAmount: appliedDiscountCents / 100,
      tip: tipCents / 100,
      total: totalCents / 100
    };
    await saveOrderRequest(client, requestIdentity, 201, responseBody);
    await client.query('COMMIT');
    res.status(201).json(responseBody);
  } catch (error) {
    if (client) await client.query('ROLLBACK');
    console.error('Kiosk order error:', error);
    const clientErrors = ['Invalid drink selection', 'Drink not found', 'Topping not found', 'Toppings are not available for food', 'Invalid price', 'Invalid temperature selection', 'Invalid sweetness level', 'Invalid ice level'];
    const isClientError = clientErrors.includes(error.message) || error.message?.startsWith('Insufficient stock');
    res.status(isClientError ? 400 : 500).json({ error: isClientError ? error.message : 'Unable to save kiosk order' });
  } finally { if (client) client.release(); }
});


// GET API: List employees for the manager dashboard
app.get(['/api/employees', '/api/employee', '/api/employees/list', '/api/staff'], async (_req, res) => {
  try {
    const result = await pool.query('SELECT id, first_name, last_name, role, phone_number, email, user_name FROM employees ORDER BY id ASC');
    res.json(result.rows);
  } catch (err) {
    console.error('Employees fetch failure:', err);
    res.status(500).json({ error: 'Failed to retrieve employees' });
  }
});

// Employee management: add, edit, and delete
function employeePayload(body) {
  const fields = ["first_name", "last_name", "role", "phone_number", "email", "user_name"];
  const values = Object.fromEntries(fields.map(key => [key, String(body?.[key] ?? "").trim()]));
  if (!values.first_name || !values.last_name || !values.role || !values.user_name) {
    return { error: "First name, last name, role, and username are required." };
  }
  if (!["employee", "manager"].includes(values.role.toLowerCase())) {
    return { error: "Role must be employee or manager." };
  }
  values.role = values.role.toLowerCase();
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
    return { error: "Enter a valid email address." };
  }
  return { values };
}

app.post("/api/employees", async (req, res) => {
  const { values, error } = employeePayload(req.body);
  if (error) return res.status(400).json({ error });
  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [3312027]);
    const duplicate = await client.query(
      "SELECT id FROM employees WHERE LOWER(user_name) = LOWER($1) LIMIT 1", [values.user_name]
    );
    if (duplicate.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "That username is already in use." });
    }
    const next = await client.query("SELECT COALESCE(MAX(id), 0) + 1 AS id FROM employees");
    const result = await client.query(
      `INSERT INTO employees (id, first_name, last_name, role, phone_number, email, user_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, first_name, last_name, role, phone_number, email, user_name`,
      [next.rows[0].id, values.first_name, values.last_name, values.role,
      values.phone_number, values.email, values.user_name]
    );
    await client.query("COMMIT");
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => { });
    console.error("Employee add failed:", err);
    res.status(500).json({ error: "Failed to add employee." });
  } finally {
    if (client) client.release();
  }
});

app.put("/api/employees/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid employee ID." });
  const { values, error } = employeePayload(req.body);
  if (error) return res.status(400).json({ error });
  try {
    const duplicate = await pool.query(
      "SELECT id FROM employees WHERE LOWER(user_name) = LOWER($1) AND id <> $2 LIMIT 1",
      [values.user_name, id]
    );
    if (duplicate.rowCount) return res.status(409).json({ error: "That username is already in use." });
    const result = await pool.query(
      `UPDATE employees SET first_name=$1, last_name=$2, role=$3, phone_number=$4,
       email=$5, user_name=$6 WHERE id=$7
       RETURNING id, first_name, last_name, role, phone_number, email, user_name`,
      [values.first_name, values.last_name, values.role, values.phone_number,
      values.email, values.user_name, id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Employee not found." });
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Employee update failed:", err);
    res.status(500).json({ error: "Failed to update employee." });
  }
});

app.delete("/api/employees/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid employee ID." });
  try {
    const result = await pool.query("DELETE FROM employees WHERE id=$1 RETURNING id", [id]);
    if (!result.rowCount) return res.status(404).json({ error: "Employee not found." });
    res.json({ success: true });
  } catch (err) {
    console.error("Employee delete failed:", err);
    res.status(500).json({ error: "Failed to delete employee. It may be referenced by another record." });
  }
});

// Unknown API requests must return JSON, not the SPA HTML document.
app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found' }));

// Fallback static resource router pipeline layer
app.use(express.static(buildDirectory));
app.get(/.*/, (_request, response) => {
  response.sendFile(path.join(buildDirectory, "index.html"));
});

(async () => {
  try {
    await ensureOrderIdempotencyTable();
  } catch (err) {
    console.error('Order idempotency table setup failed:', err.message);
  }
  try {
    await ensureRewardsTable();
  } catch (err) {
    console.error('Rewards table setup failed:', err.message);
  }
  try {
    await pool.query("SELECT setval('menu_itemid_seq', (SELECT COALESCE(MAX(itemid),0) FROM menu))");
  } catch (err) {
    console.error('Sequence sync warning:', err.message);
  }
  try {
    await pool.query(
      `CREATE TABLE IF NOT EXISTS customer_order_links (
        google_sub TEXT NOT NULL,
        order_id BIGINT NOT NULL,
        linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (google_sub, order_id)
      )`
    );
    await pool.query(
      'CREATE INDEX IF NOT EXISTS customer_order_links_order_id_idx ON customer_order_links (order_id)'
    );
  } catch (err) {
    console.error('Customer order history setup failed:', err.message);
  }
  app.listen(port, () => {
    console.log(`Pearl Garden backend server is listening on port ${port}`);
  });
})();
