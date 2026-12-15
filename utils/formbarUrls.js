/**
 * Formbar RC URL helpers.
 * Client host = OAuth UI; API host = REST + Socket.IO.
 */

function stripTrailingSlash(value) {
    return String(value || '').replace(/\/+$/, '');
}

function stripOauthSuffix(value) {
    return stripTrailingSlash(value).replace(/\/oauth$/i, '');
}

function getFormbarClientUrl() {
    const raw =
        process.env.FORMBAR_CLIENT_URL ||
        process.env.AUTH_URL ||
        'https://formbeta.yorktechapps.com';
    return stripOauthSuffix(raw) || 'https://formbeta.yorktechapps.com';
}

function getFormbarApiUrl() {
    const raw = process.env.FORMBAR_API_URL || '';
    if (raw) return stripTrailingSlash(raw);

    // Legacy single-host aliases (pre-RC)
    const legacy = process.env.FORMBAR_ADDRESS || process.env.AUTH_URL;
    if (legacy) {
        const base = stripOauthSuffix(legacy);
        // formbeta is the client only — do not use it as the API host
        if (base && !/formbeta\.yorktechapps\.com$/i.test(base)) return base;
    }
    return 'https://formbarapi.yorktechapps.com';
}

/** REST base including /api/v1 (no trailing slash) */
function getFormbarApiBase() {
    const apiUrl = getFormbarApiUrl();
    if (!apiUrl) return null;
    if (/\/api\/v1$/i.test(apiUrl)) return apiUrl;
    if (/\/api$/i.test(apiUrl)) return `${apiUrl}/v1`;
    return `${apiUrl}/api/v1`;
}

/**
 * Public base URL of THIS app (OAuth redirect target host).
 * Prefer THIS_URL / URL / RENDER_EXTERNAL_URL. Never append the internal PORT on Render.
 */
function getPublicBaseUrl() {
    const configured = stripTrailingSlash(
        process.env.THIS_URL || process.env.URL || process.env.RENDER_EXTERNAL_URL || ''
    ).replace(/\/login$/i, '');
    const port = process.env.PORT || 5000;

    if (!configured) {
        return `http://localhost:${port}`;
    }

    try {
        const parsed = new URL(configured);
        const host = parsed.hostname.toLowerCase();
        const isLocal =
            host === 'localhost' ||
            host === '127.0.0.1' ||
            host.endsWith('.local');
        // Local / *.local hosts often omit the app port (e.g. formpix.local → :5000).
        // Do not append PORT for production hosts (Render, reverse proxies on :80/:443).
        if (isLocal && !parsed.port) {
            return `${parsed.protocol}//${parsed.hostname}:${port}`;
        }
        return stripTrailingSlash(parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname));
    } catch {
        return configured;
    }
}

module.exports = {
    stripTrailingSlash,
    stripOauthSuffix,
    getFormbarClientUrl,
    getFormbarApiUrl,
    getFormbarApiBase,
    getPublicBaseUrl,
};
