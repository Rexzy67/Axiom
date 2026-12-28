const fs = require('fs');
const path = require('path');

const STORAGE_DIR = path.resolve(__dirname, '..', '..', 'storage');

function ensureStorageDir() {
    if (!fs.existsSync(STORAGE_DIR)) {
        fs.mkdirSync(STORAGE_DIR, { recursive: true });
    }
}

function getFilePath(name) {
    ensureStorageDir();
    return path.join(STORAGE_DIR, `${name}.json`);
}

function readStore(name, defaultValue) {
    const filePath = getFilePath(name);
    if (!fs.existsSync(filePath)) {
        return structuredClone(defaultValue);
    }
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        return JSON.parse(raw);
    } catch (err) {
        console.error(`[store] Failed to read ${name}.json, returning default:`, err.message);
        return structuredClone(defaultValue);
    }
}

function writeStore(name, data) {
    const filePath = getFilePath(name);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function updateStore(name, defaultValue, updater) {
    const current = readStore(name, defaultValue);
    const next = updater(current) ?? current;
    writeStore(name, next);
    return next;
}

module.exports = {
    STORAGE_DIR,
    readStore,
    writeStore,
    updateStore,
};
