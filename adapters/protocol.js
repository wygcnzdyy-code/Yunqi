// All routing decisions are local to a single operation. No shared active credential.
import {endpoint} from '../core/workspace.js';
import {references} from './native.js';

const nativeTypes={custom:'api_key_custom',openai:'api_key_openai',openrouter:'api_key_openrouter',anthropic:'api_key_claude'};
const official={openai:'https://api.openai.com/v1',openrouter:'https://openrouter.ai/api/v1',anthropic:'https://api.anthropic.com/v1'};

export class ApiFault extends Error {
    constructor(code,message,status=0) {
        super(message);
        this.code=code;
        this.status=status;
    }
}
export function requireApi(condition,code,message) {
    if(!condition) throw new ApiFault(code,message);
}
function httpFault(status) {
    const meanings={400:'请求参数错误',401:'鉴权失败',403:'无权访问',404:'地址或资源不存在',
        408:'请求超时',429:'限流或额度不足'};
    const detail=meanings[status] ?? (status>=500?'服务端异常':'请求失败');
    return new ApiFault('HTTP_'+status,'HTTP '+status+' · '+detail,status);
}
function checkPage(allowHttp=false) {
    if(typeof location!=='undefined') {
        requireApi((location.protocol==='file:'&&globalThis.isSecureContext===true) || location.protocol==='https:' || (location.protocol==='http:' &&
            (allowHttp===true||['localhost','127.0.0.1','[::1]'].includes(location.hostname))), 'INSECURE_PAGE','请使用 HTTPS 或本机酒馆。');
    }
}
function typeFor(protocol) {
    requireApi(Object.hasOwn(nativeTypes,protocol),'UNSUPPORTED','不支持该协议。');
    return nativeTypes[protocol];
}

export async function timed(opts,action) {
    checkPage(opts.allowHttp===true&&!!opts.token||opts.readOnlyHttp===true);
    const {timeoutMs=30000,signal}=opts;
    requireApi(Number.isInteger(timeoutMs) && timeoutMs>0 && timeoutMs<=120000,'TIME_LIMIT','超时范围为 1 至 120000 毫秒。');
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    signal?.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,timeoutMs);
    const start=performance.now();
    const elapsed=()=>Math.round(performance.now()-start);
    try {
        if(signal?.aborted) cancel();
        controller.signal.throwIfAborted();
        const result=await action(controller.signal,elapsed);
        controller.signal.throwIfAborted();
        return {...result,elapsedMs:elapsed()};
    } catch(error) {
        if(signal?.aborted) throw new ApiFault('CANCELLED','已取消，不自动重试。');
        if(controller.signal.aborted) throw new ApiFault('TIMEOUT','等待超时，未自动重试。');
        if(error instanceof ApiFault) throw error;
        throw new ApiFault('NETWORK','请求未完成，请检查连接、跨域限制或重定向。');
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort',cancel);
        cancel();
    }
}

async function responseFor(send,url,init,signal,direct=false) {
    signal.throwIfAborted();
    const response=await send(url,{...init,signal,redirect:'error',cache:'no-store',
        credentials:direct?'omit':'same-origin',mode:direct?'cors':'same-origin',referrerPolicy:'no-referrer'});
    requireApi(!response.redirected,'REDIRECT','已拒绝重定向。');
    if(!response.ok) throw httpFault(response.status);
    requireApi(response.status===200 && !!response.body,'BAD_RESPONSE','空响应或不完整的响应。');
    return response;
}
export async function* readText(response,signal) {
    const reader=response.body.getReader();
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let total=0;
    // Cancelling an already errored stream rejects with its original transport error.
    // A failed cleanup must not replace the primary, sanitized diagnostic result.
    const cancel=()=>reader.cancel().catch(()=>false);
    signal.addEventListener('abort',cancel,{once:true});
    try {
        for (;;) {
            signal.throwIfAborted();
            const {value,done}=await reader.read();
            if(done) break;
            total+=value.byteLength;
            requireApi(total<=4194304,'RESPONSE_LIMIT','响应超过 4 MiB。');
            yield decoder.decode(value,{stream:true});
        }
        yield decoder.decode();
    } finally {
        signal.removeEventListener('abort',cancel);
        cancel();
        reader.releaseLock();
    }
}
export function parsePacket(text) {
    let packet;
    try { packet=JSON.parse(text); }
    catch { throw new ApiFault('INVALID_JSON','返回内容无法解析为 JSON。'); }
    requireApi(packet && typeof packet==='object' && !Array.isArray(packet),'BAD_RESPONSE','响应结构不兼容。');
    requireApi(!packet.error && packet.type!=='error','UPSTREAM_ERROR','接口返回了错误对象。原始内容已隐藏。');
    return packet;
}
export async function readPacket(response,signal) {
    const parts=[];
    for await(const text of readText(response,signal)) parts.push(text);
    return parsePacket(parts.join(''));
}
function hostHeaders(context,omitContentType=false) {
    const ctx=context ? context() : globalThis.SillyTavern?.getContext?.();
    requireApi(typeof ctx?.getRequestHeaders==='function','NO_HOST','当前环境没有原生请求接口。');
    const headers=new Headers(ctx.getRequestHeaders({omitContentType}));
    if(!omitContentType) headers.set('Content-Type','application/json');
    return headers;
}
export async function readReferences(send,protocol,context,signal,readOnlyHttp=false) {
    checkPage(readOnlyHttp);
    const type=typeFor(protocol);
    const res=await responseFor(send,'/api/secrets/read',{method:'POST',headers:hostHeaders(context,true)},signal);
    const state=await readPacket(res,signal);
    if(state[type]===null) return [];
    try { return references(state,type); }
    catch { throw new ApiFault('BAD_REFERENCE','酒馆未提供可识别的密钥引用。'); }
}

function routeFor({provider,key,approvedUrl,approvedNativeId,token}) {
    requireApi(provider?.enabled!==false && !provider?.archived && !key?.archived,'DISABLED','渠道或密钥已停用。');
    const protocol=provider?.protocol;
    const type=typeFor(protocol);
    let base;
    try { base=endpoint(provider.url); }
    catch { throw new ApiFault('ENDPOINT','请检查 HTTPS 地址，不可包含密钥、查询串或片段。'); }
    requireApi(approvedUrl===provider.url,'APPROVAL','请先核对并确认本次请求的完整目标地址。');
    requireApi(!key || (provider.id && key.providerId===provider.id),'KEY_SOURCE','密钥与渠道不匹配。');
    const host=new URL(base).hostname;
    requireApi(host.includes('.') && !/(?:^|\.)(?:localhost|local|internal|lan|home|arpa|onion)$/.test(host) &&
        !/^[\d.]+$/.test(host) && !host.endsWith('.'),'HOST_REJECTED','仅允许明确授权的公网域名。');
    const direct=typeof token==='string' && token.length>0;
    if(direct) {
        requireApi(/^[\x21-\x7e]{1,2048}$/.test(token) && !base.includes(token),'KEY_FORMAT','请检查本次密钥格式。');
        return {direct,protocol,base};
    }
    requireApi(token===undefined || token===null || token==='','KEY_FORMAT','密钥格式无效。');
    requireApi(key?.nativeId && key.type===type && approvedNativeId===key.nativeId,'REFERENCE_REQUIRED','请明确选择该渠道的原生密钥引用，或提供本次直连密钥。');
    // The host's proxy cannot be assumed to defend arbitrary endpoints from SSRF.
    const known=protocol==='custom'?[official.openai,official.openrouter]:[official[protocol]];
    requireApi(protocol!=='anthropic' && known.includes(base),'DIRECT_REQUIRED','此地址不开放原生代理，请使用一次性直连密钥。');
    return {direct,protocol,base,nativeId:key.nativeId};
}

export function checkHostVersion(version) {
    return version?.pkgVersion==='1.19.1' &&
        typeof version.gitRevision==='string' && (/^82b64a4[0-9a-f]*$/i.test(version.gitRevision));
}

export async function transport(send,opts,signal) {
    const {direct,protocol,base,nativeId}=routeFor(opts);
    const {token,context}=opts;
    if(!direct) {
        const version=await readPacket(await responseFor(send,'/version',{},signal),signal);
        requireApi(checkHostVersion(version),'HOST_VERSION','宿主版本未经核实，请改用一次性直连密钥。');
        const candidates=await readReferences(send,protocol,context,signal);
        requireApi(candidates.filter(row=>row.nativeId===nativeId).length===1,'REFERENCE_MISSING','密钥引用失效或不唯一，已停止请求。');
    }
    return async (body,cursor)=>{
        if(!direct) {
            const payload={...body,chat_completion_source:protocol,secret_id:nativeId};
            if(protocol==='custom') payload.custom_url=base;
            return responseFor(send,'/api/backends/chat-completions/'+(body?'generate':'status'),{
                method:'POST',headers:hostHeaders(context),body:JSON.stringify(payload)},signal);
        }
        const anthropic=protocol==='anthropic';
        const headers=anthropic?{'x-api-key':token,'anthropic-version':'2023-06-01'}:{Authorization:'Bearer '+token};
        const path=body?(anthropic?'/messages':'/chat/completions'):'/models';
        const url=new URL(base+path);
        if(cursor) url.searchParams.set('after_id',cursor);
        if(body) headers['Content-Type']='application/json';
        return responseFor(send,url.href,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined},signal,true);
    };
}
