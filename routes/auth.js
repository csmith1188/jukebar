const express = require('express');
const router = express.Router();
const db = require('../utils/database');
const { setRawToken } = require('./socket');
const { getFormbarClientUrl, getPublicBaseUrl } = require('../utils/formbarUrls');
const { verifyFormbarLoginToken } = require('../utils/formbarHttp');

function buildOauthRedirectUrl(callbackUrl) {
    const loginUrl = new URL('/oauth', getFormbarClientUrl());
    loginUrl.searchParams.set('redirectURL', callbackUrl);
    return loginUrl.toString();
}

function persistUserSession(req, formbarToken, me, redirectTo, res) {
    const displayName = me.displayName || me.username || me.name;
    const permission = me.permissions ?? me.classPermissions ?? 2;

    req.session.formbarToken = formbarToken;
    req.session.rawToken = formbarToken;
    req.session.token = me;
    req.session.user = displayName;
    req.session.permission = permission;
    req.session.formbarId = Number(me.id);

    setRawToken(formbarToken);

    db.run('UPDATE users SET permission = ? WHERE id = ?', [permission || 2, me.id]);

    db.run('INSERT INTO users (id, displayName, pin) VALUES (?, ?, ?)', [me.id, displayName, null], (err) => {
        if (err && err.message.includes('no such table')) {
            db.run('CREATE TABLE users (id INTEGER PRIMARY KEY, displayName TEXT, pin INTERGER)', (createErr) => {
                if (createErr) {
                    console.error('Error creating users table:', createErr.message);
                    return res.status(500).send('Database error');
                }
                db.run('INSERT INTO users (id, displayName, pin) VALUES (?, ?, ?)', [me.id, displayName, null], (insertErr) => {
                    if (insertErr && !insertErr.message.includes('UNIQUE constraint failed')) {
                        console.error('Database error:', insertErr.message);
                    }
                    return req.session.save(() => res.redirect(redirectTo));
                });
            });
            return;
        }

        if (err && !err.message.includes('UNIQUE constraint failed')) {
            console.error('Database error:', err.message);
            return res.status(500).send('Database error');
        }

        return req.session.save(() => res.redirect(redirectTo));
    });
}

router.get('/login', async (req, res) => {
    const loginCallback = `${getPublicBaseUrl()}/login`;
    const redirectTo = req.query.redirectURL || '/spotify';

    // Already logged in — do not bounce through Formbar again.
    if (!req.query.token && req.session.formbarToken && req.session.user) {
        return res.redirect(redirectTo);
    }

    if (!req.query.token) {
        return res.redirect(buildOauthRedirectUrl(loginCallback));
    }

    const formbarToken = String(req.query.token);

    try {
        const me = await verifyFormbarLoginToken(formbarToken);
        return persistUserSession(req, formbarToken, me, redirectTo, res);
    } catch (err) {
        console.error('Formbar login error:', err.message || err);
        req.session.destroy(() => {});
        // Do NOT redirect back to Formbar OAuth — that causes an infinite loop.
        if (err.status === 401 || err.status === 403) {
            return res.status(401).send('Invalid or expired Formbar login token.');
        }
        return stripTrailingSlash(parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname));
    } catch {
        return configured;
    }
}

const FORMBAR_ADDRESS = stripTrailingSlash(process.env.FORMBAR_ADDRESS);
const AUTH_URL = `${FORMBAR_ADDRESS}/oauth`;
const THIS_URL = `${getPublicBaseUrl()}/login`;

router.get('/login', (req, res) => {
    if (req.query.token) {
        const rawToken = req.query.token; // Get the actual raw token
        const tokenData = jwt.decode(rawToken);

        req.session.token = tokenData;
        req.session.user = tokenData.displayName;
        req.session.permission = tokenData.permissions;
        req.session.rawToken = rawToken;

        // Set the token for WebSocket authentication
        setRawToken(rawToken);

        // Update permission level on every login so it's available for ban checks
        db.run("UPDATE users SET permission = ? WHERE id = ?", [tokenData.permissions || 2, tokenData.id]);

        db.run("INSERT INTO users (id, displayName, pin) VALUES (?, ?, ?)", [tokenData.id, tokenData.displayName, null], (err) => {
            // if the table doesnt exist, create it
            if (err && err.message.includes('no such table')) {
                db.run("CREATE TABLE users (id INTEGER PRIMARY KEY, displayName TEXT, pin INTERGER)", (err) => {
                    if (err) {
                        console.error('Error creating users table:', err.message);
                    } else {
                        // Try inserting again
                        db.run("INSERT INTO users (id, displayName, pin) VALUES (?, ?, ?)", [tokenData.id, tokenData.displayName, null], (err) => {
                            if (err) {
                                if (err.message.includes('UNIQUE constraint failed')) {
                                    // User already exists
                                } else {
                                    console.error('Database error:', err.message);
                                }
                            } else {
//console.log('New user added to database');
                            }
                        });
                        const redirectTo = req.query.redirectURL || '/app/player';
                        res.redirect(redirectTo);
                    }
                });
            } else if (err && err.message.includes('UNIQUE constraint failed')) {
                const redirectTo = req.query.redirectURL || '/app/player';
                res.redirect(redirectTo);
            } else if (err) {
                console.error('Database error:', err.message);
                res.status(500).send('Unable to complete Formbar login.');
            } else {
//console.log('New user added to database');
                const redirectTo = req.query.redirectURL || '/app/player';
                res.redirect(redirectTo);
            }
        });
    } else {
        res.redirect(`${AUTH_URL}?redirectURL=${encodeURIComponent(THIS_URL)}`);

    }
});

function getRawToken(req) {
    return req.session?.formbarToken || req.session?.rawToken || null;
}

router.get('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/login'));
});

module.exports = { router, getRawToken, getPublicBaseUrl };
