import PDFDocument from 'pdfkit';
import { PARAMETER_REGISTER } from '../config/constants.js';
import { Locomotive } from '../models/Locomotive.js';
import { TelemetryReading } from '../models/TelemetryReading.js';

export const MAX_EXPORT_DAYS = 10;
export const MAX_EXPORT_ROWS = 50000;
// A PDF is a readable report, not a data dump: ten days of 10-second samples
// would run to hundreds of pages, so the table keeps the most recent rows.
export const MAX_PDF_ROWS = 2000;

function feedLabel(reading) {
  if (reading.protocol === 'ESP32_AWS_IOT') return 'ESP32 → AWS IoT';
  if (reading.source === 'AWS_CLOUD') return 'AWS Cloud';
  if (reading.source === 'PHYSICAL_ESP32') return 'ESP32 Hardware';
  if (reading.protocol === 'MQTT') return 'MQTT Stream';
  if (reading.protocol === 'HTTP_REST') return 'REST Ingest';
  return 'Simulated Feed';
}

function istStamp(date) {
  try {
    return new Date(date).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return new Date(date).toISOString();
  }
}

function csvCell(value) {
  if (value === undefined || value === null) return '';
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvFrom(headers, rows) {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) lines.push(row.map(csvCell).join(','));
  // BOM keeps °C / → readable when the file is opened in Excel.
  return `﻿${lines.join('\r\n')}\r\n`;
}

/**
 * Read stored telemetry for one locomotive over the last N days.
 * `subsystem` may be a single key or null for every subsystem.
 */
export async function queryTelemetryWindow({ nodeId, subsystem, days }) {
  const safeDays = Math.min(Math.max(Number(days) || MAX_EXPORT_DAYS, 1), MAX_EXPORT_DAYS);
  const to = new Date();
  const from = new Date(to.getTime() - safeDays * 24 * 60 * 60 * 1000);

  const filter = { nodeId: nodeId.toUpperCase(), recordedAt: { $gte: from, $lte: to } };
  if (subsystem) filter.subsystem = subsystem;

  // Newest first so a truncated export keeps the most recent readings; the rows
  // are flipped back to chronological order before they are written out.
  const readings = await TelemetryReading.find(filter)
    .sort({ recordedAt: -1 })
    .limit(MAX_EXPORT_ROWS)
    .lean();
  readings.reverse();

  const loco = await Locomotive.findOne({ nodeId: nodeId.toUpperCase() }).lean();

  return {
    readings,
    meta: {
      nodeId: nodeId.toUpperCase(),
      locomotiveName: loco?.name || nodeId.toUpperCase(),
      subsystem: subsystem || 'all',
      days: safeDays,
      from: from.toISOString(),
      to: to.toISOString(),
      rowCount: readings.length,
      oldestReadingAt: readings.length ? new Date(readings[0].recordedAt).toISOString() : null,
      newestReadingAt: readings.length ? new Date(readings[readings.length - 1].recordedAt).toISOString() : null,
      truncated: readings.length >= MAX_EXPORT_ROWS,
    },
  };
}

/**
 * One row per reading, one column per parameter — mirrors the on-screen log.
 * Only valid for a single subsystem, whose parameter list defines the columns.
 */
function buildWideCsv(readings, meta) {
  const spec = PARAMETER_REGISTER[meta.subsystem];
  const params = spec?.parameters || [];
  const headers = [
    'Recorded At (IST)',
    'Recorded At (UTC)',
    'Node ID',
    'Locomotive',
    'Subsystem',
    'Severity',
    ...params.map((p) => `${p.label} (${p.unit})`),
    'Anomalies',
    'Feed',
  ];

  const rows = readings.map((r) => [
    istStamp(r.recordedAt),
    new Date(r.recordedAt).toISOString(),
    r.nodeId,
    meta.locomotiveName,
    spec?.label || r.subsystem,
    r.severity,
    ...params.map((p) => {
      const v = r.metrics?.[p.key];
      return v === undefined || v === null ? '' : v;
    }),
    (r.anomalies || []).join(' | '),
    feedLabel(r),
  ]);

  return csvFrom(headers, rows);
}

/**
 * One row per reading per parameter — used when several subsystems are mixed in
 * one file, where parameter keys (current, voltage, oil_temperature) repeat.
 */
function buildLongCsv(readings, meta) {
  const headers = [
    'Recorded At (IST)',
    'Recorded At (UTC)',
    'Node ID',
    'Locomotive',
    'Subsystem',
    'Parameter',
    'Value',
    'Unit',
    'Severity',
    'Anomalies',
    'Feed',
  ];

  const rows = [];
  for (const r of readings) {
    const spec = PARAMETER_REGISTER[r.subsystem];
    const byKey = new Map((spec?.parameters || []).map((p) => [p.key, p]));
    for (const [key, value] of Object.entries(r.metrics || {})) {
      if (value === undefined || value === null) continue;
      const param = byKey.get(key);
      rows.push([
        istStamp(r.recordedAt),
        new Date(r.recordedAt).toISOString(),
        r.nodeId,
        meta.locomotiveName,
        spec?.label || r.subsystem,
        param?.label || key.replace(/_/g, ' '),
        value,
        param?.unit || '',
        r.severity,
        (r.anomalies || []).join(' | '),
        feedLabel(r),
      ]);
    }
  }

  return csvFrom(headers, rows);
}

export function buildCsv(readings, meta) {
  return meta.subsystem && meta.subsystem !== 'all'
    ? buildWideCsv(readings, meta)
    : buildLongCsv(readings, meta);
}

export function buildJson(readings, meta) {
  return {
    ...meta,
    readings: readings.map((r) => ({
      recordedAt: new Date(r.recordedAt).toISOString(),
      recordedAtIst: istStamp(r.recordedAt),
      nodeId: r.nodeId,
      subsystem: r.subsystem,
      subsystemLabel: PARAMETER_REGISTER[r.subsystem]?.label || r.subsystem,
      severity: r.severity,
      metrics: r.metrics || {},
      anomalies: r.anomalies || [],
      feed: feedLabel(r),
    })),
  };
}

function summarizeParameters(readings, subsystemKey) {
  const keys = subsystemKey
    ? (PARAMETER_REGISTER[subsystemKey]?.parameters || []).map((p) => ({ key: p.key, param: p, subsystem: subsystemKey }))
    : Object.entries(PARAMETER_REGISTER).flatMap(([sub, spec]) =>
        spec.parameters.map((p) => ({ key: `${sub}:${p.key}`, param: p, subsystem: sub }))
      );

  const stats = new Map(
    keys.map((entry) => [
      entry.key,
      {
        label: entry.param.label,
        unit: entry.param.unit,
        subsystemLabel: PARAMETER_REGISTER[entry.subsystem]?.label || entry.subsystem,
        count: 0,
        min: Infinity,
        max: -Infinity,
        sum: 0,
      },
    ])
  );

  for (const r of readings) {
    for (const [key, value] of Object.entries(r.metrics || {})) {
      const statKey = subsystemKey ? key : `${r.subsystem}:${key}`;
      const stat = stats.get(statKey);
      const num = Number(value);
      if (!stat || !Number.isFinite(num)) continue;
      stat.count += 1;
      stat.sum += num;
      if (num < stat.min) stat.min = num;
      if (num > stat.max) stat.max = num;
    }
  }

  return [...stats.values()]
    .filter((s) => s.count > 0)
    .map((s) => ({
      ...s,
      avg: s.sum / s.count,
    }));
}

function round(value) {
  return Math.round(value * 100) / 100;
}

/**
 * A printable report: header, per-parameter summary, severity counts and the
 * reading table. Resolves to a Buffer so the route can send it in one piece.
 */
export function buildPdf(readings, meta, { generatedFor } = {}) {
  const single = meta.subsystem && meta.subsystem !== 'all';
  const spec = single ? PARAMETER_REGISTER[meta.subsystem] : null;
  const tableRows = readings.slice(-MAX_PDF_ROWS);
  const omitted = readings.length - tableRows.length;

  // bufferPages lets the footer be stamped on every page once the table is laid out.
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, bufferPages: true });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const usable = right - left;

  // ---------- Header ----------
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#0e294b').text('LocoPulse - Sensor Reading Report', left, 36);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#5b6b82')
    .text(
      `${meta.nodeId} - ${meta.locomotiveName}  |  ${single ? spec?.label || meta.subsystem : 'All 5 subsystems'}`,
      { width: usable }
    );
  doc.text(
    `Window: last ${meta.days} ${meta.days === 1 ? 'day' : 'days'}  |  ` +
      `${istStamp(meta.oldestReadingAt || meta.from)} to ${istStamp(meta.newestReadingAt || meta.to)} IST  |  ` +
      `${meta.rowCount} readings`,
    { width: usable }
  );
  doc.text(
    `Generated: ${istStamp(new Date())} IST${generatedFor ? `  |  Prepared for: ${generatedFor}` : ''}`,
    { width: usable }
  );
  doc.moveDown(0.8);

  if (readings.length === 0) {
    doc
      .font('Helvetica')
      .fontSize(11)
      .fillColor('#c92a2a')
      .text('No archived readings were found for this locomotive in the selected window.');
    doc.end();
    return done;
  }

  // ---------- Parameter summary ----------
  const summary = summarizeParameters(readings, single ? meta.subsystem : null);
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#0e294b').text('Parameter Summary');
  doc.moveDown(0.3);

  const sumCols = single
    ? [
        { title: 'Parameter', width: 150 },
        { title: 'Unit', width: 60 },
        { title: 'Samples', width: 70, align: 'right' },
        { title: 'Minimum', width: 90, align: 'right' },
        { title: 'Average', width: 90, align: 'right' },
        { title: 'Maximum', width: 90, align: 'right' },
      ]
    : [
        { title: 'Subsystem', width: 120 },
        { title: 'Parameter', width: 150 },
        { title: 'Unit', width: 55 },
        { title: 'Samples', width: 65, align: 'right' },
        { title: 'Minimum', width: 85, align: 'right' },
        { title: 'Average', width: 85, align: 'right' },
        { title: 'Maximum', width: 85, align: 'right' },
      ];

  const sumRows = summary.map((s) => {
    const base = [s.label, s.unit, String(s.count), String(round(s.min)), String(round(s.avg)), String(round(s.max))];
    return single ? base : [s.subsystemLabel, ...base];
  });

  drawTable(doc, { columns: sumCols, rows: sumRows, left, rowHeight: 15, fontSize: 8.5 });
  doc.moveDown(0.8);

  // ---------- Severity counts ----------
  const severityCounts = readings.reduce((acc, r) => {
    const key = r.severity || 'NORMAL';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#1e293b')
    .text(
      `Severity breakdown:  Normal ${severityCounts.NORMAL || 0}   |   Warning ${severityCounts.WARNING || 0}   |   Critical ${
        severityCounts.CRITICAL || 0
      }`
    );
  doc.moveDown(0.8);

  // ---------- Readings table ----------
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#0e294b').text('Sensor Readings');
  if (omitted > 0) {
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#c92a2a')
      .text(
        `Showing the most recent ${tableRows.length} of ${readings.length} readings. ` +
          `Use the CSV export from the API for the full ${readings.length}-row dataset.`
      );
  }
  doc.moveDown(0.3);

  let columns;
  let rows;
  if (single) {
    const params = spec?.parameters || [];
    const paramWidth = Math.max(62, Math.min(110, (usable - 150 - 70) / Math.max(params.length, 1)));
    columns = [
      { title: 'Time (IST)', width: 110 },
      ...params.map((p) => ({ title: `${p.label} (${p.unit})`, width: paramWidth, align: 'right' })),
      { title: 'Severity', width: 62 },
      { title: 'Feed', width: 78 },
    ];
    rows = tableRows.map((r) => [
      istStamp(r.recordedAt),
      ...params.map((p) => {
        const v = r.metrics?.[p.key];
        return v === undefined || v === null ? '-' : String(v);
      }),
      r.severity,
      feedLabel(r),
    ]);
  } else {
    columns = [
      { title: 'Time (IST)', width: 110 },
      { title: 'Subsystem', width: 110 },
      { title: 'Parameter', width: 140 },
      { title: 'Value', width: 80, align: 'right' },
      { title: 'Unit', width: 55 },
      { title: 'Severity', width: 65 },
      { title: 'Feed', width: 90 },
    ];
    rows = [];
    for (const r of tableRows) {
      const subSpec = PARAMETER_REGISTER[r.subsystem];
      const byKey = new Map((subSpec?.parameters || []).map((p) => [p.key, p]));
      for (const [key, value] of Object.entries(r.metrics || {})) {
        if (value === undefined || value === null) continue;
        const param = byKey.get(key);
        rows.push([
          istStamp(r.recordedAt),
          subSpec?.label || r.subsystem,
          param?.label || key.replace(/_/g, ' '),
          String(value),
          param?.unit || '',
          r.severity,
          feedLabel(r),
        ]);
      }
    }
  }

  drawTable(doc, { columns, rows, left, rowHeight: 14, fontSize: 8 });

  // ---------- Page numbers ----------
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    // The footer sits below the bottom margin; without clearing that margin
    // first, pdfkit treats it as overflow and appends a blank page.
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor('#5b6b82')
      .text(
        `LocoPulse telemetry archive - ${meta.nodeId} - page ${i - range.start + 1} of ${range.count}`,
        left,
        doc.page.height - 26,
        { width: usable, align: 'center', lineBreak: false }
      );
    doc.page.margins.bottom = bottomMargin;
  }

  doc.end();
  return done;
}

/**
 * Minimal table renderer: fixed column widths, a header repeated on each new
 * page, zebra striping and clipped cell text.
 */
function drawTable(doc, { columns, rows, left, rowHeight, fontSize }) {
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 18;

  const drawHeader = () => {
    const y = doc.y;
    doc.rect(left, y, columns.reduce((w, c) => w + c.width, 0), rowHeight).fill('#0e294b');
    let x = left;
    doc.font('Helvetica-Bold').fontSize(fontSize).fillColor('#ffffff');
    for (const col of columns) {
      doc.text(col.title, x + 4, y + 3.5, { width: col.width - 8, align: col.align || 'left', lineBreak: false });
      x += col.width;
    }
    doc.y = y + rowHeight;
  };

  drawHeader();

  rows.forEach((row, idx) => {
    if (doc.y + rowHeight > bottomLimit) {
      doc.addPage();
      doc.y = doc.page.margins.top;
      drawHeader();
    }

    const y = doc.y;
    const totalWidth = columns.reduce((w, c) => w + c.width, 0);
    if (idx % 2 === 1) {
      doc.rect(left, y, totalWidth, rowHeight).fill('#f1f5f9');
    }

    let x = left;
    doc.font('Helvetica').fontSize(fontSize);
    const severityIndex = columns.findIndex((c) => c.title === 'Severity');
    const severity = severityIndex >= 0 ? row[severityIndex] : null;
    for (const [i, col] of columns.entries()) {
      const isSeverityCell = col.title === 'Severity';
      doc.fillColor(
        isSeverityCell && severity === 'CRITICAL'
          ? '#c92a2a'
          : isSeverityCell && severity === 'WARNING'
          ? '#b45309'
          : '#1e293b'
      );
      doc.text(String(row[i] ?? ''), x + 4, y + 3.5, {
        width: col.width - 8,
        align: col.align || 'left',
        lineBreak: false,
        ellipsis: true,
      });
      x += col.width;
    }
    doc.y = y + rowHeight;
  });

  doc.fillColor('#1e293b');
}

export function exportFilename(meta, extension) {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const sub = meta.subsystem === 'all' ? 'all-subsystems' : meta.subsystem;
  return `locopulse_${meta.nodeId}_${sub}_last${meta.days}d_${stamp}.${extension}`;
}
