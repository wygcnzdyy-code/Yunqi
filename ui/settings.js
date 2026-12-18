import {changesSummary,el,button,input,line,group,label,select,download,labels,prefs,display,byId} from './kit.js';
import {put,remove,batch} from '../core/resources.js';
import {seal,unseal} from '../storage/backup.js';

function appearance(a) {
    const d=a.d(),p=prefs(d);
    const theme=select('外观',[['auto','跟随系统'],['light','浅色'],['dark','深色']],p.theme);
    const density=select('行间距',[['compact','紧凑'],['normal','标准'],['roomy','舒展']],p.density);
    const home=select('默认首页',Object.entries(labels),d.home);
    const accent=input('主题强调色',p.accent||'#276451','color');
    const save=button('保存偏好',()=>a.save(data=>{
        data.home=home.value;
        data.preferences={...p,theme:theme.value,density:density.value,accent:accent.value};
    }),'primary');
    a.detail('外观与首页',label('默认首页',home),label('外观',theme),label('行间距',density),label('选中标记颜色',accent),save,
        button('恢复外观默认值',()=>a.save(data=>{delete data.preferences;})));
}
function tags(a) {
    const d=a.d();
    function form(existing) {
        const name=input('标签名',existing?.name),color=input('颜色',existing?.color||'#276451','color');
        a.detail('编辑标签',label('名称',name),label('颜色',color),button('保存',()=>a.save(data=>{
            const next=name.value.trim();
            if(existing)for (const row of [...data.models,...data.providers,...data.favorites]) {
                if(row.tags)row.tags=[...new Set(row.tags.map(t=>t===existing.name?next:t))];
            }
            put(data,'tagColors',{...existing,name:next,color:color.value});
        }),'primary'),existing&&button('移除配色，保留标签',()=>a.save(data=>remove(data,'tagColors',existing.id))));
    }
    a.detail('标签配色',button('新增配色',()=>form()),...(d.tagColors||[]).map(t=>line(t.name,t.color,()=>form(t))));
}
function usage(a) {
    const d=a.d();
    const rows=(d.history||[]).map(r=>line(display(d,r.connectionId),[r.targetId==='main'?'主 API':byId(d.bindings,r.targetId)?.alias,new Date(r.at).toLocaleString()].join(' · '),
        ()=>a.apply([{targetId:r.targetId,connectionId:r.connectionId}])));
    a.detail('最近使用',...rows,!rows.length&&el('p','本库暂无已核实的切换记录。'));
}
function current(a) {
    a.run(async()=>{
        const live=await a.switcher.inspect('main');
        a.status();
        if(!live.model||!live.url||!live.nativeId)return a.detail('当前连接',el('p',live.reason||'未读到完整的连接和密钥引用。'));
        const name=input('来源名称',new URL(live.url).hostname);
        a.detail('保存当前主连接',el('code',live.url),el('strong',live.model),label('来源名称',name),
            el('small','保存当前来源、模型及原生密钥引用。不读取原文。'),button('加入收藏',()=>a.save(d=>{
                let c=byId(d.connections,live.connectionId);
                if(!c){
                    const p=put(d,'providers',{name:name.value.trim(),url:live.url,protocol:live.protocol});
                    const k=put(d,'keys',{providerId:p.id,nativeId:live.nativeId,alias:'当前引用',type:live.type});
                    const m=put(d,'models',{providerId:p.id,keyId:k.id,remoteId:live.model,capabilities:['chat']});
                    c=d.connections.find(x=>x.modelId===m.id);
                }
                batch(d,[c.modelId],'favorite');
            }),'primary'));
    });
}
export function settings(a) {
    if(a.options.local){
        a.list.append(line('备份与恢复','导出密钥或解锁加密文件',()=>a.nav('data')),
        line('连接诊断','需同意付费测试',()=>a.nav('diagnostics')));
        return;
    }
    const tx=a.d().pendingSwitch;
    if(tx)a.list.append(line('核对未完成的切换',new Date(tx.at).toLocaleString(),()=>a.run(async()=>{
        const rows=[];
        for(const step of tx.steps){
            const live=await a.switcher.inspect(step.targetId);
            const title=step.targetId==='main'?'主 API':byId(a.d().bindings,step.targetId)?.alias;
            rows.push(line(title,'原值 '+step.before+' → 预期 '+step.after+' · 当前 '+(live.model||'需在原生界面核实')));
        }
        a.status();
        a.detail('核对未完成的切换',...rows,el('p','请先在原生界面逐项核实并恢复。清除记录不会写入实际连接。'),
            button('已人工核对，清除记录',()=>a.save(data=>{if(data.pendingSwitch?.id!==tx.id)throw Error('STALE_DRAFT');delete data.pendingSwitch;},'已清除记录。如有锁定请重新加载。')));
    })));
    a.list.append(line('当前主连接','读取实际配置并加入收藏',()=>current(a)),
        line('快速切换','按目标选择 · Ctrl / ⌘ + Shift + K',()=>a.nav('quick')),
        line('连接方案','组合预检与回退',()=>a.nav('plans')),
        line('最近使用','按目标回看已核对的记录',()=>usage(a)),
        line('连接诊断','流式响应、首字、状态栏及格式对照',()=>a.nav('diagnostics')),
        line('备份与恢复','导入、加密副本与历史版本',()=>a.nav('data')),
        line('外观与首页','主题、列表密度和启动页',()=>appearance(a)),
        line('标签配色','统一管理标签名称与颜色',()=>tags(a)));
    a.list.append(el('small','云启 · 开发验证版。当前环境的实际读写权限以逐项检查结果为准。'));
}

function review(a,json,mode,source,vaultFile) {
    const {catalog}=a.session;
    const {draft,changes}=catalog.preview(json,mode);
    const rows=changesSummary(changes);
    if(vaultFile)rows.push(el('p','将替换本次解锁的密钥，共 '+vaultFile.count+' 个。密钥不写入酒馆。'));
    if(mode==='replace'||vaultFile)rows.push(el('p','当前会话密钥将被清除。普通副本不含直连密钥，请先另存含密钥的加密文件。'));
    const confirm=button(mode==='merge'?'确认合并':'确认替换',()=>a.run(async()=>{
        await catalog.save(draft);
        if(vaultFile||mode==='replace')a.switcher.tab?.reset();
        if(vaultFile)vaultFile.commit(catalog.current.data);else if(mode==='replace')a.vault.clear();
        a.changed();
    }),'primary');
    const old=catalog.backup();
    const verify=input('核对旧副本','','file');
    confirm.disabled=true;
    verify.onchange=()=>a.run(async()=>{
        confirm.disabled=true;
        const original=verify.files[0];
        if(original&&original.size<=4194304&&await original.text()===old) {
            confirm.disabled=false;a.msg('已验证替换前的完整副本。');
        } else a.msg('文件与当前版本不一致。',true);
    });
    a.detail(source, ...rows,!rows.length&&el('p','没有检测到数据差异。'),
        rows.length&&el('p','仅修改管理器数据。请下载当前副本，再选回同一文件。副本包含地址和密钥引用。'),
        rows.length&&button('下载当前副本',()=>download(old)),rows.length&&label('核对当前副本',verify),rows.length&&confirm);
    a.status();
}
export function dataPage(a) {
    const {store,catalog}=a.session;
    const password=input('至少 12 个字符','','password');
    if(!window.isSecureContext)password.disabled=true;
    const plain=button('导出普通副本',()=>download(catalog.backup()));
    const encrypted=button('导出加密副本',()=>a.run(async()=>{
        const secret=password.value;password.value='';
        const text=await seal(catalog.backup(),secret);
        a.status();a.detail('加密完成',el('p','请妥善保管口令。口令丢失无法恢复。'),button('下载加密文件',()=>download(text,'amp-encrypted'),'primary'));
    }));
    const sensitive=button('导出含密钥的加密文件',()=>a.detail('含密钥的加密备份',
        el('p','包括当前配置和本次记住的直连密钥。不含酒馆原生密钥。请保管好文件与口令。'),
        button('确认加密全部直连密钥',()=>a.run(async()=>{
            const pass=password.value;password.value='';
            const text=await a.vault.export(a.d(),pass);
            a.status();a.detail('加密完成',button('下载含密钥的加密文件',()=>download(text,'amp-vault'),'primary'));
        }),'primary')));
    encrypted.disabled=sensitive.disabled=password.disabled;
    if(password.disabled)password.placeholder='不安全页面，已禁用口令';
    const choose=input('选择备份','','file');choose.accept='.json';
    const mode=select('导入方式',[['merge','合并，冲突时拒绝'],['replace','完整替换']]);
    const preview=button('预览导入',()=>a.run(async()=>{
        const f=choose.files[0];
        if(!f||f.size>6291456)throw Error('INVALID_BACKUP');
        let text=await f.text();
        const secret=password.value;password.value='';
        if(JSON.parse(text)?.format==='amp-direct-v1'){
            const file=await a.vault.preview(text,secret);
            return review(a,file.catalog,mode.value,'确认恢复连接和密钥',file);
        }
        if(JSON.parse(text)?.format==='amp-backup-v1')text=await unseal(text,secret);
        review(a,text,mode.value,'导入前核对');
    }));
    const versions=button('查看历史版本',()=>a.run(async()=>{
        const ids=await store.history();
        const rows=ids.map(id=>line('版本 '+id,id===catalog.current.revision?'当前':'查看恢复差异',()=>a.run(async()=>{
            const snap=await store.snapshot(id);
            review(a,JSON.stringify(snap.data),'replace','恢复到版本 '+id);
        })));
        a.status();a.detail('存储历史',...rows,!rows.length&&el('p','尚未创建快照。'));
    }));
    const refresh=button('重新读取',()=>a.run(async()=>{await catalog.refresh();a.changed();}));
    a.list.append(el('h4','数据副本'),el('p','普通副本与默认加密副本仅含配置和密钥引用。清除浏览器数据或重新登录前请另存副本。'),
        label('加密或解密口令',password),group(plain,encrypted),sensitive,button('清除本次记住的密钥',()=>{a.vault.clear();a.back();a.msg('已清除本次直连密钥。');}),el('h4','从文件恢复'),label('备份文件',choose),group(mode,preview),
        el('h4','版本与恢复'),group(versions,refresh),
        button('清理历史或诊断',()=>a.detail('清理记录',el('p','仅删除所选类型的管理器记录，不改动聊天、索引或记忆。'),
            button('清除使用历史',()=>a.save(d=>{d.history=[];}),'danger'),button('清除诊断记录',()=>a.save(d=>{d.results=[];}),'danger'))));
}
