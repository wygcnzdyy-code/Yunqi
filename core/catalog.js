import {check,decode,validate} from './workspace.js';

// Compare validated JSON by value. Arrays retain order, object fields do not.
function fingerprint(data) {
    return JSON.stringify(data,(_,value)=>value && typeof value==='object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]))
        : value);
}

// Read older snapshots losslessly. Never merge ambiguous identities into the active catalogue.
function checkIdentities(data) {
    function unique(rows,key,code) {
        const seen=new Set();
        for (const row of rows) {
            const identity=key(row);
            check(!seen.has(identity),code);
            seen.add(identity);
        }
    }
    unique(data.keys.filter(k=>k.nativeId!==null),
        k=>JSON.stringify([k.providerId,k.type,k.nativeId]),'DUPLICATE_KEY');
    unique(data.models,m=>JSON.stringify([m.keyId,m.remoteId]),'DUPLICATE_MODEL');
    unique(data.connections,c=>c.modelId,'DUPLICATE_CONNECTION');
    unique(data.favorites,f=>f.connectionId,'DUPLICATE_FAVORITE');
}

// Merge appends new IDs, never overwrites existing routes or global preferences.
// Any conflicting identity fails before the caller can commit a partial merge.
function merge(current,incoming) {
    const merged=structuredClone(current);
    for (const [field,rows] of Object.entries(incoming)) {
        if (!Array.isArray(rows)) continue;
        const dest=merged[field]??=[];
        const known=new Map(dest.map(item=>[item.id,fingerprint(item)]));
        for (const item of rows) {
            if (known.has(item.id)) check(known.get(item.id)===fingerprint(item),'MERGE_CONFLICT');
            else dest.push(item);
        }
    }
    checkIdentities(merged);
    return decode(JSON.stringify(merged));
}

// The client owns its base revision. Never silently rebase a stale edit.
export class Catalog {
    #repository;
    #state;
    #busy = false;
    constructor(repository) { this.#repository = repository; }
    get current() { return structuredClone(this.#state); }
    async #run(action) {
        check(!this.#busy, 'BUSY');
        this.#busy = true;
        try {
            const result = await action();
            validate(result.data);
            this.#state = structuredClone(result);
            return this.current;
        } finally {
            this.#busy = false;
        }
    }
    refresh() { return this.#run(() => this.#repository.read()); }
    save({revision,data}) {
        return this.#run(async () => {
            check(this.#state?.revision === revision, 'STALE_DRAFT');
            const proposal = structuredClone(validate(data));
            const saved = await this.#repository.save(revision, structuredClone(proposal));
            check(saved.revision === revision + 1 && JSON.stringify(saved.data) === JSON.stringify(proposal), 'READBACK_FAILED');
            return saved;
        });
    }
    backup() {
        check(this.#state && !this.#busy, 'NOT_READY');
        return JSON.stringify(validate(this.#state.data));
    }
    preview(json, mode='replace') {
        check(this.#state && !this.#busy, 'NOT_READY');
        check(mode==='replace'||mode==='merge','INVALID_IMPORT_MODE');
        check(!this.#state.data.pendingSwitch,'PENDING_CHECK');
        const incoming=decode(json);
        check(!incoming.pendingSwitch,'PENDING_CHECK');
        const current=this.#state.data;
        const data=mode==='merge'?merge(current,incoming):incoming;
        const changes={};
        for (const field of new Set([...Object.keys(data),...Object.keys(current)])) {
            if (!Array.isArray(data[field]) && !Array.isArray(current[field])) {
                if (fingerprint(data[field]) !== fingerprint(current[field])) {
                    changes[field]=structuredClone({before:current[field],after:data[field]});
                }
                continue;
            }
            const rows=data[field]??[];
            const old=current[field]??[];
            const before = new Map(old.map(item => [item.id,fingerprint(item)]));
            const diff = {added:[],changed:[],removed:[]};
            for (const item of rows) {
                if (!before.has(item.id)) diff.added.push(item.id);
                else if (before.get(item.id) !== fingerprint(item)) diff.changed.push(item.id);
                before.delete(item.id);
            }
            diff.removed = [...before.keys()];
            const remaining = new Set(rows.map(item => item.id));
            const prior = old.map(item => item.id).filter(key => remaining.has(key));
            const added = new Set(diff.added);
            diff.reordered = rows.map(item => item.id).filter(key => !added.has(key))
                .some((key,i) => key !== prior[i]);
            changes[field] = diff;
        }
        return {draft:{revision:this.#state.revision,data},changes};
    }
}
