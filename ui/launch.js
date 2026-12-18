import {mount} from './panel.js';
import {workbench} from './workbench.js';
import {el,button} from './kit.js';

export function launch(root,context,options={}) {
    const portal=el('div');
    document.body.append(portal);
    const shadow=portal.attachShadow({mode:'open'});
    let start,open,queued,session;
    if(options.local){
        const {local}=options;
        options={local,helper:true,switcher:()=>({inspect:async()=>({supported:false})})};
    }
    const request=page=>{
        if(session?.busy()) {
            session.notice.textContent='请先完成或取消清单中的操作。';
            session.details.open=true;
            return;
        }
        if(open)open(page);
        else {queued=page;start();}
    };
    const dispose=mount(root,context,{...options,importPage:()=>request('data'),setup(fn){start=fn;},ready(api){
        session=api;
        open=workbench(shadow,api,options);
        if(queued!==undefined){const target=queued;queued=undefined;open(target||undefined);}
    }});
    const bar=el('div',undefined,'actions');
    bar.append(button('云启',()=>request(''),'primary'),button('快速切换',()=>request('quick')));
    if(options.local){
        bar.replaceChildren(button('打开管理器',()=>request('providers'),'primary'));
        root.shadowRoot.querySelector('details').hidden=true;
    }
    root.shadowRoot.prepend(bar);
    const shortcut=e=>{
        if(!options.local&&(e.ctrlKey||e.metaKey)&&e.shiftKey&&e.code==='KeyK'&&!e.repeat&&!e.defaultPrevented){
            e.preventDefault();request('quick');
        }
    };
    document.addEventListener('keydown',shortcut);
    if(options.demo)request('');
    if(options.local)request('providers');
    return ()=>{document.removeEventListener('keydown',shortcut);dispose();portal.remove();};
}
