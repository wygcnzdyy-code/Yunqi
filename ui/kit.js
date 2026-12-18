import {ApiFault} from '../adapters/protocol.js';
import {SwitchError} from '../core/switch.js';
export function el(tag,text,cls) {
    const node=document.createElement(tag);
    if (text!==undefined) node.textContent=text;
    if (cls) node.className=cls;
    return node;
}
export function button(label,action,cls) {
    const btn=el('button',label,cls);
    btn.type='button';
    btn.onclick=action;
    return btn;
}
export function input(hint,value='',type='text') {
    const node=el('input');
    node.type=type;
    node.placeholder=hint;
    node.setAttribute('aria-label',hint);
    node.maxLength=160;
    if(type!=='file') node.value=value??'';
    if(type==='password') {node.autocomplete='off';node.maxLength=4096;}
    return node;
}
export function download(content,name='amp-catalog') {
    const link=el('a');
    const url=URL.createObjectURL(new Blob([content],{type:'application/json'}));
    link.href=url;
    link.download=name+'-'+Date.now()+'.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
}
export function group(...children) {
    const box=el('div',undefined,'bar');
    box.append(...children.filter(Boolean));
    return box;
}
export function select(name,items,current) {
    const node=el('select');
    node.setAttribute('aria-label',name);
    for(const pair of items) {
        const [key,label]=Array.isArray(pair)?pair:[pair,pair];
        const opt=el('option',label);
        opt.value=key;
        node.append(opt);
    }
    if(current!==undefined) node.value=current;
    return node;
}
export function label(title,node) {
    const box=el('label');
    box.append(el('span',title),node);
    return box;
}
export function tick(title,checked=false) {
    const c=input(title,'','checkbox');
    c.checked=checked;
    const wrap=el('label',undefined,'check');
    wrap.append(c,el('span',title));
    return [wrap,c];
}
export function line(name,desc,action,...actions) {
    const row=el('div',undefined,'line');
    const target=action?button('',action,'item'):el('div',undefined,'item');
    target.append(el('strong',name));
    if(desc) target.append(el('small',desc));
    row.append(target,...actions.filter(Boolean));
    return row;
}
export const labels={favorites:'收藏',models:'模型库',providers:'渠道',bindings:'副 API',settings:'设置'};
export const parseTags=s=>[...new Set(s.split(/[,，\n]/).map(x=>x.trim()).filter(Boolean))];
export const prefs=d=>({theme:'auto',density:'normal',accent:'',collapsed:[],...d.preferences});
export const byId=(items,id)=>items?.find(item=>item.id===id);
export function display(d,cid) {
    const c=byId(d.connections,cid);
    if(!c) return '未关联';
    const m=byId(d.models,c.modelId);
    return [m?.name||m?.remoteId,byId(d.providers,c.providerId)?.name,byId(d.keys,c.keyId)?.alias].join(' · ');
}
export function changesSummary(changes) {
    const names={providers:'渠道',models:'模型',connections:'连接',keys:'密钥引用',bindings:'副 API',favorites:'收藏',plans:'方案',history:'使用历史',results:'诊断',tagColors:'标签配色',home:'首页',preferences:'偏好'};
    const rows=[];
    for(const [key,v] of Object.entries(changes)) {
        if(!v.added)rows.push(el('p',names[key]+'有变化'));
        else if(v.added.length||v.changed.length||v.removed.length||v.reordered)rows.push(line(names[key],
            '新增 '+v.added.length+' · 修改 '+v.changed.length+' · 移除 '+v.removed.length+(v.reordered?' · 顺序变化':'')));
    }
    return rows;
}
export function problem(e) {
    if(e instanceof ApiFault || e instanceof SwitchError)return e.message;
    const known={ENROLL_UNKNOWN:'原生密钥保存未确认，请检查酒馆密钥库。未提交渠道。',CUSTOM_ONLY:'酒馆密钥保存仅支持 OpenAI 兼容渠道。',INVALID_BINDING:'请将原生密钥 ID 留空，再填直连密钥。',INVALID_TOKEN:'请检查 API Key 的格式。',NO_SESSION_KEY:'目前没有已记住的直连密钥。',PENDING_CHECK:'存在未核对的切换记录，请先核查再导入。',REBIND_REQUIRED:'请先勾选确认重新绑定。',KEY_REQUIRED:'请填写本次直连密钥。',INVALID_PASSWORD:'备份口令至少需要 12 个字符。',MERGE_CONFLICT:'相同 ID 的内容不一致，已停止合并。',BACKUP_AUTH_FAILED:'口令错误或备份已损坏。',INVALID_BACKUP:'请选择有效的管理器备份文件。',HTTP_409:'版本或账号已变化，请重新读取后再修改。',REVISION_CONFLICT:'已有其他窗口提交，请先重新读取。',STALE_DRAFT:'数据已更新，请返回重新打开。',READBACK_FAILED:'回读未确认，请重新读取。',BUSY:'正在处理上一项操作。',SIZE_LIMIT:'文件超过容量限制。',DUPLICATE_ENTRY:'该插件入口已存在。',INVALID_URL:'请使用不含密钥和参数的 HTTPS 地址。',INVALID_LABEL:'名称为空、过长或格式不符。',SENSITIVE_OR_INVALID:'请勿把密钥写入普通字段。',INVALID_SECRET_REFERENCE:'原生密钥引用必须是有效的 UUID。',HTTP_422:'服务端未能确认写入，请检查存储空间和格式。',INVALID_ID:'标识格式不符。',UNAVAILABLE:'当前入口不可用。'};
    const code=e?.message;
    if (e?.name==='AbortError') return '已取消或超时，请核对当前状态。';
    return known[code]||(/^[A-Z_0-9]{2,50}$/.test(code)?'操作未完成 · '+code:'操作未确认，请检查配置和连接状态。');
}
