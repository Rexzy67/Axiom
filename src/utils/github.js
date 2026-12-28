const { getEnv, loadConfig } = require('./config');

const GITHUB_API = 'https://api.github.com';

function getRepoInfo() {
    const config = loadConfig();
    return {
        owner: config.github.owner,
        repo: config.github.repo,
        branch: config.github.branch || 'main',
        commitMode: config.github.commitMode || 'direct',
    };
}

function getHeaders(withAuth = true) {
    const headers = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'TaCL-Discord-Bot/1.0',
        'X-GitHub-Api-Version': '2022-11-28',
    };
    const token = getEnv('GITHUB_TOKEN');
    if (withAuth && token) {
        headers.Authorization = `Bearer ${token}`;
    }
    return headers;
}

async function githubRequest(endpoint, options = {}) {
    const url = endpoint.startsWith('http') ? endpoint : `${GITHUB_API}${endpoint}`;
    const res = await fetch(url, {
        ...options,
        headers: {
            ...getHeaders(options.withAuth !== false),
            ...(options.headers || {}),
        },
    });

    if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`GitHub API ${res.status} on ${endpoint}: ${text.slice(0, 300)}`);
        err.status = res.status;
        throw err;
    }

    if (res.status === 204) return null;
    return res.json();
}

function hasWriteToken() {
    return Boolean(getEnv('GITHUB_TOKEN'));
}

async function getFile(filePath, ref = null) {
    const { owner, repo, branch } = getRepoInfo();
    const targetRef = ref || branch;
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const data = await githubRequest(
        `/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(targetRef)}`
    );
    const content = Buffer.from(data.content || '', 'base64').toString('utf8');
    return {
        sha: data.sha,
        path: data.path,
        content,
    };
}

async function getJsonFile(filePath, ref = null) {
    const file = await getFile(filePath, ref);
    return {
        ...file,
        json: JSON.parse(file.content),
    };
}

async function putFile(filePath, content, message, targetBranch = null, existingSha = null) {
    if (!hasWriteToken()) {
        throw new Error('GITHUB_TOKEN is not configured in .env');
    }
    const { owner, repo, branch } = getRepoInfo();
    const useBranch = targetBranch || branch;

    let sha = existingSha;
    if (!sha) {
        try {
            const current = await getFile(filePath, useBranch);
            sha = current.sha;
        } catch (err) {
            if (err.status !== 404) throw err;
        }
    }

    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const body = {
        message,
        content: Buffer.from(content, 'utf8').toString('base64'),
        branch: useBranch,
    };
    if (sha) body.sha = sha;

    return githubRequest(`/repos/${owner}/${repo}/contents/${encodedPath}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
}

async function createBranch(newBranchName, baseBranch = null) {
    const { owner, repo, branch } = getRepoInfo();
    const from = baseBranch || branch;
    const refData = await githubRequest(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(from)}`);
    await githubRequest(`/repos/${owner}/${repo}/git/refs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            ref: `refs/heads/${newBranchName}`,
            sha: refData.object.sha,
        }),
    });
    return newBranchName;
}

async function createPullRequest({ title, body, head, base = null }) {
    const { owner, repo, branch } = getRepoInfo();
    return githubRequest(`/repos/${owner}/${repo}/pulls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            title,
            body,
            head,
            base: base || branch,
        }),
    });
}

async function getLatestCommits(limit = 10) {
    const { owner, repo, branch } = getRepoInfo();
    return githubRequest(
        `/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=${limit}`
    );
}

async function getCommitDetail(sha) {
    const { owner, repo } = getRepoInfo();
    return githubRequest(`/repos/${owner}/${repo}/commits/${encodeURIComponent(sha)}`);
}

async function listDataFiles() {
    const { owner, repo, branch } = getRepoInfo();
    const items = await githubRequest(
        `/repos/${owner}/${repo}/contents/data?ref=${encodeURIComponent(branch)}`
    );
    return Array.isArray(items) ? items : [];
}

/**
 * Find a level slug & data from the repo's data/ directory by level ID or name.
 */
async function findLevelInRepo({ id = null, name = null }) {
    const listData = await getJsonFile('data/_list.json');
    const slugs = Array.isArray(listData.json) ? listData.json : [];
    const targetName = name ? String(name).trim().toLowerCase() : '';
    const targetId = id !== null && id !== undefined ? Number(id) : null;

    // Fetch all listed files concurrently in small batches
    for (let i = 0; i < slugs.length; i += 6) {
        const batch = slugs.slice(i, i + 6);
        const results = await Promise.all(
            batch.map(async (slug, offset) => {
                try {
                    const file = await getJsonFile(`data/${slug}.json`);
                    return { slug, rank: i + offset + 1, file };
                } catch {
                    return null;
                }
            })
        );
        for (const item of results) {
            if (!item) continue;
            const levelId = Number(item.file.json.id);
            const levelName = String(item.file.json.name || '').trim().toLowerCase();
            if (targetId !== null && Number.isFinite(targetId) && levelId === targetId) {
                return { ...item, totalLevels: slugs.length };
            }
            if (targetName && levelName === targetName) {
                return { ...item, totalLevels: slugs.length };
            }
        }
    }

    return null;
}

/**
 * Commit an approved record directly to main (or open a PR if commitMode === "pr").
 */
async function commitRecord({ slug, record, commitMessage, prTitle, prBody }) {
    const { commitMode, branch } = getRepoInfo();
    const filePath = `data/${slug}.json`;
    const file = await getJsonFile(filePath);
    const levelData = file.json;
    if (!Array.isArray(levelData.records)) levelData.records = [];

    // Avoid exact duplicate for same user + percent
    const exists = levelData.records.some(
        (r) =>
            String(r.user || '').toLowerCase() === String(record.user || '').toLowerCase() &&
            Number(r.percent) >= Number(record.percent)
    );
    if (exists) {
        throw new Error(`A record for ${record.user} with >= ${record.percent}% already exists in ${filePath}.`);
    }

    levelData.records.push(record);
    const updatedContent = JSON.stringify(levelData, null, 4) + '\n';

    if (commitMode === 'pr') {
        const branchName = `bot/record-${slug}-${Date.now()}`;
        await createBranch(branchName, branch);
        await putFile(filePath, updatedContent, commitMessage, branchName, file.sha);
        const pr = await createPullRequest({
            title: prTitle || commitMessage,
            body: prBody || commitMessage,
            head: branchName,
            base: branch,
        });
        return { mode: 'pr', url: pr.html_url, number: pr.number, filePath };
    }

    const res = await putFile(filePath, updatedContent, commitMessage, branch, file.sha);
    return {
        mode: 'direct',
        url: res?.commit?.html_url || `https://github.com/${getRepoInfo().owner}/${getRepoInfo().repo}/commit/${res?.commit?.sha || ''}`,
        sha: res?.commit?.sha || '',
        filePath,
    };
}

/**
 * Commit a newly approved level file and insert it into data/_list.json at 1-based rank.
 */
async function commitNewLevel({ slug, levelData, rank, commitMessage, prTitle, prBody }) {
    const { commitMode, branch, owner, repo } = getRepoInfo();
    const levelPath = `data/${slug}.json`;
    const listFile = await getJsonFile('data/_list.json');
    const list = Array.isArray(listFile.json) ? [...listFile.json] : [];

    if (list.includes(slug)) {
        throw new Error(`Level slug "${slug}" already exists in data/_list.json.`);
    }

    const safeRank = Math.max(1, Math.min(list.length + 1, Number(rank) || list.length + 1));
    list.splice(safeRank - 1, 0, slug);

    const levelContent = JSON.stringify(levelData, null, 4) + '\n';
    const listContent = JSON.stringify(list, null, 4) + '\n';

    if (commitMode === 'pr') {
        const branchName = `bot/level-${slug}-${Date.now()}`;
        await createBranch(branchName, branch);
        await putFile(levelPath, levelContent, `${commitMessage} (add level file)`, branchName);
        await putFile('data/_list.json', listContent, `${commitMessage} (place at #${safeRank})`, branchName, listFile.sha);
        const pr = await createPullRequest({
            title: prTitle || commitMessage,
            body: prBody || commitMessage,
            head: branchName,
            base: branch,
        });
        return { mode: 'pr', url: pr.html_url, number: pr.number, rank: safeRank, levelPath };
    }

    await putFile(levelPath, levelContent, `${commitMessage} (add level file)`, branch);
    const listRes = await putFile('data/_list.json', listContent, `${commitMessage} (place at #${safeRank})`, branch, listFile.sha);
    return {
        mode: 'direct',
        url: listRes?.commit?.html_url || `https://github.com/${owner}/${repo}/commit/${listRes?.commit?.sha || ''}`,
        sha: listRes?.commit?.sha || '',
        rank: safeRank,
        levelPath,
    };
}

module.exports = {
    getRepoInfo,
    hasWriteToken,
    getFile,
    getJsonFile,
    putFile,
    createBranch,
    createPullRequest,
    getLatestCommits,
    getCommitDetail,
    listDataFiles,
    findLevelInRepo,
    commitRecord,
    commitNewLevel,
};
