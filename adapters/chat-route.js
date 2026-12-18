import {requireSwitch} from '../core/switch.js';
import {endpoint} from '../core/workspace.js';

// Only this tab's interactive Custom chat. Never rotate the shared native secret.
const interactive=new Set(['normal','swipe','regenerate','continue','impersonate']);
export function chatRoute({context,getData,life,requestJSON,onInvalid}) {
    let selected,original,subscription;
    function reset(){
        if(subscription)subscription.source.removeListener(subscription.event,dispatch);
        selected=original=subscription=undefined;
    }
    life.signal.addEventListener('abort',reset,{once:true});
    function credential(route){
        const data=getData();
        const key=data.keys.find(k=>k.nativeId===route.nativeId&&k.type===route.type&&data.providers.some(x=>x.id===k.providerId&&endpoint(x.url)===route.url));
        const p=data.providers.find(x=>x.id===key?.providerId);
        const m=data.models.find(x=>x.keyId===key?.id&&x.remoteId===route.model);
        if(!p?.enabled||p.archived||key.archived||!m||m.archived||m.missing||
            p.protocol!=='custom'||endpoint(p.url)!==route.url)return;
        return key.nativeId;
    }
    function reconcile(){
        if(selected&&(!subscription.valid()||!credential(selected))){
            reset();
            onInvalid?.();
            return false;
        }
        return true;
    }
    function dispatch(body){
        if(!selected||!interactive.has(body?.type)||!reconcile()||body.chat_completion_source!=='custom')return;
        if(body.model!==original.model||body.custom_url!==original.url||
            body.secret_id||body.reverse_proxy||body.custom_include_headers||body.custom_include_body||body.custom_exclude_body)return;
        Object.assign(body,{custom_url:selected.url,model:selected.model,secret_id:selected.nativeId});
    }
    async function binding(route,signal){
        const state=await requestJSON('/api/secrets/read',{method:'POST',headers:context().getRequestHeaders()},signal);
        const rows=state?.api_key_custom;
        requireSwitch(Array.isArray(rows)&&rows.filter(r=>r.id===route.nativeId&&r.label==='Yunqi '+route.url).length===1,
            '没有与该地址匹配的原生密钥。请在原生自定义密钥管理中将对应密钥标签设为 Yunqi 加空格和完整 Base URL（末尾不加斜杠），或使用云启存储。');
    }
    function adapter(host,chat){
        const ctx=context(),source=ctx?.eventSource,event=ctx?.event_types?.CHAT_COMPLETION_SETTINGS_READY;
        const settings=chat.oai_settings;
        const valid=()=>context()?.mainApi==='openai'&&settings&&settings===chat.oai_settings&&
            settings.chat_completion_source==='custom'&&!settings.reverse_proxy&&!settings.custom_include_body&&
            !settings.custom_exclude_body&&!settings.custom_include_headers&&context().eventSource===source&&
            (!original||settings.custom_url===original.url&&chat.getChatCompletionModel()===original.model);
        function ready(){
            requireSwitch(!life.signal.aborted&&event&&source?.on&&source?.removeListener&&
                typeof host.isGenerating==='function'&&typeof chat.getChatCompletionModel==='function',
                '宿主缺少聊天请求事件或生成状态接口。');
            requireSwitch(valid(),'请先在酒馆选择聊天补全 → 自定义（OpenAI 兼容），关闭代理和自定义请求覆盖。原生设置变化后请先退出云启线路。');
        }
        function read(){
            ready();
            return selected?{...selected}:{protocol:'custom',url:settings.custom_url,model:chat.getChatCompletionModel(),
                type:'api_key_custom',nativeId:null,nativeBase:true};
        }
        async function preflight(before,after,signal){
            ready();
            requireSwitch(host.isGenerating()===false,'请等待当前生成结束。');
            if(after.nativeBase)return;
            requireSwitch(after.protocol==='custom'&&after.type==='api_key_custom'&&credential(after),
                '请选择绑定了酒馆密钥的 OpenAI 兼容渠道。');
            await binding(after,signal);
            const domain=new URL(after.url).hostname;
            requireSwitch(domain.includes('.')&&!/^[\d.]+$|(?:^|\.)(localhost|local|internal|lan|home|arpa|onion)$|\.$/.test(domain),'请选择可信的公网 HTTPS 域名。');
        }
        async function write(before,after,signal,restoring,mark){
            await preflight(before,after,signal);
            ready();
            requireSwitch(!host.isGenerating(),'生成中无法切换。');
            requireSwitch(!signal.aborted,'已取消。');
            const live=read();
            requireSwitch(live.url===before.url&&live.nativeId===before.nativeId&&live.model===before.model,'原生设置发生变化，请重新预览。');
            mark?.();
            if(after.nativeBase)return reset();
            if(!subscription){
                source.on(event,dispatch);
                original={...before};
                subscription={source,event,valid};
            }
            selected={...after};
        }
        async function verify(target,signal){
            if(!target.nativeBase)await binding(target,signal);
            const current=read();
            requireSwitch(target.nativeId===current.nativeId&&target.url===current.url&&target.model===current.model&&
                (target.nativeBase||credential(current)),'云启线路回读不一致。');
        }
        return {resource:'yunqi:tab',capability:'chat',sessionRoute:true,read,preflight,write,verify};
    }
    return {adapter,reset,active:()=>!!selected,reconcile};
}
