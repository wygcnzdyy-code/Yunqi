import {uid} from './resources.js';
import {SwitchError} from './switch.js';

// Staging the summaries and committing the history use the same versioned
// repository. A lost acknowledgment is never retried as a second write.
export function journal(catalog) {
    let operation;
    async function onStage(steps) {
        const draft=catalog.current;
        if(draft.data.pendingSwitch)throw new SwitchError('请在设置中核对上一次未结束的切换。');
        operation=uid();
        draft.data.pendingSwitch={id:operation,at:Date.now(),steps};
        await catalog.save(draft);
    }
    async function finish(changes) {
        const draft=catalog.current;
        const data=draft.data;
        if(data.pendingSwitch?.id!==operation)throw new SwitchError('切换记录已变化，停止提交。');
        delete data.pendingSwitch;
        if(changes){
            data.history??=[];
            for(const {targetId,connectionId,previousConnectionId} of changes) {
                const row=data.bindings.find(b=>b.id===targetId);
                if(row) row.connectionId=connectionId;
                const latest=data.history.find(h=>h.targetId===targetId);
                if(previousConnectionId && previousConnectionId!==latest?.connectionId)
                    data.history.unshift({id:uid(),targetId,connectionId:previousConnectionId,at:Date.now()});
                if(connectionId && connectionId!==previousConnectionId)
                    data.history.unshift({id:uid(),targetId,connectionId,at:Date.now()});
            }
            data.history=data.history.slice(0,300);
        }
        await catalog.save(draft);
        operation=undefined;
    }
    return {onStage,onCommit:finish,onRollback:()=>finish(null)};
}
