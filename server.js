import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pkg from 'pg';
const { Pool } = pkg;

const app = express();
const port = process.env.PORT || 3000;
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const buildDirectory = path.join(currentDirectory, "dist");

app.use(express.json());

// PostgreSQL Connection Pool Configuration Matrix
const pool = new Pool({
  host: 'csce-315-db.engr.tamu.edu',
  port: 5432,
  database: 'squad_12_db',
  user: 'squad_12',
  password: 'Boba26$$$$',
  ssl: {
    rejectUnauthorized: false
  }
});

// Health check checkpoint
app.get("/api/health", (_request, response) => {
  response.json({ status: "ok" });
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

      res.json({ drinks, toppings });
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

// POST API: Finalizes item orders inside a safe transaction boundary
app.post('/api/orders', async (req, res) => {
  const { items, subtotal, tax, tip, total, payType } = req.body;
  if (!["mobile", "cash", "card"].includes(payType)) {
    return res.status(400).json({ error: "Please select Mobile, Cash, or Card." });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "Please add a drink." });
  }
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [3312026]);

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

      const insertQuery = `
        INSERT INTO order_history (
          orderid, item_cost_subtotal, phone_number, pay_type, time, 
          drink_name, topping, item_quantity, item_size, tips, tax, total, server
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      `;

      const values = [
        newOrderId,
        parseFloat((item.item_cost * item.quantity).toFixed(2)),
        fallbackPhone,
        payType,
        currentTime,
        item.drink_name || item.item_name,
        (Array.isArray(item.toppings) ? item.toppings : (Array.isArray(item.topping) ? item.topping : [item.topping])).filter(Boolean).join(', ') || 'None',
        item.quantity,
        item.size,
        isFirstItemRow ? parseFloat(tip || 0) : null,
        isFirstItemRow ? parseFloat(tax || 0) : null,
        isFirstItemRow ? parseFloat(total || 0) : null,
        serverName
      ];

      await client.query(insertQuery, values);
    }

    await client.query('COMMIT');
    res.status(201).json({ success: true, orderId: newOrderId });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error("Order processing pipeline failure:", err);
    res.status(500).json({ error: 'Order processing pipeline failure' });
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
  if (!String(description || '').trim() || String(description).length > 500) return res.status(400).json({error:'Description must contain 1–500 characters'});
  if (item_category !== 'topping' && !['Hot','Iced','User Preference'].includes(temperature)) return res.status(400).json({ error: 'Select a valid temperature' });
  if (!item_name || !item_category) {
    return res.status(400).json({ error: 'item_name and item_category are required' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO menu (item_name, item_cal, item_cost, item_category, base_item_type, temperature, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [String(item_name).trim(), Number(item_cal) || 0, Number(item_cost) || 0, String(item_category).trim(), base_item_type ? String(base_item_type).trim() : null, item_category === "topping" ? "none" : temperature, String(description).trim()]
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
  if (temperature !== undefined && !['Hot','Iced','User Preference','none'].includes(temperature)) return res.status(400).json({ error: 'Invalid temperature' });
  if (temperature !== undefined) { fields.push(`temperature = $${idx++}`); values.push(item_category === "topping" ? "none" : temperature); }
  if (description !== undefined) { if (!String(description).trim() || String(description).length > 500) return res.status(400).json({error:'Description must contain 1–500 characters'}); fields.push(`description = $${idx++}`); values.push(String(description).trim()); }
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
  return {name, units, cost};
};
const validQty = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 && value !== '' && value != null;
async function inventoryTransaction(fn) {
  const client = await pool.connect();
  try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
  catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}
const inventoryFailure = (res, e) => { console.error('Inventory operation:',e); res.status(e.message?.includes('valid') || e.message?.includes('quantity') || e.message?.includes('stock') ? 400 : 500).json({error:e.message}); };
app.get('/api/inventory', async (_req,res) => {
  try { const r=await pool.query('SELECT * FROM inventory WHERE is_active = TRUE ORDER BY supply_name'); res.json(r.rows); }
  catch(e){inventoryFailure(res,e);}
});
app.post('/api/inventory', async (req,res) => {
  try {
    const f=inventoryFields(req.body); if(!validQty(req.body.supply_qty)) throw new Error('Invalid quantity');
    const row=await inventoryTransaction(async c=>{
      const r=await c.query(`INSERT INTO inventory (supply_id,supply_name,supply_qty,supply_order_units,supply_cost,change_type,recorded_at,is_active) VALUES ((SELECT COALESCE(MAX(supply_id),0)+1 FROM inventory),$1,$2,$3,$4,'added item',NOW(),TRUE) RETURNING *`,[f.name,Number(req.body.supply_qty),f.units,f.cost]);
      await c.query(`INSERT INTO inventory_history(supply_id,quantity_change,quantity_after,change_type,recorded_at) VALUES ($1,$2,$2,'added item',NOW())`,[r.rows[0].supply_id,r.rows[0].supply_qty]); return r.rows[0];
    }); res.status(201).json(row);
  } catch(e){inventoryFailure(res,e);}
});
app.put('/api/inventory/:id',async(req,res)=>{
  try { const f=inventoryFields(req.body); const row=await inventoryTransaction(async c=>{
    const r=await c.query(`UPDATE inventory SET supply_name=$1,supply_order_units=$2,supply_cost=$3,change_type='edited item',recorded_at=NOW() WHERE supply_id=$4 AND is_active=TRUE RETURNING *`,[f.name,f.units,f.cost,req.params.id]);
    if(!r.rowCount) throw new Error('Supply not found'); await c.query(`INSERT INTO inventory_history(supply_id,quantity_change,quantity_after,change_type,recorded_at) VALUES ($1,0,$2,'edited item',NOW())`,[req.params.id,r.rows[0].supply_qty]); return r.rows[0]; }); res.json(row);
  }catch(e){inventoryFailure(res,e);}
});
app.delete('/api/inventory/:id',async(req,res)=>{
  try {await inventoryTransaction(async c=>{ const r=await c.query(`UPDATE inventory SET is_active=FALSE,change_type='deleted item',recorded_at=NOW() WHERE supply_id=$1 AND is_active=TRUE RETURNING supply_qty`,[req.params.id]); if(!r.rowCount) throw new Error('Supply not found'); await c.query(`INSERT INTO inventory_history(supply_id,quantity_change,quantity_after,change_type,recorded_at) VALUES ($1,0,$2,'deleted item',NOW())`,[req.params.id,r.rows[0].supply_qty]); }); res.json({success:true});}catch(e){inventoryFailure(res,e);}
});
app.post('/api/inventory/:id/stock',async(req,res)=>{
  try {const {action,quantity}=req.body||{}; if(!['usage','restock'].includes(action)||!validQty(quantity)) throw new Error('Invalid stock quantity or action');
    const row=await inventoryTransaction(async c=>{
      const locked=await c.query('SELECT * FROM inventory WHERE supply_id=$1 AND is_active=TRUE FOR UPDATE',[req.params.id]); if(!locked.rowCount) throw new Error('Supply not found');
      const old=locked.rows[0].supply_qty; const after=action==='restock'?old+Number(quantity):Number(quantity);
      if(action==='usage' && after>old) throw new Error('Stock count cannot exceed current quantity; use Restock');
      const change=after-old;
      const updated=await c.query('UPDATE inventory SET supply_qty=$1,change_type=$2,recorded_at=NOW() WHERE supply_id=$3 RETURNING *',[after,action,req.params.id]);
      await c.query('INSERT INTO inventory_history(supply_id,quantity_change,quantity_after,change_type,recorded_at) VALUES ($1,$2,$3,$4,NOW())',[req.params.id,change,after,action]);return updated.rows[0];
    });res.json(row);
  }catch(e){inventoryFailure(res,e);}
});
app.get('/api/reports/inventory-history',async(req,res)=>{
  try {const {start,end}=reportDateRange(req); const r=await pool.query(`SELECT h.history_id,h.supply_id,COALESCE(i.supply_name,'Deleted supply') AS supply_name,h.quantity_change,h.quantity_after,h.change_type,h.recorded_at FROM inventory_history h LEFT JOIN inventory i ON i.supply_id=h.supply_id WHERE h.recorded_at >= $1::date AND h.recorded_at < ($2::date + INTERVAL '1 day') ORDER BY h.recorded_at DESC,h.history_id DESC`,[start,end]);res.json(r.rows);}catch(e){inventoryFailure(res,e);}
});

// Customer kiosk checkout (separate from the cashier endpoint)
app.post('/api/kiosk/orders', async (req, res) => {
  const { items, tip = 0, payType } = req.body || {};
  if (!['mobile', 'cash', 'card'].includes(payType)) return res.status(400).json({ error: 'Please select Mobile, Cash, or Card.' });
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) return res.status(400).json({ error: 'Please add a drink.' });
  const tipCents = Math.round(Number(tip) * 100);
  if (!Number.isSafeInteger(tipCents) || tipCents < 0 || tipCents > 100000) return res.status(400).json({ error: 'Invalid tip.' });
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [3312026]);
    const idResult = await client.query('SELECT COALESCE(MAX(orderid), 0) AS max_id FROM order_history');
    const orderId = Number(idResult.rows[0].max_id) + 1;
    let subtotalCents = 0;
    const lines = [];
    for (const item of items) {
      const drinkId = Number(item.drinkId), quantity = Number(item.quantity);
      const size = item.size;
      const rawToppingIds = Array.isArray(item.toppingIds) ? item.toppingIds : (item.toppingId == null ? [] : [item.toppingId]);
      const toppingIds = [...new Set(rawToppingIds.map(Number))];
      if (!Number.isSafeInteger(drinkId) || drinkId < 1 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100 || !['M','L'].includes(size) || toppingIds.some(id => !Number.isSafeInteger(id) || id < 1)) throw new Error('Invalid drink selection');
      const drinkResult = await client.query("SELECT item_name, item_cost FROM menu WHERE itemid = $1 AND item_category IN ('base_drink', 'seasonal_drink')", [drinkId]);
      if (!drinkResult.rows.length) throw new Error('Drink not found');
      const drink = drinkResult.rows[0];
      let toppingNames = [], toppingCents = 0;
      for (const toppingId of toppingIds) {
        const toppingResult = await client.query("SELECT item_name, item_cost FROM menu WHERE itemid = $1 AND item_category = 'topping'", [toppingId]);
        if (!toppingResult.rows.length) throw new Error('Topping not found');
        toppingNames.push(toppingResult.rows[0].item_name);
        toppingCents += Math.round(Number(toppingResult.rows[0].item_cost) * 100);
      }
      const toppingName = toppingNames.length ? toppingNames.join(', ') : 'None';
      const lineCents = (Math.round(Number(drink.item_cost) * 100) + toppingCents + (size === 'L' ? 50 : 0)) * quantity;
      if (!Number.isSafeInteger(lineCents) || lineCents < 0) throw new Error('Invalid price');
      subtotalCents += lineCents;
      lines.push({ drinkName: drink.item_name, toppingName, quantity, size, lineSubtotal: lineCents / 100 });
    }
    const taxCents = Math.round(subtotalCents * 0.0825);
    const totalCents = subtotalCents + taxCents + tipCents;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], last = i === lines.length - 1;
      await client.query(`INSERT INTO order_history (orderid, item_cost_subtotal, phone_number, pay_type, time, drink_name, topping, item_quantity, item_size, tips, tax, total, server)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [orderId, line.lineSubtotal, '000-000-0000', payType, new Date(), line.drinkName, line.toppingName, line.quantity, line.size, last ? tipCents/100 : null, last ? taxCents/100 : null, last ? totalCents/100 : null, 'customer-kiosk']);
    }
    await client.query('COMMIT');
    res.status(201).json({ success: true, orderId, items: lines, subtotal: subtotalCents/100, tax: taxCents/100, tip: tipCents/100, total: totalCents/100 });
  } catch (error) {
    if (client) await client.query('ROLLBACK');
    console.error('Kiosk order error:', error);
    res.status(['Invalid drink selection','Drink not found','Topping not found','Invalid price'].includes(error.message) ? 400 : 500).json({ error: ['Invalid drink selection','Drink not found','Topping not found','Invalid price'].includes(error.message) ? error.message : 'Unable to save kiosk order' });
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

// Unknown API requests must return JSON, not the SPA HTML document.
app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found' }));

// Fallback static resource router pipeline layer
app.use(express.static(buildDirectory));
app.get(/.*/, (_request, response) => {
  response.sendFile(path.join(buildDirectory, "index.html"));
});

(async () => {
  try {
    await pool.query("SELECT setval('menu_itemid_seq', (SELECT COALESCE(MAX(itemid),0) FROM menu))");
  } catch (err) {
    console.error('Sequence sync warning:', err.message);
  }
  app.listen(port, () => {
    console.log(`Pearl Garden backend server is listening on port ${port}`);
  });
})();
