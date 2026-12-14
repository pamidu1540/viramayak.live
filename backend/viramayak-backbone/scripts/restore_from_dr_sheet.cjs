#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// Phase 3 DR Reconciliation - restore_from_dr_sheet.cjs
// Cross-references Google Sheet audit log with D1 backup SQL to find discrepancies.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const args = process.argv.slice(2);
let sqlFile = process.env.DR_SQL_FILE || '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--sql-file' && args[i+1]) sqlFile = args[++i];
}
const DR_URL = process.env.GOOGLE_FORM_URL || 'https://script.google.com/macros/s/AKfycbwxLvMtfnXoDMTsQ824CuYB1N0aG-6cI9cKj3QU6Ten3dn6Nfo-6Hm59HgXvsY5ZiVZ9A/exec';
async function httpsGet(url) {
  const secret = process.env.GOOGLE_FORM_HMAC_SECRET || process.env.DR_HMAC_SECRET;
  if (!secret) throw new Error('Set GOOGLE_FORM_HMAC_SECRET or DR_HMAC_SECRET before reconciliation');
  const target = new URL(url);
  const action = target.searchParams.get('action') || 'list';
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const canonical = `GET\n${action}\n${timestamp}\n${nonce}\n`;
  const signature = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('base64url');
  target.searchParams.set('action', action);
  target.searchParams.set('dr_ts', timestamp);
  target.searchParams.set('dr_nonce', nonce);
  target.searchParams.set('dr_sig', signature);

  const response = await fetch(target, {
    headers: { Accept: 'application/json' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.text();
  let result;
  try { result = JSON.parse(body); } catch (_) { throw new Error('Apps Script returned a non-JSON response'); }
  if (!response.ok || result.success !== true) {
    throw new Error(result.error || `Apps Script request failed (HTTP ${response.status})`);
  }
  return result;
}
async function main() {
  const ts = new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
  const backupDir = path.join(__dirname,'..','backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const reportFile = path.join(backupDir, 'reconciliation-' + ts + '.json');
  const report = { generatedAt: new Date().toISOString(), sheetRowCount: 0, missingFromSheet: [], unreconciled: [], summary: '' };
  console.log('[DR Reconciliation] Fetching from Google Sheet ...');
  let sheetRows = [];
  const data = await httpsGet(DR_URL);
  sheetRows = Array.isArray(data) ? data : (data.rows || data.data || []);
  report.sheetRowCount = sheetRows.length;
  console.log('[DR Reconciliation] Fetched', sheetRows.length, 'rows');
  const sheetOrderIds = new Set(sheetRows.map(r => r.orderId || r.order_id).filter(Boolean));
  let sqlOrderIds = new Set();
  if (sqlFile && fs.existsSync(sqlFile)) {
    const sql = fs.readFileSync(sqlFile,'utf8');
    (sql.match(/'(ord_[A-Za-z0-9_-]+)'/g)||[]).forEach(m => sqlOrderIds.add(m.replace(/'/g,'')));
    console.log('[DR Reconciliation] D1 backup order IDs:', sqlOrderIds.size);
    for (const orderId of sqlOrderIds) {
      if (orderId !== 'FAILED_RESERVATION' && orderId !== 'RATE_LIMITED' && !sheetOrderIds.has(orderId)) {
        report.missingFromSheet.push({ type: 'order_in_d1_not_in_sheet', orderId });
      }
    }
  } else {
    console.warn('[DR Reconciliation] No SQL file provided. Pass --sql-file <path> to enable D1 cross-reference.');
  }
  report.summary = 'Sheet:' + report.sheetRowCount + ' | D1 orders missing from sheet:' + report.missingFromSheet.length;
  console.log('[DR Reconciliation]', report.summary);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
  console.log('[DR Reconciliation] Report saved:', reportFile);
  if (report.missingFromSheet.length > 0) {
    console.log('[DR Reconciliation] Action required: review discrepancies in report');
    process.exit(1);
  }
}
main().catch(err => { console.error(err); process.exit(1); });
