const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.resolve(__dirname, '..', '..', 'config.json');

let cachedConfig = null;

function loadConfig(forceReload = false) {
    if (!cachedConfig || forceReload) {
        const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
        cachedConfig = JSON.parse(raw);
    }
    return cachedConfig;
}

function getEnv(name, fallback = '') {
    return (process.env[name] || fallback).trim();
}

function parseColor(hex, fallback = 0x5865f2) {
    if (!hex || typeof hex !== 'string') return fallback;
    const cleaned = hex.replace('#', '').trim();
    const num = Number.parseInt(cleaned, 16);
    return Number.isFinite(num) ? num : fallback;
}

module.exports = {
    loadConfig,
    getEnv,
    parseColor,
    CONFIG_PATH,
};
