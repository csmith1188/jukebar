const jwt = require('jsonwebtoken');

function isAuthenticated(req, res, next) {
    if (req.session.formbarToken && req.session.user && req.session.token?.id) {
        try {
            // Soft expiry check on the OAuth JWT (login was verified via /user/me).
            const decoded = jwt.decode(req.session.formbarToken);
            const currentTime = Math.floor(Date.now() / 1000);
            if (decoded?.exp && decoded.exp < currentTime) {
                throw new Error('Token has expired');
            }
            return next();
        } catch (err) {
            req.session.destroy(() => {});
            if (req.headers.accept && req.headers.accept.includes('application/json')) {
                return res.status(401).json({ error: 'Unauthorized' });
            }
            return res.redirect('/login');
        }
    }

    if (req.headers.accept && req.headers.accept.includes('application/json')) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    return res.redirect('/login');
}

module.exports = {
    isAuthenticated
};
