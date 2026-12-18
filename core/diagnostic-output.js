// Service responses and reasoning text never leave this parser as report fields.
import {ApiFault,requireApi,readText,parsePacket,readPacket} from '../adapters/protocol.js';

async function* events(response,signal) {
    const contentType=response.headers.get('content-type')??'';
    requireApi(/^text\/event-stream\b/i.test(contentType),'NOT_SSE','未收到标准 SSE 流。');
    let rest='',data=[];
    for await (const chunk of readText(response,signal)) {
        if (!chunk) continue;
        const lines=(rest+chunk).split(/\r\n|\n|\r(?!$)/);
        rest=lines.pop();
        requireApi(rest.length<=262144,'EVENT_LIMIT','单行流数据过长。');
        for (const line of lines) {
            if (!line) {
                if (data.length) yield data.join('\n');
                data=[];
            } else if (line.startsWith('data:')) {
                data.push(line.slice(5).replace(/^ /,''));
                requireApi(data.length<=1024,'EVENT_LIMIT','单条流数据过长。');
            }
        }
    }
    if (rest.startsWith('data:')) data.push(rest.slice(5).trimStart());
    if (data.length) yield data.join('\n');
}

function allowedTag(tag) {
    requireApi(typeof tag==='string' && /^[a-zA-Z_\u3400-\u9fff][a-zA-Z0-9_.\u3400-\u9fff-]{0,63}$/.test(tag),
        'INVALID_TAG','请使用合法的状态栏标签名。');
    return tag;
}
export function instructions(format,tag) {
    switch(format) {
        case 'json': return '只输出合法 JSON，例如 {"ok":true}，不加代码围栏。';
        case 'xml': return '只输出单个格式正确的 XML 文档，例如 <test>ok</test>。';
        case 'status': return '请输出包含文字内容的状态栏，使用 <'+allowedTag(tag)+'> 和 </'+tag+'> 包裹。';
        case 'text': return '请只回复英文 OK。';
        default: throw new ApiFault('UNKNOWN_FORMAT','不支持所选格式。');
    }
}

export function checkFormat(text,format,tag) {
    if(format==='text') return null;
    if(format==='json') {
        try { JSON.parse(text);return true; }
        catch { return false; }
    }
    requireApi(typeof DOMParser==='function','XML_UNAVAILABLE','浏览器缺少 XML 解析器。');
    if (/<!\s*(?:doctype|entity)|<\?xml-stylesheet/i.test(text)) return false;
    if (format==='status') {
        allowedTag(tag);
        const open='<'+tag+'>',close='</'+tag+'>';
        const begin=text.indexOf(open),end=text.indexOf(close);
        if(begin<0 || end<begin+open.length || !text.slice(begin+open.length,end).trim()) return false;
        if(begin!==text.lastIndexOf(open) || end!==text.lastIndexOf(close)) return false;
        text=text.slice(begin,end+close.length);
    }
    const xml=new DOMParser().parseFromString(text,'application/xml');
    return !!xml.documentElement && !xml.querySelector('parsererror') &&
        (format!=='status' || xml.documentElement.tagName===tag);
}

export async function inspectOutput(response,{stream,anthropic,format,tag},signal,elapsed) {
    let reasoning=false,firstMs=null,done=false,packets=0,recognized=false,chars=0;
    const parts=[];
    function append(text) {
        if (text===null || text===undefined) return;
        requireApi(typeof text==='string','STRUCTURE','正文格式异常。');
        chars+=text.length;
        requireApi(chars<=262144,'CONTENT_LIMIT','正文过长，已停止测试。');
        if(firstMs===null && text.trim()) firstMs=elapsed();
        parts.push(text);
    }
    function block(b) {
        if (b?.type==='text' || b?.type==='text_delta') {
            recognized=true;
            append(b.text);
        }
        if(['thinking','thinking_delta','redacted_thinking'].includes(b?.type)) {
            recognized=true;
            reasoning=true;
        }
    }
    function chat(packet) {
        const choice=packet.choices?.[0];
        const obj=stream?choice?.delta:choice?.message;
        if (!obj || (choice.index??0)!==0) return;
        if ('reasoning_content' in obj || 'reasoning' in obj || 'reasoning_details' in obj) {
            reasoning=true;
            recognized=true;
        }
        if ('content' in obj) {
            recognized=true;
            if (Array.isArray(obj.content)) obj.content.forEach(block);
            else append(obj.content);
        }
    }
    if(stream) {
        for await(const event of events(response,signal)) {
            if(!anthropic && event.trim()==='[DONE]') { done=true; break; }
            const packet=parsePacket(event);
            if(++packets>8192) throw new ApiFault('EVENT_LIMIT','流事件过多。');
            if(anthropic) {
                if (packet.type==='message_stop') {done=true;break;}
                if (packet.type==='content_block_start') block(packet.content_block);
                if (packet.type==='content_block_delta') block(packet.delta);
            } else chat(packet);
        }
        requireApi(done,'INCOMPLETE_STREAM','流缺失结束标志，可能已中断。');
    } else {
        const packet=await readPacket(response,signal);
        if (anthropic && Array.isArray(packet.content)) packet.content.forEach(block);
        else if (!anthropic) chat(packet);
    }
    requireApi(recognized,'STRUCTURE','未识别到正文或独立推理字段。');
    const text=parts.join('').trim();
    const shape=anthropic?(stream?'content_block_delta':'content[].text'):(stream?'choices[].delta':'choices[].message');
    return {ok:!!text,content:!!text,reasoning,shape,stream,firstMs,
        formatOk:checkFormat(text,format,tag),auth:'请求已返回，不证明密钥权限范围'};
}
