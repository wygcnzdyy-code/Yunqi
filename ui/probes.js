import {listModels,diagnose} from '../core/diagnostic.js';
import {syncModels,uid} from '../core/resources.js';
import {el,button,input,group,select,tick,label,line,byId,display,problem} from './kit.js';

function credentials(d,keyId,boxes,vault) {
    const key=byId(d.keys,keyId);
    const provider=byId(d.providers,key?.providerId);
    const wrap=el('div',undefined,'credential');
    wrap.append(el('strong',provider.name+' / '+key.alias),el('code',provider.url));
    const field=input('一次性密钥','','password');
    const host=key.nativeId&&window.isSecureContext&&(provider.protocol!=='custom'||['https://api.openai.com/v1','https://openrouter.ai/api/v1'].includes(provider.url.replace(/\/$/,'')));
    const mode=select('请求方式',vault.get(d,keyId)?[['session','本次已记住的密钥'],['direct','改用一次性密钥']]:host?[['host','原生引用 · 尾号 '+key.nativeId.slice(-6)],['direct','浏览器直连']]:[['direct','浏览器直连']]);
    if(!window.isSecureContext&&!vault.get(d,keyId)){
        const [warning,accepted]=tick('已知 HTTP 页面可能泄露密钥，允许本次直连。');
        field.disabled=true;
        accepted.onchange=()=>{field.disabled=!accepted.checked;if(field.disabled)field.value='';};
        wrap.append(warning);
    }
    if(key.nativeId&&mode.value==='direct')wrap.append(el('small','酒馆不会回传原生密钥。直连拉取需再输入一次，或直接手动添加模型。'));
    mode.onchange=()=>{field.hidden=mode.value!=='direct';field.value='';};
    mode.onchange();wrap.append(mode,field);
    boxes.push(wrap);
    return {
        read(){
            if(mode.value==='direct'&&(field.disabled||!field.value.trim()))throw Error('KEY_REQUIRED');
            return {provider,key,approvedUrl:provider.url,approvedNativeId:mode.value==='host'?key.nativeId:undefined,
                token:mode.value==='direct'?field.value.trim():mode.value==='session'?vault.get(d,keyId):undefined};
        },
        clear(){field.value='';}
    };
}
function consent(a,jobs,opts) {
    if(a.options.demo)return a.detail('离线样例',el('p','体验页不会发起外部请求。请在酒馆扩展内使用自己的渠道。'));
    if(!window.isSecureContext&&!a.options.native)return a.detail('访问不安全',el('p','请先使用可信的 HTTPS 入口，当前已禁止输入密钥及发送请求。'));
    const draft=a.session.catalog.current,d=draft.data;
    const boxes=[],keys=new Map();
    for(const job of jobs) if(!keys.has(job.keyId))keys.set(job.keyId,credentials(d,job.keyId,boxes,a.vault));
    if(opts){
        boxes.push(el('p',(opts.stream?'流式':'非流式')+' · '+opts.format));
        for(const job of jobs)boxes.push(line(display(d,job.id),job.model));
        if(opts.prompt)boxes.push(el('code',opts.prompt));
    }
    const [agree,yes]=tick(opts?'我确认向以上地址发送测试提示，最多生成 '+jobs.length+' 次，可能收费。':'我已核对每个地址和密钥来源，允许本次列表请求。');
    const action=button(opts?'确认生成测试':'开始拉取',()=>a.run(async signal=>{
        if(!yes.checked)return a.msg('请核对地址并确认授权。',true);
        const config=new Map();
        for(const [keyId,source] of keys)config.set(keyId,source.read());
        keys.forEach(k=>k.clear());yes.checked=false;
        const report=[];
        let count=0;
        for(const job of jobs) {
            if(signal.aborted)break;
            const args={...config.get(job.keyId),allowHttp:!!a.options.native,context:a.ctx,signal};
            const title=job.id?display(d,job.id):args.provider.name+' / '+args.key.alias;
            a.msg('正在检查 '+title);
            try {
                if(opts){
                    const result=await diagnose({...args,...opts,model:job.model,paid:true});
                    const format=result.formatOk==null?'未要求':result.formatOk?'符合':'未符合';
                    const summary=[result.shape,result.stream?'流式已结束':'非流式',result.content?'有正文':'无正文',
                        result.reasoning?'含独立推理字段':'未见独立推理字段',opts.format+' 格式 '+format,
                        result.stream&&result.firstMs!==null?'首字 '+result.firstMs+' ms':'','总计 '+result.elapsedMs+' ms'].filter(Boolean).join(' · ');
                    d.results??=[];d.results.unshift({id:uid(),at:Date.now(),connectionId:job.id,summary});
                    d.results=d.results.slice(0,200);
                    report.push(line(title,summary));
                } else {
                    const result=await listModels(args);
                    const changes=syncModels(d,job.keyId,result.ids);
                    report.push(line(title,'新增 '+changes.added+' · 缺席 '+changes.missing+' · 恢复 '+changes.returned+' · '+result.elapsedMs+' ms'));
                }
                count++;
            } catch(e) {
                report.push(line(title,problem(e)));
            }
        }
        config.clear();
        let info=signal.aborted?'已停止，未提交本次结果。':'无可提交的结果。';
        if(count&&!signal.aborted) {
            try {
                await a.session.catalog.save(draft);
                info=a.session.cloud?'已保存并回读服务端。':'仅更新当前会话，请导出副本。';
                a.changed(info);
            } catch(e) {info='结果未确认。'+problem(e);}
        }
        a.detail(opts?'本次测试':'拉取结果',el('p',info),...report,el('small',opts?'单次结果不证明真实模型身份或持续兼容性。':'列表可访问不证明密钥或模型可用，未返回的模型仍保留。'));
        a.msg(info);
    },'准备请求…',true),'primary');
    a.detail(opts?'核对生成请求':'核对模型来源',
        !window.isSecureContext&&el('p','HTTP 页面可能遭篡改或泄露密钥。建议先使用 HTTPS。','error'),el('p','直连要求上游允许跨域；一次性密钥只在本次请求中使用。原生代理仅支持已核实的固定地址。'),
        ...boxes,opts&&el('small','每项请求设置输出上限 128 Token，实际计费以上游为准。'),agree,action);
}
export function pull(a,keyIds) {
    if(!keyIds.length)return a.msg('请先选择密钥引用。');
    consent(a,keyIds.map(keyId=>({keyId})));
}
export function diagnostics(a) {
    const d=a.d(),checks=[];
    const format=select('格式',[['text','正文'],['status','状态栏'],['xml','XML'],['json','JSON']]);
    const tag=input('状态栏标签','StatusHeader');
    const stream=tick('测试流式拼接',true);
    const prompt=el('textarea');prompt.rows=3;prompt.maxLength=4000;
    prompt.placeholder='留空使用格式样例；自定义内容需包含完整输出要求。';
    const run=button('核对测试费用',()=>{
        const selected=checks.filter(x=>x.check.checked).map(x=>x.job);
        if(!selected.length)return a.msg('至少选择一个模型。');
        consent(a,selected,{format:format.value,statusTag:tag.value,stream:stream[1].checked,prompt:prompt.value});
    },'primary');
    a.list.append(el('p','拉取列表检查连通性。这里通过真实生成分别检查正文、流式和格式遵循。可勾选多个来源对照。'),
        group(format,stream[0]),label('状态栏标签',tag),label('自定义测试提示',prompt));
    for(const c of d.connections) {
        const m=byId(d.models,c.modelId);
        if(m.archived||m.missing)continue;
        const [box,check]=tick(display(d,c.id),c.id===a.state.selection);
        a.list.append(box);checks.push({check,job:{id:c.id,model:m.remoteId,keyId:c.keyId}});
    }
    if(checks.length)a.list.append(run);
    else a.list.append(button('前往模型库',()=>a.nav('models')));
    if(d.results?.length){
        a.list.append(el('h4','上次测试'));
        for(const r of d.results)a.list.append(line(display(d,r.connectionId),new Date(r.at).toLocaleString()+' · '+r.summary));
    }
}
