import {check,validate} from './workspace.js';

const tables=['providers','keys','models','connections','favorites','bindings','plans','history','results','tagColors'];
export function uid() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
}

function mutate(data,action) {
    const staged=structuredClone(data);
    const result=action(staged);
    Object.assign(data,validate(staged));
    return result;
}
function get(data,table,key) {
    check(tables.includes(table),'INVALID_TABLE');
    const row=data[table]?.find(x=>x.id===key);
    check(row,'MISSING_ROW');
    return row;
}
export function connectionFor(data,modelId) {
    return data.connections.find(c=>c.modelId===modelId);
}
function connect(data,m,protocol) {
    data.connections.push({id:uid(),modelId:m.id,providerId:m.providerId,keyId:m.keyId,protocol});
}

export function put(data,table,fields) {
    check(tables.includes(table),'INVALID_TABLE');
    return mutate(data,d=>{
        const rows=d[table]??=[];
        const pos=rows.findIndex(row=>row.id===fields.id);
        const defaults={
            providers:{enabled:true,defaultKeyId:null,protocol:'custom'},
            keys:{nativeId:null,type:'custom'}, models:{manual:true},
            plans:{note:'',archived:false,targets:[]},
        };
        const old=rows[pos];
        const row={...(old??defaults[table]),...structuredClone(fields),id:fields.id??uid()};
        if (table==='models') {
            check(!rows.some(x=>x.id!==row.id && x.keyId===row.keyId && x.remoteId===row.remoteId),'DUPLICATE_MODEL');
            if (old) check(old.keyId===row.keyId && old.providerId===row.providerId,'SOURCE_IMMUTABLE');
            if (!connectionFor(d,row.id)) connect(d,row,get(d,'providers',row.providerId).protocol);
        } else if (table==='keys') {
            if (old) check(old.providerId===row.providerId,'SOURCE_IMMUTABLE');
            if (row.nativeId!==null) check(!rows.some(x=>x.id!==row.id && x.nativeId===row.nativeId &&
                x.providerId===row.providerId && x.type===row.type),'DUPLICATE_KEY');
            const provider=get(d,'providers',row.providerId);
            if (!old && provider.defaultKeyId===null) provider.defaultKeyId=row.id;
        } else if (table==='favorites') {
            check(!rows.some(x=>x.id!==row.id && x.connectionId===row.connectionId),'DUPLICATE_FAVORITE');
        }
        if (old) rows[pos]=row;
        else rows.push(row);
        return row;
    });
}

export function copyProvider(data,key) {
    const {id,...source}=get(data,'providers',key);
    return put(data,'providers',{...source,name:source.name.slice(0,155)+' 副本',defaultKeyId:null,enabled:false,archived:false});
}

// Only manager-owned references are visible here. A live host must also check its actual state.
export function refs(d,table,key) {
    get(d,table,key);
    const linked=row=>table==='providers'?row.providerId===key:table==='keys'?row.keyId===key:
        table==='models'?row.modelId===key:table==='connections' && row.id===key;
    const ids=new Set(d.connections.filter(linked).map(c=>c.id));
    const out=[];
    if(table==='providers') for(const k of d.keys.filter(linked)) out.push('密钥 · '+k.alias);
    if(table==='providers'||table==='keys') for(const m of d.models.filter(linked)) out.push('模型 · '+m.remoteId);
    if(table==='keys') for(const p of d.providers) if(p.defaultKeyId===key) out.push('默认密钥 · '+p.name);
    for(const b of d.bindings) if(ids.has(b.connectionId)) out.push('副 API · '+b.alias);
    for(const f of d.favorites) if(ids.has(f.connectionId)) out.push('收藏 · '+(f.group||'未分组'));
    const uses=t=>ids.has(t.connectionId) || (table==='bindings' && t.targetId===key);
    for(const p of d.plans??[]) if(p.targets.some(uses)) out.push('方案 · '+p.name);
    const history=(d.history??[]).filter(uses);
    if(history.some(h=>h.targetId==='main')) out.push('主 API 历史记录');
    if(history.length) out.push('使用历史 · '+history.length);
    const results=(d.results??[]).filter(uses);
    if(results.length) out.push('诊断记录 · '+results.length);
    return out;
}
function removeModels(d,selected) {
    const ids=new Set(d.connections.filter(c=>selected.has(c.modelId)).map(c=>c.id));
    const linked=r=>ids.has(r.connectionId);
    check(![d.favorites,d.bindings,d.history??[],d.results??[]].some(rows=>rows.some(linked)) &&
        !(d.plans??[]).some(p=>p.targets.some(linked)),'IN_USE');
    d.models=d.models.filter(m=>!selected.has(m.id));
    d.connections=d.connections.filter(c=>!ids.has(c.id));
}
export function remove(data,table,key) {
    return mutate(data,d=>{
        get(d,table,key);
        if (table==='models') return removeModels(d,new Set([key]));
        check(!refs(d,table,key).length,'IN_USE');
        d[table]=d[table].filter(row=>row.id!==key);
    });
}
export function move(data,table,key,delta) {
    return mutate(data,d=>{
        check(Number.isSafeInteger(delta),'INVALID_ORDER');
        const item=get(d,table,key),rows=d[table];
        const index=rows.indexOf(item);
        rows.splice(index,1);
        rows.splice(Math.min(rows.length,Math.max(0,index+delta)),0,item);
        if (table==='bindings') rows.forEach((b,i)=>{b.rank=i;});
    });
}

export function batch(data,modelIds,action,value) {
    return mutate(data,d=>{
        const selected=new Set(modelIds);
        const models=d.models.filter(m=>selected.has(m.id));
        check(models.length===selected.size && models.length>0,'INVALID_SELECTION');
        if (action==='delete') return removeModels(d,selected);
        if (['archive','restore','tag','untag'].includes(action)) {
            for (const m of models) {
                if (action==='archive'||action==='restore') m.archived=action==='archive';
                else {
                    const tags=new Set(m.tags);
                    for(const tag of Array.isArray(value)?value:[value]) {
                        if(action==='tag') tags.add(tag);
                        else tags.delete(tag);
                    }
                    m.tags=[...tags];
                }
            }
            return;
        }
        check(['favorite','unfavorite','group','pin'].includes(action),'INVALID_ACTION');
        const map=new Map(d.connections.map(c=>[c.modelId,c.id]));
        const favorites=new Map(d.favorites.map(f=>[f.connectionId,f]));
        const removeIds=new Set();
        for (const m of models) {
            const connectionId=map.get(m.id);
            check(connectionId,'MISSING_CONNECTION');
            let f=favorites.get(connectionId);
            if (action==='unfavorite') {
                removeIds.add(connectionId);
                continue;
            }
            if (!f) {
                f={id:uid(),connectionId};
                d.favorites.push(f);
            }
            if (action==='pin') f.pinned=value??!f.pinned;
            if (action==='group'||action==='favorite' && value!==undefined) f.group=value;
        }
        if (removeIds.size) d.favorites=d.favorites.filter(f=>!removeIds.has(f.connectionId));
    });
}

// Call only after a complete listing; the caller must reject stale requests at commit time.
export function syncModels(data,keyId,remoteIds) {
    check(Array.isArray(remoteIds) && remoteIds.length>0 && remoteIds.length<=20000,'INVALID_LIST');
    const seen=new Set(remoteIds);
    check(seen.size===remoteIds.length,'DUPLICATE_MODEL');
    return mutate(data,d=>{
        const key=get(d,'keys',keyId);
        const p=get(d,'providers',key.providerId);
        check(p.enabled && !p.archived && !key.archived,'UNAVAILABLE');
        const updatedAt=new Date().toISOString();
        const changes={added:0,missing:0,returned:0};
        const cached=new Set();
        for(const m of d.models) {
            if (m.keyId!==keyId) continue;
            check(!cached.has(m.remoteId),'DUPLICATE_MODEL');
            cached.add(m.remoteId);
            if (seen.delete(m.remoteId)) {
                if(m.missing) changes.returned++;
                m.missing=false;
            } else if (!m.manual) {
                if(!m.missing) changes.missing++;
                m.missing=true;
            }
            m.updatedAt=updatedAt;
        }
        for(const remoteId of seen) {
            const m={id:uid(),providerId:p.id,keyId,remoteId,manual:false,missing:false,updatedAt};
            d.models.push(m);
            connect(d,m,p.protocol);
            changes.added++;
        }
        return changes;
    });
}
