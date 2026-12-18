import {check,decode} from '../core/workspace.js';

export function inspect(ctx) {
    const settings = ctx?.extensionSettings;
    const readable = !!settings && typeof settings === 'object' && !Array.isArray(settings);
    return {
        api: typeof ctx?.mainApi === 'string' && /^[\w.-]{1,50}$/.test(ctx.mainApi) ? ctx.mainApi : null,
        settings: readable,
        saveHook: typeof ctx?.saveSettingsDebounced === 'function',
        profile: typeof ctx?.ConnectionManagerRequestService?.sendRequest === 'function',
        headers: typeof ctx?.getRequestHeaders === 'function',
    };
}

// Read just our optional namespace. No write to the host's entire settings tree.
export function nativeCopy(ctx) {
    const settings = ctx?.extensionSettings;
    if (!inspect(ctx).settings || !Object.hasOwn(settings,'apiManagerPro')) return null;
    return decode(JSON.stringify(settings.apiManagerPro));
}

export async function request(path, options = {}, parent, ms = 8000) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (parent?.aborted) cancel();
    parent?.addEventListener('abort',cancel,{once:true});
    const timer = setTimeout(cancel,ms);
    try {
        const response = await fetch(path, {...options, mode:'same-origin', credentials:'same-origin',
            redirect:'error',cache:'no-store',signal:controller.signal});
        check(response.ok, 'HTTP_'+response.status);
        return await response.json();
    } finally {
        clearTimeout(timer);
        parent?.removeEventListener('abort',cancel);
    }
}

function descriptor(row) {
    if (!row || !['global','local','system'].includes(row.type) || typeof row.name !== 'string') return;
    const segments = row.name.split('/');
    if (segments.length !== (row.type === 'system' ? 1 : 2) ||
        (segments.length === 2 && segments[0] !== 'third-party')) return;
    if (segments.some(s => !s || s === '.' || s === '..' || s.length > 120 || /[\\%?#:\u0000-\u001f]/.test(s))) return;
    return {origin:row.type,pluginId:row.name,path:segments.map(encodeURIComponent).join('/')};
}
function metadata(value) {
    return typeof value === 'string' && value.trim() && value.length <= 160 && !/[\u0000-\u001f]/.test(value) ? value : null;
}

export async function discover(ctx, signal, get=request) {
    const rows = await get('/api/extensions/discover', {}, signal);
    check(Array.isArray(rows) && rows.length <= 500,'INVALID_DISCOVERY');
    const disabled = ctx?.extensionSettings?.disabledExtensions;
    const items = new Map();
    let skipped=0;
    for (const row of rows) {
        const d=descriptor(row);
        if (!d) { skipped++; continue; }
        if (!items.has(d.pluginId) || d.origin === 'local') items.set(d.pluginId,d);
    }
    const list = [...items.values()];
    const output = [];
    let next=0;
    async function worker() {
        while (next < list.length) {
            check(!signal.aborted,'CANCELLED');
            const {pluginId,origin,path}=list[next++];
            const item={pluginId,origin,disabled:Array.isArray(disabled)?disabled.includes(pluginId):null};
            try {
                const m=await get('/scripts/extensions/'+path+'/manifest.json',{},signal);
                item.nativeName=metadata(m.display_name);
                item.version=metadata(m.version);
                item.incomplete=!item.nativeName || !item.version;
            } catch {
                check(!signal.aborted,'CANCELLED');
                item.incomplete=true;
            }
            output.push(item);
        }
    }
    await Promise.all(Array.from({length:4},worker));
    check(!signal.aborted,'CANCELLED');
    return {skipped,items:output.sort((a,b)=>a.pluginId.localeCompare(b.pluginId))};
}
