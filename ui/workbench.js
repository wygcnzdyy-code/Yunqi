import {DirectVault} from '../storage/backup.js';
import {el,button,group,labels,byId,prefs,display,problem} from './kit.js';
import {providers,models} from './library.js';
import {bindingList,plans,quick,confirmSwitch} from './routing.js';
import {diagnostics} from './probes.js';
import {settings,dataPage} from './settings.js';
import {createSwitcher} from '../adapters/switch-host.js';
import {journal} from '../core/journal.js';
import {inspect,discover} from '../adapters/host.js';

const pages={favorites:models,models,providers,bindings:bindingList,settings,plans,quick,diagnostics,data:dataPage};
const titles={...labels,plans:'连接方案',data:'备份与恢复',diagnostics:'连接诊断',quick:'快速切换'};
const userMessages={IN_USE:'仍有引用，请先移除或改绑。',DUPLICATE_MODEL:'这个来源已保存同一模型。',DUPLICATE_KEY:'该密钥已关联此渠道。',INVALID_SELECTION:'请先选择模型。',DUPLICATE_TAG:'标签名重复。'};
export function workbench(host,session,options={}) {
    const {context,life}=session;
    const dialog=el('dialog');
    dialog.setAttribute('aria-label','云启');
    const css=el('link');css.rel='stylesheet';
    css.href=new URL('./desk.css',import.meta.url).href;
    const head=el('header'),brand=el('strong','云启','brand');
    const main=button('主连接',()=>nav('quick'),'live');
    const notice=el('div',undefined,'notice');notice.setAttribute('role','status');
    const side=el('nav'),body=el('section',undefined,'sheet'),pane=el('section',undefined,'inspector');
    const stage=el('div',undefined,'stage'),layout=el('div',undefined,'layout');
    const cancel=button('取消操作',()=>operation?.abort(),'cancel');
    cancel.hidden=true;
    const close=button('关闭',()=>dialog.close(),'quiet');
    main.hidden=!!options.local;
    head.append(brand,main,cancel,close);
    stage.append(body,pane);layout.append(side,stage);dialog.append(head,notice,layout);
    host.append(css,dialog);
    let view,operation,focusNode,epoch=0,scan=null;
    const actual={};
    const vault=new DirectVault();
    life.signal.addEventListener('abort',()=>vault.clear(),{once:true});
    const states=new Map();
    const d=()=>session.catalog.current.data;
    const getScan=()=>session.scan()??scan;
    const switcher=(options.switcher??createSwitcher)({context,...(options.native?{tabRouting:true,life,onInvalid(){
        const warning='云启线路已失效，当前使用酒馆原设置。请重新核对后再发送。';
        msg(warning,true);
        globalThis.toastr?.warning?.(warning);
        refreshMain();
    }}:{}),getData:d,getScan,...journal(session.catalog)});
    function msg(text,error=false) {
        notice.textContent=text;
        notice.className='notice'+(error?' error':'');
    }
    function status() {
        if(d().pendingSwitch)return msg('有未结束的切换，请到设置核对。',true);
        msg(!options.demo&&!window.isSecureContext?options.native?'HTTP 未加密 · '+(session.cloud?'清单存于服务端':'清单仅本页有效')+'，建议启用 HTTPS':'访问不安全 · 仅会话资料管理，请导出备份，勿填密钥':options.demo?'离线体验 · 虚构连接，不发送真实请求':session.cloud?'服务端版本 '+session.catalog.current.revision:session.device?'仅当前设备 · 建议另存副本':'仅当前会话 · 刷新前请导出副本');
    }
    async function refreshMain() {
        const token=++epoch;
        try {
            const result=await switcher.inspect('main');
            if(token!==epoch)return;
            for(const key of Object.keys(actual))delete actual[key];
            Object.assign(actual,result);
        } catch {
            if(token!==epoch)return;
            for(const key of Object.keys(actual))delete actual[key];
        }
        for(const row of body.querySelectorAll('[data-connection]'))row.classList.toggle('current',row.dataset.connection===actual.connectionId);
        main.textContent=(switcher.tab?.active()?'本页线路　':'主 API　')+(actual.model||inspect(context()).api||'未识别')+'　⌄';
        main.title=actual.connectionId?display(d(),actual.connectionId):'未核实模型来源';
    }
    function fail(error) {
        const m=error?.message;
        msg(userMessages[m]||problem(error),true);
    }
    async function run(work,busy='正在处理…',stoppable=false) {
        if(operation)return;
        operation=new AbortController();
        const signal=operation.signal;
        layout.inert=true;main.disabled=close.disabled=true;cancel.hidden=!stoppable;msg(busy);
        try { return await work(signal); }
        catch(e){fail(e);}
        finally {layout.inert=false;main.disabled=close.disabled=false;cancel.hidden=true;operation=null;}
    }
    function back() {
        pane.replaceChildren();
        stage.classList.remove('detail');
        pane.hidden=true;
        if(focusNode?.isConnected) focusNode.focus({preventScroll:true});
        focusNode=null;
    }
    function detail(title,...nodes) {
        if(!stage.classList.contains('detail'))focusNode=host.activeElement;
        pane.hidden=false;
        pane.replaceChildren(group(button('返回',back,'quiet'),el('h3',title)),...nodes.filter(Boolean));
        stage.classList.add('detail');
        pane.scrollTop=0;
    }
    function draw() {
        const data=d(), pref=prefs(data);
        dialog.dataset.theme=pref.theme==='auto'?(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):pref.theme;
        dialog.dataset.density=pref.density;
        dialog.style.removeProperty('--choice');
        if(pref.accent) dialog.style.setProperty('--choice',pref.accent);
        dialog.classList.toggle('quick',view==='quick');
        for(const n of side.children)n.setAttribute('aria-current',String(n.dataset.view===view));
        body.replaceChildren();
        const state=states.get(view);
        const heading=el('h2',titles[view]);
        const tools=group(heading);
        tools.classList.add('heading');
        if(!labels[view])tools.prepend(button('返回',()=>nav(state.from||'settings'),'quiet'));
        body.append(tools);
        const list=el('div',undefined,'scroll');
        const drawToken=++state.token;
        const api={vault,d,view,state,ctx:context,session,options,getScan,main:actual,switcher,body,list,tools,nav,detail,back,run,save,draw,msg,status,fail,
            inspectMain:refreshMain,changed,apply:changes=>confirmSwitch(api,changes),
            current:()=>view===api.view&&drawToken===state.token&&dialog.open,
            scanNow:async signal=>{
                scan=await discover(context(),signal,options.fixture);
                session.setScan(scan);
                return scan;
            }};
        pages[view](api);
        body.append(list);
        list.scrollTop=state.top;
        list.onscroll=()=>{if(list.isConnected)state.top=list.scrollTop;};
    }
    function changed(info) {
        vault.prune(d());const invalid=switcher.tab?.reconcile()===false;
        for(const state of states.values()){state.selected?.clear();state.batch=false;}
        back();draw();session.refresh();refreshMain();
        if(!invalid){if(info)msg(info);else status();}
    }
    function save(mutator,info,then) {
        return run(async()=>{
            const draft=session.catalog.current;
            const known=new Set(draft.data.keys.map(k=>k.nativeId));
            await mutator(draft.data);
            const enrolled=draft.data.keys.some(k=>k.nativeId&&!known.has(k.nativeId));
            try{await session.catalog.save(draft);}
            catch(e){
                if(enrolled&&session.store?.canEnroll)return msg('清单未确认写入。密钥可能已独立保存，请检查原生密钥库后重载。',true);
                throw e;
            }
            changed(info);
            then?.();
        },'正在保存并核对…');
    }
    function nav(page,selection) {
        if(!pages[page])return;
        if(!states.has(page))states.set(page,{top:0,query:'',token:0});
        if(page==='quick')states.get(page).target=selection||'main';
        else if(selection)states.get(page).selection=selection;
        if(labels[view]&&view!==page)states.get(page).from=view;
        view=page;back();draw();status();
    }
    for(const [page,name] of Object.entries(labels)) {
        if(options.local&&page==='bindings')continue;
        const node=button(name,()=>nav(page));
        node.dataset.view=page;
        side.append(node);
    }
    const open=page=>{
        if(operation || session.busy())return;
        if(dialog.open&&!pane.hidden){msg('请先保存或返回，再打开快捷切换。');return;}
        if(!dialog.open)dialog.showModal();
        nav(page||d().home);
        refreshMain();
    };
    dialog.oncancel=e=>{
        if(operation||!pane.hidden)e.preventDefault();
        if(!operation&&!pane.hidden)back();
    };
    dialog.onclose=()=>{epoch++;back();body.replaceChildren();session.refresh();};
    life.signal.addEventListener('abort',()=>{operation?.abort();dialog.close();dialog.remove();css.remove();},{once:true});
    const fit=()=>{
        dialog.style.setProperty('--vh',(window.visualViewport?.height||window.innerHeight)+'px');
        dialog.style.setProperty('--top',(window.visualViewport?.offsetTop||0)+'px');
    };
    fit();window.visualViewport?.addEventListener('resize',fit,{signal:life.signal});
    return open;
}
