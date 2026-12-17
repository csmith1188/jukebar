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
        return res.status(500).send('Unable to complete Formbar login.');
    }
});

function getRawToken(req) {
    return req.session?.formbarToken || req.session?.rawToken || null;
}

router.get('/logout', (req, res) => {
    req.session.destroy(() => res.redirect('/login'));
});

module.exports = { router, getRawToken, getPublicBaseUrl };
