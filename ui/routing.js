import {button,el,input,line,label,select,group,tick,display,byId,download} from './kit.js';
import {match,searchBox,moveTools} from './library.js';
import {uid,put,remove,refs} from '../core/resources.js';
import {register,status} from '../core/entries.js';
import {entriesFor} from '../adapters/switch-host.js';

const targets=d=>[['main','主 API'],...d.bindings.map(b=>[b.id,b.alias])];
const targetName=(d,id)=>targets(d).find(r=>r[0]===id)?.[1]||'未知入口';
function choose(d,target) {
    return select('选择连接',[['','保持不变'],...d.connections.map(c=>[c.id,display(d,c.id)])],target||'');
}
export function confirmSwitch(a,changes) {
    return a.run(async()=>{
        const diff=await a.switcher.preview(changes,{detailed:true});
        const d=a.d();
        const tab=diff.find(x=>x.resource==='yunqi:tab');
        const rows=diff.map(x=>line(targetName(d,x.targetId),x.before+' → '+x.after+' · '+display(d,x.connectionId)));
        a.detail('核对本次切换',...rows,
            tab&&el('code',tab.url+' · 密钥编号尾号 '+tab.nativeId.slice(-6)),
            el('p',tab?'仅本页自定义聊天。将向上方地址发送后续对话，使用所选密钥。原生面板保持不变，刷新恢复原线路。仅核对路由与密钥编号，未验证实际生成。':'保存后将重新读取实际设置。此步骤不验证付费生成。'),
            tab&&!window.isSecureContext&&el('p','HTTP 未加密，聊天和请求可能泄露或被篡改。','error'),
            (!tab||diff.length>1)&&!a.options.demo&&el('p','宿主会保存整份设置。请先关闭同账号其他窗口，避免覆盖其他更改。'+(a.session.cloud?'':'会话模式刷新即失去恢复记录，请先导出副本。'),'error'),
            button('确认应用',()=>a.run(async signal=>{
                const now=await a.switcher.preview(changes,{detailed:true});
                if(JSON.stringify(now)!==JSON.stringify(diff))throw Error('STALE_DRAFT');
                await a.switcher.apply(changes,{signal});
                a.changed(tab?'已核对本页路由和密钥编号，尚未测试生成。':'已回读连接设置。');
            },'正在应用并回读…'),'primary'));
        a.status();
    },'正在检查入口和凭据…');
}
function undo(a) {
    const snapshots=a.switcher.snapshots();
    const rows=snapshots.recovery.length?snapshots.recovery:snapshots.last;
    if(!rows.length)return a.msg('本次会话暂无可恢复记录。');
    a.detail('恢复上一组连接',...rows.map(x=>line(targetName(a.d(),x.targetId),x.after+' → '+x.before)),
        snapshots.recovery.length?el('p',snapshots.reason||'存在未确认写入。请按上述原值核对酒馆后重新加载。'):
        button('确认恢复',()=>a.run(async()=>{await a.switcher.undo();a.changed('已核对恢复结果。');}),'primary'));
}

export function quick(a) {
    const {state:s,list}=a,d=a.d();
    const choices=targets(d).filter(([id])=>id===s.target||!byId(d.bindings,id)?.hidden);
    const target=select('切换目标',choices,s.target||'main');
    if(!target.value){
        list.append(el('p','原入口已移除。请重新选择目标。'),button('重选入口',()=>{delete s.target;a.draw();}));
        return;
    }
    const live=el('p','正在核对实际模型…');
    const run=c=>a.apply([{targetId:target.value,connectionId:c.id}]);
    function results() {
        list.replaceChildren();
        const recent=(d.history||[]).filter(h=>h.targetId===target.value).map(h=>h.connectionId);
        const stars=new Set(d.favorites.map(f=>f.connectionId));
        const ids=new Set([...recent,...stars,...d.connections.map(c=>c.id)]);
        const lookup=new Map(d.connections.map(c=>[c.id,c]));
        for(const id of ids){
            const c=lookup.get(id);if(!c)continue;
            const m=byId(d.models,c.modelId);
            if(m.archived||m.missing||!match(s.query,m.remoteId,display(d,id),m.tags))continue;
            const title=[recent.includes(id)?'最近':'',stars.has(id)?'收藏':'',m.name||m.remoteId].filter(Boolean).join(' · ');
            list.append(line(title,display(d,id),()=>run(c)));
        }
        if(!list.childElementCount)list.append(el('p','暂无可选模型。请先在模型库添加。'));
    }
    let selected;
    async function refresh() {
        const id=target.value;
        selected=null;
        const actual=await a.switcher.inspect(id);
        if(!a.current()||id!==target.value)return;
        selected=actual;
        live.textContent=[actual.model||'未识别',actual.reason].filter(Boolean).join(' · ');
    }
    target.onchange=()=>{s.target=target.value;results();refresh();};
    a.body.append(label('切换目标',target),live);
    if(a.switcher.tab?.active())a.body.append(button('退出云启线路',()=>{
        a.switcher.tab.reset();a.changed('已退出本页线路，后续请求使用酒馆原设置。');
    }));
    const search=searchBox(a,'搜索模型、别名或渠道',results);
    const prev=button('上一个模型',()=>{
        if(!selected?.connectionId)return a.msg('请先核实当前连接。');
        const old=d.history?.find(h=>h.targetId===target.value&&h.connectionId!==selected.connectionId);
        if(old)run(byId(d.connections,old.connectionId));else a.msg('该目标暂无上一个模型。');
    });
    a.body.append(group(prev,button('撤销切换',()=>undo(a))));
    const keys=e=>{
        const rows=[...list.querySelectorAll('button.item')];
        const i=rows.indexOf(e.target);
        if(e.key==='Enter'&&i<0){e.preventDefault();rows[0]?.click();}
        if(['ArrowDown','ArrowUp'].includes(e.key)){
            e.preventDefault();(rows[i+(e.key==='ArrowUp'?-1:1)]||search).focus();
        }
    };
    search.onkeydown=list.onkeydown=keys;
    results();refresh();queueMicrotask(()=>{if(a.current())search.focus();});
}
function bindForm(a,b,item) {
    const d=a.d();
    const alias=input('条目名称',b?.alias??item?.nativeName),groupName=input('分组',b?.group);
    const entry=input('入口标识',b?.plugin?.entryId||'default');
    const [hide,hidden]=tick('隐藏条目',b?.hidden);
    const [follow,automatic]=tick('管理器切换主 API 时跟随',b?.mode==='follow');
    const plugin=select('插件',[['','暂不绑定'],...(a.getScan()?.items||[]).filter(x=>!x.incomplete).map(x=>[x.pluginId,x.nativeName+' · '+x.pluginId])],item?.pluginId||b?.plugin?.pluginId||'');
    const found=()=>a.getScan()?.items.find(x=>x.pluginId===plugin.value);
    const canChange=!b?.plugin||!!found();
    if(!canChange)plugin.disabled=true;
    const info=el('p');
    const inspect=()=>{
        const match=entriesFor(found()).find(x=>x.entryId===entry.value);
        info.textContent=match?match.label+' · 实际读写前仍须核验。':'手工登记不代表插件已接管。';
        automatic.disabled=!match && b?.mode!=='follow';
        if(!match && b?.mode!=='follow')automatic.checked=false;
    };
    plugin.onchange=inspect;entry.oninput=inspect;inspect();
    const [rebindBox,rebind]=tick('确认重新绑定，清除原连接引用');
    const save=button('保存条目',()=>a.save(data=>{
        const candidate=canChange?found():null;
        const slot=entry.value.trim();
        if(!b) {
            const draft=register({data},{alias:alias.value,group:groupName.value,candidate,entry:slot});
            Object.assign(data,draft.data);
        }
        const row=b?byId(data.bindings,b.id):data.bindings.at(-1);
        if(b?.plugin&&!rebind.checked&&(plugin.value&&plugin.value!==b.plugin.pluginId||slot!==b.plugin.entryId))
            throw Error('REBIND_REQUIRED');
        if(canChange&&(!b?.plugin||rebind.checked)) {
            if(candidate) {
                const {pluginId,origin,nativeName,version}=candidate;
                const adapterId=entriesFor(candidate).find(x=>x.entryId===slot)?.adapterId||'unverified';
                const prev=row.plugin;
                if(!prev||prev.pluginId!==pluginId||prev.origin!==origin||prev.entryId!==slot||prev.version!==version||prev.nativeName!==nativeName||rebind.checked)row.connectionId=null;
                row.plugin={pluginId,origin,nativeName,version,entryId:slot,adapterId};
            } else {row.plugin=null;row.connectionId=null;}
            row.mode=candidate && automatic.checked?'follow':'independent';
        } else if(!automatic.disabled && row.plugin)row.mode=automatic.checked?'follow':'independent';
        row.alias=alias.value.trim();row.group=groupName.value.trim();row.hidden=hidden.checked;
    }),'primary');
    const chooseRoute=b&&button('选择连接',()=>{a.nav('quick',b.id);});
    const active=el('p',b?.plugin?'正在核对插件入口…':'未绑定实际插件。');
    if(b?.plugin)a.switcher.inspect(b.id).then(info=>{active.textContent=info.supported?[info.model,info.url].join(' · '):info.reason;});
    const deps=b?refs(d,'bindings',b.id):[];
    const del=b&&button('移除',()=>a.detail('移除管理条目',el('p',deps.join('、')||'不会删除插件或其配置。'),!deps.length&&button('确认移除',()=>a.save(data=>remove(data,'bindings',b.id)),'danger')),'danger');
    const unlink=b?.plugin&&button('解除绑定',()=>a.save(data=>{Object.assign(byId(data.bindings,b.id),{mode:'independent',plugin:null,connectionId:null});}));
    a.detail(b?'编辑副 API':'添加副 API',active,label('显示名称',alias),label('分组',groupName),
        b?.plugin&&el('small',b.plugin.nativeName+' · '+b.plugin.version+' · '+b.plugin.pluginId),
        label('绑定到已扫描插件',plugin),label('入口标识',entry),info,b?.plugin&&canChange&&rebindBox,hide,follow,save,
        b&&moveTools(a,'bindings',b.id),group(chooseRoute,unlink,del));
}
export function bindingList(a) {
    const s=a.state,d=a.d();
    a.tools.append(button('添加',()=>bindForm(a)),button('扫描插件',()=>a.run(async signal=>{
        const result=await a.scanNow(signal);s.filter='scan';s.query='';a.draw();a.msg('只读扫描完成'+(result.skipped?'，部分清单不可读。':'。'));
    },'扫描中…',true),'primary'));
    const filters=select('显示范围',[['all','管理条目'],['byPlugin','按插件分组'],['hidden','已隐藏'],['scan','扫描结果']],s.filter||'all');
    const draw=()=>{
        const scan=a.getScan();
        const rows=filters.value==='scan'?scan?.items||[]:d.bindings.filter(b=>b.hidden===(filters.value==='hidden'));
        a.list.replaceChildren();
        if(filters.value==='byPlugin')rows.sort((a,b)=>(a.plugin?.pluginId||'').localeCompare(b.plugin?.pluginId||''));
        let last;
        for(const b of rows) {
            if(filters.value==='scan'){
                if(!match(s.query,b.pluginId,b.nativeName))continue;
                const state=b.disabled?'已停用':b.incomplete?'信息不全':entriesFor(b).length?'可核验':'待适配';
                a.list.append(line(b.nativeName||b.pluginId,[b.version,state,b.pluginId].filter(Boolean).join(' · '),!b.incomplete?()=>bindForm(a,null,b):null));
                continue;
            }
            if(!match(s.query,b.alias,b.group,b.plugin?.nativeName,display(d,b.connectionId)))continue;
            const name=b.plugin?.nativeName||'未绑定';
            if(filters.value==='byPlugin'&&name!==last){a.list.append(el('h4',name));last=name;}
            const sub=[b.group,b.connectionId?'记录于 '+display(d,b.connectionId):'',status(b,scan)].filter(Boolean);
            const row=line(b.alias,sub.join(' · '),()=>bindForm(a,b),button('编辑',()=>bindForm(a,b),'quiet'));
            a.list.append(row);
            if(b.plugin&&entriesFor(scan?.items.find(x=>x.pluginId===b.plugin.pluginId)).length) a.switcher.inspect(b.id).then(r=>{
                if(r.supported&&row.isConnected)row.querySelector('small').textContent=[b.group,r.model,r.url,'已读取'].filter(Boolean).join(' · ');
            });
        }
        if(!a.list.childElementCount)a.list.append(el('p','扫描后自行选择插件，或手动添加待绑定条目。','empty'));
    };
    searchBox(a,'名称、插件或分组',draw);a.body.append(filters);filters.onchange=()=>{s.filter=filters.value;draw();};draw();
}

function planForm(a,p,actual) {
    const d=a.d(),name=input('方案名称',p?.name),note=input('备注',p?.note);
    const rows=targets(d).map(([id,title])=>{
        const old=(p?.targets||actual||[]).find(x=>x.targetId===id);
        const [box,check]=tick(title,!!old);
        const sel=choose(d,old?.connectionId);
        sel.disabled=!check.checked;
        check.onchange=()=>sel.disabled=!check.checked;
        return {id,check,sel,node:group(box,sel)};
    });
    const submit=button('保存方案',()=>a.save(data=>put(data,'plans',{...p,name:name.value.trim(),note:note.value,targets:rows.filter(r=>r.check.checked).map(r=>({targetId:r.id,connectionId:r.sel.value||null}))})),'primary');
    a.detail(p?'编辑连接方案':'新建连接方案',label('名称',name),label('备注',note),el('small','勾选纳入的入口。保持不变不会写入，未读到的连接请手动核对。'),
        ...rows.map(r=>r.node),submit,p&&group(button('复制',()=>a.save(data=>put(data,'plans',{...p,id:uid(),name:p.name.slice(0,155)+' 副本'}))),
            button(p.archived?'恢复':'归档',()=>a.save(data=>put(data,'plans',{id:p.id,archived:!p.archived}))),
            button('导出引用',()=>download(JSON.stringify({format:'amp-plan-1',plan:p}),'amp-plan')),
            button('删除',()=>a.detail('确认删除方案',el('p',p.name),button('确认删除',()=>a.save(data=>remove(data,'plans',p.id)),'danger')),'danger')));
}
export function plans(a) {
    const d=a.d();
    a.tools.append(button('新建',()=>planForm(a),'primary'));
    const file=input('导入方案','','file');file.accept='.json';file.hidden=true;
    file.onchange=()=>a.run(async()=>{
        const f=file.files[0];file.value='';if(!f||f.size>4194304)throw Error('SIZE_LIMIT');
        const doc=JSON.parse(await f.text());
        if(doc.format!=='amp-plan-1')throw Error('INVALID_IMPORT');
        const plan=put(a.d(),'plans',{...doc.plan,id:uid()});
        a.detail('导入方案引用',el('h4',plan.name),...plan.targets.map(t=>line(targetName(d,t.targetId),t.connectionId?display(d,t.connectionId):'保持不变')),
            button('保存为新方案',()=>a.save(data=>put(data,'plans',plan))));
        a.status();
    });
    a.body.append(group(button('从当前连接创建',()=>a.run(async()=>{
        const current=[];
        for(const [targetId] of targets(d)) {
            const info=await a.switcher.inspect(targetId);
            if(info.connectionId)current.push({targetId,connectionId:info.connectionId});
        }
        planForm(a,null,current);a.msg('只勾选已核对且在库内的连接。');
    })),button('导入引用',()=>file.click()),file,button('恢复上一组',()=>undo(a))));
    for(const p of d.plans||[])a.list.append(line(p.name,(p.archived?'已归档 · ':'')+(p.note||p.targets.map(t=>targetName(d,t.targetId)).join('、')),()=>planForm(a,p),
        !p.archived&&button('预览应用',()=>a.apply(p.targets),'quiet')));
    if(!d.plans?.length)a.list.append(el('p','将主聊天与多个副入口保存在同一方案中。方案独立于提示词预设。','empty'));
}
