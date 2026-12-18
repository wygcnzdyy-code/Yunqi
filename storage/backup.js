// Only the strictly validated catalogue is portable. No password or raw key is stored.
import {check,decode,fields} from '../core/workspace.js';

const FORMAT='amp-backup-v1';
const encoder=new TextEncoder();
const parameters=format=>({name:'AES-GCM',tagLength:128,additionalData:encoder.encode(format)});
const maxFile=6*1024*1024;

function base64(bytes) {
    const parts=[];
    for (let i=0;i<bytes.length;i+=16384)
        parts.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
    return btoa(parts.join(''));
}
function parse64(text) {
    check(typeof text==='string' && text.length<=maxFile,'INVALID_BACKUP');
    const binary=atob(text);
    check(btoa(binary)===text,'INVALID_BACKUP');
    return Uint8Array.from(binary,c=>c.charCodeAt(0));
}
async function derive(password,salt,action) {
    check(globalThis.crypto?.subtle,'SECURE_CONTEXT_REQUIRED');
    check(typeof password==='string' && password.length<=1024 && Array.from(password.trim()).length>=12,
        'INVALID_PASSWORD');
    const material=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},
        material,{name:'AES-GCM',length:256},false,[action]);
}

async function encrypt(json,password,format) {
    check(globalThis.crypto?.subtle,'SECURE_CONTEXT_REQUIRED');
    const salt=crypto.getRandomValues(new Uint8Array(16));
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const key=await derive(password,salt,'encrypt');
    const encrypted=await crypto.subtle.encrypt({...parameters(format),iv},key,encoder.encode(json));
    return JSON.stringify({format,salt:base64(salt),iv:base64(iv),data:base64(new Uint8Array(encrypted))});
}

async function decrypt(json,password,format) {
    check(typeof json==='string' && json.length<=maxFile,'SIZE_LIMIT');
    let salt,iv,body;
    try {
        const record=JSON.parse(json);
        fields(record,['format','salt','iv','data']);
        check(record.format===format && JSON.stringify(record)===json.trim(),'INVALID_BACKUP');
        salt=parse64(record.salt);
        iv=parse64(record.iv);
        body=parse64(record.data);
        check(salt.length===16 && iv.length===12 && body.length>=16 && body.length<=4194304+16,'INVALID_BACKUP');
    } catch {
        throw new Error('INVALID_BACKUP');
    }
    const key=await derive(password,salt,'decrypt');
    let plaintext;
    try {
        plaintext=await crypto.subtle.decrypt({...parameters(format),iv},key,body);
    } catch {
        throw new Error('BACKUP_AUTH_FAILED');
    }
    const data=new TextDecoder('utf-8',{fatal:true}).decode(plaintext);
    return data;
}

export async function seal(json,password){
    decode(json);
    return encrypt(json,password,FORMAT);
}
export async function unseal(json,password){
    const data=await decrypt(json,password,FORMAT);
    decode(data);
    return data;
}

const vaultFormat='amp-direct-v1';
function binding(data,id){
    const k=data.keys.find(k=>k.id===id);
    const p=data.providers.find(p=>p.id===k?.providerId);
    check(p&&k.nativeId===null,'INVALID_BINDING');
    return JSON.stringify([p.id,p.protocol,p.url,k.id,k.type]);
}

// Secrets are scoped to an exact route and the lifetime of one workbench.
export class DirectVault {
    #tokens=new Map();
    prepare(data,id,raw) {
        const scope=binding(data,id);
        const token=raw.trim();
        check(/^[\x21-\x7e]{1,2048}$/.test(token),'INVALID_TOKEN');
        check(!JSON.stringify(data).includes(token),'SENSITIVE_OR_INVALID');
        return ()=>this.#tokens.set(scope,token);
    }
    get(data,id) {
        const k=data.keys.find(k=>k.id===id);
        if(!k||k.nativeId!==null)return;
        return this.#tokens.get(binding(data,id));
    }
    prune(data){
        const allowed=new Set(data.keys.filter(k=>k.nativeId===null).map(k=>binding(data,k.id)));
        for(const scope of this.#tokens.keys())if(!allowed.has(scope))this.#tokens.delete(scope);
    }
    clear(){this.#tokens.clear();}
    async export(data,password){
        this.prune(data);
        check(this.#tokens.size>0,'NO_SESSION_KEY');
        const payload=JSON.stringify({catalog:decode(JSON.stringify(data)),keys:[...this.#tokens]});
        check(encoder.encode(payload).length<=4194304,'SIZE_LIMIT');
        return encrypt(payload,password,vaultFormat);
    }
    async preview(json,password){
        const obj=JSON.parse(await decrypt(json,password,vaultFormat));
        fields(obj,['catalog','keys']);
        const data=decode(JSON.stringify(obj.catalog));
        check(Array.isArray(obj.keys)&&obj.keys.length>0&&obj.keys.length<=data.keys.length,'INVALID_BACKUP');
        const next=new DirectVault();
        for(const [scope,token] of obj.keys){
            const id=JSON.parse(scope)[3];
            check(scope===binding(data,id)&&!next.get(data,id),'INVALID_BACKUP');
            next.prepare(data,id,token)();
        }
        return {catalog:JSON.stringify(data),count:next.#tokens.size,commit:actual=>{
            next.prune(actual);
            check(next.#tokens.size===obj.keys.length,'INVALID_BINDING');
            this.#tokens=new Map(next.#tokens);
        }};
    }
}
