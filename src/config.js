'use strict';

const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');

function loadEnvFile(file = path.join(rootDir, '.env')) {
  if (!fs.existsSync(file)) return;
  const contents = fs.readFileSync(file, 'utf8');
  for (const line of contents.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || Object.hasOwn(process.env, match[1])) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    process.env[match[1]] = value;
  }
}

loadEnvFile();

const config = Object.freeze({
  rootDir,
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 3000),
  dbPath: path.resolve(rootDir, process.env.DB_PATH || 'data/drinks.db'),
  kitchenUsername: process.env.KITCHEN_USERNAME || 'barista_demo',
  kitchenPassword: process.env.KITCHEN_PASSWORD || 'demo-kitchen-pass',
  sessionTtlSeconds: 12 * 60 * 60,
  maxBodyBytes: 65536
});

if (!Number.isInteger(config.port) || config.port < 0 || config.port > 65535) throw new Error('PORT must be an integer from 0 to 65535');
if (!config.kitchenUsername || !config.kitchenPassword) throw new Error('Kitchen credentials must not be empty');

module.exports = config;
