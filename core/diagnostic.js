import {readReferences,readPacket,timed,transport,requireApi} from '../adapters/protocol.js';
import {inspectOutput,instructions} from './diagnostic-output.js';

function modelId(value,token) {
    requireApi(typeof value==='string' && value.trim() && value.length<=160 &&
        !/[\u0000-\u001f]|(?:bearer\s+|sk-|AIza)[a-z0-9_-]{8,}/i.test(value) &&
        !(token && value.includes(token)), 'MODEL_ID','模型 ID 缺失、过长或包含敏感内容。');
    return value;
}

export function createDiagnostics(send) {
    async function nativeReferences(protocol,opts={}) {
        const result=await timed(opts,async signal=>({rows:await readReferences(send,protocol,opts.context,signal,opts.readOnlyHttp)}));
        return result.rows;
    }
    async function listModels(opts) {
        const {token,provider}=opts;
        const anthropic=provider?.protocol==='anthropic';
        return timed(opts,async signal=>{
            const request=await transport(send,opts,signal);
            const ids=new Set(),cursors=new Set();
            let cursor;
            do {
                const res=await request(null,cursor);
                const page=await readPacket(res,signal);
                requireApi(Array.isArray(page.data) && page.data.length>0,'EMPTY_LIST','列表为空或结构无效，保留原缓存。');
                for (const entry of page.data) {
                    ids.add(modelId(entry?.id,token));
                    requireApi(ids.size<=20000,'MODEL_LIMIT','模型列表过大，未更新缓存。');
                }
                requireApi(!page.next && !page.next_page && !page.next_cursor &&
                    !/rel\s*=\s*"?next/i.test(res.headers.get('link')??'') && (page.has_more==null || typeof page.has_more==='boolean'),
                    'INCOMPLETE_LIST','无法确认分页完整性，保留原缓存。');
                if(!page.has_more) break;
                requireApi(anthropic && cursors.size<19 && !cursors.has(page.last_id) &&
                    page.last_id===page.data.at(-1)?.id,'INCOMPLETE_LIST','分页响应无法安全拉取，保留原缓存。');
                cursor=page.last_id;
                cursors.add(cursor);
            } while(cursor);
            return {ids:[...ids],auth:'列表可访问，鉴权未独立确认'};
        });
    }
    async function diagnose(opts) {
        const {model,prompt,token,provider,stream=false,format='text',statusTag='StatusHeader',paid}=opts;
        requireApi(paid===true,'FEE_REQUIRED','实际生成可能收费，请先明确确认。');
        const anthropic=provider?.protocol==='anthropic';
        const fallback=instructions(format,statusTag);
        requireApi((prompt===undefined || (typeof prompt==='string' && prompt.length<=4000 &&
            !(token && prompt.includes(token)) && !/(?:bearer\s+|sk-|AIza)[a-z0-9_-]{8,}/i.test(prompt))) &&
            typeof stream==='boolean','INVALID_PROMPT','请检查提示词和流式选项，不要填写密钥。');
        const body={model:modelId(model,token),messages:[{role:'user',content:prompt?.trim()||fallback}],
            stream,max_tokens:128};
        return timed(opts,async(signal,elapsed)=>{
            const request=await transport(send,opts,signal);
            return inspectOutput(await request(body),{stream,anthropic,format,tag:statusTag},signal,elapsed);
        });
    }
    return {nativeReferences,listModels,diagnose};
}
const diagnostics=createDiagnostics((url,init)=>globalThis.fetch(url,init));
export const nativeReferences=diagnostics.nativeReferences;
export const listModels=diagnostics.listModels;
export const diagnose=diagnostics.diagnose;
