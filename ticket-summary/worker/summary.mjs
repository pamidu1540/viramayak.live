// SPDX-License-Identifier: MPL-2.0
const CATEGORY_IDS = ["cat_std", "cat_gen", "cat_prem", "cat_vip", "cat_pos_200"];
const CHANNELS = ["POS Cash", "POS Card", "POS Complimentary", "Online"];
const MAX_DAYS = 366;

// A single SELECT provides a consistent ledger observation. No visitor-supplied SQL or filters.
export const SUMMARY_SQL = `
WITH
clock AS (SELECT datetime(?1) AS cutoff),
period AS (
  SELECT cutoff, date(cutoff, '+330 minutes') AS today,
    datetime(date(cutoff, '+330 minutes'), '-330 minutes') AS today_start,
    datetime(date(cutoff, '+330 minutes'), '-1 day', '-330 minutes') AS yesterday_start,
    datetime(cutoff, '-1 day') AS previous_cutoff
  FROM clock
),
ticket_totals AS (
  SELECT order_id, count(*) AS units,
    sum(CASE WHEN unit_price > 0 THEN 1 ELSE 0 END) AS paid_units,
    sum(CASE WHEN unit_price IS NULL OR unit_price < 0 OR category_id NOT IN ('cat_std','cat_gen','cat_prem','cat_vip','cat_pos_200') THEN 1 ELSE 0 END) AS bad_units
  FROM issued_tickets GROUP BY order_id
),
item_totals AS (SELECT order_id, sum(quantity) AS units FROM order_items GROUP BY order_id),
ticket_categories_per_order AS (
  SELECT order_id, category_id, count(*) AS units FROM issued_tickets GROUP BY order_id, category_id
),
item_categories_per_order AS (
  SELECT order_id, category_id, sum(quantity) AS units FROM order_items GROUP BY order_id, category_id
),
approved AS (
  SELECT o.id, o.quantity, o.amount_due,
    CAST(round(o.amount_due * 100) AS INTEGER) AS cents,
    datetime(coalesce(o.verified_at, o.updated_at)) AS completed_at,
    date(coalesce(o.verified_at, o.updated_at), '+330 minutes') AS day,
    CAST(strftime('%H', coalesce(o.verified_at, o.updated_at), '+330 minutes') AS INTEGER) AS hour,
    lower(trim(coalesce(o.reviewed_by, ''))) AS staff_key,
    CASE
      WHEN o.clerk_user_id = 'pos_box_office' AND o.bank_tx_ref = 'POS_CASH' THEN 'POS Cash'
      WHEN o.clerk_user_id = 'pos_box_office' AND o.bank_tx_ref = 'POS_CARD' THEN 'POS Card'
      WHEN o.clerk_user_id = 'pos_box_office' AND o.bank_tx_ref = 'POS_COMPLIMENTARY' THEN 'POS Complimentary'
      WHEN o.clerk_user_id <> 'pos_box_office' AND trim(coalesce(o.slip_r2_key,'')) <> '' THEN 'Online'
      ELSE 'Unknown'
    END AS channel,
    coalesce(t.units, 0) AS issued_units,
    coalesce(t.paid_units, 0) AS paid_units,
    coalesce(t.bad_units, 0) AS bad_units,
    coalesce(i.units, 0) AS item_units,
    o.status
  FROM orders o
  LEFT JOIN ticket_totals t ON t.order_id = o.id
  LEFT JOIN item_totals i ON i.order_id = o.id
  WHERE o.status = 'APPROVED'
    AND o.amount_due >= 0
),
facts AS (SELECT a.* FROM approved a, period p WHERE a.completed_at <= p.cutoff),
daily AS (
  SELECT day, channel,
    count(*) AS orders,
    sum(paid_units) AS tickets,
    sum(issued_units - paid_units) AS complimentary,
    sum(cents) AS cents
  FROM facts GROUP BY day, channel
),
categories AS (
  SELECT f.day, t.category_id, sum(CASE WHEN t.unit_price > 0 THEN 1 ELSE 0 END) AS tickets,
    sum(CASE WHEN t.unit_price = 0 THEN 1 ELSE 0 END) AS complimentary
  FROM facts f JOIN issued_tickets t ON t.order_id = f.id
  GROUP BY f.day, t.category_id
),
people AS (
  SELECT day, CASE WHEN channel = 'Online' THEN 'verifiers' ELSE 'operators' END AS role,
    staff_key,
    count(*) AS orders,
    sum(paid_units) AS tickets,
    sum(issued_units - paid_units) AS complimentary,
    sum(cents) AS cents
  FROM facts GROUP BY day, role, staff_key
),
hourly AS (
  SELECT day, hour, channel,
    count(*) AS orders,
    sum(paid_units) AS tickets,
    sum(issued_units - paid_units) AS complimentary,
    sum(cents) AS cents
  FROM facts, period p WHERE completed_at >= p.yesterday_start GROUP BY day, hour, channel
)
SELECT json_object(
  'reportDate', p.today,
  'historyStart', coalesce((SELECT min(date(created_at, '+330 minutes')) FROM orders), p.today),
  'awaitingReview', (SELECT count(*) FROM orders WHERE status = 'UNDER_REVIEW'
    AND clerk_user_id <> 'pos_box_office' AND trim(coalesce(slip_r2_key, '')) <> ''),
  'previousCents', coalesce((SELECT sum(cents) FROM facts WHERE completed_at >= p.yesterday_start AND completed_at <= p.previous_cutoff), 0),
  'layout', (SELECT json_group_array(json_object('id', id, 'label', name, 'capacity', total_seats, 'active', is_active))
    FROM ticket_categories WHERE id IN ('cat_std','cat_gen','cat_prem','cat_vip','cat_pos_200')),
  'daily', (SELECT json_group_array(json_object('day', day, 'channel', channel, 'orders', orders, 'tickets', tickets, 'complimentary', complimentary, 'cents', cents)) FROM daily),
  'categories', (SELECT json_group_array(json_object('day', day, 'id', category_id, 'tickets', tickets, 'complimentary', complimentary)) FROM categories),
  'people', (SELECT json_group_array(json_object('day', day, 'role', role, 'key', staff_key, 'orders', orders, 'tickets', tickets, 'complimentary', complimentary, 'cents', cents)) FROM people),
  'hourly', (SELECT json_group_array(json_object('day', day, 'hour', hour, 'channel', channel, 'orders', orders, 'tickets', tickets, 'complimentary', complimentary, 'cents', cents)) FROM hourly),
  'badOrders', (SELECT count(*) FROM approved WHERE channel = 'Unknown' OR completed_at IS NULL OR completed_at > p.cutoff
    OR quantity < 1 OR issued_units <> quantity OR item_units <> quantity OR bad_units > 0
    OR (channel = 'POS Complimentary' AND (cents <> 0 OR paid_units <> 0))
    OR (channel <> 'POS Complimentary' AND (cents <= 0 OR paid_units < 1))),
  'badCategoryCounts', (SELECT count(*) FROM approved a WHERE status = 'APPROVED' AND (EXISTS (
      SELECT 1 FROM ticket_categories_per_order t LEFT JOIN item_categories_per_order i
        ON t.order_id = i.order_id AND t.category_id = i.category_id
      WHERE t.order_id = a.id AND (i.units IS NULL OR i.units <> t.units)
    ) OR EXISTS (
      SELECT 1 FROM item_categories_per_order i LEFT JOIN ticket_categories_per_order t
        ON t.order_id = i.order_id AND t.category_id = i.category_id
      WHERE i.order_id = a.id AND t.units IS NULL
    ))),
  'negativeOrders', (SELECT count(*) FROM orders WHERE status = 'APPROVED' AND (amount_due IS NULL OR amount_due < 0)),
  'orphanTickets', (SELECT count(*) FROM issued_tickets t LEFT JOIN orders o ON o.id = t.order_id WHERE o.id IS NULL)
) AS payload FROM period p`;

function fail(reason) {
  // Diagnostics contain only bounded codes, never staff identities or source records.
  console.error(JSON.stringify({ event: "sales_collection_unavailable", reason }));
  throw new Error("Sales summary unavailable");
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function validCents(value) {
  return Number.isSafeInteger(value);
}

function shiftDate(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function validDate(date) {
  return (
    typeof date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(`${date}T12:00:00Z`)) &&
    shiftDate(date, 0) === date
  );
}

async function readInventory(binding, layout) {
  if (!binding) fail("inventory_binding_missing");
  const controller = new AbortController();
  let timer;
  let rows;
  try {
    const read = async () => {
      const response = await binding.fetch("https://summary-inventory/categories", { signal: controller.signal });
      if (!response.ok) throw new Error("Inventory unavailable");
      return (await response.json()).categories;
    };
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Inventory timeout"));
      }, 5_000);
    });
    rows = await Promise.race([read(), deadline]);
  } catch {
    fail("inventory_coordinator");
  } finally {
    clearTimeout(timer);
  }
  if (!Array.isArray(rows)) fail("inventory_categories");
  const live = new Map(rows.map(row => [row?.id, row]));
  if (live.size !== rows.length) fail("inventory_categories");
  const categories = layout.map((row) => {
    const stock = live.get(row.id);
    const capacity = stock ? stock.total_seats : row.capacity;
    const remainingSeats = stock ? stock.available_seats : row.active === 0 ? 0 : null;
    if (!count(capacity) || !count(remainingSeats) || remainingSeats > capacity) fail("inventory_categories");
    return { id: row.id, capacity, remainingSeats };
  });
  return {
    observedAt: new Date().toISOString(),
    inventory: {
      capacity: categories.reduce((total, row) => total + row.capacity, 0),
      remainingSeats: categories.reduce((total, row) => total + row.remainingSeats, 0),
      categories,
    },
  };
}

function staffMap(value) {
  // Resolve staff labels from private configuration; never bundle personal identities.
  const result = new Map();
  if (!value) return result;
  const entries = JSON.parse(value);
  if (
    !entries ||
    typeof entries !== "object" ||
    Array.isArray(entries) ||
    Object.keys(entries).length > 100
  )
    fail("staff_configuration");
  for (const [key, name] of Object.entries(entries)) {
    if (typeof name !== "string" || !name.trim() || name.length > 80 || name.includes("@"))
      fail("staff_configuration");
    result.set(key.trim().toLowerCase(), name.trim());
  }
  return result;
}

function assertTotals(days) {
  const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
  for (const day of days) {
    const online = day.channels.find(row => row.label === "Online"),
      pos = day.channels.filter(row => row.label !== "Online");
    if (sum(day.categories, "paidTickets") !== day.paidTickets || sum(day.categories, "complimentaryTickets") !== day.complimentaryTickets) fail("category_reconciliation");
    for (const [people, channels] of [
      [day.verifiers, [online]],
      [day.operators, pos],
    ]) {
      for (const field of ["approvedOrders", "paidTickets", "complimentaryTickets"]) {
        if (sum(people, field) !== sum(channels, field)) fail("staff_reconciliation");
      }
      if (Math.abs(sum(people, "sales") - sum(channels, "sales")) > 0.01) fail("staff_revenue");
    }
  }
}

export async function collectSummary(env) {
  if (!env.DB) fail("bindings_missing");
  const salesCutoffAt = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
  // Prefer the primary for a current observation, even when read replicas are enabled.
  const database = env.DB.withSession("first-primary");
  const row = await database.prepare(SUMMARY_SQL).bind(salesCutoffAt).first();
  if (!row || typeof row.payload !== "string" || row.payload.length > 1024 * 1024)
    fail("ledger_shape");
  const source = JSON.parse(row.payload);
  for (const key of ["badOrders", "badCategoryCounts", "negativeOrders", "orphanTickets"]) {
    if (!count(source[key]) || source[key] !== 0) fail(key);
  }
  if (
    !validDate(source.historyStart) ||
    !validDate(source.reportDate) ||
    source.historyStart > source.reportDate ||
    !count(source.awaitingReview) ||
    !validCents(source.previousCents)
  )
    fail("ledger_dates");
  const totalDays =
    Math.round((Date.parse(source.reportDate) - Date.parse(source.historyStart)) / 86400000) + 1;
  if (totalDays < 1 || totalDays > MAX_DAYS) fail("history_limit");
  if (
    !Array.isArray(source.layout) ||
    source.layout.length < 4 || source.layout.length > CATEGORY_IDS.length ||
    new Set(source.layout.map((row) => row.id)).size !== source.layout.length ||
    !CATEGORY_IDS.slice(0, 4).every(id => source.layout.some(row => row.id === id))
  )
    fail("category_layout");
  for (const row of source.layout) {
    if (
      !CATEGORY_IDS.includes(row.id) ||
      !count(row.capacity) ||
      typeof row.label !== "string" ||
      !row.label.trim() ||
      row.label.length > 60
    )
      fail("category_layout");
  }
  source.layout.sort((a, b) => CATEGORY_IDS.indexOf(a.id) - CATEGORY_IDS.indexOf(b.id));
  for (const key of ["daily", "categories", "people", "hourly"]) {
    if (!Array.isArray(source[key]) || source[key].length > 100000) fail("aggregate_shape");
  }
  const days = Array.from({ length: totalDays }, (_, index) => ({
    date: shiftDate(source.historyStart, index),
    confirmedSales: 0,
    paidTickets: 0, complimentaryTickets: 0,
    approvedOrders: 0,
    channels: CHANNELS.map((label) => ({ label, sales: 0, paidTickets: 0, complimentaryTickets: 0, approvedOrders: 0 })),
    categories: source.layout.map((row) => ({ id: row.id, label: row.label, paidTickets: 0, complimentaryTickets: 0 })),
    verifiers: [],
    operators: [],
  }));
  const byDay = new Map(days.map((day) => [day.date, day]));
  const maps = staffMap(env.PORTAL_STAFF_MAP);
  let unmappedStaff = false;
  for (const row of source.daily) {
    const day = byDay.get(row.day),
      channel = day?.channels.find((item) => item.label === row.channel);
    if (
      !channel ||
      !validCents(row.cents) ||
      !count(row.tickets) || !count(row.complimentary) ||
      !count(row.orders) ||
      (row.orders > 0 && row.orders > row.tickets + row.complimentary)
    )
      fail("daily_aggregates");
    channel.sales = row.cents / 100;
    channel.paidTickets = row.tickets;
    channel.complimentaryTickets = row.complimentary;
    channel.approvedOrders = row.orders;
    day.confirmedSales = Math.round((day.confirmedSales + channel.sales) * 100) / 100;
    day.paidTickets += row.tickets;
    day.complimentaryTickets += row.complimentary;
    day.approvedOrders += row.orders;
  }
  for (const row of source.categories) {
    const category = byDay.get(row.day)?.categories.find((item) => item.id === row.id);
    if (!category || !count(row.tickets) || !count(row.complimentary)) fail("category_aggregates");
    category.paidTickets = row.tickets;
    category.complimentaryTickets = row.complimentary;
  }
  for (const row of source.people) {
    const day = byDay.get(row.day);
    if (
      !day ||
      !["verifiers", "operators"].includes(row.role) ||
      typeof row.key !== "string" ||
      !count(row.orders) ||
      !count(row.tickets) || !count(row.complimentary) ||
      !validCents(row.cents)
    )
      fail("staff_aggregates");
    const name = ["", "station_verifier", "pos_station"].includes(row.key)
      ? "Not recorded"
      : maps.get(row.key) || "Not recorded";
    if (name === "Not recorded") unmappedStaff = true;
    let person = day[row.role].find((item) => item.name === name);
    if (!person) {
      person = { name, approvedOrders: 0, paidTickets: 0, complimentaryTickets: 0, sales: 0 };
      day[row.role].push(person);
    }
    person.approvedOrders += row.orders;
    person.paidTickets += row.tickets;
    person.complimentaryTickets += row.complimentary;
    person.sales = Math.round((person.sales + row.cents / 100) * 100) / 100;
  }
  assertTotals(days);
  const localHour = new Date(Date.parse(salesCutoffAt) + 330 * 60000).getUTCHours();
  const hourly = {};
  for (const date of [shiftDate(source.reportDate, -1), source.reportDate]) {
    if (!byDay.has(date)) continue;
    const hours = date === source.reportDate ? localHour + 1 : 24;
    const points = Array.from({ length: hours }, (_, hour) => ({
      label: String(hour).padStart(2, "0") + ":00", sales: 0, paidTickets: 0, complimentaryTickets: 0, approvedOrders: 0,
      channels: CHANNELS.map(label => ({ label, sales: 0, paidTickets: 0, complimentaryTickets: 0, approvedOrders: 0 }))
    }));
    for (const row of source.hourly.filter(item => item.day === date)) {
      if (!count(row.hour) || row.hour >= hours || !validCents(row.cents) || !count(row.tickets) || !count(row.complimentary) || !count(row.orders)) fail("hourly_aggregates");
      const point = points[row.hour];
      const channel = point.channels.find(item => item.label === row.channel);
      if (!channel) fail("hourly_channel");
      channel.sales = row.cents / 100; channel.paidTickets = row.tickets; channel.complimentaryTickets = row.complimentary; channel.approvedOrders = row.orders;
      point.sales = Math.round((point.sales + channel.sales) * 100) / 100;
      point.paidTickets += row.tickets; point.complimentaryTickets += row.complimentary; point.approvedOrders += row.orders;
    }
    const day = byDay.get(date);
    if (Math.abs(points.reduce((sum, point) => sum + point.sales, 0) - day.confirmedSales) > 0.01 ||
      points.reduce((sum, point) => sum + point.paidTickets, 0) !== day.paidTickets ||
      points.reduce((sum, point) => sum + point.complimentaryTickets, 0) !== day.complimentaryTickets) fail("hourly_reconciliation");
    hourly[date] = points;
  }
  const seats = await readInventory(env.INVENTORY, source.layout);
  return {
    schemaVersion: 2,
    sample: false,
    complete: true,
    generatedAt: new Date().toISOString(),
    salesCutoffAt,
    inventoryObservedAt: seats.observedAt,
    timezone: "Asia/Colombo",
    reportDate: source.reportDate,
    inventory: seats.inventory,
    days,
    hourly,
    awaitingReview: source.awaitingReview,
    todayPreviousSales: byDay.has(shiftDate(source.reportDate, -1))
      ? source.previousCents / 100
      : null,
    staffNamesComplete: !unmappedStaff,
  };
}
