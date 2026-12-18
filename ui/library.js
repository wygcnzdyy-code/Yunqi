import {el,button,input,label,group,tick,select,line,byId,prefs,parseTags,display} from './kit.js';
import {put,batch,copyProvider,connectionFor,refs,remove,move} from '../core/resources.js';
import {nativeReferences} from '../core/diagnostic.js';
import {pull} from './probes.js';

export function searchBox(a,hint,render) {
    const q=input(hint,a.state.query,'search');
    q.oninput=()=>{a.state.query=q.value;a.state.top=0;render();a.list.scrollTop=0;};
    a.body.append(q);
    return q;
}
export const match=(term,...values)=>values.flat().filter(Boolean).join(' ').toLowerCase().includes(term.trim().toLowerCase());
export function moveTools(a,table,id) {
    const rows=a.d()[table],pos=rows.findIndex(x=>x.id===id);
    return group(pos>0&&button('上移',()=>a.save(d=>move(d,table,id,-1))),pos<rows.length-1&&button('下移',()=>a.save(d=>move(d,table,id,1))));
}

function impact(a,table,row) {
    const data=a.d(),related=refs(data,table,row.id);
    const c=byId(data.connections,a.main.connectionId);
    const linked=c && ({providers:c.providerId,keys:c.keyId,models:c.modelId})[table]===row.id;
    const box=el('div',undefined,'impact');
    box.append(el('strong','关联检查'),el('p',linked?'当前主 API 已引用':c?'当前主 API 无此引用':'主连接未完整识别。仅影响管理器记录。'));
    for(const text of related)box.append(el('small',text));
    return {box,blocked:linked||related.length>0};
}
function lifecycle(a,table,row) {
    const {box,blocked}=impact(a,table,row);
    const toggle=button(row.archived?'恢复':'归档',()=>a.save(d=>put(d,table,{id:row.id,archived:!row.archived})));
    const del=button('删除记录',()=>a.detail('确认删除',box,el('p','只删除管理器记录，保留原生密钥和插件设置。'),
        button('确认删除',()=>a.save(async d=>{
            const current=await a.switcher.inspect('main');
            const active=byId(d.connections,current.connectionId);
            if(active&&({providers:active.providerId,keys:active.keyId,models:active.modelId})[table]===row.id)throw Error('IN_USE');
            remove(d,table,row.id);
        }),'danger')),'danger');
    del.disabled=!!blocked;
    return [box,group(toggle,del),moveTools(a,table,row.id)];
}

export function providers(a) {
    const d=a.d(),s=a.state;
    const edit=p=>providerForm(a,p);
    a.tools.append(button('新增渠道',()=>edit(),'primary'));
    const filter=select('渠道状态',[['all','当前渠道'],['off','已停用'],['archive','已归档']],s.filter||'all');
    const chosen=new Set();
    const sync=button('批量拉取',()=>pull(a,[...chosen]));
    sync.disabled=true;
    const draw=()=>{
        a.list.replaceChildren();
        for(const p of d.providers) {
            if(!!p.archived!==(filter.value==='archive') || filter.value==='off'&&p.enabled)continue;
            if(!match(s.query,p.name,p.category,p.tags,p.note,p.url,p.protocol))continue;
            const keys=d.keys.filter(k=>k.providerId===p.id);
            const [box,c]=tick('选择 '+p.name,chosen.has(p.defaultKeyId));
            box.classList.add('single');c.disabled=!p.defaultKeyId||!p.enabled||p.archived;
            c.onchange=()=>{if(c.checked)chosen.add(p.defaultKeyId);else chosen.delete(p.defaultKeyId);sync.disabled=!chosen.size;};
            const row=line(p.name,[p.archived?'已归档':p.enabled?p.protocol:'已停用',p.category,keys.length+' 个密钥引用',p.url].filter(Boolean).join(' · '),()=>edit(p),
                button('密钥',()=>keysPage(a,p),'quiet'));
            row.prepend(box);
            a.list.append(row);
        }
        if(!a.list.childElementCount)a.list.append(el('p',d.providers.length?'当前筛选无结果。':'先添加渠道，再建立密钥引用。支持不提供模型列表的渠道。','empty'));
    };
    searchBox(a,'渠道、标签、备注或地址',draw);
    a.body.append(group(filter,sync));
    filter.onchange=()=>{s.filter=filter.value;chosen.clear();sync.disabled=true;draw();};
    draw();
}
const keyTypes={custom:'api_key_custom',openai:'api_key_openai',anthropic:'api_key_claude',openrouter:'api_key_openrouter'};
function directInput(a){
    const field=input('API Key','','password');
    const http=!window.isSecureContext;
    const [warning,accepted]=tick('HTTP 页面可能泄露密钥。已了解风险，本次允许填写。');
    const [saveBox,persist]=tick('保存到酒馆密钥库，用于本页主聊天（仅 OpenAI 兼容）');
    const canSave=a.options.native&&a.session.store?.canEnroll;
    field.disabled=a.options.demo||http;
    accepted.onchange=()=>{field.disabled=!accepted.checked;if(field.disabled)field.value='';};
    field.maxLength=2048;
    const row=el('div');
    if(http&&a.options.native)row.append(warning);
    row.append(label('API Key',field));
    if(canSave)row.append(saveBox,el('small','聊天线路要求 SillyTavern 1.19.1 · 82b64a4，先在酒馆选自定义聊天补全。'));
    row.append(el('small',canSave?'不勾选则仅本页拉取与诊断。保存后原生密钥独立保留，删除渠道不会删除它。':
        a.options.native?'临时密钥用于拉取和诊断。主聊天请绑定原生密钥或安装云启存储。':'仅供本次直连，刷新即清除。'));
    async function prepare(data,key,provider){
        const raw=field.value.trim();
        const commit=a.vault.prepare(data,key.id,raw);
        if(canSave&&persist.checked){
            if(provider.protocol!=='custom')throw Error('CUSTOM_ONLY');
            try{key.nativeId=await a.session.store.enroll(provider.url,raw);}
            catch{throw Error('ENROLL_UNKNOWN');}
        }
        field.value='';
        return key.nativeId?null:commit;
    }
    return {field,row,prepare,persist};
}
function providerForm(a,p) {
    const d=a.d();
    const name=input('渠道名称',p?.name),url=input('https://…/v1',p?.url,'url');
    url.maxLength=2048;
    const protocol=select('协议',[['custom','OpenAI 兼容'],['openai','OpenAI'],['anthropic','Anthropic'],['openrouter','OpenRouter']],p?.protocol||'custom');
    protocol.disabled=!!p&&d.keys.some(k=>k.providerId===p.id);
    const [enable,enabled]=tick('启用渠道',p?.enabled??true);
    const note=input('使用体验',p?.note),billing=input('计费方式',p?.billing),price=input('价格备注',p?.price),category=input('分类',p?.category),tags=input('标签，逗号分隔',p?.tags?.join(', '));
    const def=select('默认密钥',[['','不指定'],...d.keys.filter(k=>p&&k.providerId===p.id&&!k.archived).map(k=>[k.id,k.alias])],p?.defaultKeyId??'');
    const direct=directInput(a);
    const alias=input('密钥别名','默认'),model=input('可选，填入后自动收藏');
    const save=button('保存渠道',()=>{
        let result,commit;
        a.save(async data=>{result=put(data,'providers',{...p,name:name.value.trim(),url:url.value.trim(),protocol:protocol.value,enabled:enabled.checked,
            category:category.value.trim(),billing:billing.value,price:price.value,note:note.value,tags:parseTags(tags.value),defaultKeyId:def.value||null});
            if(!p&&direct.persist.checked&&!direct.field.value.trim())throw Error('KEY_REQUIRED');
            if(!p&&direct.field.value){
                const key=put(data,'keys',{alias:alias.value.trim(),providerId:result.id,type:keyTypes[result.protocol]});
                if(model.value.trim()){
                    const m=put(data,'models',{keyId:key.id,providerId:result.id,remoteId:model.value.trim(),capabilities:['chat']});
                    batch(data,[m.id],'favorite');
                }
                commit=await direct.prepare(data,byId(data.keys,key.id),result);
            } else if(!p&&model.value.trim()){
                throw Error('KEY_REQUIRED');
            }
        },null,()=>{commit?.();if(!p)keysPage(a,byId(a.d().providers,result.id));});
    },'primary');
    a.detail(p?'编辑渠道':'新增渠道',label('名称',name),label('协议',protocol),label('Base URL',url),!p&&direct.row,!p&&label('密钥别名',alias),!p&&label('聊天模型 ID',model),!p&&save,
        el('small','上游地址须为 HTTPS。修改地址后，关联模型的请求目的地也会改变。'),enable,p&&label('默认密钥',def),
        label('分类',category),label('标签',tags),label('计费方式',billing),label('价格',price),label('备注',note),
        p&&group(button('管理密钥',()=>keysPage(a,p)),button('复制为停用副本',()=>a.save(data=>copyProvider(data,p.id)))),
        ...(p?lifecycle(a,'providers',p):[]),p&&save);
}
function keysPage(a,p) {
    const keys=a.d().keys.filter(k=>k.providerId===p.id);
    const rows=keys.map(k=>line(k.alias,[k.archived?'已归档':p.defaultKeyId===k.id?'默认':'',k.nativeId?'原生引用':a.vault.get(a.d(),k.id)?'本次已记住':'待输入'].filter(Boolean).join(' · '),
        ()=>keyForm(a,p,k),!k.archived&&button('拉取',()=>pull(a,[k.id]),'quiet')));
    a.detail(p.name,el('small',p.url),button('添加密钥',()=>keyForm(a,p),'primary'),button('查看收藏',()=>a.nav('favorites')),...rows,
        el('p','主聊天使用酒馆密钥编号。手动绑定时，请将对应原生密钥的标签设为 Yunqi 加空格和完整地址，末尾不加斜杠。'));
}
function keyForm(a,p,k) {
    const alias=input('密钥别名',k?.alias),note=input('密钥备注',k?.note);
    const nativeId=input('UUID，留空则临时输入',k?.nativeId);
    const direct=directInput(a);
    const options=el('div');
    const inspect=button('读取原生引用',()=>a.run(async signal=>{
        const rows=await nativeReferences(p.protocol,{context:a.ctx,signal,readOnlyHttp:!!a.options.native});
        options.replaceChildren();
        rows.forEach((r,i)=>options.append(button((r.active?'当前 · ':'')+'引用 '+(i+1)+' · '+r.nativeId.slice(-6),()=>{nativeId.value=r.nativeId;})));
        a.msg(rows.length?'请选择引用，未更换活动密钥。':'未找到对应的原生引用。');
    }));
    const [wrap,active]=tick('设为渠道默认',p.defaultKeyId===k?.id||!p.defaultKeyId);
    const save=button('保存密钥',()=>{
        let commit;
        a.save(async d=>{
            if(direct.persist.checked&&!direct.field.value.trim())throw Error('KEY_REQUIRED');
            const saved=put(d,'keys',{...k,alias:alias.value.trim(),note:note.value,nativeId:nativeId.value.trim()||null,type:keyTypes[p.protocol],providerId:p.id});
            const current=byId(d.providers,p.id);
            if(active.checked)current.defaultKeyId=saved.id;
            else if(current.defaultKeyId===saved.id)current.defaultKeyId=null;
            if(direct.field.value){
                commit=await direct.prepare(d,saved,current);
            }
        },null,()=>{commit?.();keysPage(a,byId(a.d().providers,p.id));});
    },'primary');
    a.detail('密钥引用',el('p',p.name),label('别名',alias),direct.row,!a.options.local&&label('或选原生密钥 ID，二选一',nativeId),
        !a.options.local&&!a.options.demo&&inspect,options,label('备注',note),wrap,...(k?lifecycle(a,'keys',k):[]),save);
}
function viewRows(d,fav) {
    const sources=new Map(d.providers.map(p=>[p.id,p])),keys=new Map(d.keys.map(k=>[k.id,k]));
    const connections=new Map(d.connections.map(c=>[c.modelId,c]));
    const stars=new Map(d.favorites.map((f,i)=>[f.connectionId,{...f,order:i}]));
    const rows=[];
    for(const m of d.models) {
        const c=connections.get(m.id),f=stars.get(c?.id),p=sources.get(m.providerId),k=keys.get(m.keyId);
        if(!fav||f)rows.push({m,f,p,k,c});
    }
    if(fav)rows.sort((a,b)=>Number(!!b.f.pinned)-Number(!!a.f.pinned)||a.f.order-b.f.order);
    return rows;
}
export function models(a) {
    const d=a.d(),s=a.state,fav=a.view==='favorites',rows=viewRows(d,fav);
    const selected=s.selected??=new Set();
    const filter=select('显示范围',[['all','全部来源'],['same','同名比较'],['missing','疑似下架'],['archive','已归档'],...d.providers.map(p=>['p:'+p.id,p.name])],s.filter||'all');
    const sort=select('排序',[['manual','手动'],['name','名称'],['rating','评分'],['time','更新时间']],s.sort||'manual');
    const mass=button(s.batch?'退出批量':'批量',()=>{s.batch=!s.batch;selected.clear();a.draw();});
    a.tools.append(mass,button(fav?'去模型库':'手动新增',()=>fav?a.nav('models'):editModel(a),'primary'));
    const bulk=button('编辑所选',()=>bulkEdit(a,[...selected]));
    const count=()=>{bulk.disabled=!selected.size;bulk.textContent='编辑所选 ('+selected.size+')';};
    let visible=[];
    const draw=()=>{
        const groups=new Map(),compare=filter.value==='same';
        for(const row of rows) {
            const {m,p,k,f}=row;
            if(!!m.archived!==(filter.value==='archive')||filter.value==='missing'&&!m.missing||filter.value.startsWith('p:')&&p.id!==filter.value.slice(2))continue;
            if(!match(s.query,m.name,m.remoteId,m.tags,m.note,p.name,p.tags,p.category,k.alias,f?.group,f?.tags))continue;
            const title=compare?m.remoteId:fav?f.group||'未分组':'';
            if(!groups.has(title))groups.set(title,[]);
            groups.get(title).push(row);
        }
        a.list.replaceChildren();visible=[];
        const collapsed=prefs(d).collapsed;
        for(const [title,items] of groups) {
            if(compare && new Set(items.map(i=>i.k.id)).size<2)continue;
            if(title){
                const folded=!compare&&collapsed.includes(title);
                a.list.append(compare?el('h4',title):button((folded?'▸ ':'▾ ')+title,()=>a.save(data=>{
                    data.preferences={...prefs(data),collapsed:folded?collapsed.filter(x=>x!==title):[...collapsed,title]};
                }),'section'));
                if(folded)continue;
            }
            if(sort.value==='rating')items.sort((a,b)=>(b.m.rating||0)-(a.m.rating||0));
            if(sort.value==='name')items.sort((a,b)=>(a.m.name||a.m.remoteId).localeCompare(b.m.name||b.m.remoteId));
            if(sort.value==='time')items.sort((a,b)=>+new Date(b.m.updatedAt||0)-new Date(a.m.updatedAt||0));
            for(const {m,p,k,f,c} of items) {
                visible.push(m.id);
                const sub=[p.name,k.alias,m.name&&m.remoteId,m.missing?'列表未返回':'',!p.enabled||p.archived||k.archived?'来源不可用':'',m.price,m.rating?m.rating+'/5':'',
                    compare?[p.billing,m.capabilities?.join(' / '),m.note].filter(Boolean).join(' · '):''].filter(Boolean);
                const star=button(f?'★':'☆',()=>a.save(data=>batch(data,[m.id],f?'unfavorite':'favorite')),'star');
                star.setAttribute('aria-label',f?'取消收藏':'收藏模型');
                const row=line((f?.pinned?'置顶 · ':'')+(m.name||m.remoteId),sub.join(' · '),()=>editModel(a,m,f),!s.batch&&star);
                if(s.batch){
                    const [box,cb]=tick('选择 '+m.remoteId,selected.has(m.id));box.classList.add('single');
                    cb.onchange=()=>{if(cb.checked)selected.add(m.id);else selected.delete(m.id);count();};row.prepend(box);
                }
                for(const tag of m.tags||[]) {
                    const node=el('span',tag,'tag');
                    const custom=d.tagColors?.find(t=>t.name===tag);
                    if(custom)node.style.borderLeftColor=custom.color;
                    row.querySelector('.item').append(node);
                }
                if(c)row.dataset.connection=c.id;
                if(c?.id && a.main.connectionId===c.id)row.classList.add('current');
                a.list.append(row);
            }
        }
        const allowed=new Set(visible);
        for(const id of selected)if(!allowed.has(id))selected.delete(id);
        if(!a.list.childElementCount)a.list.append(el('p',rows.length?'没有符合条件的模型。':fav?'在模型库点星号收藏。每条收藏都会记住渠道、密钥引用和模型。':'添加渠道与密钥引用后，可以手动录入或从渠道拉取。','empty'),
            button(d.providers.length?'查看渠道':'添加渠道',()=>a.nav('providers')));
        count();
    };
    searchBox(a,'搜索模型、渠道、分组、标签或备注',draw);
    filter.onchange=()=>{s.filter=filter.value;draw();};
    sort.onchange=()=>{s.sort=sort.value;draw();};
    a.body.append(group(filter,sort));
    if(s.batch)a.body.append(group(button('全选当前',()=>{selected.clear();visible.forEach(id=>selected.add(id));draw();}),button('清空选择',()=>{selected.clear();draw();}),bulk));
    draw();
}
function bulkEdit(a,ids) {
    const action=select('操作',[['favorite','收藏'],['unfavorite','取消收藏'],['group','收藏并移组'],['pin','置顶或取消'],['tag','加标签'],['untag','移除标签'],['archive','归档'],['restore','恢复'],['delete','删除无引用项']]);
    const value=input('组名或标签');
    const summary=el('p');
    action.onchange=()=>{
        value.hidden=!['group','tag','untag'].includes(action.value);
        summary.textContent=action.value==='delete'?'存在引用将拒绝整批删除。请先导出备份。':'';
    };action.onchange();
    a.detail('批量处理 '+ids.length+' 项',action,value,summary,button('确认执行',()=>{
        const op=action.value,v=op==='group'?value.value.trim():['tag','untag'].includes(op)?parseTags(value.value):undefined;
        if(Array.isArray(v)&&!v.length)return a.msg('请填写标签。',true);
        a.save(async d=>{
            if(op==='delete'){
                const current=await a.switcher.inspect('main');
                if(ids.includes(byId(d.connections,current.connectionId)?.modelId))throw Error('IN_USE');
            }
            batch(d,ids,op,v);
        },null,()=>{a.state.selected.clear();a.state.batch=false;a.draw();});
    },'primary'));
}
function editModel(a,m,f) {
    const d=a.d(),keys=d.keys.filter(k=>!k.archived||m?.keyId===k.id);
    if(!keys.length)return a.detail('尚无密钥引用',button('前往渠道',()=>a.nav('providers')));
    const source=select('来源',keys.map(k=>[k.id,byId(d.providers,k.providerId).name+' / '+k.alias]),m?.keyId??keys[0].id);
    source.disabled=!!m;
    const id=input('实际模型 ID',m?.remoteId),name=input('自定义显示名',m?.name),note=input('模型备注',m?.note),price=input('价格',m?.price);
    const rating=select('评分',['0','1','2','3','4','5'],String(m?.rating??0)),tags=input('标签',m?.tags?.join(', ')),folder=input('收藏分组',f?.group);
    const caps=input('能力，逗号分隔',m?.capabilities?.join(', ')??'');
    const c=m&&connectionFor(d,m.id);
    const save=button('保存模型',()=>a.save(data=>{
        const k=byId(data.keys,source.value);
        put(data,'models',{...m,keyId:k.id,providerId:k.providerId,remoteId:id.value.trim(),name:name.value.trim(),note:note.value,price:price.value,
            rating:Number(rating.value),tags:parseTags(tags.value),capabilities:parseTags(caps.value)});
        if(f)put(data,'favorites',{id:f.id,group:folder.value.trim()});
    }),'primary');
    a.detail(m?'模型详情':'新增模型',m&&el('small',m.updatedAt?'最近更新 '+new Date(m.updatedAt).toLocaleString():'手动记录'),
        c&&group(!a.options.local&&button('用于主聊天',()=>a.apply([{targetId:'main',connectionId:c.id}])),button('诊断',()=>a.nav('diagnostics',c.id))),
        label('渠道 / 密钥',source),label('实际模型 ID',id),label('显示名',name),label('能力',caps),
        el('small','按实际支持填写 chat、text、image、vision、embedding、rerank、tts 或 stt。未确认时留空。'),
        label('评分',rating),label('价格',price),label('备注',note),label('标签',tags),f&&label('收藏分组',folder),save,
        f&&group(button(f.pinned?'取消置顶':'置顶',()=>a.save(data=>batch(data,[m.id],'pin'))),button('取消收藏',()=>a.save(data=>batch(data,[m.id],'unfavorite')))),
        f&&a.view==='favorites'&&moveTools(a,'favorites',f.id),...(m?lifecycle(a,'models',m):[]));
}
