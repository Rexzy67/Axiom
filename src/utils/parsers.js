const YOUTUBE_RE = /^https?:\/\/(?:(?:www\.)?youtu\.be|(?:(?:www|m)\.)?youtube\.com)\//i;
const URL_RE = /https?:\/\/[^\s<>)\]]+/gi;
const PREFERRED_VIDEO_RE = /^https?:\/\/(?:(?:www\.)?youtu\.be|(?:(?:www|m)\.)?youtube\.com|(?:www\.)?twitch\.tv|(?:www\.)?streamable\.com)\//i;
const ENJOYMENT_RE = /^\d{1,3}(?:[.,]\d)?$/;

function cleanValue(raw) {
    if (!raw) return '';
    return String(raw)
        .trim()
        .replace(/^\[(.*)\]$/, '$1')
        .replace(/^`|`$/g, '')
        .trim();
}

/**
 * Parse lines of the shape:
 * **Level Name:** [ Level Name ]
 * Level Name: Some Level
 */
function parseTemplateFields(content) {
    const fields = {};
    const lines = String(content || '').split(/\r?\n/);
    for (const line of lines) {
        const cleanedLine = line.trim().replace(/^[-*]\s+/, '');
        const match = cleanedLine.match(/^\*{0,2}([^:*]+?)\*{0,2}\s*:\s*\*{0,2}(.*)\*{0,2}$/);
        if (!match) continue;
        const key = match[1].trim().toLowerCase().replace(/\s+/g, ' ');
        const value = cleanValue(match[2].replace(/\*{1,2}$/, '').trim());
        fields[key] = value;
    }
    return fields;
}

function getField(fields, aliases) {
    for (const alias of aliases) {
        const val = fields[alias.toLowerCase()];
        if (val !== undefined && val !== '') return val;
    }
    return '';
}

function extractFirstUrl(text) {
    const matches = String(text || '').match(URL_RE);
    return matches ? matches[0].replace(/[.,;)]+$/, '') : '';
}

function parseNumber(raw) {
    if (raw === null || raw === undefined) return null;
    const match = String(raw).replace(',', '.').match(/-?\d+(?:\.\d+)?/);
    return match ? Number.parseFloat(match[0]) : null;
}

function parseSlug(name) {
    return String(name || '')
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 64) || `level${Date.now()}`;
}

function parseEnjoyment(raw) {
    if (!raw) return { valid: false, empty: true, value: null };
    const trimmed = String(raw).trim();
    const numericMatch = trimmed.match(/^\d{1,3}(?:[.,]\d)?/);
    if (!numericMatch) return { valid: false, empty: false, value: null };
    const token = numericMatch[0];
    // Reject more than 1 decimal place if user wrote e.g. 50.25
    if (/^\d+[.,]\d{2,}/.test(trimmed)) {
        return { valid: false, empty: false, value: Number.parseFloat(token.replace(',', '.')) };
    }
    if (!ENJOYMENT_RE.test(token)) return { valid: false, empty: false, value: null };
    const num = Number.parseFloat(token.replace(',', '.'));
    if (num < 1 || num > 100) return { valid: false, empty: false, value: num };
    return { valid: true, empty: false, value: num };
}

/**
 * Parse a Run Submission forum post.
 */
function parseRunSubmission(content) {
    const fields = parseTemplateFields(content);
    const rawProof = getField(fields, ['video proof', 'video', 'proof', 'link']);
    const videoUrl = extractFirstUrl(rawProof) || extractFirstUrl(content);

    return {
        levelName: getField(fields, ['level name', 'level']),
        levelId: parseNumber(getField(fields, ['level id', 'id'])),
        listCategory: getField(fields, ['list category', 'category', 'list']),
        percent: parseNumber(getField(fields, ['record progress', 'progress', 'percent'])),
        fps: parseNumber(getField(fields, ['fps used', 'fps', 'hz'])),
        videoProof: videoUrl,
        enjoymentRaw: getField(fields, ['enojoyment rating', 'enjoyment rating', 'enjoyment']),
        enjoyment: parseEnjoyment(getField(fields, ['enojoyment rating', 'enjoyment rating', 'enjoyment'])),
        comments: getField(fields, ['additional comments', 'comments', 'notes']),
        raw: content,
    };
}

/**
 * Parse a Level Submission forum post.
 */
function parseLevelSubmission(content) {
    const fields = parseTemplateFields(content);
    const rawProof = getField(fields, ['video proof', 'video', 'proof', 'link', 'verification']);
    const videoUrl = extractFirstUrl(rawProof) || extractFirstUrl(content);

    return {
        levelName: getField(fields, ['level name', 'level']),
        levelId: parseNumber(getField(fields, ['level id', 'id'])),
        projectedPlacement: getField(fields, ['projected placement', 'placement', 'rank']),
        projectedPlacementNum: parseNumber(getField(fields, ['projected placement', 'placement', 'rank'])),
        lengthRaw: getField(fields, ['length', 'duration']),
        lengthSeconds: parseNumber(getField(fields, ['length', 'duration'])),
        fps: parseNumber(getField(fields, ['fps used', 'fps', 'hz'])),
        videoProof: videoUrl,
        enjoymentRaw: getField(fields, ['enojoyment rating', 'enjoyment rating', 'enjoyment']),
        enjoyment: parseEnjoyment(getField(fields, ['enojoyment rating', 'enjoyment rating', 'enjoyment'])),
        comments: getField(fields, ['additional comments', 'comments', 'notes']),
        raw: content,
    };
}

/**
 * Automated pre-checks based on TaCL Run Submission Guidelines (v1.01).
 */
function validateRunSubmission(parsed, repoMatch, config) {
    const maxFps = config?.submissions?.maxFps ?? 720;
    const checks = [];

    if (parsed.levelName) {
        checks.push(`✅ Level Name: **${parsed.levelName}**`);
    } else {
        checks.push('❌ Missing **Level Name**');
    }

    if (parsed.levelId) {
        if (repoMatch && Number(repoMatch.file.json.id) !== Number(parsed.levelId)) {
            checks.push(`⚠️ Level ID **${parsed.levelId}** differs from repo ID **${repoMatch.file.json.id}** (allowed only if Start Position copy)`);
        } else {
            checks.push(`✅ Level ID: **${parsed.levelId}**`);
        }
    } else {
        checks.push('❌ Missing or invalid **Level ID**');
    }

    if (repoMatch) {
        checks.push(`✅ Found on list: **#${repoMatch.rank} ${repoMatch.file.json.name}** (\`data/${repoMatch.slug}.json\`)`);
    } else {
        checks.push('⚠️ Level not found automatically in `data/_list.json` — verify manually before accepting');
    }

    // Progress vs category / percentToQualify
    const catLower = String(parsed.listCategory || '').toLowerCase();
    const isExtended = catLower.includes('extended') || (repoMatch && repoMatch.rank > 75 && repoMatch.rank <= 150);
    if (parsed.percent === null || parsed.percent <= 0 || parsed.percent > 100) {
        checks.push('❌ Invalid **Record Progress** (must be 1–100%)');
    } else if (isExtended && parsed.percent < 100) {
        checks.push(`❌ Extended List requires **100%** (submitted **${parsed.percent}%**)`);
    } else if (repoMatch && parsed.percent < Number(repoMatch.file.json.percentToQualify || 100)) {
        checks.push(`❌ Below qualify percent **${repoMatch.file.json.percentToQualify}%** (submitted **${parsed.percent}%**)`);
    } else {
        checks.push(`✅ Record Progress: **${parsed.percent}%**`);
    }

    // FPS limit (<= 720)
    if (parsed.fps === null || parsed.fps <= 0) {
        checks.push('❌ Missing or invalid **FPS Used**');
    } else if (parsed.fps > maxFps) {
        checks.push(`❌ FPS **${parsed.fps}** exceeds guideline maximum (**${maxFps} FPS**)`);
    } else {
        checks.push(`✅ FPS Used: **${parsed.fps} FPS**`);
    }

    // Video proof
    if (!parsed.videoProof) {
        checks.push('❌ Missing **Video Proof** URL');
    } else if (YOUTUBE_RE.test(parsed.videoProof)) {
        checks.push('✅ Video Proof: YouTube link detected');
    } else if (PREFERRED_VIDEO_RE.test(parsed.videoProof)) {
        checks.push('⚠️ Video Proof: Twitch/Streamable link (YouTube preferred)');
    } else {
        checks.push('⚠️ Video Proof: Non-standard URL — confirm audio & endwall manually');
    }

    // Enjoyment rating (1-100, max 1 decimal)
    if (parsed.enjoyment.valid) {
        checks.push(`✅ Enjoyment Rating: **${parsed.enjoyment.value}**`);
    } else if (parsed.enjoyment.empty) {
        checks.push('⚠️ Missing **Enjoyment Rating**');
    } else {
        checks.push(`⚠️ Enjoyment Rating \`${parsed.enjoymentRaw}\` should be 1–100 with max 1 decimal`);
    }

    return checks;
}

/**
 * Automated pre-checks based on TaCL Challenge Submission Guidelines (v1.1).
 */
function validateLevelSubmission(parsed, repoMatch, config) {
    const minLen = config?.submissions?.minLevelLengthSeconds ?? 10;
    const maxLen = config?.submissions?.maxLevelLengthSeconds ?? 45;
    const maxFps = config?.submissions?.maxFps ?? 720;
    const checks = [];

    if (parsed.levelName) {
        checks.push(`✅ Level Name: **${parsed.levelName}**`);
    } else {
        checks.push('❌ Missing **Level Name**');
    }

    if (parsed.levelId) {
        checks.push(`✅ Level ID: **${parsed.levelId}**`);
    } else {
        checks.push('❌ Missing or invalid **Level ID**');
    }

    if (repoMatch) {
        checks.push(`⚠️ Possible duplicate: **#${repoMatch.rank} ${repoMatch.file.json.name}** already exists in repo`);
    } else {
        checks.push('✅ No duplicate level found in `data/_list.json`');
    }

    if (parsed.lengthSeconds === null) {
        checks.push('⚠️ Missing **Length** (guidelines require 10–45s)');
    } else if (parsed.lengthSeconds < minLen || parsed.lengthSeconds > maxLen) {
        checks.push(`❌ Length **${parsed.lengthSeconds}s** outside guidelines (**${minLen}–${maxLen}s**)`);
    } else {
        checks.push(`✅ Length: **${parsed.lengthSeconds}s**`);
    }

    if (parsed.fps === null || parsed.fps <= 0) {
        checks.push('⚠️ Missing **FPS Used**');
    } else if (parsed.fps > maxFps) {
        checks.push(`❌ FPS **${parsed.fps}** exceeds **${maxFps} FPS**`);
    } else {
        checks.push(`✅ FPS Used: **${parsed.fps} FPS**`);
    }

    if (!parsed.videoProof) {
        checks.push('❌ Missing **Video Proof** URL');
    } else if (YOUTUBE_RE.test(parsed.videoProof)) {
        checks.push('✅ YouTube link detected');
    } else {
        checks.push('❌ Challenge guidelines require a **YouTube** video');
    }

    if (parsed.enjoyment.valid) {
        checks.push(`✅ Enjoyment Rating: **${parsed.enjoyment.value}**`);
    } else if (parsed.enjoyment.empty) {
        checks.push('⚠️ Missing **Enjoyment Rating**');
    } else {
        checks.push(`⚠️ Enjoyment Rating \`${parsed.enjoymentRaw}\` should be 1–100 with max 1 decimal`);
    }

    if (parsed.projectedPlacement) {
        checks.push(`ℹ️ Projected Placement: **${parsed.projectedPlacement}**`);
    }

    checks.push('ℹ️ Manual check: decoration, <80k objects, standard physics, public GD upload, no skips, 0–100%');
    return checks;
}

module.exports = {
    YOUTUBE_RE,
    PREFERRED_VIDEO_RE,
    parseTemplateFields,
    parseRunSubmission,
    parseLevelSubmission,
    validateRunSubmission,
    validateLevelSubmission,
    parseSlug,
    parseEnjoyment,
    parseNumber,
    extractFirstUrl,
};
