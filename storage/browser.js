import {check,empty,validate,decode,nativeId} from '../core/workspace.js';
import {request} from '../adapters/host.js';

const encodeState=data=>{
    const payload=JSON.stringify(validate(data));
    decode(payload);
    return payload;
};
const validRevision=n=>Number.isSafeInteger(n) && n>=0;
const sizeOf=body=>new TextEncoder().encode(body).length;
function quota(count,bytes) {
    check(count<2000 && bytes<=128*1024*1024,'STORE_LIMIT');
}

export class SessionStore {
    #versions=[];
    #bytes=0;
    constructor(data=empty()) {
        const body=encodeState(data);
        this.#versions.push(body);
        this.#bytes=sizeOf(body);
    }
    history() { return this.#versions.map((_,i)=>i).reverse(); }
    snapshot(revision) {
        check(validRevision(revision) && revision<this.#versions.length,'NO_SNAPSHOT');
        return {revision,data:decode(this.#versions[revision])};
    }
    read() { return this.snapshot(this.#versions.length-1); }
    save(revision,data) {
        check(revision===this.#versions.length-1,'REVISION_CONFLICT');
        const body=encodeState(data);
        const bytes=this.#bytes+sizeOf(body);
        quota(this.#versions.length,bytes);
        this.#versions.push(body);
        this.#bytes=bytes;
        return this.read();
    }
}

export class HostStore {
    #scope;
    constructor(context,signal,send=request) {
        this.context=context;
        this.signal=signal;
        this.send=send;
    }
    async #call(route,body) {
        if (route!=='read') check(this.#scope,'NOT_READY');
        const headers=new Headers(this.context().getRequestHeaders());
        headers.set('Content-Type','application/json');
        headers.set('X-AMP-Client','1');
        const result=await this.send('/api/plugins/amp-store/'+route,
            {method:'POST',headers,body:JSON.stringify(body)},this.signal);
        check(result?.store==='amp-v1' && typeof result.scope==='string' && /^[0-9a-f]{64}$/.test(result.scope),'BAD_STORE');
        check(!this.#scope || this.#scope===result.scope,'SCOPE_CHANGED');
        if(route==='enroll')return nativeId(result.nativeId);
        if(route==='read')this.canEnroll=result.canEnroll===true;
        if (route==='history') {
            const rows=result.revisions;
            check(Array.isArray(rows) && rows.length<=2000 &&
                rows.every((n,i)=>validRevision(n) && n>0 && (!i || n<rows[i-1])),'BAD_STORE');
            return rows;
        }
        check(validRevision(result.revision) && (route!=='snapshot' || result.revision===body.revision),'BAD_STORE');
        const data=decode(encodeState(result.data));
        this.#scope=result.scope;
        return {revision:result.revision,data};
    }
    read() { return this.#call('read',{}); }
    async enroll(url,token) {
        check(this.canEnroll,'UNSUPPORTED');
        return this.#call('enroll',{scope:this.#scope,url,token});
    }
    history() { return this.#call('history',{scope:this.#scope}); }
    snapshot(revision) { return this.#call('snapshot',{scope:this.#scope,revision}); }
    async save(revision,data) {
        const payload=encodeState(data);
        const ack=await this.#call('save',{scope:this.#scope,revision,payload});
        check(ack.revision===revision+1 && JSON.stringify(ack.data)===payload,'READBACK_FAILED');
        const actual=await this.read();
        check(actual.revision===ack.revision && JSON.stringify(actual.data)===payload,'READBACK_FAILED');
        return actual;
    }
}

// This is an explicit on-device mode only. The account callback must come from
// the trusted host; never reuse a persona name, a chat id or a default account.
export class DeviceStore {
    #user;
    #identity;
    #namespace;
    #factory;
    constructor(identity,{optIn=false,factory=globalThis.indexedDB}={}) {
        check(optIn===true && typeof identity==='function','DEVICE_OPT_IN_REQUIRED');
        this.#identity=identity;
        this.#user=identity();
        check(typeof this.#user==='string' && this.#user.trim() && this.#user.length<=256,'ACCOUNT_REQUIRED');
        check(factory && globalThis.crypto?.subtle,'DEVICE_UNAVAILABLE');
        this.#factory=factory;
    }
    #verify() { check(this.#identity()===this.#user,'SCOPE_CHANGED'); }
    async #open() {
        this.#verify();
        if (!this.#namespace) {
            const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(this.#user));
            this.#namespace='amp-v1-'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
        }
        this.#verify();
        return new Promise((resolve,reject)=>{
            const opening=this.#factory.open(this.#namespace,1);
            let failed=false;
            const stop=()=>{
                failed=true;
                clearTimeout(timer);
                reject(new Error('DEVICE_UNAVAILABLE'));
            };
            const timer=setTimeout(stop,8000);
            opening.onblocked=opening.onerror=stop;
            opening.onupgradeneeded=()=>{
                if (failed) return opening.transaction.abort();
                opening.result.createObjectStore('versions',{keyPath:'revision'});
            };
            opening.onsuccess=()=>{
                clearTimeout(timer);
                if (failed) return opening.result.close();
                resolve(opening.result);
            };
        });
    }
    async #run(action,revision,body) {
        const db=await this.#open();
        try {
            this.#verify();
            return await new Promise((resolve,reject)=>{
                const write=action==='save';
                const tx=db.transaction('versions',write?'readwrite':'readonly');
                const store=tx.objectStore('versions');
                let result,failure;
                const fail=e=>{
                    failure=e;
                    try { tx.abort(); } catch { reject(e); }
                };
                const timer=setTimeout(()=>fail(new Error('DEVICE_TIMEOUT')),10000);
                tx.onabort=()=>{
                    clearTimeout(timer);
                    reject(failure ?? new Error('DEVICE_ABORTED'));
                };
                tx.oncomplete=()=>{
                    clearTimeout(timer);
                    try {
                        this.#verify();
                        resolve(result);
                    } catch (e) { reject(e); }
                };
                const req=action==='history'?store.getAllKeys():
                    action==='snapshot'?store.get(revision):store.openCursor(null,'prev');
                // Do not await between reading the head and adding a version.
                req.onsuccess=()=>{
                    try {
                        this.#verify();
                        if (action==='history') {
                            result=req.result.reverse();
                            return;
                        }
                        const row=action==='snapshot'?req.result:req.result?.value;
                        if (action==='snapshot') check(row && row.revision===revision,'NO_SNAPSHOT');
                        if (row) check(validRevision(row.revision) && Number.isSafeInteger(row.bytes) &&
                            row.bytes>=sizeOf(row.body),'DAMAGED_SNAPSHOT');
                        result=row ? {revision:row.revision,data:decode(row.body)} : {revision:0,data:empty()};
                        if (write) {
                            check(result.revision===revision,'REVISION_CONFLICT');
                            const bytes=(row?.bytes??0)+sizeOf(body);
                            quota(revision,bytes);
                            store.add({revision:revision+1,body,bytes});
                        }
                    } catch (e) { fail(e); }
                };
            });
        } finally { db.close(); }
    }
    read() { return this.#run('read'); }
    history() { return this.#run('history'); }
    async snapshot(revision) {
        check(validRevision(revision),'NO_SNAPSHOT');
        return this.#run('snapshot',revision);
    }
    async save(revision,data) {
        const body=encodeState(data);
        await this.#run('save',revision,body);
        const actual=await this.read();
        check(actual.revision===revision+1 && JSON.stringify(actual.data)===body,'READBACK_FAILED');
        return actual;
    }
}
