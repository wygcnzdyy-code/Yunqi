import {launch} from './ui/launch.js';

function attach() {
    if (document.getElementById('amp-catalog-root')) return;
    const host=document.querySelector('#extensions_settings2') ?? document.querySelector('#extensions_settings');
    if (!host) return;
    const root=document.createElement('section');
    root.id='amp-catalog-root';
    host.append(root);
    const dispose=launch(root,()=>globalThis.SillyTavern?.getContext?.(),{native:true});
    const observer=new MutationObserver(()=>{
        if (!root.isConnected) {
            observer.disconnect();
            dispose();
        }
    });
    for(let parent=host;parent;parent=parent.parentNode) observer.observe(parent,{childList:true});
}

if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',attach,{once:true});
else attach();
const ctx=globalThis.SillyTavern?.getContext?.();
if (!document.getElementById('amp-catalog-root') && ctx?.event_types?.APP_READY && ctx.eventSource?.once)
    ctx.eventSource.once(ctx.event_types.APP_READY,attach);
