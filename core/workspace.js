// Only checked, plain JSON crosses the persistence boundary.
export function check(ok, code) {
    if (!ok) throw new Error(code);
}
export function fields(value, keys, optional=[]) {
    check(value && Object.getPrototypeOf(value) === Object.prototype &&
        Object.keys(value).every(k => keys.includes(k) || optional.includes(k)) &&
        keys.every(key => Object.hasOwn(value, key)), 'INVALID_FIELDS');
}
function safeText(value) {
    check(typeof value === 'string' && !/[\u0000-\u001f]|(?:bearer\s+|sk-|AIza)[a-zA-Z0-9_-]{8,}/i.test(value), 'SENSITIVE_OR_INVALID');
}
export function nativeId(value) {
    check(typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value), 'INVALID_SECRET_REFERENCE');
    return value;
}
export function id(value) {
    safeText(value);
    check(typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value), 'INVALID_ID');
    return value;
}
function label(value) {
    safeText(value);
    check(value.trim() && value.length <= 160, 'INVALID_LABEL');
}
export function endpoint(value) {
    safeText(value);
    check(typeof value === 'string' && value.length < 2048 &&
        /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[a-z0-9_.~-]+)*\/?$/i.test(value), 'INVALID_URL');
    check(URL.canParse(value) && new URL(value).href.replace(/\/$/, '') === value.replace(/\/$/, ''), 'INVALID_URL');
    return value.replace(/\/$/, '');
}
export function empty() {
    return {schemaVersion:1, providers:[], keys:[], models:[], connections:[], favorites:[], bindings:[], home:'favorites'};
}
function optionalText(value,limit=160) {
    safeText(value);
    check(value.length<=limit,'TEXT_TOO_LONG');
}
function labels(values,limit=64) {
    check(Array.isArray(values) && values.length<=limit && new Set(values).size===values.length,'INVALID_LABELS');
    values.forEach(label);
}
function color(value) {
    check(typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value),'INVALID_COLOR');
}
function timestamp(value) {
    check(Number.isSafeInteger(value) && value>=0 && value<=8640000000000000,'INVALID_TIMESTAMP');
}
function index(rows, shape, validate, optional=[]) {
    check(Array.isArray(rows) && rows.length <= 20000, 'INVALID_LIST');
    const map = new Map();
    for (const row of rows) {
        fields(row, ['id', ...shape], optional);
        for (const k of optional) {
            if (!Object.hasOwn(row,k)) continue;
            const value=row[k];
            if (['archived','manual','missing','pinned'].includes(k)) check(typeof value==='boolean','INVALID_FLAG');
            else if (['tags','capabilities'].includes(k)) labels(value);
            else if (k==='rating') check(Number.isFinite(value) && value>=0 && value<=5,'INVALID_RATING');
            else if (k==='updatedAt') {
                if (typeof value==='string') {
                    check(/^\d{4}-\d{2}-\d{2}T[0-9:.-]+Z$/.test(value),'INVALID_TIMESTAMP');
                    timestamp(Date.parse(value));
                } else timestamp(value);
            } else optionalText(value,k==='note'?1000:160);
        }
        check(!map.has(id(row.id)), 'DUPLICATE_ID');
        validate(row);
        map.set(row.id, row);
    }
    return map;
}
export function validate(data) {
    fields(data, Object.keys(empty()),['plans','history','preferences','results','tagColors','pendingSwitch']);
    check(data.schemaVersion === 1, 'UNSUPPORTED_VERSION');
    check(['favorites','models','providers','bindings','settings'].includes(data.home), 'INVALID_HOME');
    const providers = index(data.providers, ['name','url','protocol','enabled','defaultKeyId'], p => {
        label(p.name);
        endpoint(p.url);
        id(p.protocol);
        check(typeof p.enabled === 'boolean', 'INVALID_FLAG');
    },['category','note','tags','billing','price','archived']);
    const keys = index(data.keys, ['providerId','type','nativeId','alias'], k => {
        check(providers.has(k.providerId), 'MISSING_PROVIDER');
        id(k.type);
        if (k.nativeId!==null) nativeId(k.nativeId);
        label(k.alias);
    },['note','archived']);
    for (const p of providers.values()) {
        check(p.defaultKeyId === null || keys.get(p.defaultKeyId)?.providerId === p.id, 'INVALID_DEFAULT');
    }
    const models = index(data.models, ['providerId','keyId','remoteId'], m => {
        check(providers.has(m.providerId) && keys.get(m.keyId)?.providerId === m.providerId, 'MODEL_SOURCE');
        label(m.remoteId);
    },['name','note','price','rating','tags','capabilities','archived','missing','manual','updatedAt']);
    const connections = index(data.connections, ['modelId','providerId','keyId','protocol'], c => {
        const m = models.get(c.modelId);
        check(m && m.keyId === c.keyId && m.providerId === c.providerId &&
            providers.get(c.providerId).protocol === c.protocol, 'ROUTE_MISMATCH');
    });
    index(data.favorites, ['connectionId'], f => check(connections.has(f.connectionId), 'MISSING_CONNECTION'),['group','pinned','tags']);
    const occupied = new Set();
    const bindings=index(data.bindings, ['alias','plugin','connectionId','rank','group','hidden','mode'], b => {
        check(b.id!=='main','RESERVED_TARGET');
        label(b.alias);
        check(typeof b.group === 'string', 'INVALID_GROUP');
        if (b.group) label(b.group);
        check(Number.isSafeInteger(b.rank) && typeof b.hidden === 'boolean' &&
            ['independent','follow'].includes(b.mode), 'INVALID_BINDING');
        check(b.connectionId === null || connections.has(b.connectionId), 'MISSING_CONNECTION');
        if (b.plugin === null) {
            check(b.connectionId === null && b.mode === 'independent', 'UNBOUND');
            return;
        }
        const p = b.plugin;
        fields(p, ['pluginId','nativeName','version','origin','entryId','adapterId']);
        Object.values(p).forEach(label);
        const identity = JSON.stringify([p.origin,p.pluginId,p.entryId]);
        check(!occupied.has(identity), 'DUPLICATE_ENTRY');
        occupied.add(identity);
    });
    const target=key=>check(key==='main' || bindings.has(key),'MISSING_TARGET');
    const route=key=>check(connections.has(key),'MISSING_CONNECTION');
    if(Object.hasOwn(data,'pendingSwitch')){
        const tx=data.pendingSwitch;
        fields(tx,['id','at','steps']);id(tx.id);timestamp(tx.at);
        check(Array.isArray(tx.steps)&&tx.steps.length>0&&tx.steps.length<=20001,'INVALID_STEPS');
        for(const step of tx.steps){
            fields(step,['targetId','connectionId','previousConnectionId','before','after']);
            target(step.targetId);
            for(const ref of [step.connectionId,step.previousConnectionId])if(ref!==null)route(ref);
            label(step.before);label(step.after);
        }
    }
    if (Object.hasOwn(data,'plans')) index(data.plans,['name','note','archived','targets'],plan=>{
        label(plan.name);
        optionalText(plan.note,1000);
        check(typeof plan.archived==='boolean','INVALID_FLAG');
        check(Array.isArray(plan.targets) && plan.targets.length<=bindings.size+1,'INVALID_TARGETS');
        const seen=new Set();
        for (const change of plan.targets) {
            fields(change,['targetId','connectionId']);
            target(change.targetId);
            if (change.connectionId!==null) route(change.connectionId);
            check(!seen.has(change.targetId),'DUPLICATE_TARGET');
            seen.add(change.targetId);
        }
    });
    if (Object.hasOwn(data,'history')) index(data.history,['targetId','connectionId','at'],row=>{
        timestamp(row.at);target(row.targetId);route(row.connectionId);
    });
    if (Object.hasOwn(data,'results')) index(data.results,['connectionId','at','summary'],row=>{
        timestamp(row.at);route(row.connectionId);optionalText(row.summary,500);
    });
    if (Object.hasOwn(data,'preferences')) {
        const prefs=data.preferences;
        fields(prefs,['theme','density','accent'],['collapsed']);
        check(['auto','light','dark'].includes(prefs.theme) &&
            ['compact','normal','roomy'].includes(prefs.density),'INVALID_PREFERENCES');
        if (prefs.accent!=='') color(prefs.accent);
        if (Object.hasOwn(prefs,'collapsed')) labels(prefs.collapsed,20000);
    }
    if (Object.hasOwn(data,'tagColors')) {
        const names=new Set();
        index(data.tagColors,['name','color'],row=>{
            label(row.name);color(row.color);
            check(!names.has(row.name),'DUPLICATE_TAG');
            names.add(row.name);
        });
    }
    return data;
}
// This migration only covers our explicit pre-release fixture.
// JSON.parse already validated syntax. Inspect complete string tokens so braces
// inside labels cannot be mistaken for object boundaries.
function checkFieldNames(json) {
    const stack = [];
    for (const [token] of json.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
        if (token === '{') stack.push(new Set());
        else if (token === '}') stack.pop();
        else if (token.endsWith(':')) {
            const name = JSON.parse(token.slice(0,-1));
            const keys = stack.at(-1);
            check(!keys.has(name), 'DUPLICATE_FIELD');
            keys.add(name);
        }
        check(stack.length <= 16, 'DEPTH_LIMIT');
    }
}
export function decode(json) {
    check(typeof json === 'string' && new TextEncoder().encode(json).length <= 4194304, 'SIZE_LIMIT');
    let data;
    try { data = JSON.parse(json); } catch { throw new Error('INVALID_JSON'); }
    checkFieldNames(json);
    if (data?.schemaVersion === 0) {
        fields(data, Object.keys(empty()).filter(k => k !== 'home'));
        data = {...data, schemaVersion:1, home:'favorites'};
    }
    return validate(data);
}
