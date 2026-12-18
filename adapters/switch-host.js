// Narrow adapters for source-audited host paths; no command strings, per-request
// global credential rotation or replay of a saved host settings payload.
import {chatRoute} from './chat-route.js';
import {endpoint} from '../core/workspace.js';
import {coordinator,Registry,requireSwitch} from '../core/switch.js';
import {request} from './host.js';
import {readReferences,checkHostVersion} from './protocol.js';

const imageId='st-sd-openai';
const official='https://api.openai.com/v1';
const unsupported='仅支持已核验的 SillyTavern 1.19.1 及对应模块。';
export function entriesFor(item) {
    if (item?.origin!=='system' || item.pluginId!=='stable-diffusion' || item.version!=='1.0.0' ||
        item.disabled!==false || item.incomplete) return [];
    return [{entryId:'default',adapterId:imageId,label:'OpenAI 图像模型',capabilities:['image']}];
}

async function modules(image) {
    const [host,chat,loader]=await Promise.all([
        import('/script.js'),import('/scripts/openai.js'),
        image ? import('/scripts/action-loader.js') : null,
    ]);
    return {host,chat,loader};
}

async function exclusive(run) {
    requireSwitch(typeof globalThis.navigator?.locks?.request==='function','浏览器不支持跨窗口锁，已停止写入。');
    return navigator.locks.request('amp-host-settings-v1',{ifAvailable:true},lock=>{
        requireSwitch(lock,'其他窗口正在切换，请稍后重试。');
        return run();
    });
}

async function activeReference(context,protocol,signal) {
    const refs=await readReferences(fetch,protocol,context,signal);
    const active=refs.filter(r=>r.active);
    requireSwitch(active.length===1,'当前原生密钥缺失或存在多个活动项。');
    return active[0];
}

function controlSelector(image,protocol) {
    if (image) return '#sd_model';
    return protocol==='custom'?'#custom_model_id':'#model_openai_select';
}

function hostAdapter({host,chat,loader,context,getScan,requestJSON,secret,control},binding) {
    const image=!!binding;
    const oai=chat.oai_settings;
    const config=image?context().extensionSettings?.sd:oai;
    const protocol=image?'openai':oai?.chat_completion_source;
    const field=image?'model':protocol==='custom'?'custom_model':'openai_model';
    const selector=controlSelector(image,protocol);
    requireSwitch(typeof host.isGenerating==='function' && typeof host.saveSettings==='function' &&
        typeof host.getRequestHeaders==='function' && typeof chat.getChatCompletionModel==='function' &&
        (!image || typeof loader?.getActiveLoaderHandles==='function'),unsupported);

    function plainRoute(settings) {
        return !settings.reverse_proxy && (protocol!=='custom' ||
            (!settings.custom_include_body && !settings.custom_exclude_body && !settings.custom_include_headers));
    }
    function checkActive() {
        if (image) {
            const p=binding.plugin;
            const item=getScan()?.items?.find(i=>i.pluginId===p.pluginId);
            requireSwitch(entriesFor(item).length && p.nativeName===item.nativeName && p.version===item.version &&
                p.origin===item.origin && p.entryId==='default' && ['unverified',imageId].includes(p.adapterId) &&
                context().extensionSettings?.disabledExtensions?.includes(p.pluginId)===false,
                '插件未扫描、已停用或身份有变，请重新核对。');
            requireSwitch(config && context().extensionSettings.sd===config && config.source==='openai',
                '当前只支持插件已选 OpenAI 图像来源的入口。');
        } else {
            requireSwitch(context().mainApi==='openai' && ['openai','custom'].includes(protocol) &&
                chat.oai_settings===config && config.chat_completion_source===protocol,
                '主 API 须已选 OpenAI 或自定义聊天补全。');
            requireSwitch(plainRoute(config),'该路由含代理或请求覆盖参数，不能直接切换。');
        }
    }
    function liveModel() {
        checkActive();
        const model=config[field];
        requireSwitch(typeof model==='string' && model.trim() && model.length<=160 &&
            !/[\u0000-\u001f]|(?:bearer\s+|sk-|AIza)[a-zA-Z0-9_-]{8,}/i.test(model) &&
            (image || chat.getChatCompletionModel()===model),'无法确定当前实际模型。');
        return model;
    }
    function base() {return protocol==='custom'?endpoint(config.custom_url):official;}
    function idle() {
        requireSwitch(host.isGenerating()===false,'正在生成，请等待完成后再切换。');
        if (image) requireSwitch(!loader.getActiveLoaderHandles().some(h=>h.isActive && h.slug==='sd-image-generation'),
            '正在生成图片，请等待完成后再切换。');
    }
    function checkControl(model,next) {
        const el=control(selector);
        requireSwitch(el && el.value===model && !el.disabled,'原生模型控件与运行态不一致。');
        if (image || protocol==='openai') {
            requireSwitch(Array.from(el.options??[]).some(o=>o.value===next && !o.disabled),'目标不在原生模型列表中。');
        }
        return el;
    }
    async function read(signal) {
        checkActive();
        const {nativeId,type}=await secret(context,protocol,signal);
        return {nativeId,type,model:liveModel(),url:base(),protocol};
    }
    function checkProtected(data) {
        // saveSettings serializes several domains at once. Reject known drift
        // outside the selected field instead of replaying the stale page.
        const project=(chatSettings,extSettings)=>{
            const copy=JSON.parse(JSON.stringify({chatSettings,extSettings}));
            if(image && copy.extSettings?.sd)delete copy.extSettings.sd.model;
            if(!image && copy.chatSettings)delete copy.chatSettings[field];
            return JSON.stringify(copy,(_,value)=>{
                if(!value || typeof value!=='object' || Array.isArray(value))return value;
                return Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]));
            });
        };
        requireSwitch(data.main_api===context().mainApi &&
            project(chat.oai_settings,context().extensionSettings)===project(data.oai_settings,data.extension_settings),
            '其他连接或采样设置尚未同步，请先核对原生设置。');
    }
    async function stored(signal) {
        const response=await requestJSON('/api/settings/get',{
            method:'POST',headers:host.getRequestHeaders(),body:'{}',
        },signal);
        const data=JSON.parse(response.settings);
        checkProtected(data);
        if (image) {
            const sd=data.extension_settings?.sd;
            requireSwitch(sd?.source==='openai' && data.extension_settings.disabledExtensions?.includes(binding.plugin.pluginId)===false,
                '服务端图像来源或启用状态不一致。');
            return sd.model;
        }
        const settings=data.oai_settings;
        requireSwitch(data.main_api==='openai' && settings?.chat_completion_source===protocol &&
            plainRoute(settings) &&
            (protocol!=='custom'||endpoint(settings.custom_url)===base()),'服务端连接与当前页面不一致。');
        return settings[field];
    }
    async function verify(expected,signal) {
        const model=await stored(signal);
        const actual=await read(signal);
        requireSwitch(actual.nativeId===expected.nativeId && actual.type===expected.type &&
            actual.url===expected.url && actual.protocol===expected.protocol && actual.model===expected.model &&
            model===expected.model,'运行态与服务端回读不一致。');
        checkControl(model,model);
    }
    async function preflight(before,after,signal) {
        idle();
        await verify(before,signal);
        checkControl(before.model,after.model);
        idle();
    }
    async function write(before,after,signal,restoring=false,mark) {
        let alreadyStored=false;
        if (restoring) {
            const persisted=await stored(signal);
            alreadyStored=persisted===after.model;
            const actual=await read(signal);
            requireSwitch((persisted===before.model || alreadyStored) && actual.nativeId===before.nativeId &&
                actual.type===before.type && actual.url===before.url,'连接已被其他程序修改，不能恢复。');
        } else await preflight(before,after,signal);
        const el=checkControl(liveModel(),after.model);
        requireSwitch(!signal.aborted && liveModel()===before.model && base()===before.url,'连接发生变化或写入取消。');
        idle();
        // Prevent preset, token budget and unrelated change handlers from running.
        // Keep the native form mirror in sync without generating input/click events.
        if (!restoring) mark();
        config[field]=after.model;
        el.value=after.model;
        if (!alreadyStored) await host.saveSettings();
    }
    return {resource:image?'st:sd:model':'st:chat:model',capability:image?'image':'chat',read,preflight,write,verify};
}

export function createSwitcher({context,tabRouting,life,onInvalid,getData,getScan=()=>null,onCommit,onStage,onRollback,
    loadModules=modules,requestJSON=request,secret=activeReference,
    control=selector=>document.querySelector(selector),lock=exclusive,timeoutMs}) {
    const registry=new Registry();
    const factory=async (binding,signal)=>{
        requireSwitch(typeof location==='undefined' || location.protocol==='https:' ||
            (location.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(location.hostname)),
            '请在 HTTPS 或本机酒馆中操作。');
        requireSwitch(typeof context==='function' && context()?.extensionSettings,'未找到酒馆上下文。');
        const version=await requestJSON('/version',{},signal);
        requireSwitch(checkHostVersion(version),unsupported);
        const loaded=await loadModules(!!binding);
        return hostAdapter({...loaded,context,getScan,requestJSON,secret,control},binding);
    };
    registry.register('main',factory);
    registry.register(imageId,factory);
    const tab=tabRouting&&life?chatRoute({context,getData,requestJSON,life,onInvalid}):null;
    const resolve=async(binding,signal,desired)=>{
        if(tab&&!binding&&(desired?.protocol==='custom'||tab.active())){
            requireSwitch(!desired||desired.protocol==='custom','请先退出云启线路，再切换原生引用。');
            const version=await requestJSON('/version',{},signal);
            requireSwitch(checkHostVersion(version),unsupported);
            const {host,chat}=await loadModules(false);
            if(!tab.active()&&globalThis.isSecureContext&&desired?.nativeId&&
                chat.oai_settings?.chat_completion_source==='custom'&&
                chat.oai_settings.custom_url?.replace(/\/$/,'')===desired.url){
                const rows=await readReferences(fetch,'custom',context,signal);
                if(rows.some(r=>r.active&&r.nativeId===desired.nativeId))return registry.resolve(binding,signal);
            }
            return tab.adapter(host,chat);
        }
        if (binding?.plugin?.adapterId==='unverified' && binding.plugin.pluginId==='stable-diffusion') {
            binding={...binding,plugin:{...binding.plugin,adapterId:imageId}};
        }
        return registry.resolve(binding,signal);
    };
    const guard=run=>tab&&!globalThis.navigator?.locks?.request&&lock===exclusive&&globalThis.location?.protocol==='http:'&&!['127.0.0.1','localhost','[::1]'].includes(location.hostname)?run():lock(run);
    return {...coordinator({getData,resolve,onStage,onCommit,onRollback,exclusive:guard,timeoutMs}),tab};
}
