'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sqlite3 = require('sqlite3');
const { promisify } = require('util');

function openDb(dbPath) {
  const db = new sqlite3.Database(dbPath);
  return {
    run: promisify(db.run.bind(db)),
    get: promisify(db.get.bind(db)),
    all: promisify(db.all.bind(db)),
    close: promisify(db.close.bind(db))
  };
}

function ensureDbDir(dbPath) {
  const dir = path.dirname(path.resolve(dbPath));
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/**
 * @param {string} dbPath
 */
async function initDb(dbPath) {
  ensureDbDir(dbPath);
  const db = openDb(dbPath);
  try {
    await db.run(`
      CREATE TABLE IF NOT EXISTS lead_magnet_signups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        post_slug TEXT NOT NULL,
        post_path TEXT NOT NULL,
        pdf_file TEXT NOT NULL,
        created_at TEXT NOT NULL,
        ip_hash TEXT,
        user_agent TEXT,
        ses_message_id TEXT,
        UNIQUE(email, post_path)
      )
    `);
    await db.run(
      `CREATE INDEX IF NOT EXISTS idx_lead_magnet_created_at ON lead_magnet_signups(created_at)`
    );
    await db.run(
      `CREATE INDEX IF NOT EXISTS idx_lead_magnet_post_path ON lead_magnet_signups(post_path)`
    );
  } finally {
    await db.close();
  }
}

/**
 * @param {object} opts
 * @param {string} opts.dbPath
 * @param {string} opts.email
 * @param {string} opts.postSlug
 * @param {string} opts.postPath
 * @param {string} opts.pdfFile
 * @param {string} [opts.ip]
 * @param {string} [opts.userAgent]
 * @param {string} [opts.sesMessageId]
 * @returns {Promise<{ inserted: boolean, duplicate: boolean }>}
 */
async function recordSignup(opts) {
  const {
    dbPath,
    email,
    postSlug,
    postPath,
    pdfFile,
    ip,
    userAgent,
    sesMessageId
  } = opts;
  await initDb(dbPath);
  const db = openDb(dbPath);
  const createdAt = new Date().toISOString();
  const ipHash = ip
    ? crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 32)
    : null;
  try {
    const existing = await db.get(
      `SELECT id FROM lead_magnet_signups WHERE email = ? AND post_path = ?`,
      [email, postPath]
    );
    if (existing) {
      return { inserted: false, duplicate: true };
    }
    try {
      await db.run(
        `INSERT INTO lead_magnet_signups
          (email, post_slug, post_path, pdf_file, created_at, ip_hash, user_agent, ses_message_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          email,
          postSlug,
          postPath,
          pdfFile,
          createdAt,
          ipHash,
          userAgent ? String(userAgent).slice(0, 512) : null,
          sesMessageId || null
        ]
      );
    } catch (e) {
      if (e && e.code === 'SQLITE_CONSTRAINT') {
        return { inserted: false, duplicate: true };
      }
      throw e;
    }
    return { inserted: true, duplicate: false };
  } finally {
    await db.close();
  }
}

/**
 * @param {string} dbPath
 * @param {string} email
 * @param {string} postPath
 * @param {string} sesMessageId
 */
async function updateSesMessageId(dbPath, email, postPath, sesMessageId) {
  const db = openDb(dbPath);
  try {
    await db.run(
      `UPDATE lead_magnet_signups SET ses_message_id = ? WHERE email = ? AND post_path = ?`,
      [sesMessageId, email, postPath]
    );
  } finally {
    await db.close();
  }
}

/**
 * Remove signup when email send failed after insert (allows retry).
 */
async function deleteSignup(dbPath, email, postPath) {
  const db = openDb(dbPath);
  try {
    await db.run(`DELETE FROM lead_magnet_signups WHERE email = ? AND post_path = ?`, [
      email,
      postPath
    ]);
  } finally {
    await db.close();
  }
}

module.exports = {
  initDb,
  recordSignup,
  updateSesMessageId,
  deleteSignup
};
