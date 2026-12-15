/**
 * Formbar RC HTTP helpers.
 * API-key traffic may need X-Anonymous-Client-Id; HTTP 428 → retry once.
 */

const crypto = require('crypto');
const { getFormbarApiBase } = require('./formbarUrls');

const ANONYMOUS_CLIENT_HEADER = 'X-Anonymous-Client-Id';
const ANONYMOUS_CLIENT_ID_RE = /^[a-f0-9]{32}$/;

function createAnonymousClientId() {
    return crypto.randomBytes(16).toString('hex');
}

function normalizeAnonymousClientId(value) {
    const trimmed = String(value || '').trim();
    return ANONYMOUS_CLIENT_ID_RE.test(trimmed) ? trimmed : null;
}

let anonymousClientId =
    normalizeAnonymousClientId(process.env.FORMBAR_ANONYMOUS_CLIENT_ID) ||
    createAnonymousClientId();

function getAnonymousClientId() {
    return anonymousClientId;
}

function readAnonymousClientId(response) {
    if (!response?.headers || typeof response.headers.get !== 'function') return null;
    return response.headers.get(ANONYMOUS_CLIENT_HEADER) || null;
}

async function formbarFetchWithAnonymousClient(url, options = {}) {
    async function sendOnce(clientId) {
        const headers = {
            ...(options.headers || {}),
            ...(clientId ? { [ANONYMOUS_CLIENT_HEADER]: clientId } : {}),
        };
        return fetch(url, { ...options, headers });
    }

    let clientId = normalizeAnonymousClientId(anonymousClientId) || createAnonymousClientId();
    anonymousClientId = clientId;

    let response = await sendOnce(clientId);
    const responseClientId = normalizeAnonymousClientId(readAnonymousClientId(response));
    if (responseClientId) anonymousClientId = responseClientId;

    if (!response.ok && response.status === 428 && responseClientId) {
        response = await sendOnce(responseClientId);
        const retried = normalizeAnonymousClientId(readAnonymousClientId(response));
        if (retried) anonymousClientId = retried;
    }

    return response;
}

function extractErrorMessage(payload, status) {
    return (
        payload?.error?.message ||
        payload?.message ||
        (typeof payload?.error === 'string' ? payload.error : null) ||
        `Formbar API ${status}`
    );
}

async function parseJsonResponse(response) {
    const text = await response.text();
    let payload = null;
    try {
        payload = text ? JSON.parse(text) : null;
    } catch {
        payload = { raw: text };
    }
    return payload;
}

/**
 * Server-side Formbar call authenticated with the user API key.
 * @param {string} pathName - Path under /api/v1 (e.g. '/digipogs/transfer')
 * @param {object} [options]
 * @param {string} [options.method]
 * @param {object} [options.body]
 * @param {object} [options.headers]
 */
async function formbarApiRequest(pathName, options = {}) {
    const base = getFormbarApiBase();
    if (!base) {
        throw new Error('FORMBAR_API_URL is not configured');
    }

    const apiKey = process.env.API_KEY;
    if (!apiKey) {
        throw new Error('API_KEY is not configured');
    }

    const url = `${base}${pathName.startsWith('/') ? pathName : `/${pathName}`}`;
    // Use only lowercase `api`. Node's fetch Headers are case-insensitive; setting
    // both `api` and `API` concatenates them into "key, key" → Invalid API key.
    const headers = {
        api: String(apiKey).trim(),
        Accept: 'application/json',
        ...(options.body != null ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
    };

    const response = await formbarFetchWithAnonymousClient(url, {
        method: options.method || (options.body != null ? 'POST' : 'GET'),
        headers,
        body: options.body != null ? JSON.stringify(options.body) : undefined,
    });

    const payload = await parseJsonResponse(response);

    if (!response.ok) {
        const err = new Error(extractErrorMessage(payload, response.status));
        err.status = response.status;
        err.payload = payload;
        throw err;
    }

    return payload;
}

/**
 * Verify an OAuth redirect JWT via Bearer GET /api/v1/user/me.
 * @param {string} formbarToken
 * @returns {Promise<object>} Formbar user profile (payload.data)
 */
async function verifyFormbarLoginToken(formbarToken) {
    const base = getFormbarApiBase();
    if (!base) {
        throw new Error('FORMBAR_API_URL is not configured');
    }

    const response = await fetch(`${base}/user/me`, {
        headers: {
            Authorization: `Bearer ${formbarToken}`,
            Accept: 'application/json',
        },
    });

    const payload = await parseJsonResponse(response);

    if (!response.ok) {
        const err = new Error(extractErrorMessage(payload, response.status));
        err.status = response.status;
        err.payload = payload;
        throw err;
    }

    const me = payload?.data;
    if (!payload?.success || !me?.id || !(me.displayName || me.username || me.name)) {
        const err = new Error('Unable to verify Formbar user');
        err.status = 401;
        err.payload = payload;
        throw err;
    }

    return me;
}

module.exports = {
    getAnonymousClientId,
    formbarFetchWithAnonymousClient,
    formbarApiRequest,
    verifyFormbarLoginToken,
};
