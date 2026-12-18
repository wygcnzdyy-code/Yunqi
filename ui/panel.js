import {inspect,nativeCopy,discover} from '../adapters/host.js';
import {SessionStore,HostStore} from '../storage/browser.js';
import {Catalog} from '../core/catalog.js';
import {register,status} from '../core/entries.js';

import {changesSummary,el,button,input,download} from './kit.js';
export function mount(root,context,options={}) {
    const shadow=root.attachShadow({mode:'open'});
    const css=el('link');
    css.rel='stylesheet';
    css.href=new URL('./panel.css',import.meta.url).href;
    const life=new AbortController();
    let catalog,store,scan,scanTask,cloud=false,locked=false,active='mine',pending,ready=false;
    const views={mine:{query:'',top:0},scan:{query:'',top:0}};
    const details=el('details');
    const title=el('summary','副 API 清单与文件备份');
    const body=el('div',undefined,'body');
    const facts=el('p',undefined,'facts');
    const notice=el('p');
    notice.setAttribute('role','status');
    const controls=el('div',undefined,'tools');
    const search=input('搜索名称、分组或插件 ID');
    search.type='search';
    const list=el('div',undefined,'list');
    const edit=el('div',undefined,'edit');
    const mode=el('p',undefined,'mode');
    const backup=button('导出副本',()=>download(catalog.backup()));
    const file=el('input');
    file.type='file';file.hidden=true;file.accept='.json';
    const load=button('预览导入',()=>options.importPage?options.importPage():file.click());
    const neu=button('手动添加',()=>editor());
    const mine=button('我的条目',()=>show('mine'));
    const candidates=button('发现插件',()=>show('scan'));
    const scanBtn=button('扫描插件',rescan,'primary');
    const buttons=el('div',undefined,'buttons');
    buttons.append(backup,load,file);
    controls.append(mine,candidates);
    const actions=el('div',undefined,'actions');
    actions.append(neu,scanBtn);
    body.append(facts,mode,actions,notice,edit,controls,search,list,buttons);
    details.append(title,body);shadow.append(css,details);

    function show(view) {
        if (active!==view) {
            active=view;
            search.value=views[active].query;
        }
        mine.setAttribute('aria-pressed',String(active==='mine'));
        candidates.setAttribute('aria-pressed',String(active==='scan'));
        render();
    }
    function render() {
        list.replaceChildren();
        if (!catalog?.current) return;
        const rows=active==='mine'?catalog.current.data.bindings:scan?.items ?? [];
        for (const row of rows) {
            const owned=active==='mine';
            const name=owned?row.alias:row.nativeName || row.pluginId;
            const p=owned?row.plugin:row;
            const detail=owned?[row.group,p?.nativeName,p?.entryId]:[row.pluginId,row.version];
            if (![name,...detail,p?.pluginId].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())) continue;
            const state=owned?status(row,scan):row.incomplete?'信息不全':row.disabled?'已停用':row.disabled===false?'未停用':'状态未知';
            const line=el('div',undefined,'row');
            const left=el('div');
            left.append(el('strong',name),el('small',detail.filter(Boolean).join(' · ')));
            const right=button(owned?'编辑':'添加',()=>editor(owned?row:null,owned?null:row));
            right.disabled=!!row.incomplete || locked || !!scanTask;
            line.append(left,el('span',state),right);
            list.append(line);
        }
        if (!list.childElementCount) list.append(el('p',rows.length?'没有匹配项':active==='mine'?'从插件清单添加入口，或手动记录一个名称。':scan?'未发现插件':'扫描后可查看插件名称和版本。','empty'));
        list.scrollTop=views[active].top;
    }
    function toggle(disabled) {
        scanBtn.disabled=disabled;
        for (const btn of [neu,backup,load]) btn.disabled=disabled;
        controls.hidden=search.hidden=list.hidden=disabled;
    }
    function closeEditor() {
        pending=null;
        edit.replaceChildren();toggle(false);render();
    }
    function editor(row,candidate) {
        if (locked || pending || scanTask) return;
        const draft=catalog.current;
        const alias=input('条目名称');
        alias.value=row?.alias ?? candidate?.nativeName ?? '';
        const group=input('分组（可选）');group.value=row?.group ?? '';
        const entry=input('入口标识');entry.value='default';
        edit.append(el('strong',row?'编辑条目':candidate?.nativeName ?? '手动添加'),alias,group);
        if (candidate) edit.append(el('label','入口标识 · 同一插件的不同入口请分别命名'),entry);
        const submit=button(cloud?'保存到服务端':'加入当前会话',()=>{
            try {
                const data=register({...draft},{alias:alias.value,group:group.value,candidate,entry:entry.value,existing:row?.id});
                commit(data);
            } catch(e) {
                notice.textContent=e.message==='DUPLICATE_ENTRY'?'该入口已存在，请更换入口标识。':'请检查名称和入口，不要填写密钥。';
            }
        },'primary');
        edit.append(el('p','只记录管理条目，不修改插件连接。'),submit,button('取消',closeEditor));
        toggle(true);alias.focus();
    }
    async function commit(draft) {
        if (locked) return;
        locked=true;
        const fields=edit.querySelectorAll('button,input').values();
        const enabled=[...fields].filter(n=>!n.disabled);
        enabled.forEach(n=>n.disabled=true);
        notice.textContent='正在核对保存结果…';
        try {
            const saved=await catalog.save(draft);
            notice.textContent=cloud?'已回读服务端版本 '+saved.revision:'已更新当前会话，请导出副本。';
            closeEditor();show('mine');
        } catch(e) {
            notice.textContent=e.message==='HTTP_409'?'版本或账号已变化，未覆盖。请取消并重新加载页面。':'保存未确认，请重新加载核对。';
        } finally {
            locked=false;enabled.forEach(n=>n.disabled=false);render();
        }
    }
    file.onchange=async()=>{
        const selected=file.files[0];file.value='';
        if (!selected || locked || scanTask || edit.childElementCount) return;
        toggle(true);pending=true;
        try {
            if (selected.size>4194304) throw Error('SIZE');
            const {draft,changes}=catalog.preview(await selected.text());
            edit.append(el('strong','替换整个管理器清单'));
            edit.append(...changesSummary(changes));
            const old=catalog.backup();
            const verify=el('input');
            verify.type='file';verify.hidden=true;verify.accept='.json';
            const replace=button('确认替换',()=>commit(draft),'primary');
            replace.disabled=true;
            const note=el('p','先下载当前清单，再选回该文件核对。核对通过后才可替换。');
            const pick=button('核对旧副本',()=>verify.click());
            verify.onchange=async()=>{
                const backupFile=verify.files[0];verify.value='';
                replace.disabled=true;
                if (!backupFile) return;
                pick.disabled=true;
                try {
                    if (backupFile.size>4194304 || await backupFile.text()!==old) throw Error('MISMATCH');
                    note.textContent='旧副本核对通过。';
                    replace.disabled=false;
                } catch {
                    note.textContent='副本与当前清单不一致，已阻止替换。';
                } finally { pick.disabled=false; }
            };
            edit.append(note,button('下载旧副本',()=>download(old)),pick,verify,replace,button('取消',closeEditor));
        } catch {
            closeEditor();notice.textContent='文件过大、格式不符或引用无效。原清单未修改。';
        }
    };
    async function rescan() {
        if (scanTask) {scanTask.abort();return;}
        if (locked || pending || edit.childElementCount) return;
        neu.disabled=load.disabled=true;
        const task=scanTask=new AbortController();
        scanBtn.textContent='取消扫描';
        notice.textContent='正在读取本机插件清单…';
        try {
            const result=await discover(context(),task.signal,options.fixture);
            scan=result;
            notice.textContent='只读扫描完成。未自动接管插件。'+(result.skipped?'跳过 '+result.skipped+' 项异常记录。':'');
            show('scan');
        } catch {
            notice.textContent=(task.signal.aborted?'已取消。':'扫描失败，请检查扩展权限后重试。')+(scan?'仍显示上次结果。':'');
        } finally {
            scanTask=null;neu.disabled=load.disabled=false;scanBtn.textContent='重新扫描';render();
        }
    }
    list.onscroll=()=>{if (!list.hidden) views[active].top=list.scrollTop;};
    search.oninput=()=>{
        views[active]={query:search.value,top:0};
        render();
    };
    async function start() {
        const ctx=context();
        const caps=inspect(ctx);
        facts.textContent='主 API　'+(caps.api??'未知')+'　·　原生设置'+(caps.settings?'可读':'不可读')+'　·　按档请求接口'+(caps.profile?'已发现':'未发现');
        const secure=options.demo || location.protocol==='https:' || ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
        let source;
        try {
            if ((!secure&&!options.native) || !caps.headers) throw Error('NO_HOST');
            store=new HostStore(context,life.signal);
            catalog=new Catalog(store);
            await catalog.refresh();
            cloud=true;
            mode.textContent='独立服务端 · 保存时核对版本';
        } catch(e) {
            if (life.signal.aborted) return;
            if (!['NO_HOST','HTTP_404'].includes(e.message)) {
                mode.textContent='服务端状态未确认。请检查登录及存储权限后重新打开。';
                ready=false;return;
            }
            source=nativeCopy(ctx);
            store=new SessionStore(source??options.seed);
            catalog=new Catalog(store);
            await catalog.refresh();
            mode.textContent=(!secure?'HTTP 传输风险。':'')+(source?'已读取原生副本。':'')+'仅当前会话 · 刷新前请导出文件';
        }
        show('mine');toggle(false);scanBtn.disabled=false;
        options.ready?.({catalog,store,cloud,context,life,
            scan:()=>scan, setScan:value=>{scan=value;render();}, refresh:()=>{if(!locked)render();},
            rescan, details, body, shadow, notice,
            busy:()=>!!(locked || pending || scanTask || edit.childElementCount)
        });
    }
    details.ontoggle=()=>{
        if (!details.open) {scanTask?.abort();return;}
        if (ready) return;
        ready=true;toggle(true);scanBtn.disabled=true;mode.textContent='正在检查存储能力…';
        start().catch(()=>{mode.textContent='无法读取设置。原数据未修改，请检查版本后重新打开。';ready=false;});
    };
    const open=()=>{
        details.open=true;
        if (!ready) details.ontoggle();
    };
    options.setup?.(open);
    return ()=>{life.abort();scanTask?.abort();shadow.replaceChildren();};
}
