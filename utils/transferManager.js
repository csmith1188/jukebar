/**
 * Transfer Manager
 *
 * Handles pool-based digipog transfers via Formbar socket.
 * Replaces the old HTTP-based transfer logic with socket events.
 *
 * Transfer flow:
 *   1. Validate input (amount, sender, pool, PIN)
 *   2. Emit 'transferDigipogs' event with typed from/to
 *   3. Wait for 'transferResponse'
 *   4. Return structured success or throw with error details
 *
 * Falls back to HTTP /api/v1/digipogs/transfer if socket is unavailable.
 */

require('dotenv').config({ quiet: true });
const socketManager = require('./socketManager');
const { getFormbarApiUrl } = require('./formbarUrls');
const { formbarApiRequest } = require('./formbarHttp');

const POOL_ID = Number(process.env.POOL_ID);

/**
 * Validate transfer parameters before sending.
 * @param {object} params
 * @throws {Error} If validation fails
 */
function validateTransferParams({ from, to, amount, pin }) {
    if (!from || isNaN(Number(from))) {
        throw new Error('Invalid sender ID');
    }
    if (!to || isNaN(Number(to))) {
        throw new Error('Invalid recipient/pool ID');
    }
    if (!amount || Number(amount) <= 0) {
        throw new Error('Amount must be greater than 0');
    }
    if (pin == null || isNaN(Number(pin))) {
        throw new Error('Valid PIN is required');
    }
}

/**
 * Build Formbar RC transfer payload with typed accounts.
 */
function buildTransferPayload({ from, to, amount, pin, reason, pool }) {
    const fromId = Number(from);
    const toId = Number(to);
    const toType = pool || toId === POOL_ID ? 'pool' : 'user';
    // Pool → user refunds use the pool as sender
    const fromType = toType === 'user' && fromId === POOL_ID ? 'pool' : 'user';

    return {
        from: { id: fromId, type: fromType },
        to: { id: toId, type: toType },
        amount: Number(amount),
        reason: String(reason),
        pin: Number(pin),
    };
}

/**
 * Perform a transfer via Formbar socket.
 *
 * @param {object} params
 * @param {number} params.from   - Sender user ID
 * @param {number} params.to     - Recipient/pool ID
 * @param {number} params.amount - Amount to transfer
 * @param {number} params.pin    - Sender's PIN
 * @param {string} params.reason - Reason for transfer
 * @param {boolean} params.pool  - Whether this is a pool-based transfer (optional)
 * @returns {Promise<object>} Transfer response
 * @throws {Error} With message and optional .details property
 */
async function transfer({ from, to, amount, pin, reason = 'Jukebar Payment', pool = false }) {
    // Step 1: Validate inputs
    validateTransferParams({ from, to, amount, pin });

    const payload = buildTransferPayload({ from, to, amount, pin, reason, pool });

    console.log('[TransferManager] Initiating transfer:', {
        from: payload.from,
        to: payload.to,
        amount: payload.amount,
        reason: payload.reason,
    });

    // Step 2: Try socket-based transfer first
    if (socketManager.isSocketConnected()) {
        try {
            const response = await socketManager.emitWithResponse(
                'transferDigipogs',
                payload,
                'transferResponse',
                15000
            );

            console.log('[TransferManager] Socket transfer response:', response);

            if (response && (response.ok || response.success)) {
                return response;
            }

            if (response && (response.error || response.message)) {
                const err = new Error(response.error || response.message || 'Transfer failed');
                err.details = response;
                throw err;
            }

            if (response) {
                return response;
            }

            throw new Error('Empty response from Formbar');
        } catch (socketError) {
            // If it's a validation/business error, re-throw
            if (socketError.details) throw socketError;

            // Socket timeout or connection error - fall back to HTTP
            console.warn('[TransferManager] Socket transfer failed, falling back to HTTP:', socketError.message);
        }
    } else {
        console.warn('[TransferManager] Socket not connected, using HTTP fallback');
    }

    // Step 3: HTTP fallback
    return httpTransfer(payload);
}

/**
 * Perform a refund transfer (from owner back to user).
 * Uses the same pool transfer mechanism.
 *
 * @param {object} params
 * @param {number} params.from   - Owner/pool ID (source of refund)
 * @param {number} params.to     - User ID (refund recipient)
 * @param {number} params.amount - Refund amount
 * @param {number} params.pin    - Owner's PIN
 * @param {string} params.reason - Reason for refund
 * @returns {Promise<object>}
 */
async function refund({ from, to, amount, pin, reason = 'Jukebar Refund' }) {
    // Refunds use the same transfer mechanism
    return transfer({ from, to, amount, pin, reason });
}

/**
 * HTTP fallback for transfers when socket is unavailable.
 * Uses Formbar RC /api/v1/digipogs/transfer with the server API key.
 * @param {object} payload - Transfer payload
 * @returns {Promise<object>}
 */
async function httpTransfer(payload) {
    console.log('[TransferManager] HTTP fallback transfer to:', getFormbarApiUrl());

    try {
        const responseJson = await formbarApiRequest('/digipogs/transfer', {
            method: 'POST',
            body: payload,
        });

        if (responseJson && (responseJson.ok || responseJson.success || responseJson.data)) {
            return responseJson;
        }

        let errorMessage = 'Transfer failed';

        if (responseJson?.token) {
            try {
                const jwt = require('jsonwebtoken');
                const decoded = jwt.decode(responseJson.token);
                if (decoded?.message) errorMessage = decoded.message;
            } catch (_) { /* ignore decode error */ }
        }

        if (errorMessage === 'Transfer failed') {
            errorMessage = responseJson?.message
                || responseJson?.error
                || responseJson?.details?.message
                || responseJson?.data?.message
                || 'Transfer failed';
        }

        const err = new Error(errorMessage);
        err.details = responseJson;
        throw err;
    } catch (fetchError) {
        // If it's our structured error, re-throw
        if (fetchError.details || fetchError.payload) {
            if (!fetchError.details && fetchError.payload) {
                fetchError.details = fetchError.payload;
            }
            throw fetchError;
        }

        // Network-level error
        throw new Error(`Failed to connect to Formbar: ${fetchError.message}`);
    }
}

/**
 * Transfer to pool (convenience function using POOL_ID from env).
 * @param {object} params
 * @param {number} params.from   - Sender user ID
 * @param {number} params.amount - Amount to transfer
 * @param {number} params.pin    - Sender's PIN
 * @param {string} params.reason - Reason for transfer
 * @returns {Promise<object>}
 */
async function transferToPool({ from, amount, pin, reason = 'Jukebar Payment' }) {
    return transfer({ from, to: POOL_ID, amount, pin, reason, pool: true });
}

/**
 * Refund from pool (convenience function using POOL_ID from env).
 * @param {object} params
 * @param {number} params.to     - User ID (refund recipient)
 * @param {number} params.amount - Refund amount
 * @param {number} params.pin    - Owner's PIN
 * @param {string} params.reason - Reason for refund
 * @returns {Promise<object>}
 */
async function refundFromPool({ to, amount, pin, reason = 'Jukebar Refund' }) {
    return transfer({ from: POOL_ID, to, amount, pin, reason });
}

module.exports = {
    transfer,
    refund,
    transferToPool,
    refundFromPool,
    validateTransferParams
};
