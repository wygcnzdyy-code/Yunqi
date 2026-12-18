import {check,validate} from './workspace.js';

export function register(draft,{alias,group='',candidate=null,entry='default',existing=null}) {
    const data=structuredClone(draft.data);
    const rows=data.bindings;
    const name=alias.trim();
    check(name,'NAME_REQUIRED');
    if (existing) {
        const row=rows.find(b=>b.id===existing);
        check(row,'MISSING_ENTRY');
        row.alias=name;
        row.group=group.trim();
    } else {
        const bytes=crypto.getRandomValues(new Uint8Array(16));
        const id=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
        let plugin=null;
        if (candidate) {
            const {origin,pluginId,nativeName,version}=candidate;
            check(nativeName && version && !candidate.incomplete,'UNKNOWN_PLUGIN');
            plugin={origin,pluginId,nativeName,version,entryId:entry.trim(),adapterId:'unverified'};
        }
        rows.push({id,alias:name,group:group.trim(),rank:rows.length,hidden:false,mode:'independent',connectionId:null,plugin});
    }
    draft.data=validate(data);
    return draft;
}

export function status(binding,scan) {
    const p=binding.plugin;
    if (!p) return '待绑定';
    if (!scan) return '待扫描';
    const found=scan.items.find(i=>i.pluginId===p.pluginId);
    if (!found) return scan.skipped ? '清单不完整' : '未发现';
    if (found.incomplete) return '信息不全';
    if (found.origin!==p.origin || found.version!==p.version || found.nativeName!==p.nativeName) return '需复核';
    if (found.disabled) return '已停用';
    return '待适配';
}
