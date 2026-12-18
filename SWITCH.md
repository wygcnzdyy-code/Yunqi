# dev5 本页线路

官方 1.19.1 的 public/scripts/openai.js 2804、2923、3146 在请求前发出 CHAT_COMPLETION_SETTINGS_READY。src/endpoints/backends/chat-completions.js 2395–2397 对 custom 按 secret_id 读密钥。src/endpoints/secrets.js 268–279 按明确编号读取，不回退到活动项。服务端使用同文件的 getAllSecrets 与 _writeSecretsFile 同步追加非活动项，保留已有记录。无跨进程事务保证。

只更改当前标签页匹配原生来源、地址及模型且没有独立凭据或覆盖参数的 normal、swipe、regenerate、continue、impersonate 请求。quiet 和独立来源不参与。不写原生 URL，不轮换活动密钥。请求事件没有不可伪造的调用方标识，使用完全相同主请求的第三方插件也可能跟随。其余监听器仍可修改请求。原生参数、模型上下文和采样规则保持原样。只对可信插件和可信上游开放使用，切换后先核对。原生配置变化或资源失效时本页线路可能退出，恢复使用原生设置。版本不符拒绝切换。

## 旧版原生设置写入路径

# 主副连接切换范围与验收证据

本版仅接入核过源代码的窄路径。真实酒馆、插件及付费接口未执行，不能据此宣称生产兼容。打开快速切换会按需读取当前版本与活动凭据引用。确认后只切模型，替换主地址、协议、活动密钥、代理或完整配置档的动作均阻断。运行态和服务端设置均须核对成功，结果仅证明配置读回，不能证明模型能生成或费用。

## 前提
- 宿主须为 SillyTavern 1.19.1，必须提供 Git 提交且前缀匹配 82b64a4。版本字段不能证明部署未定制，仍须检查真实模块导出、来源、控件和状态。仅 HTTPS 或本机 HTTP，实际写入要求浏览器 Web Locks。
- 主聊天须处于 OpenAI 原生聊天补全或自定义 OpenAI 兼容模式。固定 OpenAI 地址为 https://api.openai.com/v1。自定义渠道必须与原生地址匹配。不接受已配置反代及覆盖请求体或请求头的自定义路由。模型能力中必须包含 chat。
- 副入口须为实际扫描出的系统 stable-diffusion 1.0.0，已启用，名称、来源及版本匹配，入口标识 default，原插件已经选择 OpenAI。模型能力中须包含 image。模型必须在该插件的原生列表中。副连接只读取共用的 OpenAI 活动凭据 ID，不调用轮换，不能为此入口独立改密钥。其他插件保留管理记录，不声称接管。
- 指定原生引用须确为对应类型的唯一活动项。自定义模型、密钥和地址以完整来源比对。仅有临时密钥或手动输入一个模型名称均不足以控制宿主。
- 跟随仅在用户经本管理器发起主切换时纳入事务。跟随入口也必须满足原生来源、凭据和能力条件。主副组合严格预检。向量入口禁止写，未提供自动删除或重建索引能力。

## 固定版本源码对照
路径相对于 [SillyTavern 1.19.1](https://github.com/SillyTavern/SillyTavern/tree/1.19.1)。本轮交叉核实官方文件的关键段。行号仅适用于该标签。

|文件|核验位置及用途|
|---|---|
|[public/script.js](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/script.js)|504–511 版本接口及 pkgVersion / gitRevision，604 isGenerating 兼顾单人与群聊，7914–7929 POST /api/settings/get 后解析 data.settings，7961 oai_settings，8051–8115 saveSettings 写入整份设置且异常可能被捕获。|
|[public/scripts/openai.js](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/openai.js)|318、349 选择器 #model_openai_select 和 #custom_model_id，351–353、371、380 路由覆盖与反代，1722–1741 getChatCompletionModel 按来源读取 openai_model 或 custom_model。5490–5493、5750–5759、5832–5834、6013–6018 原生 onModelChange 存在上下文及温度联动，7087–7090 自定义输入、7320 原生选择变更。|
|[public/scripts/secrets.js](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/secrets.js)|19–52、338、411–430 读取原生密钥状态。只提取类型、活动标志与 UUID，不返回值或掩码。|
|[stable-diffusion/manifest.json](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/extensions/stable-diffusion/manifest.json)|2 和 12 原名及版本。|
|[stable-diffusion/index.js](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/extensions/stable-diffusion/index.js)|65–80 模块标识和来源，1487–1508 更新 sd.model 及控件，3064–3069、5304–5309 生成时的 sd-image-generation 标记，3361–3363 生成分派，4144–4158 发往 /api/openai/generate-image 的模型取 extension_settings.sd.model，无独立 secret_id。5808 使用 #sd_model。|
|[src/endpoints/openai.js](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/src/endpoints/openai.js)|619–630 图像接口通过 SECRET_KEYS.OPENAI 读取当前活动凭据，向 api.openai.com/v1/images/generations 发送。|
|[public/scripts/action-loader.js](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/action-loader.js)|245–254、453–455 获取活动 loader 的 slug 和 isActive。|

## 运行限制与恢复
适配器不触发可能联动采样参数的原生命令及按钮。只更新上述已核实的模型字段和原生输入值，随后调用原生 saveSettings 并单独回读。第三方订阅模型变更事件的组件、增强下拉框及模型专属选项的外观可能要刷新才同步。模型能力、模型限制与采样参数不会自动适配。主生成和已知生图 loader 活动时拒绝切换，生图 3051–3057 在展示 loader 前有准备阶段，无法保证检测所有正在准备或旁路请求。

写入前按主 API 类别、地址、模型、来源、聊天补全设置及扩展设置检查当前页与服务端的差异。原生保存仍使用宿主整份设置，无法对不参与同源锁的其他页面、设备、定制插件和原生操作保证原子性。不能把本版当作跨设备事务服务。请使用独立测试账号，避免多设备同时编辑原生设置。

模型切换、方案、跟随、撤销共用协调器。每项执行前再次核对，改写归属只在实际写入前标记。外部已改动的目标拒绝覆盖。失败后仅按相反次序补偿本次变更，逐项读回。若回滚失败或写入超时，停止本实例后续写入，使用快速切换里的撤销页面核对原值，必要时在酒馆原生界面手工恢复。完整回滚前像仅在当前页面内存中。管理器另在当前存储中写入切换摘要，服务端模式可在重启后核对未结束的操作，会话模式刷新即失效，重载前请先核对。断电跨进程恢复、持久化事务日志及跨协议调度仍未验收。不会后台调用收费模型。
