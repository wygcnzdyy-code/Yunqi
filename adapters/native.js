import {check, endpoint, id, nativeId, validate} from '../core/workspace.js';

// Project only routing metadata. Never retain a host secret value or label.
export function references(state, type) {
    id(type);
    check(state && Object.hasOwn(state,type) && Array.isArray(state[type]), 'NO_SECRET_STATE');
    return state[type].map(item => {
        check(typeof item?.active === 'boolean', 'INVALID_STATE');
        return {nativeId:nativeId(item.id), type, active:item.active};
    });
}

// Approval lives outside the portable catalogue. No network or mutation here.
export function resolveReference(data, connectionId, state, approval) {
    validate(data);
    const c = data.connections.find(row => row.id === connectionId);
    const p = data.providers.find(row => row.id === c?.providerId);
    const k = data.keys.find(row => row.id === c?.keyId);
    check(p?.enabled && k && k.providerId === p.id, 'UNAVAILABLE');
    check(approval && approval.url === endpoint(p.url) && approval.protocol === p.protocol &&
        approval.type === k.type && approval.nativeId === k.nativeId, 'APPROVAL_REQUIRED');
    const matches = references(state,k.type).filter(row => row.nativeId === k.nativeId);
    check(matches.length === 1, 'UNAVAILABLE');
    return matches[0];
}
