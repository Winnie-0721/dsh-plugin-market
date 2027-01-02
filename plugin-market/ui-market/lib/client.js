/**
 * dsh-market-ui — 「插件市场ui界面」独立客户端组件（浏览器 bundle）
 *
 * 为什么是这个形状：宿主按子包名 dsh-market-ui 加载本 bundle，只给 window.__ModuleLoader__ 和平台种子模块 react。
 * 数据与安装/更新接口全部由主包宿主后端 /plugin-market 路由提供；UI 行禁用或卸载时只隐藏界面。
 * 所以组件、请求封装、i18n 与样式全部放在这个 factory 闭包里，不引任何其它模块。
 */
// OPT-5：样式表文本提到模块顶层，供官方 meta.stylesheets 托管（renderer 负责挂载与回收）。
var STYLES = `

/*
 * 侧栏图标格（v1.4.8：角标位置修正）
 *
 * 官方把我们的组件放进 span.panelGlyph 里，那一格只占图标大小。
 * **不能让我们的根节点 width/height:100%**——那会把 position:relative 的定位框
 * 撑成整个按钮（官方行 36px 高、宽度是整行），角标就跑到整行最右上角，
 * 压住图标甚至跑到行的边界外（用户截图就是这个）。
 *
 * 正确做法：根节点只包住图标（inline-flex，自然尺寸），
 * 角标相对这个**图标盒**绝对定位，于是角标贴在图标右上角。
 *
 * 注意：STYLES 是一个模板字符串，**这个块里绝对不能出现反引号**——
 * 写了会把模板提前终止、整个样式表损坏（v1.4.8 自己踩过一次，测试立刻报语法错）。
 */
.dshpm-panelGlyph { position:relative; display:inline-flex; align-items:center; justify-content:center; color:inherit; }
.dshpm-panelBadge {
  /* 挂在官方 sidebar.panellist.trailing 槽位里：宽栏排在标题右侧（不压图标），
     收起栏由官方 .panelTrailing 规则自动浮到行右上角（top:5px; right:5px），本节点保持流内相对定位。 */
  position:relative;
  display:inline-flex; align-items:center; justify-content:center;
  min-width:16px; height:16px; padding:0 4px; box-sizing:border-box;
  border-radius:999px;
  /* 角标要能从图标笔画里分离出来：用 outline 做一圈"与行底同色"的描边，
     而不是 box-shadow —— 样式门禁要求阴影一律走官方海拔令牌，描边不属于阴影。 */
  background:var(--dsw-alias-state-warn-primary,#f59e0b);
  color:var(--dsw-alias-label-primary-foreground,#fff);
  font-size:10px; font-weight:600; line-height:1;
  /* 角标不是文字流的一部分，别让它参与行高计算。 */
  pointer-events:none;
}
.dshpm-panelBadge[data-compact="true"] { position:absolute; top:5px; right:5px; min-width:14px; height:14px; padding:0 3px; font-size:9px; }


.dshpm-root { display:flex; flex-direction:column; gap:12px; box-sizing:border-box; width:100%; height:100%; min-height:0; overflow:auto; padding:16px clamp(16px,3vw,32px) 32px; color:var(--dsw-alias-label-primary,#0f1115); background:var(--dsw-alias-bg-base,#fff); }
/* 由面板滚动，避免 flex 收缩裁掉内联提示和标签栏。 */
.dshpm-root > * { flex:0 0 auto; }

/* 根据嵌入面板的可用宽度排版，侧栏展开时也可切换窄版。 */
.dshpm-root { container:dshpm / inline-size; --pm-line:var(--dsw-alias-border-l2,#0000001a); --pm-muted:var(--dsw-alias-label-secondary,#61666b); --pm-soft:color-mix(in srgb,currentColor 4%,transparent); }
.dshpm-marketBar { display:flex; align-items:center; justify-content:space-between; gap:6px 20px; flex-wrap:wrap; border-bottom:1px solid var(--pm-line); }
.dshpm-toolsEntry { margin-left:auto; font-size:.86em; gap:6px; }
.dshpm-toolsEntry[aria-pressed="true"] { background:var(--dsw-alias-interactive-bg-hover,#2631480f); font-weight:600; }
.dshpm-marketBar .dshpm-embeddedMeta { margin-left:auto; }
.dshpm-marketBar .dshpm-embeddedMeta + .dshpm-toolsEntry { margin-left:0; }
.dshpm-cardFacts { display:flex; align-items:center; gap:6px; min-width:0; flex-wrap:wrap; color:var(--pm-muted); font-size:.79em; overflow-wrap:anywhere; }
.dshpm-cardFacts .dshpm-source { color:var(--dsw-alias-label-primary,#0f1115); font-weight:500; }
.dshpm-cardFacts .dshpm-source::after { content:"·"; margin-left:6px; }
.dshpm-cardActions .dshpm-btn.dshpm-openDetail { margin:0 0 0 auto; }
.dshpm-detailDialogActions { flex-wrap:wrap; }
.dshpm-detailDialogActions .dshpm-detailHint { flex:1 1 180px; }
.dshpm-receipts { font-size:.86em; padding:12px 0; border-top:1px solid var(--pm-line); overflow-wrap:anywhere; }
.dshpm-receipts summary { cursor:pointer; font-weight:600; }
.dshpm-receipts .dshpm-updateResult { display:flex; gap:8px; flex-wrap:wrap; }
.dshpm-tabs { display:flex; align-items:stretch; gap:20px; }
.dshpm-tab { display:inline-flex; align-items:center; gap:6px; box-sizing:border-box; min-height:40px; border:none; background:transparent; color:var(--pm-muted); font:inherit; font-size:.93em; line-height:20px; padding:6px 0 10px; cursor:pointer; }
.dshpm-tab[data-active="true"] { color:var(--dsw-alias-label-primary,#0f1115); font-weight:600; }
.dshpm-embeddedMeta { font-size:.79em; color:var(--pm-muted); padding-bottom:4px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
@container dshpm (max-width: 700px) {
  .dshpm-embeddedMeta { order:-1; flex-basis:100%; padding:0; }
}
.dshpm-tab:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }
.dshpm-installed { display:flex; flex-direction:column; gap:14px; min-width:0; padding-top:4px; }
.dshpm-toolbar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.dshpm-search { display:flex; align-items:center; gap:6px; flex:1 1 160px; min-width:0; box-sizing:border-box; min-height:38px; padding:6px 12px; border:1px solid var(--pm-line); border-radius:var(--dsw-radius-md,12px); background:var(--dsw-alias-bg-layer-1,#fff); }
.dshpm-search:focus-within { border-color:var(--dsw-alias-brand-primary,#4176e6); }
.dshpm-searchIcon { flex:none; display:inline-flex; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-input { flex:1 1 auto; min-width:0; border:none; outline:none; background:transparent; color:inherit; font:inherit; font-size:.93em; }
/* 搜索框只留我们自己那颗清除键：input[type=search] 聚焦且有值时 Chromium 会再画一颗原生 ✕
   （按 accent-color 上色），与 .dshpm-search 里那颗并排——用户截图里的「两个清除键」。
   实测（headless Edge 聚焦态截图对比）：appearance 与 display 任一都能让它消失，两个都写最稳。 */
.dshpm-input::-webkit-search-cancel-button { -webkit-appearance:none; appearance:none; display:none; }
.dshpm-select { box-sizing:border-box; min-height:38px; min-width:100px; max-width:100%; border:1px solid var(--pm-line); border-radius:var(--dsw-radius-md,12px); background:var(--dsw-alias-bg-layer-1,#fff); color:inherit; font:inherit; font-size:.86em; padding:5px 6px; }
.dshpm-iconBtn { flex:none; display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; padding:0; border:none; border-radius:var(--dsw-radius-md,12px); background:transparent; color:var(--dsw-alias-label-secondary,#61666b); cursor:pointer; }
.dshpm-iconBtn:hover { background:var(--dsw-alias-interactive-bg-hover,#2631480f); }
.dshpm-iconBtn:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }
.dshpm-chips { display:flex; gap:6px; flex-wrap:wrap; align-items:center; }
.dshpm-chip { display:inline-flex; align-items:center; gap:6px; max-width:100%; overflow-wrap:anywhere; border:0; border-radius:var(--dsw-radius-md,12px); background:transparent; color:var(--pm-muted); font:inherit; font-size:.86em; line-height:20px; padding:5px 10px; cursor:pointer; }
.dshpm-chipCount { color:var(--dsw-alias-label-tertiary,#81858c); font-size:.86em; font-variant-numeric:tabular-nums; }
.dshpm-chip:hover { background:var(--dsw-alias-interactive-bg-hover,#2631480f); }
.dshpm-chip[data-active="true"] { background:var(--dsw-alias-interactive-bg-hover,#2631480f); color:var(--dsw-alias-label-primary,#0f1115); font-weight:600; }
.dshpm-moreFilters[aria-expanded="true"] svg { transform:rotate(180deg); }
.dshpm-categorySelect { display:none; }
@container dshpm (max-width: 680px) {
  .dshpm-chips { display:none; }
  .dshpm-categorySelect { display:block; flex:1; min-width:0; }
  .dshpm-search { flex-basis:100%; }
}
.dshpm-chip:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }

.dshpm-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%, 17.5em),1fr)); gap:14px; }
.dshpm-card { display:flex; flex-direction:column; min-width:0; gap:12px; box-sizing:border-box; padding:16px; border:1px solid var(--pm-line); border-radius:var(--dsw-radius-lg,16px); background:var(--dsw-alias-bg-layer-1,#fff); }
.dshpm-cardHead { display:flex; align-items:center; gap:10px; }
.dshpm-pluginMark { flex:none; width:38px; height:38px; border-radius:11px; display:inline-grid; place-items:center; background:color-mix(in srgb,var(--pm-ink) 11%,transparent); color:color-mix(in srgb,var(--pm-ink) 76%,var(--dsw-alias-label-primary,#0f1115)); }
.dshpm-cardIdentity { flex:1; min-width:0; }
.dshpm-cardName, .dshpm-cardOwner, .dshpm-cardCategory { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.dshpm-cardName { margin:0; font-size:.93em; font-weight:600; line-height:1.5; }
.dshpm-cardOwner { color:var(--pm-muted); line-height:1.5; font-size:.79em; }
.dshpm-cardDesc, .dshpm-updateDesc { margin:0; color:var(--pm-muted); font-size:.86em; line-height:1.6; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.dshpm-cardDesc { min-height:3.2em; }
.dshpm-cardMeta { display:flex; align-items:center; gap:12px; margin-top:auto; color:var(--pm-muted); font-size:.79em; font-variant-numeric:tabular-nums; }
.dshpm-cardCategory { margin-left:auto; min-width:0; }
.dshpm-cardActions { display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap; padding-top:10px; border-top:1px solid var(--dsw-alias-border-l1,#0000000a); }
.dshpm-cardActions .dshpm-btn { min-height:30px; padding:4px 12px; justify-content:center; overflow-wrap:anywhere; }
.dshpm-cardActions .dshpm-btn--quiet { margin-left:-8px; }
.dshpm-detail { display:flex; flex-direction:column; gap:8px; padding-top:8px; border-top:1px solid var(--dsw-alias-border-l1,#0000000a); font-size:.86em; }
/* ── 详情对话框（用户要求：弹出对话框，参照会话清理的「确认删除」框）──────────
   演进史（别再退回前两版）：
     ① 内嵌在卡片里 → 被塞进 232px 网格窄列，截图/红线长句挤成一坨、整行被撑高（「展开太丑」）
     ② 跨整行独立卡片 → 宽度够用了，但它在**文档流**里，展开会把下面内容整体顶下去，
        用户视线要跟着滚，关掉又跳回来
     ③ 现在：居中对话框 → 浮在页面上，列表位置完全不动，进出都不丢上下文

   形态照 dsh-dialogue-cleanup 的确认框：标题行（名字 + @owner + ×）、可滚动内容区、
   底部操作行。不用原生 <dialog>、不 portal 到 body —— 理由见 PluginDetailDialog 的注释。

   position:fixed 与 z-index 由 .dshpm-modalLayer 提供（既有层级约定：
   回顶 55 < 通知条 60 < 弹层 70）。这里只负责「对话框这一块」的尺寸与内部布局。
   （注释里不写反引号：这段 CSS 在模板字符串里，反引号会提前结束字符串。） */
/* 详情内容比重启弹窗宽得多（截图一排、键值成对），所以要覆写 modalCard 的 width。
   用双类提高特异性：单类会因为 .dshpm-modalCard 定义在后面而被盖掉（lightbox 栽过这次）。 */
.dshpm-modalCard.dshpm-detailDialog { width:min(760px, 100%); max-height:min(84vh, 100%); padding:0; gap:0; overflow:hidden; }
.dshpm-detailDialogHead { display:flex; align-items:center; gap:8px; flex-wrap:wrap; box-sizing:border-box; padding:14px 16px 10px; border-bottom:1px solid var(--dsw-alias-border-l1,#0000000a); }
.dshpm-detailDialogName { margin:0; font-size:1.02em; font-weight:600; overflow-wrap:anywhere; }
.dshpm-detailDialogOwner { color:var(--dsw-alias-label-secondary,#61666b); font-size:.86em; }
/* × 靠右：margin-left:auto 是它唯一的位置来源（标题长度不定，不能靠固定宽度）。 */
.dshpm-detailDialogHead .dshpm-iconBtn { margin-left:auto; }
/* 内容区**自己滚**，对话框不超出视口：详情长短差异很大（有的 6 个字段、有的带截图和长命令）。
   min-height:0 是 flex 子项能真正滚起来的必要条件（否则会被内容撑开、整页跟着滚）。 */
.dshpm-detailDialogBody { flex:1 1 auto; min-height:0; overflow:auto; box-sizing:border-box; padding:14px 16px; }
.dshpm-detailDialogBody .dshpm-detail { padding-top:0; border-top:none; font-size:.93em; }
.dshpm-detailDialogBody .dshpm-detailKey { width:6.5em; }
.dshpm-detailDialogActions { display:flex; align-items:center; justify-content:flex-end; gap:8px; box-sizing:border-box; padding:10px 16px 14px; border-top:1px solid var(--dsw-alias-border-l1,#0000000a); }
.dshpm-detailRow { display:flex; gap:8px; align-items:flex-start; }
.dshpm-detailKey { flex:none; width:5.5em; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-detailValue { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; }
.dshpm-tags { display:flex; gap:4px; flex-wrap:wrap; }
/* 风险红线：用 warn 色描边而不是填充——它是提示，不是错误，也不该抢走「安装」按钮的注意力。
   红线原文来自目录检测器（英文），不翻译、不改写：改写会让用户以为是我们自己验证过的。 */
.dshpm-tag--warn { border-color:var(--dsw-alias-state-warn-primary,#f59e0b); color:var(--dsw-alias-state-warn-primary,#f59e0b); }
.dshpm-detailValue--muted { color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-detailHint { margin-top:4px; color:var(--dsw-alias-label-tertiary,#81858c); font-size:.86em; }
.dshpm-cardMetaMuted { color:var(--dsw-alias-label-tertiary,#81858c); }
/* 截图：小尺寸横向排布，点击在详情里看不全也没关系（链接可开原图）；
   object-fit:cover 避免不同长宽比的图把行高撑乱。 */
.dshpm-shots { display:flex; gap:6px; flex-wrap:wrap; }
/* 截图缩略图：详情卡现在跨整行（用户反馈「展开太丑」后重做），宽度不再是 232px 窄列，
   所以图可以放大。用 clamp 让它随面板宽度伸缩——窄面板不至于挤成一行两列，
   宽面板也不必浪费空间只显示小图。16:10 是截图常见比例（GitHub README 截图多为 1280x800）。
   object-fit:contain 而不是 cover：截图里是界面/图表，裁掉边缘会丢掉信息。 */
.dshpm-shot { width:clamp(200px, 26vw, 320px); height:auto; aspect-ratio:16/10; object-fit:contain; box-sizing:border-box; border-radius:var(--dsw-radius-sm,8px); border:1px solid var(--dsw-alias-border-l1,#0000000a); background:var(--dsw-alias-bg-layer-2,#fff); }
/* 对话框里缩略图要更小：框宽只有 760px，26vw 在宽屏上会算到 400px+，
   三张图各占一行 16:10 的格子，把内容区撑到必须滚动（实测对话框高 743px）。
   这里改为固定上限 180px：一行能放两三张，图也仍然看得清轮廓，点开还能全屏。
   注意必须用双类 .dshpm-detailDialogBody .dshpm-shot 提高特异性 ——
   单类会被上面的 .dshpm-shot 盖掉（这个坑 lightbox 的背景已经栽过一次）。
   （注释里不写反引号：这段 CSS 在模板字符串里，反引号会提前结束字符串，
    结果是 node --check 通过、但浏览器里报 detailDialogBody is not defined。） */
.dshpm-detailDialogBody .dshpm-shot { width:180px; }
/* 图还没加载完时 aspect-ratio 会占位成一块空白：给个中性底色+边框，看起来是"正在加载"
   而不是"这里坏了"。加载完成后图本身就是内容。 */
.dshpm-detailDialogBody .dshpm-shotBtn { flex:none; }
/* 图加载失败时的降级格子：同一个尺寸，变成一个可点的说明——不留破图占位，
   也不让详情区因为一张图挂掉就错位。 */
.dshpm-shot--failed { display:flex; align-items:center; justify-content:center; padding:8px; text-align:center; font-size:.93em; line-height:1.3; color:var(--dsw-alias-label-secondary,#61666b); text-decoration:none; border-style:dashed; }
.dshpm-shot--failed:hover { text-decoration:underline; }
/* 缩略图现在是个按钮（点一下全屏看）：去掉按钮的默认外观，只保留图片本身的样子。
   为什么要包一层按钮而不是给 <img> 加 onClick：img 不是可聚焦元素、键盘用户按不到，
   也没有 role，读屏器不会说「这里可以点」。按钮保住了键盘与可访问名。 */
.dshpm-shotBtn { display:inline-flex; padding:0; border:none; background:none; cursor:zoom-in; border-radius:var(--dsw-radius-sm,8px); }
.dshpm-shotBtn:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }
.dshpm-shotBtn:hover .dshpm-shot { border-color:var(--dsw-alias-border-l2,#0000001a); }
/* ── 截图全屏浮层 ──────────────────────────────────────────────────────
   复用 .dshpm-modalLayer 的定位与层级（fixed / z-index:70 / 居中），这里只加宽与配色。

   **选择器必须写成 .dshpm-modalLayer.dshpm-lightboxLayer（两个类）**，不能只写
   .dshpm-lightboxLayer：后者与 .dshpm-modalLayer 特异性相同（都是 0,1,0），
   而 .dshpm-modalLayer 的规则定义在后面 —— 于是它的 background（用 bg-overlay
   那个令牌）会把我这里的深色**盖掉**。（注释里刻意不写完整的 var(...) 形式：
   样式表里「同一令牌只允许一套回退值」那条检查会把注释里的写法也算进去。）
   （注意：注释里不能写反引号 —— 这段 CSS 就在模板字符串里，反引号会提前结束字符串。）
   实测症状（真浏览器）：浮层背景量到 rgb(233,236,242) 浅灰、不是 rgba(15,17,21,.82)，
   浅色截图铺在浅灰底上，整屏看起来就是「一片白」。
   提高特异性比「靠顺序」可靠：以后谁把规则挪个位置都不会再坏。

   图用 contain + max-*:100%：全屏是为了**看清**，不是为了铺满——
   cover 会把截图边缘裁掉，而截图里常常正是边界处的信息。
   背景比普通弹窗更暗（.82 而不是 .42）：截图本身浅色居多，浅底会让人眼抓不住图。 */
.dshpm-modalLayer.dshpm-lightboxLayer { background:rgba(15,17,21,.82); padding:20px; }
.dshpm-lightbox { display:flex; flex-direction:column; gap:10px; box-sizing:border-box; max-width:min(1400px, 100%); max-height:100%; min-height:0; }
.dshpm-lightboxImg { display:block; max-width:100%; max-height:calc(100vh - 96px); width:auto; height:auto; margin:0 auto; object-fit:contain;
  border-radius:var(--dsw-radius-md,12px); background:var(--dsw-alias-bg-layer-2,#fff); box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px #00000029, 0 3px 8px 0 #0000000a, 0 0 20px 0 #0000000d); }
.dshpm-lightboxBar { display:flex; align-items:center; gap:12px; justify-content:flex-end; box-sizing:border-box; padding:0 2px; color:var(--dsw-alias-label-secondary,#61666b); font-size:.93em; }
/* 浮层在深色遮罩上：这里的链接与关闭键要用浅色，否则在 .82 的黑底上几乎看不见。
   注意不能只改 .dshpm-link 的全局色 —— 详情卡里那个链接还在白底上。 */
.dshpm-lightboxLayer .dshpm-link { color:var(--dsw-alias-bg-layer-1,#fff); }
.dshpm-lightboxLayer .dshpm-iconBtn { color:var(--dsw-alias-bg-layer-1,#fff); }
.dshpm-lightboxLayer .dshpm-iconBtn:hover { background:rgba(255,255,255,.16); }
.dshpm-tag { border:1px solid var(--dsw-alias-border-l1,#0000000a); border-radius:999px; padding:1px 8px; font-size:.93em; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-code { display:block; box-sizing:border-box; width:100%; padding:6px 8px; border:1px solid var(--dsw-alias-border-l1,#0000000a); border-radius:var(--dsw-radius-md,12px); background:var(--dsw-alias-bg-layer-2,#fff); color:var(--dsw-alias-label-primary,#0f1115); font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:.93em; overflow-wrap:anywhere; }
.dshpm-link { color:var(--dsw-alias-brand-primary,#4176e6); text-decoration:none; display:inline-flex; align-items:center; gap:4px; }
.dshpm-link:hover { text-decoration:underline; }
.dshpm-btn { display:inline-flex; align-items:center; gap:6px; box-sizing:border-box; border:1px solid var(--dsw-alias-border-l2,#0000001a); border-radius:var(--dsw-radius-md,12px); background:var(--dsw-alias-bg-layer-1,#fff); color:var(--dsw-alias-label-primary,#0f1115); font:inherit; font-size:.86em; padding:4px 10px; cursor:pointer; }
.dshpm-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover,#2631480f); }
.dshpm-btn:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }
.dshpm-btn:disabled { opacity:.5; cursor:not-allowed; }
.dshpm-btn--primary { border-color:transparent; background:var(--dsw-alias-button-primary-fill,#0f1115); color:var(--dsw-alias-label-primary-foreground,#fff); }
.dshpm-btn--primary:hover:not(:disabled) { background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-dimmed,#43454a)); }

.dshpm-btn--quiet { border-color:transparent; background:transparent; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-badge { border-radius:999px; padding:1px 7px; font-size:.71em; border:1px solid var(--dsw-alias-border-l1,#0000000a); color:var(--dsw-alias-label-secondary,#61666b); }



/* ── 回执气泡（Android toast 那种）：position:fixed 悬在视口**底部居中**，不占文档流——
   出现或消失都不推动布局，也不用滚动才看得见。旧版是页内提示条：挤在头部下面一格，
   还得靠根节点滚到那一页才看得见。kind 仍用 data-kind 表达，图标配色不变。 */
.dshpm-notice { position:relative; display:flex; align-items:flex-start; gap:8px; box-sizing:border-box; width:100%; margin:0; padding:8px 12px; border:1px solid var(--dsw-alias-border-l1,#0000000a); border-radius:var(--dsw-radius-md,8px); background:var(--dsw-alias-bg-layer-1,#fff); color:var(--dsw-alias-label-secondary,#61666b); font-size:.86em; font-weight:400; line-height:1.5; overflow:hidden; transition:opacity .2s ease, transform .2s ease; }
/* 退场：先沉下去再卸载（由 data-open 翻转触发，200ms 后组件才真正消失）。 */
.dshpm-notice[data-open="false"] { opacity:0; transform:translateY(10px) scale(.97); }
.dshpm-notice[data-kind="success"] { background:color-mix(in srgb, var(--dsw-alias-state-success-primary,#22c55e) 6%, transparent); }
.dshpm-notice[data-kind="warn"] { background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#f59e0b) 8%, transparent); }
.dshpm-notice[data-kind="error"] { background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 6%, transparent); }
.dshpm-notice[data-kind="info"] { background:var(--dsw-alias-bg-layer-2,#fff); }
.dshpm-noticeIcon { flex:none; display:inline-flex; margin-top:2px; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-notice[data-kind="success"] .dshpm-noticeIcon { color:var(--dsw-alias-state-success-primary,#22c55e); }
.dshpm-notice[data-kind="warn"] .dshpm-noticeIcon { color:var(--dsw-alias-state-warn-primary,#f59e0b); }
.dshpm-notice[data-kind="error"] .dshpm-noticeIcon { color:var(--dsw-alias-state-error-primary,#ec1313); }
.dshpm-noticeBody { flex:1 1 auto; min-width:0; }
.dshpm-noticeTitle { font-weight:400; color:inherit; }
.dshpm-banner { display:flex; flex-direction:column; gap:6px; box-sizing:border-box; padding:12px 14px; border:1px solid var(--dsw-alias-border-l1,#0000000a); border-left-width:3px; border-radius:var(--dsw-radius-lg,16px); background:var(--dsw-alias-bg-layer-1,#fff); font-size:.86em; }
.dshpm-banner[data-kind="warn"] { border-left-color:var(--dsw-alias-state-warn-primary,#f59e0b); }
.dshpm-banner[data-kind="error"] { border-left-color:var(--dsw-alias-state-error-primary,#ec1313); }
.dshpm-banner[data-kind="info"] { border-left-color:var(--dsw-alias-state-idle-primary,#d4d4d4); }
.dshpm-bannerActions { display:flex; gap:6px; flex-wrap:wrap; }
/* ── 重启询问弹窗（v1.2.0）：装完之后主动问一次「立即重启 / 稍后重启」。
   fixed 覆盖层，不进文档流——**刻意不放在 .dshpm-root 里面**（用 Fragment 挂成兄弟节点），
   否则它会成为 .dshpm-root 的直接子项，撞上 e2e [8]「任何直接子项都不得被压扁」那条几何断言。 */
.dshpm-modalLayer { position:fixed; inset:0; z-index:70; display:flex; align-items:center; justify-content:center; box-sizing:border-box; padding:20px; background:var(--dsw-alias-bg-overlay,rgba(15,17,21,.42)); }
.dshpm-modalCard { display:flex; flex-direction:column; gap:12px; box-sizing:border-box; width:min(440px, 100%); max-height:calc(100vh - 40px); overflow:auto; padding:16px 18px; border:1px solid var(--dsw-alias-border-l1,#0000000a); border-radius:var(--dsw-radius-panel,28px); background:var(--dsw-alias-bg-layer-2,#fff); box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px #00000029, 0 3px 8px 0 #0000000a, 0 0 20px 0 #0000000d); font-size:.93em; }
.dshpm-modalTitle { font-weight:600; font-size:1.02em; }
.dshpm-modalBody { color:var(--dsw-alias-label-secondary,#61666b); line-height:1.55; overflow-wrap:anywhere; }

.dshpm-modalActions { display:flex; gap:8px; justify-content:flex-end; flex-wrap:wrap; }
.dshpm-modalHint { font-size:.86em; color:var(--dsw-alias-label-secondary,#61666b); line-height:1.5; }
.dshpm-modalState { display:flex; align-items:center; gap:8px; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-error { display:flex; flex-direction:column; gap:6px; box-sizing:border-box; padding:12px; border:1px solid var(--dsw-alias-state-error-primary,#ec1313); border-radius:var(--dsw-radius-lg,16px); background:var(--dsw-alias-bg-layer-1,#fff); }
.dshpm-errorTitle { font-weight:600; color:var(--dsw-alias-state-error-primary,#ec1313); }
.dshpm-errorBody { display:flex; flex-direction:column; gap:4px; font-size:.86em; }
.dshpm-errorLine { display:flex; gap:8px; align-items:flex-start; }
.dshpm-errorKey { flex:none; width:5.5em; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-errorCode { flex:1 1 auto; min-width:0; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; overflow-wrap:anywhere; }
.dshpm-empty { display:flex; flex-direction:column; align-items:flex-start; gap:6px; padding:20px 16px; border:1px dashed var(--dsw-alias-border-l1,#0000000a); border-radius:var(--dsw-radius-lg,16px); }
.dshpm-emptyTitle { font-weight:600; }
.dshpm-emptyBody { color:var(--dsw-alias-label-secondary,#61666b); font-size:.86em; max-width:52em; }
.dshpm-loading { display:flex; align-items:center; gap:8px; color:var(--dsw-alias-label-secondary,#61666b); font-size:.86em; }
.dshpm-skeletonGrid { display:grid; grid-template-columns:repeat(auto-fill,minmax(232px,1fr)); gap:12px; }
.dshpm-skeleton { height:104px; border-radius:var(--dsw-radius-lg,16px); background:var(--dsw-alias-bg-skeleton,#0000000a); animation:dshpm-pulse 1.4s ease-in-out infinite; }
/* 列表底栏：**摘要与翻页器凑成一组、整体靠右**。
   用户要求（两次，方向一致）：
     · 第一次：「摘要要放在上下页那个位置，上下页放右边」；
     · 第二次：「和分页器放一起吧，不然不直观地看到当前在第几页」——
       即页码要**紧挨着**翻页按钮，眼睛不用在整行两端来回找。
   所以是 justify-content:flex-end（整组靠右）+ 摘要紧跟分页器，
   而不是 space-between（那会把摘要甩到最左边，正是用户说「不直观」的原因）。

   注意 .dshpm-pager **不能**再带 margin-left:auto：那会把剩余空间全吸到分页器左边、
   把摘要顶回行首，等于又变回 space-between 的效果（改这条时踩过）。

   padding-right 是为了让开右下角那个固定的「回到顶部」圆钮（实测数据）：
   圆钮 right:18px + 宽 38px → 左边缘在视口右侧 56px 处；而底栏内容右边缘原来只在
   32px 处（.dshpm-root 的 padding-right）——两者横向重叠 24px，圆钮会压住
   「下一页」的右侧。这里补 40px，让内容右边缘落到 72px ≥ 56px 且留 8px 间隙。
   之所以放在底栏而不是让圆钮躲开：圆钮的位置是产品要的（右下角），
   而底栏右侧本来就没有内容，让出空位不牺牲任何东西。 */
.dshpm-listFooter { display:flex; align-items:center; justify-content:flex-end; gap:8px 12px; flex-wrap:wrap; padding-top:4px; padding-right:40px; }
.dshpm-listSummary { display:flex; align-items:center; gap:8px; color:var(--dsw-alias-label-secondary,#61666b); font-size:.86em; min-width:0; }
.dshpm-pager { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding-top:4px; }
.dshpm-listFooter .dshpm-pager { padding-top:0; }

/* 页签内容的统一外壳（用户报「三个切换页面高度不对齐」）：三个页面共用同一套间距与起点，
   切页签时页面高度一致、内容从同一处开始，不再一跳一跳。
   页面级间距统一成一个单位 12px：外壳 gap、.dshpm-root 的 gap、各页内容容器的 gap 都是 12
   （卡片/列表行**内部**仍是 8，那是块内间距，不是页面节距）。新增页面见 MARKET_TABS 与
   MARKET_PANES：渲染处查表后自动套上这个外壳，不需要再写一遍布局。
   flex:1 0 auto —— 覆盖上面「.dshpm-root > *」那条的 0 0 auto：内容短时页面撑满可视区（几页等高），
   内容长时按内容高度、由面板根自己滚动。收缩权仍是 0，所以任何区块都不会被压扁（§12.12）。 */
.dshpm-root > .dshpm-page { display:flex; flex-direction:column; gap:12px; box-sizing:border-box; flex:1 0 auto; width:100%; }





.dshpm-rowMeta { color:var(--dsw-alias-label-secondary,#61666b); font-size:.79em; }



.dshpm-sr { position:absolute; width:1px; height:1px; margin:-1px; padding:0; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; border:0; }
.dshpm-count { display:inline-flex; align-items:center; justify-content:center; min-width:18px; height:18px; box-sizing:border-box; padding:0 5px; border-radius:999px; background:var(--dsw-alias-interactive-bg-hover,#2631480f); color:var(--dsw-alias-label-primary,#0f1115); font-size:.79em; font-weight:600; }

.dshpm-updatesPanel { display:flex; flex-direction:column; gap:12px; min-width:0; padding-top:6px; }
.dshpm-drawerHead, .dshpm-selfBanner { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
.dshpm-drawerHeading { flex:1 1 150px; min-width:0; overflow-wrap:anywhere; }
.dshpm-drawerTitle { margin:0; font-size:1.1em; line-height:1.5; font-weight:600; }
.dshpm-drawerSubtitle { margin-top:3px; color:var(--pm-muted); font-size:.86em; line-height:1.5; }
.dshpm-selfBanner { justify-content:space-between; padding:12px 16px; border:1px solid var(--pm-line); border-radius:var(--dsw-radius-md,12px); }
.dshpm-updateAll, .dshpm-updateActions .dshpm-btn { min-height:34px; justify-content:center; padding:6px 14px; font-weight:500; }
.dshpm-drawerList { --pm-columns:minmax(0,1fr) minmax(12em,20%) auto; border:1px solid var(--pm-line); border-radius:var(--dsw-radius-lg,16px); background:var(--dsw-alias-bg-layer-1,#fff); }
.dshpm-updateLabels, .dshpm-updateRow { display:grid; grid-template-columns:var(--pm-columns); align-items:center; gap:12px 20px; padding:18px 20px; }
.dshpm-updateLabels { padding-block:10px; font-size:inherit; border-radius:var(--dsw-radius-lg,16px) var(--dsw-radius-lg,16px) 0 0; background:var(--pm-soft); }
.dshpm-updateLabels span { font-size:.79em; font-weight:500; color:var(--pm-muted); }
.dshpm-updateLabels span:nth-child(2) { text-align:center; }
.dshpm-updateLabels span:last-child { text-align:right; padding-right:2em; }
.dshpm-updateRow { border-top:1px solid var(--pm-line); }
.dshpm-updateRow:last-child { border-radius:0 0 var(--dsw-radius-lg,16px) var(--dsw-radius-lg,16px); }
.dshpm-updateRow:hover, .dshpm-updateRow[data-busy="true"] { background:var(--pm-soft); }
.dshpm-updateMain { display:flex; gap:12px; align-items:flex-start; min-width:0; }
.dshpm-updateText { min-width:0; }
.dshpm-updateName { font-weight:600; line-height:1.5; overflow-wrap:anywhere; }
.dshpm-updateDesc { margin-top:4px; }
.dshpm-updateVersions { display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); align-items:center; gap:10px; font-size:.86em; color:var(--pm-muted); font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.dshpm-versionFrom { text-align:right; }
.dshpm-versionArrow { color:var(--dsw-alias-label-tertiary,#81858c); }
.dshpm-versionTo { color:color-mix(in srgb,#0baf76 66%,var(--dsw-alias-label-primary,#0f1115)); background:color-mix(in srgb,#0baf76 10%,transparent); font-weight:600; padding:3px 7px; border-radius:6px; justify-self:start; }
.dshpm-updateActions { display:flex; justify-content:flex-end; }
.dshpm-updateActions .dshpm-btn { max-width:100%; overflow-wrap:anywhere; }
.dshpm-updateResult, .dshpm-staleNote, .dshpm-drawerLoading { display:flex; align-items:center; gap:6px; font-size:.86em; line-height:1.5; color:var(--pm-muted); overflow-wrap:anywhere; }
.dshpm-updateResult { margin-top:6px; color:var(--dsw-alias-state-success-primary,#22c55e); }
.dshpm-updateResult[data-ok="false"] { color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ec1313) 75%,var(--dsw-alias-label-primary,#0f1115)); }
.dshpm-updateResult svg, .dshpm-staleNote svg { flex:none; }
.dshpm-staleNote { flex-wrap:wrap; padding:10px 14px; border-radius:var(--dsw-radius-md,12px); background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 8%,transparent); }
.dshpm-staleNote > span { flex:1 1 140px; }
.dshpm-staleNote .dshpm-btn { margin-left:auto; }
.dshpm-drawerLoading { padding:12px 16px; }
.dshpm-updateRow--ghost { min-height:54px; background:var(--dsw-alias-bg-skeleton,#0000000a); }
@container dshpm (max-width: 760px) {
  .dshpm-updateLabels { display:none; }
  .dshpm-updateRow { grid-template-columns:minmax(0,1fr) auto; gap:12px; padding:16px; }
  .dshpm-updateLabels + .dshpm-updateRow { border-top:none; }
  .dshpm-updateMain { grid-column:1 / -1; }
  .dshpm-updateVersions { display:flex; gap:8px; padding-left:50px; min-width:0; }
  .dshpm-versionFrom { text-align:left; }
}
@container dshpm (max-width: 430px) {
  .dshpm-updateVersions { padding-left:0; }
  .dshpm-updateActions .dshpm-btn { padding:5px 10px; }
  .dshpm-updateRow { padding:14px; }
  .dshpm-updateAll { flex:1 0 auto; }
}

/* ───────────────────────────── 动效 ─────────────────────────────
   三条原则，改这里之前先读：
   1. 基础样式里绝不写 opacity:0——动画被关掉（prefers-reduced-motion）时元素必须直接可见；
   2. 只动 transform / opacity / max-height，不动宽高与位置，避免列表重排抖动；
   3. 升入类动画一律用 backwards 填充：用 forwards/both 会把 transform 钉在末帧，
      卡片 hover 的 translateY 与按钮 active 的缩放就再也生效不了。 */




.dshpm-btn { transition:background-color .16s ease, border-color .16s ease, color .16s ease, transform .12s ease; }
.dshpm-btn:hover:not(:disabled) { box-shadow:var(--dsw-shadow-lv1,0 2px 4px 0 #0000000d); }
.dshpm-btn:active:not(:disabled) { transform:scale(.975); }
.dshpm-btn--primary:hover:not(:disabled) { box-shadow:none; }

.dshpm-card { transition:transform .18s cubic-bezier(.4,0,.2,1), border-color .18s ease; animation:dshpm-rise .18s cubic-bezier(.4,0,.2,1) backwards; contain:layout style; }
.dshpm-card:hover { transform:translateY(-2px); box-shadow:var(--dsw-shadow-lv2,0 4px 12px 0 #00000005, 0 2px 8px 0 #0000000a); border-color:var(--dsw-alias-border-l2,#0000001a); }
.dshpm-updateRow { animation:dshpm-rise .18s cubic-bezier(.4,0,.2,1) backwards; transition:border-color .18s ease, transform .16s ease; }
/* ghost（加载占位）必须用**更高特异性**压过上面那条 .dshpm-updateRow 的入场动画：
   两条规则都是单类选择器（特异性 0,1,0）时，靠后的赢——下面那条 .dshpm-updateRow
   会把 ghost 的 dshpm-pulse 无限脉冲覆盖成 dshpm-rise 一次性 0.18s 淡入，
   于是两行骨架屏同时淡入一次就不动了，不再表示「正在加载」。
   用双类选择器（0,2,0）把这条钉死，不依赖规则先后顺序。 */
.dshpm-updateRow.dshpm-updateRow--ghost { animation:dshpm-pulse 1.4s ease-in-out infinite; }

.dshpm-chip { transition:background-color .16s ease, color .16s ease, border-color .16s ease, transform .16s ease; }
.dshpm-chip:hover { transform:translateY(-1px); }
.dshpm-chip[data-active="true"] { animation:dshpm-pop .18s ease-out backwards; }
.dshpm-tabs { position:relative; }
.dshpm-tab { position:relative; border-bottom-color:transparent; transition:color .18s ease; }
/* 两个页签的底线用同一个 transform 时长反向缩放：视觉上就是从一边滑到另一边。 */
.dshpm-tab[data-active="true"] { border-bottom-color:transparent; }
.dshpm-tab::after { content:""; position:absolute; left:0; right:0; bottom:-1px; height:2px; border-radius:2px; background:var(--dsw-alias-brand-primary,#4176e6); transform:scaleX(0); transform-origin:right center; transition:transform .18s cubic-bezier(.4,0,.2,1); }
.dshpm-tab[data-active="true"]::after { transform:scaleX(1); transform-origin:left center; }
.dshpm-notice { animation:dshpm-fade .18s ease backwards; }
/* 安装队列条（v1.3.5）：常驻状态，不是一次性回执——所以不用 toast 的定位与自动消失。 */
.dshpm-queue { display:flex; align-items:flex-start; gap:8px; margin:0 0 10px; padding:9px 12px; box-sizing:border-box; border:1px solid var(--dsw-alias-border-l1,#0000000a); border-left-width:3px; border-left-color:var(--dsw-alias-brand-primary); border-radius:var(--dsw-radius-md,10px); background:var(--dsw-alias-bg-layer-1,#fff); font-size:.86em; line-height:1.45; }
.dshpm-queueIcon { display:flex; align-items:center; flex:0 0 auto; margin-top:2px; color:var(--dsw-alias-brand-primary); }
.dshpm-queueBody { flex:1 1 auto; min-width:0; }
.dshpm-queueTitle { color:var(--dsw-alias-label-primary,#0f1115); font-weight:600; overflow-wrap:anywhere; }
.dshpm-queueRows { display:flex; flex-direction:column; gap:2px; margin-top:4px; }
.dshpm-queueRow { display:flex; align-items:center; gap:8px; justify-content:flex-end; }
.dshpm-queueState { color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-queueCancel { padding:1px 8px; font-size:.93em; }
/* 弹窗：遮罩淡入 + 卡片升起。两者都用 backwards（用 forwards 会把 transform 钉死在末帧，
   之后 hover/位移类样式就再也动不了——门禁有断言盯着这条）。 */
.dshpm-modalLayer { animation:dshpm-fade .18s ease backwards; }
.dshpm-modalCard { animation:dshpm-rise .18s cubic-bezier(.4,0,.2,1) backwards; }
.dshpm-banner { animation:dshpm-rise .18s cubic-bezier(.4,0,.2,1) backwards; }
.dshpm-detail { animation:dshpm-expand .18s cubic-bezier(.4,0,.2,1) backwards; }
.dshpm-empty { animation:dshpm-rise .18s cubic-bezier(.4,0,.2,1) backwards; }

.dshpm-badge { transition:color .18s ease, border-color .18s ease; }

.dshpm-search { transition:border-color .18s ease; }
.dshpm-search:focus-within { box-shadow:var(--dsw-elevation-stroke,0 0 0 .5px #00000029); }
.dshpm-select { transition:border-color .18s ease; }
.dshpm-tag { transition:background-color .16s ease; }
.dshpm-updatesPage { animation:dshpm-rise .18s cubic-bezier(.4,0,.2,1) backwards; }
@keyframes dshpm-pulse { 0%, 100% { opacity:1; } 50% { opacity:.5; } }
@keyframes dshpm-spin { 0% { transform:rotate(0deg); } 100% { transform:rotate(360deg); } }
@keyframes dshpm-rise { from { opacity:0; transform:translateY(7px); } to { opacity:1; transform:none; } }
@keyframes dshpm-fade { from { opacity:0; } to { opacity:1; } }
@keyframes dshpm-expand { from { opacity:0; transform:translateY(-4px); } to { opacity:1; transform:none; } }
@keyframes dshpm-pop { 0% { transform:scale(.82); } 60% { transform:scale(1.06); } 100% { transform:scale(1); } }

@media (prefers-reduced-motion: reduce) {
  /* 动效是装饰：关掉之后每个元素都必须按最终位置、完全可见地渲染。 */
  .dshpm-root *, .dshpm-root *::before, .dshpm-root *::after,
  /* 弹窗不在 .dshpm-root 里（见 .dshpm-modalLayer 的注释），所以必须单独列出来。 */
  .dshpm-modalLayer, .dshpm-modalLayer *, .dshpm-modalLayer *::before, .dshpm-modalLayer *::after,
  /* 回顶按钮挂在 .dshpm-root 外面，也必须覆盖到（否则减弱动效用户反而能看到回顶按钮弹动）。 */
  .dshpm-top, .dshpm-top *, .dshpm-top *::before, .dshpm-top *::after { animation:none !important; transition:none !important; }
  /* 加载信号不能停：spinner 在减弱动效下改为原地明暗脉冲（不旋转、不位移），用户仍能分辨「正在加载」。 */
  .dshpm-root .dshpm-spinner, .dshpm-modalLayer .dshpm-spinner { animation:dshpm-pulse 1.5s ease-in-out infinite !important; }
}

/* ── 回到顶部（右下角悬浮）────────────────────────────────────────────────
   用户要求：右下角悬浮、**不要影响可用的交互系统**。三条约束都落在这里：
   1) position:fixed 相对视口。面板一直延伸到视口右边（实测侧栏占 0–280px、
      面板从 280 起），所以 fixed 到右下角落在面板内，不会压到左侧栏的入口；
   2) z-index **低于**通知条(60)与弹层(70)：气泡或弹窗出现时，它不会盖住它们，
      这是「不影响交互」最要紧的一条——回顶按钮只是便利，绝不能挡住必须点的东西；
   3) 基础样式不写 opacity/visibility 的隐藏，reduced-motion 下也必须可见可点。
   另外列表底栏留了 padding-right（见 .dshpm-listFooter），避免它压住右下角的
   「下一页」——那条由 e2e 的真实命中测试钉着，不是靠这句注释保证。 */
.dshpm-top { position:fixed; right:18px; bottom:18px; z-index:55; display:flex; animation:dshpm-rise .18s ease-out backwards; }
.dshpm-topBtn { width:38px; height:38px; padding:0; display:inline-flex; align-items:center; justify-content:center; box-sizing:border-box; border:1px solid var(--dsw-alias-border-l2,#0000001a); border-radius:999px; background:var(--dsw-alias-bg-layer-1,#fff); color:var(--dsw-alias-label-secondary,#61666b); box-shadow:var(--dsw-elevation-soft,0 0 0 .5px #00000029, 0 4px 16px 0 #00000008, 0 0 24px 0 #00000008); cursor:pointer; transition:background-color .16s ease, color .16s ease, transform .12s ease; }
.dshpm-topBtn:hover { background:var(--dsw-alias-interactive-bg-hover,#2631480f); color:var(--dsw-alias-label-primary,#0f1115); }
.dshpm-topBtn:active { transform:scale(.95); }
.dshpm-topBtn:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }




/* ── 崩溃恢复卡 ──────────────────────────────────────────────────────────
   宿主自己的崩溃面（div[data-slot-error]）无文案无样式；这是我们的替代品，
   必须自己带样式，且要在侧栏窄条（--compact）和主面板两种宽度下都能用。
   translate:no 落在元素属性上，这里只负责长得像个能自救的东西。 */
.dshpm-crashSlot { display:contents; }
.dshpm-crash { display:flex; flex-direction:column; gap:12px; box-sizing:border-box;
  padding:14px; border:1px solid var(--dsw-alias-border-l1,#0000000a);
  border-left-width:3px; border-left-color:var(--dsw-alias-state-error-primary,#ec1313);
  border-radius:var(--dsw-radius-lg,16px); background:var(--dsw-alias-bg-layer-1,#fff);
  font-size:.93em; line-height:1.55; min-width:0; }
.dshpm-crash--compact { padding:8px 10px; gap:6px; font-size:.86em; border-radius:var(--dsw-radius-md,12px); }
.dshpm-crashTitle { font-weight:600; color:var(--dsw-alias-label-primary,#0f1115); }
.dshpm-crashHint { color:var(--dsw-alias-label-secondary,#61666b); overflow-wrap:anywhere; }
.dshpm-crashActions { display:flex; gap:8px; flex-wrap:wrap; }
.dshpm-crash--compact .dshpm-crashActions { gap:6px; }
.dshpm-crashDetails { font-size:.86em; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-crashSummary { cursor:pointer; }
.dshpm-crashPre { margin:6px 0 0; white-space:pre-wrap; word-break:break-word;
  max-height:220px; overflow:auto; font-size:.93em;
  padding:8px 10px; border-radius:var(--dsw-radius-sm,8px);
  background:var(--dsw-alias-bg-layer-2,#fff); }

.dshpm-spinner { animation:dshpm-spin .9s linear infinite; }
.dshpm-root--embedded { height:auto; min-height:0; overflow:visible; padding:0; background:transparent; }





.dshpm-addMenuItem { display:flex; flex-direction:column; gap:2px; width:100%; padding:10px 14px; text-align:left; border:none; background:transparent; color:var(--dsw-alias-label-primary); cursor:pointer; font:inherit; }
.dshpm-addMenuItem:hover { background:var(--dsw-alias-interactive-bg-hover,#2631480f); }
.dshpm-addMenuTitle { font-weight:500; font-size:.93em; }
.dshpm-addMenuDesc { font-size:.79em; color:var(--dsw-alias-label-tertiary); }
.dshpm-select { padding:6px 10px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2,#0000001a); background:var(--dsw-alias-bg-base,#fff); color:var(--dsw-alias-label-primary); }


/* ── 新功能区块（统一走新版 token 与网格语言） ── */
.dshpm-updateToolbar { display:flex; flex-wrap:wrap; align-items:center; gap:10px; padding:10px 14px; border-bottom:1px solid var(--pm-line); background:var(--pm-soft); }
.dshpm-updateSelectAll, .dshpm-updateCheck { display:inline-flex; align-items:center; gap:6px; font-size:.86em; color:var(--pm-muted); cursor:pointer; }
.dshpm-updateCheck { flex:none; margin-top:2px; }
.dshpm-updateCheckbox, .dshpm-updateSelectAllBox { width:15px; height:15px; margin:0; accent-color:var(--dsw-alias-state-business-primary,#4176e6); cursor:pointer; }
.dshpm-updateCheckbox:focus-visible, .dshpm-updateSelectAllBox:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }
.dshpm-updateMetaLine { display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; margin-top:4px; font-size:.79em; color:var(--pm-muted); }
.dshpm-updateActions { flex-wrap:nowrap; gap:8px; align-items:center; white-space:nowrap; }
.dshpm-updateActions .dshpm-btn { white-space:nowrap; }
.dshpm-actionLink { text-decoration:none; display:inline-flex; align-items:center; }
.dshpm-snoozedSection { margin-top:16px; padding:14px 16px; border:1px solid var(--pm-line); border-radius:var(--dsw-radius-md,12px); background:var(--dsw-alias-bg-layer-1,#fff); }
.dshpm-snoozedHeader { margin-bottom:4px; font-weight:600; font-size:.93em; }
.dshpm-snoozedHint { margin-bottom:8px; font-size:.79em; color:var(--pm-muted); }
.dshpm-snoozedRow { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding:10px 0; border-top:1px solid var(--pm-line); animation:none; }
.dshpm-snoozedRow:hover { background:transparent; }
.dshpm-toolsPane { display:flex; flex-direction:column; gap:24px; box-sizing:border-box; width:100%; max-width:960px; }
.dshpm-toolSection { padding-bottom:24px; border-bottom:1px solid var(--dsw-alias-border-l1,#0000000a); }
.dshpm-toolSection:last-child { border-bottom:none; padding-bottom:0; }
.dshpm-toolSectionHead { display:flex; align-items:flex-start; justify-content:space-between; flex-wrap:wrap; gap:12px; }
.dshpm-toolTitle { font-size:1.02em; font-weight:600; color:var(--dsw-alias-label-primary,#0f1115); }
.dshpm-toolDesc { margin:4px 0 0; font-size:.86em; color:var(--dsw-alias-label-secondary,#61666b); line-height:1.5; }
.dshpm-toolStatusLine { margin-top:8px; display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:.86em; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-toolActions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.dshpm-toolBtn { min-height:36px; box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center; gap:6px; }
.dshpm-toolBtn:disabled { cursor:default; }
@media (pointer: coarse) { .dshpm-toolBtn { min-height:44px; } }
.dshpm-healthGroup { margin-top:10px; }
.dshpm-healthGroupHead { display:flex; align-items:center; gap:8px; width:100%; padding:8px 0; border:none; background:transparent; color:var(--dsw-alias-label-primary,#0f1115); font:inherit; font-size:.86em; font-weight:600; cursor:pointer; text-align:left; }
.dshpm-healthGroupHead:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }
.dshpm-healthGroup[data-severity="error"] .dshpm-healthGroupHead { color:var(--dsw-alias-state-error-primary,#ec1313); }
.dshpm-healthGroup[data-severity="warn"] .dshpm-healthGroupHead { color:var(--dsw-alias-state-warn-primary,#f59e0b); }
.dshpm-healthFinding { margin:4px 0 0 16px; padding:8px 0; border-top:1px solid var(--dsw-alias-border-l1,#0000000a); font-size:.86em; }
.dshpm-findingName { font-weight:600; color:var(--dsw-alias-label-primary,#0f1115); }
.dshpm-healthEvidence { margin-top:4px; color:var(--dsw-alias-label-secondary,#61666b); user-select:text; }
.dshpm-healthSuggest { margin-top:4px; color:var(--dsw-alias-label-secondary,#61666b); user-select:text; }
.dshpm-disclosureBtn { display:inline-flex; align-items:center; gap:6px; padding:4px 0; border:none; background:transparent; color:inherit; font:inherit; font-size:.86em; cursor:pointer; }
.dshpm-disclosureBtn:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }
.dshpm-filePanel { margin-top:14px; padding:12px 14px; border:1px solid var(--dsw-alias-border-l1,#0000000a); border-radius:var(--dsw-radius-md,12px); background:var(--dsw-alias-bg-layer-1,#fff); }
.dshpm-fileMeta { margin-top:10px; display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:.86em; }
.dshpm-compareArea { width:100%; box-sizing:border-box; margin-top:8px; font-family:inherit; font-size:.86em; min-height:96px; padding:8px 10px; border:1px solid var(--dsw-alias-border-l1,#0000000a); border-radius:var(--dsw-radius-md,12px); background:transparent; color:inherit; }
.dshpm-compareArea:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }
.dshpm-compareResult { margin-top:14px; font-size:.86em; }
.dshpm-compareSummary { margin:8px 0; font-weight:600; color:var(--dsw-alias-label-primary,#0f1115); }
.dshpm-compareGroup { margin-top:8px; }
.dshpm-compareGroupList { margin:6px 0 0 18px; padding:0; list-style:none; }
.dshpm-compareItem { padding:7px 0; border-top:1px solid var(--dsw-alias-border-l1,#0000000a); color:var(--dsw-alias-label-primary,#0f1115); }
.dshpm-compareItemMeta { margin-top:2px; font-size:.86em; color:var(--dsw-alias-label-secondary,#61666b); }
.dshpm-opList { margin:10px 0 0; padding:0; list-style:none; font-size:.86em; }
.dshpm-opRow { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:7px 0; border-top:1px solid var(--dsw-alias-border-l1,#0000000a); }
.dshpm-opTime { color:var(--dsw-alias-label-secondary,#61666b); margin-left:auto; }
.dshpm-okText { margin:6px 0 0; font-size:.86em; color:var(--dsw-alias-state-success-primary,#22c55e); }
.dshpm-featureActions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:8px; }`;

window.__ModuleLoader__.load({
  id: "dsh-market-ui",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require("react");
    var el = React.createElement;

    // 官方 UI 组件（提示气泡等）。它由平台模块系统作为种子模块直接提供——dsh-context 等
    // 第三方插件同样是**不声明 inject** 直接 require 的。拿不到时（老宿主 / 离线加载回归的严格桩）
    // 退回浏览器原生 title，界面照常可用，只是气泡样式不跟随官方主题。
    var UI_PRIMITIVES = null;
    try {
      UI_PRIMITIVES = require("@deepseek-ai/dsh-client-ui-primitives");
    } catch (error) {
      UI_PRIMITIVES = null;
    }
    /** 官方圆角气泡提示；没有它就没有 Tooltip 组件。 */
    var OfficialTooltip = UI_PRIMITIVES && typeof UI_PRIMITIVES.Tooltip === "function" ? UI_PRIMITIVES.Tooltip : null;

    var MODULE_ID = "dsh-market-ui";
    var PANEL_KEY = "plugin-market";
    var API_PREFIX = "/plugin-market";
    var PREFS_EVENT = "deepseek-harness-market:prefs-changed";
    var STYLE_ID = "deepseek-harness-market-style";
    var SEARCH_DEBOUNCE_MS = 300;
    /** 成功/信息类提示的存活时间：与 .dshpm-noticeTimer 的动画时长必须一致。 */
    var NOTICE_DISMISS_MS = 2600;
    /** 退场动画时长：与 .dshpm-notice[data-open="false"] 的 transition 时长一致。 */
    var NOTICE_CLOSE_MS = 200;
    var PAGE_SIZE = 24;
    var MAX_QUERY_LENGTH = 128;

    // ───────────────────────────── 文案（zh / en 同一套 key） ─────────────────────────────
    var STRINGS = {
      zh: {
        "market.title": "插件市场",
        "market.version": "版本 {version}",
        "market.catalogMeta": "{count} 个插件 · 目录更新于 {updated}",
        "market.catalogMetaUnknown": "目录共 {count} 个插件",
        // 崩溃恢复卡（见 CrashBoundary 的注释：宿主兜底面是无文案无样式的空 div）。
        "crash.title": "插件市场渲染时出错了",
        "crash.hint": "这块界面在渲染时抛了异常，已被隔离，DSH 的其它部分不受影响。可以先重试；若重试无效，刷新页面即可恢复。",
        "crash.retry": "重试",
        "crash.reload": "刷新页面",
        "crash.copy": "复制错误信息",
        "crash.copied": "已复制",
        "crash.details": "技术详情",
        "tab.discover": "发现",
        "tab.updates": "可更新",
        "tab.tools": "管理工具",
        "health.shortTitle": "插件体检",
        "health.shortDesc": "检查已安装插件的运行状态、待重启事项和目录异常。",
        "health.readOnlyBadge": "只读 · 不自动修复",
        "health.idle": "未检查 · 按需运行",
        "health.start": "开始体检",
        "health.rerun": "重新体检",
        "health.summaryWarnings": "{count} 项待关注",
        "health.summaryIssues": "{count} 项异常",
        "health.unknown": "无法完成检查（未知状态不代表正常）",
        "health.staleHint": "上次检查结果已过期，建议重新体检。",
        "health.staleAfterFail": "本次检查失败，下方保留上次结果（已过期，仅供参考）。",
        "health.failHint": "检查未能完成：{reason}",
        "health.groupError": "异常（{count}）",
        "health.groupWarn": "待关注（{count}）",
        "health.groupInfo": "信息（{count}）",
        "health.evidenceLabel": "证据：{text}",
        "health.codeLabel": "查看内部代码",
        "health.code.unknown": "其他待关注事项",
        "health.code.manager-unavailable": "插件管理服务不可用",
        "health.code.bundles-read-failed": "无法读取已安装插件列表",
        "health.code.plugins-read-failed": "无法读取插件运行状态",
        "health.code.bundle-load-error": "插件加载失败",
        "health.code.plugin-fiber-failed": "插件组件运行异常",
        "health.code.enabled-but-not-running": "插件启用但未运行",
        "health.code.update-source-unverified": "插件来源待核实",
        "health.code.pending-restart": "等待重启",
        "health.code.catalog-unavailable": "目录暂不可用",
        "health.code.catalog-stale": "目录缓存待更新",
        "health.code.restore-failed": "更新回滚失败",
        "health.code.update-unverified": "更新版本待核实",
        "health.code.manifest-warning": "插件清单声明异常",
        "export.shortTitle": "插件清单",
        "export.shortDesc": "用于迁移第三方插件列表，不含设置、密钥或本机路径。",
        "export.downloadShort": "导出清单",
        "export.pasteToggle": "粘贴清单 JSON",
        "export.hidePaste": "收起粘贴框",
        "export.fileInfo": "{name} · {size}",
        "export.replaceFile": "更换",
        "export.pasteLabel": "粘贴清单 JSON",
        "export.fileReadFailed": "读取文件失败，请重新选择文件或直接粘贴 JSON。",
        "export.errNotObject": "清单内容必须是 JSON 对象。",
        "export.errInvalidJson": "不是合法的 JSON 内容，请检查后再比对。",
        "export.exportFailed": "导出失败，请重试。",
        "export.duplicatesIgnored": "已忽略 {count} 条重复包名（以首条为准）。",
        "export.runCompareShort": "开始比对",
        "export.summaryLine": "清单 {total} 项 · 一致 {same} 项 · 其余 {rest} 项需处理",
        "export.itemVerDiff": "当前 v{cur} · 清单 v{want}",
        "export.itemMatched": "目录 {id} · 清单 v{cur} / 目录 v{cat}",
        "export.itemInstalledVer": "当前 v{ver}",
        "export.reasonUnportable": "本地路径或私有来源，导出时已标不可移植",
        "export.unknownValue": "未知",
        "export.showMore": "显示更多（还有 {count} 条）",
        "jobs.copyRecentDiag": "复制近期作业诊断",
        "tools.recentOps": "近期操作",
        "tools.opOk": "成功",
        "tools.opFailed": "失败",
        "tools.opFailedRollback": "失败（已回滚旧版本）",
        "tools.opRestoreFailed": "回装失败",
        "tools.opVersionMismatch": "版本不符",
        "tools.opUpdate": "更新",
        "tools.opInstall": "安装",
        "action.refresh": "刷新目录",
        "action.retry": "重试",
        "action.install": "安装",
        "action.installing": "安装中…",
        "action.installed": "已安装",
        "action.update": "更新到 {version}",
        "action.updating": "更新中…",
        "action.details": "详情",
        "action.hideDetails": "收起",
        "action.working": "处理中…",
        "action.copy": "复制",
        "action.copied": "已复制",
        "action.copyFailed": "复制失败，请手动选中命令",
        "action.firstPage": "第一页",
        "action.backTop": "回到顶部",
        "action.clear": "清空",
        "search.placeholder": "搜索插件名、作者或描述…",
        "search.label": "搜索插件",
        "filter.category": "分类",
        "filter.all": "全部",
    "filter.more": "更多分类",
    "filter.less": "收起分类",
        "filter.sort": "排序",
        "sort.relevance": "最相关",
        "filter.source": "安装来源",
        "filter.sources": "全部来源",
        "filter.archive": "预构建包",
        "filter.unknown": "来源未知",
        "detail.compat": "DSH 兼容性",
        "detail.unverified": "兼容性待确认",
        "detail.range": "声明支持 DSH {range}",
        "detail.compatHint": "未提供兼容范围。安装时由 DSH 检查，未扫描不代表安全。",
        "detail.version": "版本",
        "detail.changes": "更新日志",
        "detail.releases": "查看发布记录",
        "detail.noChanges": "作者未提供更新日志",
        "detail.checkStatus": "无法读取安装状态，请刷新后重试。",
        "detail.ambiguous": "目录标识重复，无法确定安装目标。",
        "detail.mine": "启用、停用、配置和卸载请前往「插件 → 我的」。",
        "detail.viewUpdates": "前往可更新",
        "detail.statusUnknown": "安装状态未知",
        "detail.disabled": "已停用",
        "detail.installedVersion": "已安装 {version}",
        "updates.reasonGit": "同一仓库有新版本，已锁定提交",
        "updates.reasonNpm": "同名 npm 包有新版本",
        "updates.receipts": "本次更新结果",
        "updates.actual": "当前安装 {version}",
        "updates.unconfirmed": "未能核对安装版本",
        "sort.top": "热门",
        "sort.new": "最新",
        "sort.downloads": "下载最多",
        "sort.name": "名称",
        "list.summary": "共 {total} 个结果 · 第 {page}/{pages} 页",
        "list.summaryEmpty": "没有结果",
        "list.updating": "正在更新…",
        "list.empty.title": "没有匹配的插件",
        "list.empty.body": "换个关键词、清空分类筛选，或刷新目录后重试。",
        "list.empty.action": "清空搜索与筛选",
        "list.notInstallable": "目录没有给出安装来源，无法安装",
        "pager.label": "分页",
        "pager.prev": "上一页",
        "pager.next": "下一页",
        "state.loadingCatalog": "正在加载插件目录…",
        "state.loadingHint": "首次加载要从目录源抓取数据，通常需要一两秒。",
        "catalog.stale.title": "目录数据可能已过期",
        "catalog.stale.body": "目录源上次抓取失败（{reason}），下面显示的是 {updated} 的缓存。安装前建议先刷新目录。",
        "catalog.stale.noReason": "原因未知",
        "catalog.stale.refresh": "刷新目录",
        "readonly.title": "只读模式",
        "readonly.body": "宿主没有提供插件管理服务（pluginManager），因此只能浏览。请在桌面版 DSH 中使用本页，或在终端执行 dsh plugin 命令。",
        "status.error.title": "无法读取宿主状态",
        "status.error.body": "市场仍可浏览目录，但无法确认宿主是否支持安装。",
        // v1.3.0：包级开关被隐藏时（宿主托管/不可操作），行内只报状态、不给控件。
        // 有「已停用」就得有「已启用」，否则启用态那半没有词可用。
        "badge.update": "有更新",
        // 宿主的 READ_ONLY_CODES 有三个码（management-required / unaddressable / not-removable），
        // 少这一个会让 t() 返回原始 key；而且下面 `hostReason === hostReasonKey` 会把「查不到文案」
        // 当成「没有原因」→ 开关被解锁，但宿主其实会 400 拒绝（v1.2.0 补）。
        // v1.3.0：整卡不渲染（开关和卸载都做不到）时的两句话。
        // 「一个都没剩」与「部分被藏」必须分开说——前者不是"没装插件"，是"这页没有可操作的项"。
        "updates.staleFailure": "下面这份列表是上次读到的，这次读取失败：{reason}",
        "pending.title": "该插件需要执行构建脚本",
        "pending.body": "安装 {name} 前，包管理器要执行这些构建脚本：{builds}。它们会在你的机器上运行。确认后市场会带着你的批准重新提交安装。",
        "pending.approve": "允许并安装",
        "pending.cancel": "取消安装",
    "trust.titleInstall": "确认安装 {name}",
    "trust.titleUpdate": "确认更新 {name}",
    "trust.loading": "正在读取来源与预检信息…",
    "trust.source": "来源：",
    "trust.version": "版本：",
    "trust.dsh": "当前 DSH：",
    "trust.scanUnscanned": "未扫描（不代表安全）",
    "trust.scanNone": "已扫描，未发现风险模式",
    "trust.scanFound": "已扫描，发现以下风险模式",
    "trust.scanDate": "扫描日期：{date}",
    "trust.inspectUnavailable": "宿主不支持安装前预检（inspect），将沿用宿主既有安全检查。",
    "trust.inspectRegistryOk": "已核对来源包名与版本",
    "trust.inspectMismatch": "宿主返回的包名或版本与目录不一致，请刷新目录后重试。",
    "trust.existing": "插件已安装。更新前，DSH 会核对目标版本和兼容性。",
    "trust.unpinned": "目录未提供精确版本，请核对安装来源。",
    "trust.inspectRefused": "宿主预检未通过：{problem}",
    "trust.inspectFormOnly": "仅确认来源形式与主机（{host}）；未经兼容或源码审核。",
    "trust.inspectFailed": "安装前预检暂未完成（{reason}），不会标记为已审核。",
    "trust.gitWarning": "Git / 压缩包来源只核验来源形式，不等于已通过兼容或源码审核。",
    "trust.confirm": "确认安装",
    "trust.confirmUpdate": "确认更新",
    "trust.confirmBatch": "确认更新所选（{count}）",
    "trust.batchTitle": "确认更新所选插件（共 {count} 项）",
    "trust.batchHint": "仅更新你在列表中确认的项目；目标版本或来源若在执行前变化，该项会跳过。",
    "trust.previewFailed": "暂时无法获取安装预检（{reason}）。为保护你的环境，本次不直接安装；请稍后重试或在详情页查看作者来源。",
    "updates.targetChanged": "{name}：目录版本或来源已变化，本次跳过，请刷新列表后重新确认。",
    "updates.selectRow": "选择此项",
    "updates.selectAll": "全选可更新项",
    "updates.selectedCount": "已选 {count} 项",
    "action.updateSelected": "更新所选（{count}）",
    "updates.retryFailed": "选择失败项（{count}）",
    "updates.viewProject": "查看项目",
    "updates.changesTitle": "打开项目发布页（不保证对应精确 tag）",
    "updates.riskFound": "已发现风险模式",
    "updates.riskNone": "未发现风险模式",
    "updates.pendingRestartNote": "有改动待重启后生效",
    "snooze.action": "暂缓此版本",
    "snooze.hint": "仅跳过当前这个版本，下个新版本仍会提醒（不影响官方管理器）",
    "snooze.groupTitle": "已暂缓（{count}）",
    "snooze.groupHint": "已暂缓的版本不计入角标与批量更新；出更新的版本号时会重新提醒。",
    "snooze.snoozedVersion": "已暂缓 v{version}",
    "snooze.restore": "恢复提醒",
    "snooze.manualUpdate": "仍要更新到此版本",
    "snooze.done": "已暂缓 {name} 的 v{version}；下个新版本仍会提醒。",
    "snooze.restored": "已恢复 {name} 的版本提醒。",
    "snooze.confirmPrune": "确认删除这 {count} 条失效规则",
    "snooze.noStale": "当前没有失效的暂缓规则。",
    "snooze.pruned": "已删除 {count} 条失效暂缓规则（其他设置保持不变）。",
    "snooze.checkPrune": "检查失效规则",
    "health.checking": "正在检查…",
    "health.ok": "未发现异常项（基于上述事实来源；不代表源码已审核）。",
    "health.meta": "profile {profile} · DSH {host} · 检查于 {time}",
    "health.sources": "事实来源：{list}",
    "health.suggestion": "建议：{text}",
    "export.compareBtn": "导入比对",
    "export.placeholder": "粘贴清单 JSON，或点击下方「选择文件」",
    "export.pickFile": "选择文件",
    "export.readOnlyNote": "以下为只读比对结果，未执行任何安装或配置修改。",
    "export.cAlready": "已安装且版本一致（{count}）",
    "export.cVerDiff": "版本不同（{count}）",
    "export.cMatched": "未安装（已匹配可信目录）（{count}）",
    "export.cUnknown": "未安装且无法识别来源（{count}）",
    "export.cConflict": "来源冲突（{count}）",
    "export.cUnportable": "不可移植项（{count}）",
    "export.exported": "已导出 {count} 个插件的清单 JSON。",
    "export.tooLargeHint": "清单文件或比对请求超过 64 KiB，请缩小清单后重试。",
        "notice.installApplied": "已安装 {name}",
        "notice.updateRestored": "{name} 更新未生效，已自动回装旧版本。",
        "notice.updateRestoreFailed": "{name} 更新未生效，且旧版本自动恢复失败；请在终端执行 dsh plugin add <name>@<旧版本>。",
        "notice.installRestart": "已安装 {name}，重启 DSH 后生效",
        "notice.installOverridden": "已安装 {name}，但 profile 配置的覆盖层优先",
        "notice.installCancelled": "{name} 的安装已取消",
        "notice.installQueued": "{name} 已经在安装队列里，装好会自动告诉你。",
        "notice.installAlreadyDone": "{name} 刚刚已经装好了，不用重复安装。",
        "notice.installNotQueued": "{name} 没有排进安装队列，请重试。",
        "notice.installJobGone": "{name} 的操作结果暂时无法确认，请在「插件 → 我的」核对版本。",
        "notice.installJobGoneButInstalled": "{name} 已经装好了（我们没追到作业，但它在已安装列表里）。",
        "jobs.active": "正在装 {count} 个：{names}",
        "jobs.running": "安装中",
        "jobs.runningFor": "安装中 {seconds}s",
        "jobs.phase.checking": "预检版本与兼容性",
        "jobs.phase.removing": "卸载旧版（不可中断）",
        "jobs.phase.installing": "安装新版",
        "jobs.phase.restoring": "正在回装旧版（不可中断）",
        "jobs.phase.cancelling": "正在取消安装…",
        "jobs.phase.applying": "正在应用插件变更…",
        "jobs.attemptHint": "（正在尝试第 {index}/{total} 个镜像源）",
        "jobs.copyDiag": "复制诊断",
        "notice.diagCopied": "已复制脱敏诊断信息（已去除本机路径与令牌），可直接发给开发者。",        "addMenu.marketTitle": "浏览插件市场",
                "addMenu.marketHint": "在插件页标签中搜索与安装社区插件",
        "updates.installedCount": "已安装 {count} 个",
    "updates.package": "插件",
    "updates.versions": "版本",
    "updates.operation": "操作",
    "updates.action": "更新",
        "notice.installDowngrade": "{name} 实装版本 v{installed} 低于安装前版本，疑似降级，请勿反复重试；请在终端确认安装来源。",
        "notice.installMirrorLag": "{name} 已装入 v{installed}（目标 v{expected}）：镜像同步延迟或供应链观察期策略导致暂未取得目标版，稍后可重新检查。",
        "jobs.cancelLockedHint": "正在替换或恢复插件文件，为保证依赖完整不可中断",
        "jobs.cancelling": "取消中…",
        "notice.installCancelLocked": "正在替换或恢复插件文件，为保证依赖完整不可中断，请等这一步完成。",
        "jobs.queuedHint": "排队中（宿主一次只装一个，前一个装完就轮到它）",
        "jobs.cancel": "取消",
        "notice.installCancelTooLate": "已经开始写文件了，停不下来；等它装完再去「已安装」页看结果。",
        "notice.installWarnings": "安装完成，但有提示：{warnings}",
        "notice.unknownApplication": "操作结果无法确认（宿主回了「{application}」），先别当成成功；看宿主日志后重试。",
        "notice.removeApplied": "已卸载 {name}",
        "notice.removeRestart": "已卸载 {name}，重启 DSH 后生效",
        "notice.removeCancelled": "{name} 的卸载已取消",
        "notice.refreshOk": "已刷新 {count} 个插件",
        "notice.noChange": "本次操作没有产生变更（宿主可能正在执行同一操作）",
        "notice.buildsPending": "{name} 需要先执行构建脚本，请在下方确认条里批准",
        "notice.buildsStillPending": "构建脚本仍未获批准：{builds}。确认条已重新出现，请再点一次「允许并安装」；仍不行就编辑 profile 的 pnpm-workspace.yaml，在 allowBuilds 里把这些包设为 true。",
        "notice.buildsApproved": "已批准构建脚本，正在继续安装 {name}",
        "notice.selfUpdateFailed": "插件市场更新失败（目标 v{version}）。没有改动已生效；稍后重试，或在终端按 Release 页面的命令升级。",
        "notice.selfUpdateRestored": "插件市场更新未生效，已自动回装旧版本（目标 v{version}）。",
        "notice.selfUpdateRestoreFailed": "插件市场更新未生效，且旧版本自动恢复失败；请在终端执行 dsh plugin add deepseek-harness-market@<旧版本>。",
        "notice.selfUpdatePendingBuilds": "插件市场更新需要先批准构建脚本：{builds}。",
        "pending.selfTitle": "插件市场自更新需要执行构建脚本",
        "pending.selfApprove": "允许并更新市场",
        "notice.selfUpdateCancelled": "插件市场更新已取消（目标 v{version}）。",
        "error.label.what": "发生了什么",
        "error.label.why": "为什么",
        "error.label.next": "现在怎么办",
        "error.label.detail": "服务端说明",
        "error.label.hint": "建议",
        "err.unknown.title": "请求没有完成",
        "err.unknown.why": "市场接口返回了没有预期的结果。",
        "err.unknown.next": "点「重试」；若持续失败，请查看宿主日志。",
        "err.file-locked.title": "插件文件被占用",
        "err.file-locked.why": "运行中的 DSH 占着这个插件的文件，pnpm 换不了目录（EPERM / 拒绝访问）。",
        "err.file-locked.next": "完全退出 DSH（含托盘），重新打开后再点更新；若仍失败，说明该插件目录已损坏，先卸载再安装。",
        "err.file-locked.row": "文件被 DSH 占用，退出后重试",
        "err.registry-unreachable.title": "连不上 npm 源，下载被中断",
        "err.registry-unreachable.why": "pnpm 在拉包时连不上它配置的 npm 源（registry.npmjs.org 在国内经常超时或被重置）。浏览目录走的是镜像，所以「能看能点、一下载就失败」正是这个现象——两件事走的不是同一条通道。",
        "err.registry-unreachable.next": "给这个 profile 配一个可用的镜像：在 profile 目录（DSH_HOME/profiles/<profile>，Windows 上通常是 %USERPROFILE%\\.dsh\\profiles\\<profile>）新建 .npmrc，写一行 registry=https://registry.npmmirror.com；然后完全退出 DSH（含托盘）再重试。",
        "err.registry-unreachable.row": "npm 源连不上，配镜像后重试",
        "err.supply-chain.title": "被供应链策略拦下了（不是网络问题）",
        "err.supply-chain.why": "pnpm 11 默认开了 24 小时冷静期：lockfile 里有包是 24 小时内刚发布的，它按安全策略拒绝整个 lockfile。日志末尾那几行 UND_ERR_DESTROYED / 「Will retry」是**结果不是原因**——校验一失败 pnpm 就放弃下载了。所以配镜像、换源都不会好。",
        "err.supply-chain.next": "要么等那个包满 24 小时后再更新；要么在 profile 目录的 pnpm-workspace.yaml 里把它加进 minimumReleaseAgeExclude（例如写 - dsh-context@0.65.0）。注意 pnpm 只认**第一个**同名规则（匹配到就 return），而且它自己会把触发的版本**追加到列表末尾**——所以「同一个包写多条精确版本」或「写一条版本并集」都只能在当次生效，下次它一追加又会被第一条挡住。要给一个会随 caret 范围升版的包长期豁免，就写**裸包名**（`- dsh-context`，放行它的所有版本），那才是不会被追加破坏的写法。改完完全退出 DSH 再重试。",
        "err.supply-chain.row": "被 24 小时发布冷静期拦下，见说明",
        "err.network.title": "无法连接宿主的市场接口",
        "err.network.why": "浏览器到本地宿主的请求失败，宿主可能已退出或连接被拦截。",
        "err.network.next": "确认 DSH 窗口仍在运行，然后点「重试」。",
        "err.no-fetch.title": "当前环境不支持 fetch",
        "err.no-fetch.why": "浏览器没有提供请求接口，市场无法读取目录。",
        "err.no-fetch.next": "请在 DSH 桌面版或新版浏览器中打开本页。",
        "err.badResponse.title": "宿主返回了无法识别的响应",
        "err.badResponse.why": "接口返回的不是市场约定的 JSON（HTTP {status}），可能被代理或旧版本宿主拦截。",
        "err.badResponse.next": "点「重试」；若持续失败，重启 DSH 或检查是否有反向代理。",
        "err.catalog-unavailable.title": "插件目录暂时不可用",
        "err.catalog-unavailable.why": "目录源没有可用缓存，本次抓取也失败了。",
        "err.catalog-unavailable.next": "稍后点「刷新目录」重试，并确认这台机器能访问 awesome-dsh-plugin.com。",
        "err.catalog-timeout.title": "目录源响应超时",
        "err.catalog-timeout.why": "目录源没有按时响应（镜像约 15 秒、官方源约 30 秒）。",
        "err.catalog-timeout.next": "稍后点「刷新目录」重试；其它功能不受影响。",
        "err.manager-unavailable.title": "宿主没有插件管理服务",
        "err.manager-unavailable.why": "当前 DSH 运行环境没有提供 pluginManager，市场不能安装或卸载插件。",
        "err.manager-unavailable.next": "在桌面版 DSH 里使用本页，或在终端执行 dsh plugin --profile <profile> add <包名>。",
        "err.not-in-catalog.title": "这个插件不在目录内",
        "err.not-in-catalog.why": "出于安全考虑，市场只允许安装目录里列出的插件。",
        "err.not-in-catalog.next": "选择目录内的插件，或在终端手动安装该包。",
        "err.install-failed.title": "安装没有完成",
        "err.install-failed.why": "宿主在执行安装时失败，通常是包名不存在、网络不可达或版本不兼容。",
        "err.install-failed.next": "看下面的服务端说明，修正后点「重试」，也可以在终端手动安装。",
        "err.remove-failed.title": "卸载没有完成",
        "err.remove-failed.why": "宿主在移除这个包时失败，可能有进程正在使用它。",
        "err.remove-failed.next": "关闭正在使用它的会话或窗口后重试，或在终端执行 dsh plugin remove。",
        "err.toggle-failed.title": "启用状态没有改变",
        "err.toggle-failed.why": "宿主没有完成这次开关操作。",
        "err.toggle-failed.next": "点「重试」；如果这一条由宿主管理，请在设置页操作。",
        "err.not-allowed.title": "这个操作被宿主拒绝",
        "err.not-allowed.why": "该插件由宿主基础设施管理，不能在市场里开关或卸载。",
        "err.not-allowed.next": "按下面的服务端说明，在终端或设置页处理。",
        "err.cross-origin.title": "请求被跨站保护拒绝",
        "err.cross-origin.why": "市场接口只接受来自本页面的请求。",
        "err.cross-origin.next": "在本页内重试；不要用其它站点或脚本调用这个接口。",
        "err.bad-request.title": "请求参数不被接受",
        "err.bad-request.why": "市场发出的参数和宿主预期不一致。",
        "err.bad-request.next": "重试一次；如果仍然失败，可能是插件与宿主版本不匹配，请更新 deepseek-harness-market。",
        "err.method-not-allowed.title": "请求方法不被允许",
        "err.method-not-allowed.why": "这个地址不接受当前的请求方式，通常说明宿主的市场路由版本较旧。",
        "err.method-not-allowed.next": "重启 DSH，让插件与宿主一起加载，然后重试。",
        "err.not-found.title": "市场接口不存在",
        "err.not-found.why": "宿主没有注册 /plugin-market 路由，插件可能没有装载成功。",
        "err.not-found.next": "检查插件是否已启用，然后重启 DSH。",
        "err.internal.title": "宿主内部出错",
        "err.internal.why": "市场路由在服务端抛出了异常。",
        "err.internal.next": "点「重试」；持续失败请查看宿主日志。",
        "err.restart-failed.title": "重启没能开始",
        "err.restart-failed.why": "宿主没能启动重启助手，DSH 还在原来的进程里（没有半途退出）。",
        "err.restart-failed.next": "看宿主日志里 deepseek-harness-market 的记录；仍不行就手动重启 DSH。",
        // v1.2.0：桌面端一键重启**必然失败**（壳持有单实例锁，替代进程会被挡下并静默退出，
        // 结果是应用整个关掉且不会自己回来）。这不是「重启失败」，是「这个环境不支持」，
        // 所以给一套单独的、说清正确入口的文案。
        "err.restart-unsupported.title": "桌面版不能用一键重启",
        "err.restart-unsupported.why": "当前宿主是桌面壳启动的子进程，壳自己持有应用的单实例锁——从这里拉起的替代进程会被锁直接挡下、然后静默退出，结果是整个应用关掉且不会自己回来。",
        "err.restart-unsupported.next": "用桌面壳自己的入口重启：关掉应用窗口再打开即可；或按页面提示手动重启 DSH。",
        "err.aborted.title": "请求已取消",
        "err.aborted.why": "你切换了页签或开始了新的搜索，之前的请求不再需要。",
        "err.aborted.next": "无需处理，重新操作即可。",
        // ── 宿主 plugin-manager 真实会抛的 code（v1.3.0 补齐）──────────────────
        // 这些 code 从 app.asar 里枚举出来的（ManagementFailure 的 12 个取值），
        // 会经 projectChangeError 原样透传到客户端。以前只有 4 个有文案，
        // 其余全落到 err.unknown ⇒ 用户看到「宿主拒绝了这个操作」这种什么也没说的话。
        // 每一个都要能回答：现在发生了什么、为什么、我能做什么。
        "err.already-installed.title": "这个插件已经装过了",
        "err.already-installed.why": "宿主检查到目标依赖已经在 profile 里，于是拒绝了这次重复安装（这不是失败，什么都没坏）。",
        "err.already-installed.next": "去「已安装」页确认版本；要升级就点那一行的「更新到 x.y.z」。",
        "err.incompatible-version.title": "这个插件与当前 DSH 版本不兼容",
        "err.incompatible-version.why": "插件声明的宿主版本范围不包含你正在跑的 DSH。硬装上去会在运行时出错，宿主因此拒绝了。",
        "err.incompatible-version.next": "先升级 DSH；或在该插件的设置里为它加版本豁免（如果你确信兼容）。",
        "err.invalid-spec.title": "安装地址的写法不对",
        "err.invalid-spec.why": "宿主无法把这个 spec 解析成一种可执行的安装方式。",
        "err.invalid-spec.next": "用目录里给的「安装命令」原样复制执行；或在详情里复制那条命令。",
        "err.not-bundle.title": "这个包不是 DSH 插件",
        "err.not-bundle.why": "包装上了，但它的 package.json 里没有 dsh.bundle 入口，宿主不知道该把它挂到哪里。",
        "err.not-bundle.next": "确认你装的是插件包而不是它的依赖或同名包。",
        "err.stale-approval.title": "批准已过期，需要再点一次",
        "err.stale-approval.why": "上一轮 pnpm 没有写出构建占位，宿主据此认为这条批准不再有效。",
        "err.stale-approval.next": "再点一次「允许并安装」——第二次通常就能命中 pnpm 新写出的占位。",
        "err.bundle-in-use.title": "这个插件正在被使用",
        "err.bundle-in-use.why": "它被运行中的插件引用着，立刻停掉会让正在跑的东西断在半路。",
        "err.bundle-in-use.next": "先停掉用到它的插件，或重启 DSH 后再操作。",
        "err.ambiguous-install.title": "分不清要装哪一个",
        "err.ambiguous-install.why": "这次安装同时带进来多个 bundle，宿主无法判断你要的是哪一个。",
        "err.ambiguous-install.next": "用目录里那条明确的 npm 名或仓库地址重装；市场不猜。",
        "err.unknown-plugin.title": "宿主不认识这个插件",
        "err.unknown-plugin.why": "profile 里没有这个条目——可能已经被移除，或名字拼写不同。",
        "err.unknown-plugin.next": "点「刷新目录」再看「已安装」页；确认它确实还在。",
        "err.stop-profile.title": "需要先停止 profile",
        "err.stop-profile.why": "这个操作要求 profile 当前没有在运行，而现在有进程占着它。",
        "err.stop-profile.next": "关掉正在使用这个 profile 的 DSH 窗口，再重试。",
        "err.management-required.title": "这条由宿主基础设施管理",
        "err.management-required.why": "它是当前 profile 的组成部分，市场不能直接改。",
        "err.management-required.next": "用 dsh plugin 命令行处理，或改 profile 的 bundle 配置。",
        "err.not-removable.title": "宿主不允许移除这个包",
        "err.not-removable.why": "宿主报告 removable=false：它不归 profile 管，卸载会破坏当前组合。",
        "err.not-removable.next": "保持现状；确实要移除就用 dsh plugin 命令行。",
        "err.operation-error.title": "宿主执行这个操作时报错",
        "err.operation-error.why": "宿主在真正执行时才失败（常见是 pnpm 非 0 退出）。",
        "err.operation-error.next": "看下面的诊断原文（里面有 pnpm 的报错），修好原因后重试。",
        "capability.fs-read": "读取文件",
        "capability.fs-write": "写入文件",
        "capability.network": "网络访问",
        "capability.env": "环境变量",
        "capability.shell": "执行命令",
        "capability.credentials": "访问凭据",
        "capability.llm": "调用模型",
        "capability.host-runtime": "宿主运行时",
        "capability.dynamic-code": "动态代码",
        "capability.subagent": "子代理",
        "capability.other": "其它能力",
        "detail.description": "说明",
        "detail.capabilities": "能力",
        // ── 能力披露（上游 2026-10 起）────────────────────────────────────
        // 「未扫描」必须说出来：上游的原话是「an entry absent here was NOT scanned —
        // the surfaces print that as 未检出, never as clean」。留空白等于给没检查过的
        // 插件背书，所以这一态要有明确文案。
        "detail.capabilitiesNotScanned": "未扫描（目录没有这个插件的能力检测记录，不代表安全）",
        "detail.redLines": "风险提示",
        "detail.redLinesNone": "已扫描，未发现风险模式",
        "detail.redLinesCheckedAt": "检测于 {date}",
        "detail.screenshots": "截图",
        "detail.screenshotsAlt": "{name} 截图 {index}",
        // 图床（GitHub raw）在国内网络下常常连不上：加载失败要变成可点链接，
        // 而不是留一张破图。文案说清「点开看原图」，别让用户以为插件坏了。
        "detail.screenshotFailed": "图片加载失败，点开原图",
        // 点击缩略图全屏看：缩略图再大也只有 320px，看清一行字还得全屏。
        "detail.screenshotZoom": "点击全屏查看",
        "detail.screenshotOpen": "在浏览器里打开原图",
        // 详情现在是居中对话框：关闭入口写「关闭详情」比「收起详情」更贴合浮层语义。
        "action.closeDetails": "关闭详情",
        "detail.tarball": "预构建产物",
        "detail.downloadsRange": "近 30 天（{start} ~ {end}）",
        "detail.links": "链接",
        "detail.repo": "代码仓库",
        "detail.page": "目录页",
        "detail.command": "安装命令",
        "detail.added": "收录时间",
        "meta.stars": "★ {count}",
        "meta.downloads": "↓ {count}",
        "meta.downloadsNoData": "↓ 暂无下载数据",
        // 右边那颗的就绪态：不能和左边的「重新检查」同文案——两颗黑按钮写一样的字会分不清。
        // 装完的短暂成功态：装完按钮会跳回「插件市场更新」，用户看不到「装好了」这一步。
        "action.selfDone": "更新成功",
        "action.updateSelf": "更新到 {version}",
        "action.updatingSelf": "正在更新…",
        "self.available": "发现新版本 v{version}",
        "action.updateAllCount": "一键更新（{count}）",
        "updates.checking": "正在检查更新…",
        "updates.cached": "当前显示缓存结果，请刷新目录确认最新版本。",
        "updates.unknown": "有 {count} 个插件暂时无法确认版本：{names}（未收录进社区目录或源暂不可达，可在官方插件页检查更新）。",
    "updates.unknownNoName": "其他插件",
        "updates.blocked": "有 {count} 个插件需要手动更新。",
        "updates.gitBlocked": "Git 更新需要同一仓库的完整提交地址。",
        "notice.batchOther": "取消 {cancelled}、跳过 {skipped}、待核实 {unknown}。",
        "updates.title": "插件更新",
        "updates.entryBadge": "{count} 个插件可更新",
        "updates.subtitle": "{count} 个插件有新版本",
        "updates.subtitleEmpty": "暂无可自动更新的插件",
        "updates.batchProgress": "一键更新中 {done}/{total}…",
        "updates.loading": "正在读取已安装列表…",
        "updates.failed.title": "拿不到可更新列表",
        "updates.failed.body": "读取已安装列表失败：{reason}。稍后重试。",
        "updates.noCatalog.title": "目录还没就绪",
        "updates.noCatalog.body": "要判断有没有新版本，得先把目录读进来：点「刷新目录」后重试。",
        "updates.failed": "{name} 更新失败",
        "notice.updatesFound": "{count} 个插件有新版本。",
        "notice.updateAllStart": "开始更新 {count} 个插件…",
        "notice.updateAllDone": "更新完成：成功 {ok}、失败 {fail}。",
        "notice.updateAllNone": "没有需要更新的插件。",
        "notice.installBusy": "{name} 正在装/更新，已跳过。",
        // 激活校验（v1.1.7）：宿主装完会回读一次列表，这里如实转述「东西到底落地了没」。
        // 以前一律写「已安装 {name}」——而宿主说 applied 也可能是「装进了 node_modules，
        // 但 profile 的 bundle 列表里从来没有它」，用户看到绿色回执、插件却永远不出现。
        "notice.installLive": "已安装 {name}，并已在运行。",
        "notice.installHotMounted": "已安装 {name}，并已挂进正在运行的 DSH——不用重启。",
        "notice.installHotMountFailed": "已安装 {name}，但没能热挂载（{reason}）——重启 DSH 后生效。",
        "notice.installLiveMismatch": "已安装 {name}，但它实际是 v{installed}（目录里写的是 v{expected}）——可能源同步滞后，重启后再确认。",
        "notice.installInert": "装完了，但 {name} 没有出现在插件的装载列表里：它可能不是一个 bundle 包（只是普通 npm 包装上了）。",
        "notice.installBroken": "{name} 装上了，但宿主报告它装载失败。展开它看服务端说明，或先停用再排查。",
        "notice.installDisabled": "{name} 装上了，但处于停用状态；在「已安装」页把它启用。",
        "notice.installUnknown": "已安装 {name}，但这次没能回读装载状态，无法确认它是否已经在跑。",
        "notice.updatesNone": "暂无可自动更新的插件。",
        "notice.selfCurrent": "插件市场已是最新（v{version}）。",
        "notice.selfUpdated": "插件市场已更新到 v{version}；重启 DSH 后新代码才生效。",
        "notice.restartQueued": "DSH 正在重启；宿主回来后页面会自动恢复。",
        "notice.restartTimeout": "等了一会儿宿主还没回来：手动刷新页面确认，仍不行就自己重启一次 DSH。",
        "restart.bannerTitle": "有改动待重启生效",
        "restart.bannerBody": "更新（插件或市场自更新）已经把新代码写到磁盘，但宿主进程还在跑旧代码。点「重启 DSH」让新代码生效。",
        "restart.manualBody": "更新已经把新代码写到磁盘，但宿主进程还在跑旧代码。桌面版不能用一键重启（壳持有应用的单实例锁，从这里拉起的进程会被挡下）：请关掉应用窗口再打开，新代码就会生效。",
        // v1.3.0：一键重启「为什么不可用」有四种原因，**下一步动作各不相同**。
        // 合成一句话会让用户去试一个不可能成功的办法——systemd 下让人「关窗重开」
        // 是毫无意义的（没有窗口），调试器下让人「重装」更是在绕远路。
        // 宿主半的 restart.reason 给出是哪一种；认不出来时回落到 restart.manualBody。
        "restart.manualBody.desktop": "更新已经把新代码写到磁盘，但宿主进程还在跑旧代码。桌面版不能用一键重启——壳持有应用的单实例锁，从这里拉起的替代进程会被锁挡下并静默退出，结果是应用整个关掉且不会自己回来。请关掉应用窗口再打开，新代码就会生效。",
        "restart.manualBody.systemd": "更新已经把新代码写到磁盘，但宿主进程还在跑旧代码。当前宿主是 systemd 服务，不能用一键重启——systemd 默认 KillMode=control-group，会连重启助手一起清掉，服务被杀后不会自己起来。请用 systemctl restart <服务名> 重启。",
        "restart.manualBody.inspector": "更新已经把新代码写到磁盘，但宿主进程还在跑旧代码。当前宿主正被调试器附着（--inspect），一键重启会打断调试会话，所以这里不提供。断开调试器后按钮会自动回来，或手动重启 DSH。",
        "restart.manualBody.disabled": "更新已经把新代码写到磁盘，但宿主进程还在跑旧代码。当前 profile 显式关掉了允许重启（config 下的 allowRestart: false）。改回 true 或删掉它并重启 DSH 后，按钮会回来；现在请手动重启 DSH。",
        "restart.manualBody.unreachable": "更新已经把新代码写到磁盘，但宿主进程还在跑旧代码。一键重启只接受本机页面直接发起的请求，而当前请求经过了反向代理（宿主的 restart 判定说这个来源过不了围墙）。请用部署工具自己的方式重启，或直接在本机打开 DSH 页面再点「重启 DSH」。",
        "restart.title": "立刻重启 DSH：正在流式输出的回复会被截断；桌面上应用窗口会重新打开。",
        "restart.busy": "有写操作正在进行（安装 / 更新 / 开关），等它结束再重启——否则那一次改动可能只落了一半。",
        "action.restart": "重启 DSH",
        "action.restarting": "正在重启…",
        // 重启询问弹窗（v1.2.0）：装完之后主动问一次「现在重启还是等会儿」，
        // 而不是让用户自己去横幅上找那颗按钮。默认「稍后」——重启会截断正在流的回复，
        // 不能把破坏性动作做成默认项。
        "restartAsk.title": "重启 DSH 才能让新代码生效",
        "restartAsk.body": "已装好：{names}。宿主进程还在跑旧代码，重启后这些改动才会生效。",
        "restartAsk.bodyMarket": "插件市场本身已更新到 v{version}。重启后新代码才会生效。",
        "restartAsk.now": "立即重启",
        "restartAsk.later": "稍后重启",
        "restartAsk.hint": "重启会截断正在流式输出的回复；「稍后重启」后可从顶部横幅随时重启。",
        "restartAsk.restarting": "正在重启 DSH，稍候页面会自己恢复…",
        "restartAsk.listMore": "等 {count} 个",
        "err.self-update-unavailable.title": "更新通道没有回应",
        "err.self-update-unavailable.why": "jsDelivr 与 GitHub 三个源都没给出可用版本，这台机器可能访问不了它们。",
        "err.self-update-unavailable.next": "稍后重试；也可在终端用 dsh plugin add <Release 附件地址> 手动升级。",
        "err.self-update-integrity.title": "产物校验没通过",
        "err.self-update-integrity.why": "下载到的 tarball 与发布清单对不上（长度、sha256，或它自报的包名/版本不符），已拒绝安装。",
        "err.self-update-integrity.next": "重试一次；仍失败说明发布产物与清单不一致，请到仓库提 issue。",
        "err.self-update-download.title": "下载发布产物失败",
        "err.self-update-download.why": "CDN 在传输中断开或超时，没有拿到完整字节。",
        "err.self-update-download.next": "稍后重试；也可在终端用 dsh plugin add <Release 附件地址> 手动升级。"
      },
      en: {
        "market.title": "Plugin Market",
        "market.version": "Version {version}",
        "market.catalogMeta": "{count} plugins · catalog updated {updated}",
        "market.catalogMetaUnknown": "{count} plugins in the catalog",
        // Crash recovery card (see the CrashBoundary comment: the host's own crash
        // face is an unstyled div with no copy at all).
        "crash.title": "The plugin market failed to render",
        "crash.hint": "This panel threw while rendering and was isolated — the rest of DSH is unaffected. Try again first; if that does not help, reloading the page recovers it.",
        "crash.retry": "Try again",
        "crash.reload": "Reload page",
        "crash.copy": "Copy error details",
        "crash.copied": "Copied",
        "crash.details": "Technical details",
        "tab.discover": "Discover",
        "tab.updates": "Updates",
        "tab.tools": "Tools",
        "health.shortTitle": "Plugin health",
        "health.shortDesc": "Check running state, pending restarts and catalog issues of installed plugins.",
        "health.readOnlyBadge": "Read-only · never auto-fixes",
        "health.idle": "Not checked yet · runs on demand",
        "health.start": "Start check",
        "health.rerun": "Check again",
        "health.summaryWarnings": "{count} warning(s)",
        "health.summaryIssues": "{count} issue(s)",
        "health.unknown": "Check could not complete (unknown is not healthy)",
        "health.staleHint": "Previous result is stale; consider running the check again.",
        "health.staleAfterFail": "This check failed; showing last result (stale, reference only).",
        "health.failHint": "Check failed: {reason}",
        "health.groupError": "Issues ({count})",
        "health.groupWarn": "Warnings ({count})",
        "health.groupInfo": "Info ({count})",
        "health.evidenceLabel": "Evidence: {text}",
        "health.codeLabel": "Show internal code",
        "health.code.unknown": "Other finding",
        "health.code.manager-unavailable": "Plugin manager unavailable",
        "health.code.bundles-read-failed": "Could not read installed plugins",
        "health.code.plugins-read-failed": "Could not read plugin runtime status",
        "health.code.bundle-load-error": "Plugin failed to load",
        "health.code.plugin-fiber-failed": "Plugin runtime component failed",
        "health.code.enabled-but-not-running": "Plugin enabled but not running",
        "health.code.update-source-unverified": "Plugin source unverified",
        "health.code.pending-restart": "Waiting for restart",
        "health.code.catalog-unavailable": "Catalog unavailable",
        "health.code.catalog-stale": "Catalog cache stale",
        "health.code.restore-failed": "Rollback failed",
        "health.code.update-unverified": "Updated version unverified",
        "health.code.manifest-warning": "Manifest declaration issue",
        "export.shortTitle": "Plugin manifest",
        "export.shortDesc": "Migrate third-party plugin lists. Never includes settings, secrets or local paths.",
        "export.downloadShort": "Export list",
        "export.pasteToggle": "Paste manifest JSON",
        "export.hidePaste": "Hide paste box",
        "export.fileInfo": "{name} · {size}",
        "export.replaceFile": "Replace",
        "export.pasteLabel": "Paste manifest JSON",
        "export.fileReadFailed": "Could not read the file. Choose another file or paste JSON directly.",
        "export.errNotObject": "Manifest must be a JSON object.",
        "export.errInvalidJson": "Invalid JSON content. Fix it before comparing.",
        "export.exportFailed": "Export failed. Please try again.",
        "export.duplicatesIgnored": "Ignored {count} duplicate package name(s) (kept the first).",
        "export.runCompareShort": "Compare",
        "export.summaryLine": "{total} in list · {same} identical · {rest} need attention",
        "export.itemVerDiff": "Installed v{cur} · Manifest v{want}",
        "export.itemMatched": "Catalog {id} · manifest v{cur} / catalog v{cat}",
        "export.itemInstalledVer": "Installed v{ver}",
        "export.reasonUnportable": "Local path or private source marked non-portable at export",
        "export.unknownValue": "unknown",
        "export.showMore": "Show more ({count} more)",
        "jobs.copyRecentDiag": "Copy recent job diagnostics",
        "tools.recentOps": "Recent operations",
        "tools.opOk": "Succeeded",
        "tools.opFailed": "Failed",
        "tools.opFailedRollback": "Failed (rolled back)",
        "tools.opRestoreFailed": "Rollback failed",
        "tools.opVersionMismatch": "Version mismatch",
        "tools.opUpdate": "Update",
        "tools.opInstall": "Install",
        "action.refresh": "Refresh catalog",
        "action.retry": "Retry",
        "action.install": "Install",
        "action.installing": "Installing…",
        "action.installed": "Installed",
        "action.update": "Update to {version}",
        "action.updating": "Updating…",
        "action.details": "Details",
        "action.hideDetails": "Hide details",
        "action.working": "Working…",
        "action.copy": "Copy",
        "action.copied": "Copied",
        "action.copyFailed": "Copy failed; select the command manually",
        "action.firstPage": "First page",
        "action.backTop": "Back to top",
        "action.clear": "Clear",
        "search.placeholder": "Search name, author, or description…",
        "search.label": "Search plugins",
        "filter.category": "Category",
        "filter.all": "All",
    "filter.more": "More categories",
    "filter.less": "Fewer categories",
        "filter.sort": "Sort",
        "sort.relevance": "Relevance",
        "filter.source": "Install source",
        "filter.sources": "All sources",
        "filter.archive": "Archive",
        "filter.unknown": "Unknown source",
        "detail.compat": "DSH compatibility",
        "detail.unverified": "Compatibility unknown",
        "detail.range": "Requires DSH {range}",
        "detail.compatHint": "No version range supplied. DSH checks at install time. Unscanned does not mean safe.",
        "detail.version": "Version",
        "detail.changes": "Changes",
        "detail.releases": "View releases",
        "detail.noChanges": "No release notes supplied",
        "detail.checkStatus": "Could not read installation status. Refresh and try again.",
        "detail.ambiguous": "Duplicate catalog ID. Cannot identify an installation target.",
        "detail.mine": "Enable, disable, configure or uninstall in Plugins → Mine.",
        "detail.viewUpdates": "View updates",
        "detail.statusUnknown": "Status unknown",
        "detail.disabled": "Disabled",
        "detail.installedVersion": "Installed {version}",
        "updates.reasonGit": "New version in the same repository, pinned to a commit",
        "updates.reasonNpm": "Newer version of the same npm package",
        "updates.receipts": "Update results",
        "updates.actual": "Now installed {version}",
        "updates.unconfirmed": "Installed version not confirmed",
        "sort.top": "Popular",
        "sort.new": "Newest",
        "sort.downloads": "Most downloaded",
        "sort.name": "Name",
        "list.summary": "{total} results · page {page}/{pages}",
        "list.summaryEmpty": "No results",
        "list.updating": "Updating…",
        "list.empty.title": "No matching plugins",
        "list.empty.body": "Try another keyword, clear the category filter, or refresh the catalog.",
        "list.empty.action": "Clear search and filters",
        "list.notInstallable": "The catalog lists no install source for it",
        "pager.label": "Pagination",
        "pager.prev": "Previous",
        "pager.next": "Next",
        "state.loadingCatalog": "Loading the plugin catalog…",
        "state.loadingHint": "The first load fetches the catalog; it usually takes a second or two.",
        "catalog.stale.title": "Catalog data may be out of date",
        "catalog.stale.body": "The last catalog fetch failed ({reason}), so this is the cache from {updated}. Refresh the catalog before installing.",
        "catalog.stale.noReason": "reason unknown",
        "catalog.stale.refresh": "Refresh catalog",
        "readonly.title": "Read-only mode",
        "readonly.body": "The host provides no pluginManager service, so browsing is all the market can do. Use this page in the DSH desktop app, or run dsh plugin in a terminal.",
        "status.error.title": "Cannot read host status",
        "status.error.body": "The market can still browse the catalog, but cannot tell whether installing is supported.",
        "badge.update": "Update available",
        "updates.staleFailure": "This list was read earlier; the latest read failed: {reason}",
        "pending.title": "This plugin needs install scripts",
        "pending.body": "Before installing {name}, the package manager wants to run these install scripts: {builds}. They run on your machine. Approve to resubmit the install with your approval.",
        "pending.approve": "Allow and install",
        "pending.cancel": "Cancel install",
    "trust.titleInstall": "Confirm install of {name}",
    "trust.titleUpdate": "Confirm update of {name}",
    "trust.loading": "Reading source and preflight info…",
    "trust.source": "Source: ",
    "trust.version": "Version: ",
    "trust.dsh": "Current DSH: ",
    "trust.scanUnscanned": "Not scanned (does not mean safe)",
    "trust.scanNone": "Scanned — no risk patterns found",
    "trust.scanFound": "Scanned — risk patterns found:",
    "trust.scanDate": "Scanned on {date}",
    "trust.inspectUnavailable": "This host does not support pre-install inspection (inspect). Existing host checks still apply.",
    "trust.inspectRegistryOk": "Registry name and version verified",
    "trust.inspectMismatch": "The inspected name or version differs from the catalog. Refresh and try again.",
    "trust.existing": "Already installed. DSH will check the target version and compatibility before updating.",
    "trust.unpinned": "No exact version in the catalog. Check the install source.",
    "trust.inspectRefused": "Host preflight refused: {problem}",
    "trust.inspectFormOnly": "Only source form and host confirmed ({host}); not compatibility- or source-audited.",
    "trust.inspectFailed": "Preflight could not complete ({reason}); not marked as reviewed.",
    "trust.gitWarning": "Git / tarball sources only confirm source form, not compatibility or source review.",
    "trust.confirm": "Install",
    "trust.confirmUpdate": "Update",
    "trust.confirmBatch": "Update selected ({count})",
    "trust.batchTitle": "Confirm selected updates ({count})",
    "trust.batchHint": "Only the items you confirm are updated. An item is skipped if its version or source changes before it runs.",
    "trust.previewFailed": "Could not load install preflight ({reason}). Install is not started automatically; retry or review the author's page first.",
    "updates.targetChanged": "{name}: catalog version or source changed; skipped. Reload and confirm again.",
    "updates.selectRow": "Select item",
    "updates.selectAll": "Select all updates",
    "updates.selectedCount": "{count} selected",
    "action.updateSelected": "Update selected ({count})",
    "updates.retryFailed": "Select failed ({count})",
    "updates.viewProject": "View project",
    "updates.changesTitle": "Open project release page (exact tag not guaranteed)",
    "updates.riskFound": "Risk patterns found",
    "updates.riskNone": "No risk patterns found",
    "updates.pendingRestartNote": "Changes pending restart",
    "snooze.action": "Skip this version",
    "snooze.hint": "Only skips this exact version; newer versions still notify (official manager unaffected)",
    "snooze.groupTitle": "Snoozed versions ({count})",
    "snooze.groupHint": "Snoozed versions are excluded from the badge and bulk updates; newer versions still notify.",
    "snooze.snoozedVersion": "Snoozed v{version}",
    "snooze.restore": "Restore reminder",
    "snooze.manualUpdate": "Update anyway",
    "snooze.done": "Snoozed v{version} of {name}; newer versions will still notify.",
    "snooze.restored": "Reminder restored for {name}.",
    "snooze.confirmPrune": "Confirm delete of {count} stale rules",
    "snooze.noStale": "No stale snooze rules found.",
    "snooze.pruned": "Removed {count} stale snooze rules (other settings kept).",
    "snooze.checkPrune": "Check stale rules",
    "health.checking": "Checking…",
    "health.ok": "No issues found in the sources listed above (not a source-code audit).",
    "health.meta": "profile {profile} · DSH {host} · checked {time}",
    "health.sources": "Sources: {list}",
    "health.suggestion": "Suggested action: {text}",
    "export.compareBtn": "Compare import",
    "export.placeholder": "Paste manifest JSON, or click Choose file below",
    "export.pickFile": "Choose file",
    "export.readOnlyNote": "Read-only comparison only. No packages or settings were changed.",
    "export.cAlready": "Already installed (same version) ({count})",
    "export.cVerDiff": "Version differs ({count})",
    "export.cMatched": "Missing, matched in trusted catalog ({count})",
    "export.cUnknown": "Missing and source unrecognized ({count})",
    "export.cConflict": "Source conflicts ({count})",
    "export.cUnportable": "Non-portable entries ({count})",
    "export.exported": "Exported a manifest of {count} plugins.",
    "export.tooLargeHint": "The manifest file or comparison request exceeds 64 KiB.",
        "notice.installApplied": "Installed {name}",
        "notice.updateRestored": "Update to {name} failed; the previous version was restored.",
        "notice.updateRestoreFailed": "Update to {name} failed and restoring the previous version also failed; run dsh plugin add <name>@<old-version> in a terminal.",
        "notice.installRestart": "Installed {name}; restart DSH to apply",
        "notice.installOverridden": "Installed {name}, but a profile override takes precedence",
        "notice.installCancelled": "The install of {name} was cancelled",
        "notice.installQueued": "{name} is already in the install queue; you will be told when it finishes.",
        "notice.installAlreadyDone": "{name} was just installed; no need to install it again.",
        "notice.installNotQueued": "{name} did not get queued; please retry.",
        "notice.installJobGone": "Could not verify the result for {name}. Check the version under Plugins → My plugins.",
        "notice.installJobGoneButInstalled": "{name} is installed (we lost the job, but it is in the installed list).",
        "jobs.active": "Installing {count}: {names}",
        "jobs.running": "installing",
        "jobs.runningFor": "installing {seconds}s",
        "jobs.phase.checking": "Checking version and compatibility",
        "jobs.phase.removing": "Removing old version (cannot interrupt)",
        "jobs.phase.installing": "Installing new version",
        "jobs.phase.restoring": "Restoring previous version (cannot interrupt)",
        "jobs.phase.cancelling": "Cancelling install…",
        "jobs.phase.applying": "Applying plugin changes…",
        "jobs.attemptHint": " (trying registry {index}/{total})",
        "jobs.copyDiag": "Copy diagnostics",
        "notice.diagCopied": "Redacted diagnostics copied (local paths and tokens removed); you can paste them to the developer.",        "addMenu.marketTitle": "Browse the plugin market",
                "addMenu.marketHint": "Search and install community plugins in the Plugins tab",
        "updates.installedCount": "{count} installed",
    "updates.package": "Package",
    "updates.versions": "Versions",
    "updates.operation": "Action",
    "updates.action": "Update",
        "notice.installDowngrade": "{name} installed at v{installed}, lower than the previous version (downgrade). Do not retry blindly; check the install source in a terminal.",
        "notice.installMirrorLag": "{name} installed at v{installed} (target v{expected}): registry mirror lag or release-age policy kept this version for now. Re-check later.",
        "jobs.cancelLockedHint": "Replacing or restoring plugin files; cannot interrupt to keep dependencies intact",
        "jobs.cancelling": "Cancelling…",
        "notice.installCancelLocked": "Plugin files are being replaced or restored and cannot be interrupted; wait for this step to finish.",
        "jobs.queuedHint": "queued (the host installs one at a time; this starts when the previous finishes)",
        "jobs.cancel": "Cancel",
        "notice.installCancelTooLate": "It already started writing files and cannot be stopped; check the Installed tab once it finishes.",
        "notice.installWarnings": "Installed, with warnings: {warnings}",
        "notice.unknownApplication": "Could not confirm the result (the host replied \"{application}\"); do not treat it as success. Check the host log and retry.",
        "notice.removeApplied": "Removed {name}",
        "notice.removeRestart": "Removed {name}; restart DSH to apply",
        "notice.removeCancelled": "The removal of {name} was cancelled",
        "notice.refreshOk": "Refreshed: {count} plugins",
        "notice.noChange": "This operation made no change (the host may already be running it)",
        "notice.buildsPending": "{name} needs install scripts first; approve them in the banner below",
        "notice.buildsStillPending": "Install scripts remain unapproved: {builds}. The approval banner is back — click \"Allow and install\" once more; if it still fails, set these packages to true under allowBuilds in the profile's pnpm-workspace.yaml.",
        "notice.buildsApproved": "Build scripts approved; continuing the install of {name}",
        "notice.selfUpdateFailed": "The plugin market update failed (target v{version}). Nothing took effect; retry later, or upgrade in a terminal with the command from the release page.",
        "notice.selfUpdateRestored": "The plugin market update did not take effect; the previous version was restored (target v{version}).",
        "notice.selfUpdateRestoreFailed": "The plugin market update failed and restoring the previous version also failed; run dsh plugin add deepseek-harness-market@<old-version> in a terminal.",
        "notice.selfUpdatePendingBuilds": "The plugin market update needs install script approval first: {builds}.",
        "pending.selfTitle": "The plugin market self-update needs install scripts",
        "pending.selfApprove": "Allow and update the market",
        "notice.selfUpdateCancelled": "The plugin market update was cancelled (target v{version}).",
        "error.label.what": "What happened",
        "error.label.why": "Why",
        "error.label.next": "What to do now",
        "error.label.detail": "Server message",
        "error.label.hint": "Suggestion",
        "err.unknown.title": "The request did not complete",
        "err.unknown.why": "The market endpoint returned an unexpected result.",
        "err.unknown.next": "Retry; if it keeps failing, check the host log.",
        "err.file-locked.title": "Plugin files are in use",
        "err.file-locked.why": "The running DSH holds this plugin's files open, so pnpm cannot replace the directory (EPERM / access denied).",
        "err.file-locked.next": "Quit DSH completely (including the tray), reopen it and update again; if it still fails, the plugin directory is damaged — uninstall and reinstall it.",
        "err.file-locked.row": "In use by DSH — quit and retry",
        "err.registry-unreachable.title": "Cannot reach the npm registry",
        "err.registry-unreachable.why": "pnpm could not reach the npm registry it is configured with while downloading (registry.npmjs.org frequently times out or is reset from some networks). The catalog is fetched through a mirror, which is why browsing and clicking work but the download fails — they do not use the same channel.",
        "err.registry-unreachable.next": "Configure a working mirror for this profile: create .npmrc in the profile directory (DSH_HOME/profiles/<profile>, typically %USERPROFILE%\\.dsh\\profiles\\<profile> on Windows) containing registry=https://registry.npmmirror.com, then quit DSH completely (including the tray) and retry.",
        "err.registry-unreachable.row": "npm registry unreachable — configure a mirror",
        "err.supply-chain.title": "Blocked by a supply-chain policy (not a network problem)",
        "err.supply-chain.why": "pnpm 11 enforces a 24-hour release cool-off by default: the lockfile contains a package published less than 24 hours ago, so pnpm rejects the whole lockfile as a safety policy. The trailing UND_ERR_DESTROYED / \"Will retry\" lines are a consequence, not the cause — pnpm abandons the download once verification fails. So configuring a mirror or switching registries will not help.",
        "err.supply-chain.next": "Either wait for that package to age past 24 hours, or add it to minimumReleaseAgeExclude in the profile's pnpm-workspace.yaml (e.g. `- dsh-context@0.65.0`). Note that pnpm honours only the FIRST rule for a given name (it returns on the first match) and it also appends the triggering version to the END of the list — so several exact-version rules, or a single version-union rule, only work once: the next append is shadowed by the first match again. To exempt a package permanently when it is specified with a caret range, use the bare name (`- dsh-context`, allowing all its versions); that form cannot be broken by a later append. Quit DSH completely after changing it, then retry.",
        "err.supply-chain.row": "Blocked by the 24-hour release cool-off — see details",
        "err.network.title": "Cannot reach the host market endpoint",
        "err.network.why": "The request from the browser to the local host failed; the host may have exited or the connection is blocked.",
        "err.network.next": "Make sure the DSH window is still running, then retry.",
        "err.no-fetch.title": "This environment has no fetch",
        "err.no-fetch.why": "The browser exposes no request API, so the market cannot read the catalog.",
        "err.no-fetch.next": "Open this page in the DSH desktop app or a current browser.",
        "err.badResponse.title": "The host returned an unrecognized response",
        "err.badResponse.why": "The endpoint did not return the market's JSON (HTTP {status}); a proxy or an older host may be intercepting it.",
        "err.badResponse.next": "Retry; if it keeps failing, restart DSH or check for a reverse proxy.",
        "err.catalog-unavailable.title": "The plugin catalog is temporarily unavailable",
        "err.catalog-unavailable.why": "No cached catalog exists and this fetch failed too.",
        "err.catalog-unavailable.next": "Retry with Refresh catalog in a moment, and check that this machine can reach awesome-dsh-plugin.com.",
        "err.catalog-timeout.title": "The catalog source timed out",
        "err.catalog-timeout.why": "The catalog source did not respond in time (about 15 seconds for a mirror, 30 for the official source).",
        "err.catalog-timeout.next": "Retry with Refresh catalog later; nothing else is affected.",
        "err.manager-unavailable.title": "The host has no plugin management service",
        "err.manager-unavailable.why": "This DSH runtime provides no pluginManager, so the market cannot install or remove plugins.",
        "err.manager-unavailable.next": "Use this page in the DSH desktop app, or run dsh plugin --profile <profile> add <package> in a terminal.",
        "err.not-in-catalog.title": "This plugin is not in the catalog",
        "err.not-in-catalog.why": "For safety the market only installs plugins listed in the catalog.",
        "err.not-in-catalog.next": "Pick a catalog plugin, or install this package manually in a terminal.",
        "err.install-failed.title": "The install did not finish",
        "err.install-failed.why": "The host failed while installing, usually because the package is missing, the network is unreachable, or the version is incompatible.",
        "err.install-failed.next": "Read the server message below, fix it, then retry, or install manually in a terminal.",
        "err.remove-failed.title": "The removal did not finish",
        "err.remove-failed.why": "The host failed to remove the package; something may still be using it.",
        "err.remove-failed.next": "Close the session or window using it and retry, or run dsh plugin remove in a terminal.",
        "err.toggle-failed.title": "The enabled state did not change",
        "err.toggle-failed.why": "The host did not complete this switch operation.",
        "err.toggle-failed.next": "Retry; if the host manages this row, change it on the settings page.",
        "err.not-allowed.title": "The host rejected this operation",
        "err.not-allowed.why": "Host infrastructure manages this plugin, so the market cannot toggle or remove it.",
        "err.not-allowed.next": "Follow the server message below and use a terminal or the settings page.",
        "err.cross-origin.title": "The cross-site guard rejected the request",
        "err.cross-origin.why": "The market endpoint only accepts requests from this page.",
        "err.cross-origin.next": "Retry from this page; do not call the endpoint from another site or script.",
        "err.bad-request.title": "The request parameters were rejected",
        "err.bad-request.why": "The parameters the market sent do not match what the host expects.",
        "err.bad-request.next": "Retry once; if it still fails, the plugin and host versions may not match, so update deepseek-harness-market.",
        "err.method-not-allowed.title": "The request method is not allowed",
        "err.method-not-allowed.why": "This address does not accept the current method, which usually means the host routes are older.",
        "err.method-not-allowed.next": "Restart DSH so plugin and host load together, then retry.",
        "err.not-found.title": "The market endpoint does not exist",
        "err.not-found.why": "The host registered no /plugin-market route, so the plugin may not have loaded.",
        "err.not-found.next": "Check that the plugin is enabled, then restart DSH.",
        "err.internal.title": "The host failed internally",
        "err.internal.why": "The market route threw on the server side.",
        "err.internal.next": "Retry; if it keeps failing, check the host log.",
        "err.restart-failed.title": "The restart did not start",
        "err.restart-failed.why": "The host could not launch the restart helper; DSH is still running its original process (it did not exit halfway).",
        "err.restart-failed.next": "Check the deepseek-harness-market entries in the host log; if it keeps failing, restart DSH yourself.",
        "err.restart-unsupported.title": "One-click restart is unavailable in the desktop app",
        "err.restart-unsupported.why": "This host is a child of the desktop shell, and the shell holds the app's single-instance lock. A replacement launched from here is refused by that lock and exits silently — leaving the whole app closed with nothing to bring it back.",
        "err.restart-unsupported.next": "Restart through the shell itself: close the app window and open it again, or restart DSH manually as the page suggests.",
        "err.aborted.title": "The request was cancelled",
        "err.aborted.why": "You switched tabs or started a new search, so the earlier request is no longer needed.",
        "err.aborted.next": "Nothing to do; just continue.",
        "err.already-installed.title": "This plugin is already installed",
        "err.already-installed.why": "The host found the dependency already in the profile and refused a duplicate install. Nothing is broken.",
        "err.already-installed.next": "Check the Installed tab for its version; to upgrade, use \"Update to x.y.z\" on that row.",
        "err.incompatible-version.title": "This plugin is incompatible with your DSH version",
        "err.incompatible-version.why": "The plugin's declared host range does not include the DSH you are running, so installing it would fail at runtime.",
        "err.incompatible-version.next": "Upgrade DSH first, or add a version exemption for this plugin if you know it works.",
        "err.invalid-spec.title": "The install spec is malformed",
        "err.invalid-spec.why": "The host cannot parse this spec into any executable install method.",
        "err.invalid-spec.next": "Copy the exact command from the catalog's install command or the detail view.",
        "err.not-bundle.title": "This package is not a DSH plugin",
        "err.not-bundle.why": "The package installed, but its package.json has no dsh.bundle entry, so the host has nothing to mount.",
        "err.not-bundle.next": "Make sure you are installing the plugin package, not one of its dependencies or a similarly named package.",
        "err.stale-approval.title": "The approval expired — try again",
        "err.stale-approval.why": "pnpm did not write the build placeholder last round, so the host no longer considers this approval valid.",
        "err.stale-approval.next": "Click \"Allow and install\" once more; the second attempt usually hits the placeholder pnpm just wrote.",
        "err.bundle-in-use.title": "This plugin is currently in use",
        "err.bundle-in-use.why": "Running plugins reference it, so stopping it now would cut them off mid-operation.",
        "err.bundle-in-use.next": "Stop the plugins that use it first, or restart DSH and retry.",
        "err.ambiguous-install.title": "Cannot tell which package to install",
        "err.ambiguous-install.why": "This install pulled in several bundles and the host cannot decide which one you meant.",
        "err.ambiguous-install.next": "Retry with the explicit npm name or repository URL from the catalog; the market will not guess.",
        "err.unknown-plugin.title": "The host does not know this plugin",
        "err.unknown-plugin.why": "There is no such entry in the profile — it may have been removed, or the name differs.",
        "err.unknown-plugin.next": "Refresh the catalog and check the Installed tab to confirm it is still there.",
        "err.stop-profile.title": "The profile must be stopped first",
        "err.stop-profile.why": "This operation requires the profile to be idle, but a process is currently holding it.",
        "err.stop-profile.next": "Close the DSH window using this profile, then retry.",
        "err.management-required.title": "Managed by host infrastructure",
        "err.management-required.why": "It is part of the current profile, so the market cannot change it directly.",
        "err.management-required.next": "Use the dsh plugin CLI, or edit the profile's bundle configuration.",
        "err.not-removable.title": "The host does not allow removing this package",
        "err.not-removable.why": "The host reports removable=false: it is not owned by the profile, and removing it would break the current composition.",
        "err.not-removable.next": "Leave it as is; if you really must remove it, use the dsh plugin CLI.",
        "err.operation-error.title": "The host failed while performing this operation",
        "err.operation-error.why": "The host failed at execution time (commonly a non-zero pnpm exit).",
        "err.operation-error.next": "Read the diagnostic below (it contains the pnpm error), fix the cause, then retry.",
        "capability.fs-read": "File read",
        "capability.fs-write": "File write",
        "capability.network": "Network access",
        "capability.env": "Environment variables",
        "capability.shell": "Shell execution",
        "capability.credentials": "Credential access",
        "capability.llm": "Model calls",
        "capability.host-runtime": "Host runtime",
        "capability.dynamic-code": "Dynamic code",
        "capability.subagent": "Subagents",
        "capability.other": "Other capability",
        "detail.description": "Description",
        "detail.capabilities": "Capabilities",
        "detail.capabilitiesNotScanned": "Not scanned (the catalog has no capability record for this plugin; that does not mean it is safe)",
        "detail.redLines": "Risk flags",
        "detail.redLinesNone": "Scanned, no risk patterns found",
        "detail.redLinesCheckedAt": "Checked {date}",
        "detail.screenshots": "Screenshots",
        "detail.screenshotsAlt": "Screenshot {index} of {name}",
        "detail.screenshotFailed": "Image failed to load — open original",
        "detail.screenshotZoom": "Click to view full screen",
        "detail.screenshotOpen": "Open original in browser",
        "action.closeDetails": "Close details",
        "detail.tarball": "Prebuilt tarball",
        "detail.downloadsRange": "Last 30 days ({start} ~ {end})",
        "detail.links": "Links",
        "detail.repo": "Repository",
        "detail.page": "Catalog page",
        "detail.command": "Install command",
        "detail.added": "Added",
        "meta.stars": "★ {count}",
        "meta.downloads": "↓ {count}",
        "meta.downloadsNoData": "↓ No download data",
        // Must differ from the left button's "Re-check plugins": two black buttons with the
        // same label are indistinguishable.
        // Transient success state: without it the button jumps back to its idle label and the
        // user never sees that the install actually finished.
        "action.selfDone": "Updated",
        "action.updateSelf": "Update to {version}",
        "action.updatingSelf": "Updating…",
        "self.available": "New version v{version} available",
        "action.updateAllCount": "Update all ({count})",
        "updates.checking": "Checking for updates…",
        "updates.cached": "Showing cached results. Refresh the catalog to check for newer versions.",
        "updates.unknown": "Could not verify versions for {count} plugin(s): {names} (not in catalog or source unreachable; check official Plugins page).",
    "updates.unknownNoName": "other packages",
        "updates.blocked": "{count} plugins need manual updates.",
        "updates.gitBlocked": "Git updates require a full commit from the same repository.",
        "notice.batchOther": "Cancelled {cancelled}, skipped {skipped}, unverified {unknown}.",
        "updates.title": "Plugin updates",
        "updates.entryBadge": "{count} plugins can update",
        "updates.subtitle": "{count} available update(s)",
        "updates.subtitleEmpty": "No automatic updates available",
        "updates.batchProgress": "Updating {done}/{total}…",
        "updates.loading": "Reading installed plugins…",
        "updates.failed.title": "The update list is unavailable",
        "updates.failed.body": "Reading the installed list failed: {reason}. Try again later.",
        "updates.noCatalog.title": "The catalog is not ready",
        "updates.noCatalog.body": "Deciding whether a newer version exists needs the catalog: refresh it and try again.",
        "updates.failed": "{name} failed to update",
        "notice.updatesFound": "{count} plugins have a newer version.",
        "notice.updateAllStart": "Updating {count} plugins…",
        "notice.updateAllDone": "Done: {ok} succeeded, {fail} failed.",
        "notice.updateAllNone": "Nothing to update.",
        "notice.installBusy": "{name} is already installing/updating; skipped.",
        "notice.installLive": "Installed {name}, and it is running.",
        "notice.installHotMounted": "Installed {name} and mounted it into the running DSH — no restart needed.",
        "notice.installHotMountFailed": "Installed {name}, but it could not be hot-mounted ({reason}) — restart DSH to apply.",
        "notice.installLiveMismatch": "Installed {name}, but what landed is v{installed} (the catalog said v{expected}) — the source may be lagging; recheck after a restart.",
        "notice.installInert": "The install finished, but {name} never appeared in the plugin load list: it may not be a bundle package (a plain npm package got installed).",
        "notice.installBroken": "{name} was installed, but the host reports it failed to load. Expand it for the server detail, or disable it and investigate first.",
        "notice.installDisabled": "{name} was installed but is disabled; enable it on the “Installed” tab.",
        "notice.installUnknown": "Installed {name}, but the load state could not be read back, so it is unconfirmed whether it is running.",
        "notice.updatesNone": "No automatic updates available.",
        "notice.selfCurrent": "The plugin market is up to date (v{version}).",
        "notice.selfUpdated": "The plugin market was updated to v{version}; the new code applies after DSH restarts.",
        "notice.restartQueued": "DSH is restarting; the page recovers on its own once the host is back.",
        "notice.restartTimeout": "The host has not come back yet: refresh the page to check, or restart DSH yourself.",
        "restart.bannerTitle": "Changes pending a restart",
        "restart.bannerBody": "An update (a plugin or the market itself) has written the new code to disk, but the host process is still running the old code. Restart DSH to apply it.",
        "restart.manualBody": "The update has written the new code to disk, but the host process is still running the old code. One-click restart is unavailable in this environment. Close and reopen the app, or restart DSH yourself, to apply the new code.",
        // v1.3.0: "one-click restart is unavailable" has four distinct causes, and the
        // next step differs for each — collapsing them into one sentence sends the user
        // to try something that cannot work (there is no window to close under systemd).
        // The host half reports which one via `restart.reason`.
        "restart.manualBody.desktop": "The update has written the new code to disk, but the host process is still running the old code. One-click restart is unavailable in the desktop app: the shell holds the app's single-instance lock, so a replacement launched from here is refused and exits silently — leaving the whole app closed with nothing to bring it back. Close the app window and open it again to apply the new code.",
        "restart.manualBody.systemd": "The update has written the new code to disk, but the host process is still running the old code. This host is a systemd service, so one-click restart is unavailable: systemd's default KillMode=control-group takes the restart helper down with the unit, and the service does not come back. Restart it with systemctl restart <unit>.",
        "restart.manualBody.inspector": "The update has written the new code to disk, but the host process is still running the old code. A debugger is attached (--inspect), and a one-click restart would cut the debug session, so the button is not offered. Detach the debugger and the button returns, or restart DSH manually.",
        "restart.manualBody.disabled": "The update has written the new code to disk, but the host process is still running the old code. This profile explicitly disabled restart (allowRestart: false under config). Set it back to true or remove it and restart DSH to get the button back; for now, restart DSH manually.",
        "restart.manualBody.unreachable": "The update has written the new code to disk, but the host process is still running the old code. One-click restart only accepts requests made directly from a local page, and this request came through a reverse proxy. Restart with your deployment tooling, or open the DSH page on this machine and press Restart DSH there.",
        "restart.title": "Restart DSH right now: replies still streaming will be cut off, and the desktop app reopens its window.",
        "restart.busy": "A write is in progress (install / update / toggle). Wait for it to finish before restarting — otherwise that change may only land half-way.",
        "action.restart": "Restart DSH",
        "action.restarting": "Restarting…",
        "restartAsk.title": "Restart DSH so the new code takes effect",
        "restartAsk.body": "Installed: {names}. The host process is still running the old code; the change applies after a restart.",
        "restartAsk.bodyMarket": "The plugin market itself was updated to v{version}. The new code applies after a restart.",
        "restartAsk.now": "Restart now",
        "restartAsk.later": "Restart later",
        "restartAsk.hint": "Restarting cuts off replies that are still streaming; with “Restart later” you can restart any time from the banner at the top.",
        "restartAsk.restarting": "Restarting DSH — this page recovers on its own…",
        "restartAsk.listMore": "and {count} more",
        "err.self-update-unavailable.title": "No update channel answered",
        "err.self-update-unavailable.why": "None of the jsDelivr and GitHub sources returned a usable version; this machine may not reach them.",
        "err.self-update-unavailable.next": "Try again later, or upgrade in a terminal with dsh plugin add <release asset URL>.",
        "err.self-update-integrity.title": "Artifact verification failed",
        "err.self-update-integrity.why": "The downloaded tarball does not match the published manifest (length, sha256, or the name/version it declares), so the install was refused.",
        "err.self-update-integrity.next": "Retry once; if it keeps failing the published artifact and manifest disagree — please open an issue.",
        "err.self-update-download.title": "Downloading the artifact failed",
        "err.self-update-download.why": "The CDN dropped the connection or timed out before the full bytes arrived.",
        "err.self-update-download.next": "Try again later, or upgrade in a terminal with dsh plugin add <release asset URL>."
      }
    };

    // ───────────────────────────── 语言与全局订阅 ─────────────────────────────
    // 组件要跟随宿主语言即时切换，但组件拿不到 ctx，所以语言放在模块级，
    // apply 里把 locale 服务的变化广播给已挂载的组件。
    var ACTIVE_LOCALE = "zh";
    var changeListeners = [];
    /**
     * 官方 locale 快照里的语言定义（`LocaleDefinition[]`）。语言要**跟随官方 harness**，
     * 而官方的渲染语义是「沿 active 语言**声明的 fallback 链**下探，且链必须终止于 en」
     * （见 dsh-client-locale 的 addLanguage 契约）。这里存一份只为了照同一条链下探，
     * 不自己发明第二套规则。
     */
    var LOCALE_DEFINITIONS = null;

    /** 语言标签的主子标签：`zh-Hans-CN` → `zh`。 */
    function localeBase(value) {
      return String(value || "").toLowerCase().split(/[-_]/)[0];
    }

    /** 市场**有字典**的语言只有这两个；别的语言不能假装有。 */
    function shippedLocale(value) {
      var base = localeBase(value);
      if (base === "en") return "en";
      if (base === "zh") return "zh";
      return null;
    }

    /**
     * 把官方语言 id 收敛成市场实际有字典的那一个。
     *
     * 旧实现是「非英语一律当中文」，**无视官方 fallback 链**：官方今天只发 zh/en 所以看不出，
     * 但 addLanguage 允许第三方语言包（例如 ja 的 fallback 是 en），那种情况下市场会硬显示
     * 中文，而官方自己会回退到英文——同一屏上两种语言。现在改成照官方的链下探：
     * active 自身命中（含 zh-Hans 这类变体）就用它，否则沿 fallback 走，首个我们有字典的赢；
     * 整条链都没有就落到 en——那是官方契约里明的链尾，不是我们猜的。
     */
    function normalizeLocale(value, definitions) {
      var direct = shippedLocale(value);
      if (direct) return direct;
      var byId = {};
      var list = Array.isArray(definitions) ? definitions : (Array.isArray(LOCALE_DEFINITIONS) ? LOCALE_DEFINITIONS : []);
      for (var i = 0; i < list.length; i++) {
        if (list[i] && typeof list[i].id === "string") byId[list[i].id.toLowerCase()] = list[i];
      }
      var cursor = String(value || "").toLowerCase();
      // 链是外部数据（第三方语言包声明的），加保护上限避免环状定义把这里挂住。
      for (var hop = 0; cursor && hop < 16; hop++) {
        var entry = byId[cursor];
        if (!entry) break;
        var fallback = entry.fallback === undefined || entry.fallback === null ? "" : String(entry.fallback).toLowerCase();
        var hit = shippedLocale(fallback);
        if (hit) return hit;
        cursor = fallback;
      }
      return "en";
    }

    function publishChange() {
      var listeners = changeListeners.slice();
      for (var i = 0; i < listeners.length; i++) {
        try {
          listeners[i]();
        } catch (listenerError) {
          // 命名单个订阅者失败：一个组件的问题不能让其余订阅者停在旧语言或旧选中态。
        }
      }
    }

    function subscribeChange(listener) {
      changeListeners.push(listener);
      return function () {
        var at = changeListeners.indexOf(listener);
        if (at >= 0) changeListeners.splice(at, 1);
      };
    }

    function setActiveLocale(value, definitions) {
      if (Array.isArray(definitions)) LOCALE_DEFINITIONS = definitions;
      var next = normalizeLocale(value, definitions);
      if (next === ACTIVE_LOCALE) return;
      ACTIVE_LOCALE = next;
      publishChange();
    }

    function detectLocale() {
      try {
        var language = typeof navigator !== "undefined" && navigator.language ? navigator.language : "";
        return String(language).toLowerCase().indexOf("zh") === 0 ? "zh" : "en";
      } catch (detectError) {
        return "zh";
      }
    }

    function t(key, vars) {
      var table = STRINGS[ACTIVE_LOCALE] || STRINGS.zh;
      var value = table[key];
      if (value === undefined) value = STRINGS.zh[key];
      if (value === undefined) return key;
      if (!vars) return value;
      return String(value).replace(/\{(\w+)\}/g, function (match, name) {
        var replacement = vars[name];
        return replacement === undefined || replacement === null ? match : String(replacement);
      });
    }

    // 组件用这个 hook 在语言或入口可用性变化时重渲染。
    function useChangeTick() {
      var state = React.useState(0);
      var bump = state[1];
      React.useEffect(function () {
        return subscribeChange(function () {
          bump(function (n) { return n + 1; });
        });
      }, []);
      return ACTIVE_LOCALE;
    }

    // ───────────────────────────── 格式化 ─────────────────────────────
    function formatCount(value) {
      var number = Number(value);
      if (!isFinite(number)) return value === undefined || value === null ? "" : String(value);
      if (number >= 10000) return (Math.round(number / 100) / 10) + "k";
      return String(number);
    }

    function formatDate(value) {
      return typeof value === "string" && value ? value : "";
    }

    function categoryLabel(categoriesById, id) {
      var entry = categoriesById && categoriesById[id];
      if (!entry) return id || "";
      return (ACTIVE_LOCALE === "en" ? entry.en : entry.zh) || entry.zh || entry.en || id;
    }

    function capabilityLabel(token) {
      var key = "capability." + String(token);
      var label = t(key);
      return label === key ? String(token) : label;
    }

    function descriptionText(description) {
      if (!description) return "";
      if (typeof description === "string") return description;
      if (ACTIVE_LOCALE === "en") return description.en || description.zh || "";
      return description.zh || description.en || "";
    }

    // ───────────────────────────── 请求与错误 ─────────────────────────────
    // 错误对象带 code / message / hint：组件按 §1 的三段文案渲染，而不是只显示一句“失败了”。
    function marketError(code, message, hint, extra) {
      var error = new Error(message || t("err.unknown.title"));
      error.name = "MarketError";
      error.code = code || "unknown";
      error.hint = hint || "";
      if (extra) {
        if (extra.diagnostic) error.diagnostic = extra.diagnostic;
        if (extra.status !== undefined) error.status = extra.status;
        if (extra.incompatible !== undefined) error.incompatible = extra.incompatible;
        if (extra.restored === true) error.restored = true;
        if (extra.restoreFailed === true) error.restoreFailed = true;
      }
      return error;
    }

    function codeForStatus(status) {
      if (status === 403) return "cross-origin";
      if (status === 404) return "not-found";
      if (status === 405) return "method-not-allowed";
      if (status === 502) return "catalog-unavailable";
      if (status === 504) return "catalog-timeout";
      if (status >= 400 && status < 500) return "bad-request";
      return "internal";
    }

    /**
     * 「正文不是市场约定的 JSON」用哪个错误码。
     *
     * 不能直接复用 codeForStatus：HTTP 200 加上一段 HTML 正文（反向代理、运营商劫持、
     * 登录页）在 codeForStatus 里落到 `internal`，于是错误块说「宿主内部出错 / 看宿主日志」——
     * 明明是被代理拦了。`err.badResponse.*` 三段文案就是为这种情况写的（「可能被代理或
     * 旧版本宿主拦截」），早先却没有任何地方产生 `badResponse` 这个码，成了死文案。
     */
    function codeForBadBody(status) {
      if (status >= 400) return codeForStatus(status);
      return "badResponse";
    }

    /**
     * 把**孤立代理项**（unpaired surrogate）换成 U+FFFD。
     *
     * 为什么必须有：`encodeURIComponent` 遇到孤立代理项会**抛 URIError: URI malformed**。
     * 而 search 框的值来自系统剪贴板——上游程序把 emoji 从中间截断就会留下半个代理对
     * （实测 Edge 里粘贴 `"abc\uD83D"` 会原样进入输入框，`encodeURIComponent` 立刻抛错）。
     * 抛错点在 `commitQueryInput → loadCatalog → catalog useEffect` 里，**没有 try/catch**，
     * 而整个 bundle 也没有 error boundary，于是 React 会把市场面板整棵子树卸载——
     * 用户只是在搜索框里粘贴了一下，市场页就空白了。
     * 孤立代理项在 URL 里本来也无法表示，替换掉比抛错/useless 空白更合理。
     * （普通输入与浏览器 maxlength 不会产生孤立代理项，只有剪贴板/上游数据会。）
     */
    function sanitizeUrlText(value) {
      var text = String(value);
      var needsWork = false;
      for (var i = 0; i < text.length; i += 1) {
        var code = text.charCodeAt(i);
        if (code >= 0xD800 && code <= 0xDFFF) {
          // 高代理项必须紧跟着低代理项才成对；否则就是孤立代理项。
          if (code <= 0xDBFF && i + 1 < text.length) {
            var next = text.charCodeAt(i + 1);
            if (next >= 0xDC00 && next <= 0xDFFF) { i += 1; continue; }
          }
          needsWork = true;
          break;
        }
      }
      if (!needsWork) return text;
      var out = "";
      for (var j = 0; j < text.length; j += 1) {
        var unit = text.charCodeAt(j);
        if (unit >= 0xD800 && unit <= 0xDBFF) {
          var low = j + 1 < text.length ? text.charCodeAt(j + 1) : -1;
          if (low >= 0xDC00 && low <= 0xDFFF) { out += text[j] + text[j + 1]; j += 1; continue; }
          out += "\uFFFD";
          continue;
        }
        if (unit >= 0xDC00 && unit <= 0xDFFF) { out += "\uFFFD"; continue; }
        out += text[j];
      }
      return out;
    }

    function appendParam(parts, key, value) {
      if (value === undefined || value === null || value === "") return;
      parts.push(encodeURIComponent(sanitizeUrlText(key)) + "=" + encodeURIComponent(sanitizeUrlText(value)));
    }

    /**
     * OPT-3：合并并发的 /install-jobs 请求。
     * 多个 awaitJob 轮询器与顶部队列条的 trackJobs 可能在同一时刻各发一次 GET；
     * 把在飞的那一个 Promise 共享出去，N 路并发只产生一次 HTTP。
     */
    function fetchInstallJobsShared(api) {
      if (fetchInstallJobsShared.inflight) return fetchInstallJobsShared.inflight;
      var pending = Promise.resolve().then(function () { return api.installJobs(); });
      fetchInstallJobsShared.inflight = pending.then(function (value) {
        fetchInstallJobsShared.inflight = null;
        return value;
      }, function (error) {
        fetchInstallJobsShared.inflight = null;
        throw error;
      });
      return fetchInstallJobsShared.inflight;
    }

    function requestJSON(path, options) {
      var opts = options || {};
      if (typeof fetch !== "function") {
        return Promise.reject(marketError("no-fetch", t("err.no-fetch.title"), t("err.no-fetch.next")));
      }
      var init = {
        method: opts.method || "GET",
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store"
      };
      if (opts.signal) init.signal = opts.signal;
      if (opts.body !== undefined) {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(opts.body);
      }
      return fetch(API_PREFIX + path, init).then(function (response) {
        return response.text().then(function (raw) {
          var payload = null;
          if (raw) {
            try {
              payload = JSON.parse(raw);
            } catch (parseError) {
              payload = null;
            }
          }
          if (!payload || typeof payload !== "object") {
            var shapeCode = codeForBadBody(response.status);
            throw marketError(
              shapeCode,
              t("err.badResponse.title"),
              t("err." + shapeCode + ".next"),
              { status: response.status }
            );
          }
          if (payload.ok !== true) {
            var info = payload.error && typeof payload.error === "object" ? payload.error : {};
            var code = info.code || codeForStatus(response.status);
            throw marketError(
              code,
              info.message || t("err.unknown.title"),
              info.hint || "",
              {
                diagnostic: info.diagnostic,
                status: response.status,
                incompatible: info.incompatible,
                // 自更新回装（HTTP 200 + ok:false）靠这两个字段走专属提示，不能丢。
                ...(payload.restored === true ? { restored: true } : {}),
                ...(payload.restoreFailed === true ? { restoreFailed: true } : {})
              }
            );
          }
          return payload;
        });
      }, function (cause) {
        if (cause && (cause.name === "AbortError" || cause.code === 20)) {
          var aborted = marketError("aborted", t("err.aborted.title"), t("err.aborted.next"));
          aborted.aborted = true;
          throw aborted;
        }
        throw marketError("network", t("err.network.title"), t("err.network.next"));
      });
    }

    var api = {
      status: function (signal) {
        return requestJSON("/status", { signal: signal });
      },
      catalog: function (params, signal) {
        var parts = [];
        appendParam(parts, "query", params.query);
        appendParam(parts, "category", params.category);
        if (params.source && params.source !== "all") appendParam(parts, "source", params.source);
        appendParam(parts, "sort", params.sort);
        appendParam(parts, "page", params.page);
        appendParam(parts, "pageSize", params.pageSize);
        if (params.installed) appendParam(parts, "installed", 1);
        if (params.updates) appendParam(parts, "updates", 1);
        return requestJSON("/catalog" + (parts.length ? "?" + parts.join("&") : ""), { signal: signal });
      },
      installed: function (signal) {
        return requestJSON("/installed", { signal: signal });
      },
      // 写操作不接 signal：中断一个已经发出去的安装只会让宿主状态不明，
      // 组件改为在卸载后忽略结果（mountedRef）。
      install: function (body) {
        return requestJSON("/install", { method: "POST", body: body });
      },
      // 异步安装（v1.3.5）：同一路径 + `async:true`，立刻回 202 + job。
      targetPreview: function (body, signal) {
        return requestJSON("/install-preview", { method: "POST", body: body, signal: signal });
      },
      installAsync: function (body) {
        var payload = {};
        var keys = Object.keys(body || {});
        for (var i = 0; i < keys.length; i++) payload[keys[i]] = body[keys[i]];
        payload.async = true;
        return requestJSON("/install", { method: "POST", body: payload });
      },
      installJobs: function (signal) {
        return requestJSON("/install-jobs", { signal: signal });
      },
      cancelInstallJob: function (id) {
        return requestJSON("/install-jobs/cancel", { method: "POST", body: { id: id } });
      },
      installJobDiagnostics: function (id) {
        return requestJSON("/install-jobs/diagnostics" + (id ? "?id=" + encodeURIComponent(id) : ""));
      },
      remove: function (name) {
        return requestJSON("/remove", { method: "POST", body: { name: name } });
      },
      toggle: function (body) {
        return requestJSON("/toggle", { method: "POST", body: body });
      },
      refresh: function (signal) {
        return requestJSON("/refresh", { method: "POST", body: {}, signal: signal });
      },
      selfUpdate: function (force, signal) {
        return requestJSON("/self-update" + (force ? "?force=1" : ""), { signal: signal });
      },
      exportManifest: function () {
        return requestJSON("/export-manifest");
      },
      compareManifest: function (manifest, signal) {
        return requestJSON("/compare-manifest", { method: "POST", body: { manifest: manifest }, signal: signal });
      },
      health: function (signal) {
        return requestJSON("/health", { signal: signal });
      },
      updateSnooze: function (body) {
        return body === undefined || body === null
          ? requestJSON("/update-snooze")
          : requestJSON("/update-snooze", { method: "POST", body: body });
      },
      saveMarketPrefs: function (body) {
        return requestJSON("/market-prefs", { method: "POST", body: body });
      },
      applySelfUpdate: function (body) {
        return requestJSON("/self-update", { method: "POST", body: body || {} });
      },
      restart: function () {
        return requestJSON("/restart", { method: "POST", body: {} });
      }
    };

    function newRequestId() {
      return "pm-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
    }

    var ERROR_PREFIXES = {
      "network": true,
      "no-fetch": true,
      "badResponse": true,
      "catalog-unavailable": true,
      "catalog-timeout": true,
      "manager-unavailable": true,
      "not-in-catalog": true,
      "install-failed": true,
      "remove-failed": true,
      "toggle-failed": true,
      "not-allowed": true,
      "cross-origin": true,
      "self-update-unavailable": true,
      "self-update-integrity": true,
      "self-update-download": true,
      "restart-failed": true,
      "restart-unsupported": true,
      "bad-request": true,
      "method-not-allowed": true,
      "not-found": true,
      "internal": true,
      "aborted": true,
      // ── 宿主 plugin-manager 的 12 个 code（v1.3.0 补齐）────────────────────
      // 从 app.asar 里枚举 ManagementFailure 得到，会经 projectChangeError 原样透传。
      // 不登记它们 ⇒ errorCopy 走 err.unknown 兜底 ⇒ 用户看到「宿主拒绝了这个操作」。
      // 实测触发路径：装一个已装过的包，宿主回 already-installed，界面却只说「拒绝」。
      "already-installed": true,
      "ambiguous-install": true,
      "bundle-in-use": true,
      "incompatible-version": true,
      "invalid-spec": true,
      "management-required": true,
      "not-bundle": true,
      "not-removable": true,
      "operation-error": true,
      "stale-approval": true,
      "stop-profile": true,
      "unknown-plugin": true,
      "unexpected-package": true
    };

    /**
     * 识别「文件被占用」类失败（EPERM / EACCES / EBUSY / 拒绝访问）。
     * dsh-market 把 pnpm 的 ERR_PNPM_EPERM 归类为 windows-file-locked 并给可操作回执
     * （运行中的宿主占着文件，完全退出后重试）；这里做同样的识别——否则用户只会看到
     * 「宿主执行这个操作时报错」+ 一句「看宿主日志」，而 diagnostic 里的 EPERM 根本没被渲染。
     * @returns 命中时返回诊断原文（用于详情行），未命中返回空串。
     */
    function fileLockedDetail(error) {
      if (!error) return "";
      var pattern = /EPERM|EACCES|EBUSY|operation not permitted|Access is denied|拒绝访问/i;
      var diagnostic = error.diagnostic ? String(error.diagnostic) : "";
      var message = error.message ? String(error.message) : "";
      if (diagnostic && pattern.test(diagnostic)) return diagnostic;
      if (message && pattern.test(message)) return message;
      return "";
    }

    /**
     * 识别「被 pnpm 供应链策略拦下」类失败（v1.2.0 新增）。
     *
     * 为什么必须有：pnpm 11.7 把 `minimum-release-age` 的默认值设成了 1440 分钟
     * （src: dist/pnpm.mjs `"minimum-release-age": 24 * 60`）。lockfile 里只要有**一个**
     * 包是 24 小时内发布的，整个 lockfile 校验就失败并抛
     * ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION——**与 registry 通不通毫无关系**。
     *
     * 真实案例（用户报「dsh-mobile 更新失败」）：profile 的 pnpm-workspace.yaml 里
     * 写了 `dsh-context@0.64.0` 和 `dsh-context@0.65.0` **两条同名规则**，而 pnpm 的
     * evaluateVersionPolicy 匹配到第一个同名规则就 `return`，规则里的精确版本列表
     * 不包含 0.65.0 ⇒ 0.65.0 未被豁免 ⇒ 每次都失败。三条日志全停在
     * 「Will retry … 2 retries left」且以 UND_ERR_DESTROYED 结尾。
     *
     * **这个判定必须优先于 registryUnreachableDetail**：那段日志里同时有
     * `UND_ERR_DESTROYED` 和 `https://registry.npmmirror.com/...`，网络正则照样命中，
     * 于是会被判成「连不上 npm 源」并建议「配镜像」——方向完全错，会让人白折腾。
     * 实测：修复前 errorCopy 对这条真实日志给出 title=连不上源 / next=配镜像。
     *
     * 只认 pnpm 的策略错误码/字样，不认裸词 `lockfile`（太泛）。
     * @returns 命中时返回诊断原文，未命中返回空串。
     */
    function supplyChainDetail(error) {
      if (!error) return "";
      // 命中优先用 ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION；其次认它的人话标题。
      var pattern = /ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION|failed supply-chain polic|minimumReleaseAge cutoff|MINIMUM_RELEASE_AGE_DENIED|ERR_PNPM_MINIMUM_RELEASE_AGE/i;
      var diagnostic = error.diagnostic ? String(error.diagnostic) : "";
      var message = error.message ? String(error.message) : "";
      if (diagnostic && pattern.test(diagnostic)) return diagnostic;
      if (message && pattern.test(message)) return message;
      return "";
    }

    /**
     * 识别「连不上 npm 源」类失败（pnpm 的网络错误）。
     *
     * 为什么必须有：市场的**目录抓取走镜像**（catalog-npm.js 镜像优先，实测 366ms），
     * 而真正安装是交给宿主 pnpm 的，用的是 pnpm 自己的 registry（默认 registry.npmjs.org）。
     * 两条通道不同，所以会出现最难解释的一种现象：**能浏览、能点安装，一下载就失败**。
     * 真实案例（用户报「装了俩个插件都没成功」）：pnpm 日志里 34 次请求全是
     * registry.npmjs.org、0 次镜像，ECONNRESET / Request took 72331ms 刷满整页，
     * 最后卡在 color-name 的「retry in 1 minute」——而界面上只有一句
     * 「宿主执行这个操作时报错。看宿主日志里的 pnpm 输出」。用户不可能从这句话里
     * 推断出「去配个镜像」。
     *
     * 只认网络类签名，**不**认 EPERM（那是另一个原因，有自己的文案）。
     * @returns 命中时返回诊断原文，未命中返回空串。
     */
    function registryUnreachableDetail(error) {
      if (!error) return "";
      // 只认**具体**的网络签名，不认裸词 `network`/`registry`：
      // 裸词会让「版本不兼容」「包不存在」这类完全不同的失败也被改写文案，那就成了另一种撒谎。
      var pattern = /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|UND_ERR|socket hang up|Request took \d+ms|fetch failed|ERR_PNPM_FETCH|ERR_PNPM_META_FETCH/i;
      var diagnostic = error.diagnostic ? String(error.diagnostic) : "";
      var message = error.message ? String(error.message) : "";
      // 文件占用优先：那种诊断里也可能混着 registry 字样，不能被这条抢走。
      if (fileLockedDetail(error) !== "") return "";
      // 供应链策略优先（v1.2.0 修）：策略失败的日志里必然带着 pnpm 放弃下载留下的
      // UND_ERR_DESTROYED / 镜像 URL，网络正则会**误命中**。判成「连不上源」会让用户
      // 去配镜像，而真正的原因在 lockfile 的发布冷静期上，怎么配都不会好。
      if (supplyChainDetail(error) !== "") return "";
      if (diagnostic && pattern.test(diagnostic)) return diagnostic;
      if (message && pattern.test(message)) return message;
      return "";
    }

    /**
     * 行内/短回执用的一句话失败说明：三段式放不下，只给一句能照做的短话。
     * 抽成一个函数是因为**两个调用点原本各写了一遍同样的三元表达式**——那种重复一旦
     * 只改一处，就又是一次「两处规则漂移」（本文件里已经栽过同样的跟头）。
     * 三个判定从具体到笼统：供应链策略 > 占用 > 网络。
     */
    function shortFailureText(error) {
      if (supplyChainDetail(error) !== "") return t("err.supply-chain.row");
      if (fileLockedDetail(error) !== "") return t("err.file-locked.row");
      if (registryUnreachableDetail(error) !== "") return t("err.registry-unreachable.row");
      if (error && error.message) return String(error.message);
      return "";
    }

    /** 目录过期横幅里的「原因」：服务端给的可能是错误码字符串、错误对象或什么都没有。 */
function staleReason(staleSource) {
  var raw = staleSource && staleSource.error;
  if (typeof raw === "string" && raw !== "") return codeLabel(raw);
  if (raw && typeof raw === "object") {
    var text = raw.message || raw.code;
    if (text) return codeLabel(String(text));
  }
  return t("catalog.stale.noReason");
}

/**
 * 把服务端错误码翻成人类能读的一句（拿不到专属文案就原样显示错误码——
 * 「原因未知」会让人没法判断是网络、限流还是源站挂了，宁可显示 `catalog-timeout`）。
 */
function codeLabel(code) {
  var key = "err." + code + ".title";
  var label = t(key);
  return label === key ? code : label + "（" + code + "）";
}

function errorCopy(error) {
      var code = error && error.code ? String(error.code) : "unknown";
      var known = !!ERROR_PREFIXES[code];
      var locked = fileLockedDetail(error);
      // 被 pnpm 供应链策略拦下（24h 发布冷静期）：**优先于一切**（v1.2.0 新增）。
      // 这类失败的日志里必然带着 UND_ERR_DESTROYED / 镜像 URL，网络正则会误命中，
      // 于是给出「配镜像」的错误方向。必须排在 locked 与 unreachable 之前。
      var supply = supplyChainDetail(error);
      // 连不上 npm 源：**优先于** `known`。宿主把它归成 operation-error（因为 pnpm 非 0 退出），
      // 而 operation-error 的通用文案是「看宿主日志里的 pnpm 输出」——对用户没有可操作性。
      // 这个判定也刻意排在 locked 之后（locked 更具体，且诊断里可能混着 registry 字样）。
      var unreachable = locked || supply ? "" : registryUnreachableDetail(error);
      var prefix = supply ? "err.supply-chain"
        : locked ? "err.file-locked"
        : unreachable !== "" ? "err.registry-unreachable"
        : known ? "err." + code : "err.unknown";
      var status = error && error.status !== undefined ? error.status : "";
      var message = error && error.message ? String(error.message) : "";
      var copy = {
        code: code,
        title: t(prefix + ".title", { status: status }),
        // why 也要传 vars：`err.badResponse.why` 里有 {status} 占位符，不传就会把
        // 「HTTP {status}」这段字面量原样渲染给用户。
        why: t(prefix + ".why", { status: status }),
        next: t(prefix + ".next"),
        // 详情行露出**诊断原文**：占用路径一直这么做，网络路径同样需要——
        // 否则用户看到的是宿主的通用句「宿主执行这个操作时报错。」，而不是
        // 「GET https://registry.npmjs.org/... ECONNRESET」这种能直接拿去搜的线索。
        message: supply || locked || unreachable || message,
        hint: error && error.hint ? String(error.hint) : ""
      };
      // 兜底：`known` 之外的未知码把宿主原话塞进 why，避免「原因未知」。
      // **但命中 registry-unreachable 或 supply-chain 时绝不能覆盖**（v1.2.0 修）：
      // 宿主把这两类都归成 `operation-error`，而 `operation-error` **不在** ERROR_PREFIXES 里 →
      // known=false → 这行会把刚选好的专属解释覆盖成宿主的通用句
      // 「宿主执行这个操作时报错。」——那正是 76110d9 要消灭的那句话，等于把那次修复抵消掉。
      // 用真实 errorCopy 实测过：operation-error + ECONNRESET 诊断为
      // why="宿主执行这个操作时报错。"（错），而同样诊断走 install-failed 时 why 正确
      // ——差别只在 known，与是否识别出网络问题无关。
      // **已知码（known）时绝不覆盖**——`err.restart-unsupported.*` 这类专属文案就是被
      // `copy.why = message` 悄悄换掉的（v1.2.0 第七轮，NEW-3）：`known` 为真却仍走这行
      // 的前提是 `message` 非空，而宿主每个错误都带 message，于是桌面版点「重启 DSH」
      // 得到的 why 是宿主原话「桌面版不能在市场里一键重启。」，title 是 `err.unknown.title`
      // —— 三段式里两段都错，专属文案一次都没被渲染。上面 76110d9 那条修复只挡了
      // 「识别出网络/占用」的路径，挡不住「码在表里」这条。
      // 反向对照：未知码**仍要**塞宿主原话（`reason unknown` 会让人没法判断是网络、限流
      // 还是源站挂了），所以条件里保留 `!known`。
      if (!supply && !locked && unreachable === "" && !known && message) copy.why = message;
      // v1.3.0：`operation-error` 是个特例，需要**两样都要**。
      //
      // 它以前刻意不进 ERROR_PREFIXES，就是为了让宿主的诊断原文（`EPERM: ...`、
      // `ECONNRESET`、pnpm 的报错尾巴）直接占据 why——那是用户唯一能拿去搜的线索。
      // 但这样一来 title 是「出错了」、next 是空的，用户不知道**下一步做什么**。
      //
      // 现在它进了表（有了 title/next），但 why 里若只有我写的那句通用话，
      // 就把「真正的原因」又盖回去了——这正是 76110d9 当年要消灭的东西。
      // 所以这里显式补一条：**operation-error 的 why 优先用宿主给的诊断原文**，
      // 拿不到时才用我们那句通用的。两样都不丢。
      if (code === "operation-error" && !supply && !locked && unreachable === "" && message) copy.why = message;
      return copy;
    }

    // ───────────────────────────── 图标（内联 SVG，宿主没有共享组件库） ─────────────────────────────
    function svgRoot(size, children) {
      return el("svg", {
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.4,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        focusable: "false",
        "aria-hidden": "true"
      }, children);
    }

    function IconMarket(props) {
      var size = (props && props.size) || 16;
      return svgRoot(size, [
        el("path", { key: "a", d: "M2 6.6 3.3 3h9.4L14 6.6" }),
        el("path", { key: "b", d: "M2.9 6.6v6.1c0 .5.4.8.8.8h8.6c.4 0 .8-.3.8-.8V6.6" }),
        el("path", { key: "c", d: "M6.3 13.5V9.6h3.4v3.9" })
      ]);
    }

    function IconSearch(props) {
      var size = (props && props.size) || 15;
      return svgRoot(size, [
        el("circle", { key: "a", cx: 7, cy: 7, r: 4.1 }),
        el("path", { key: "b", d: "M10.2 10.2 13.6 13.6" })
      ]);
    }

    // 市场自身的更新：向上箭头 + 底座，与「安装/更新插件」的向下箭头区分开。
    function IconUpgrade(props) {
      var size = (props && props.size) || 14;
      return svgRoot(size, [
        el("path", { key: "a", d: "M8 11.4V2.6" }),
        el("path", { key: "b", d: "M4.6 6 8 2.6 11.4 6" }),
        el("path", { key: "c", d: "M2.8 13.4h10.4" })
      ]);
    }

    function IconDownload(props) {
      var size = (props && props.size) || 14;
      return svgRoot(size, [
        el("path", { key: "a", d: "M8 2.6v8.8" }),
        el("path", { key: "b", d: "M4.6 8 8 11.4 11.4 8" }),
        el("path", { key: "c", d: "M2.8 13.4h10.4" })
      ]);
    }

    /** 抽屉标题用：两层叠片。 */
    function IconLayers(props) {
      var size = (props && props.size) || 14;
      return svgRoot(size, [
        el("path", { key: "a", d: "M8 2.2 14 5.4 8 8.6 2 5.4 8 2.2Z" }),
        el("path", { key: "b", d: "M2.6 8.6 8 11.5l5.4-2.9" })
      ]);
    }

    function IconSpinner(props) {
      var size = (props && props.size) || 15;
      return el("svg", {
        className: "dshpm-spinner",
        width: size,
        height: size,
        viewBox: "0 0 16 16",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.6,
        strokeLinecap: "round",
        focusable: "false",
        "aria-hidden": "true"
      }, el("path", { d: "M8 1.6a6.4 6.4 0 1 0 6.4 6.4" }));
    }

    function IconClose(props) {
      var size = (props && props.size) || 13;
      return svgRoot(size, [
        el("path", { key: "a", d: "M4 4l8 8" }),
        el("path", { key: "b", d: "M12 4l-8 8" })
      ]);
    }
    /** 「回到顶部」的箭头：一条竖线加箭头，比 IconChevron 更像常见的回顶图标。 */
    function IconArrowUp(props) {
      var size = (props && props.size) || 15;
      return svgRoot(size, [
        el("path", { key: "a", d: "M8 13V3.4" }),
        el("path", { key: "b", d: "M4.2 7.2 8 3.4l3.8 3.8" })
      ]);
    }

    // 显示阈值：与上游 dshmarket 取同一个数（它也是 scrollTop > 400）。
    // 太早出现会一直挡在右下角，太晚则滚了半屏还没得用。
    //
    // 刻意**不**做「接近底部就隐藏」：滚到最底部恰恰是最想回顶的时候，
    // 那时把按钮藏掉是把功能从最需要的地方撤走（上游也没这么做）。
    // 与列表底栏「下一页」可能的重叠改用**给底栏留出右侧空位**解决——
    // 见 .dshpm-listFooter 的 padding-right，那是不牺牲可用性的那一侧。
    var BACK_TOP_AT = 400;
    /**
     * 右下角悬浮的「回到顶部」。
     *
     * 「不影响可用交互」落在四点（用户要求）：
     *  1. **滚动超过阈值才出现**：常驻浮层会平白盖住右下角内容。
     *  2. **z-index 低于通知条(60)与弹层(70)**（见 .dshpm-top 注释）：它只是便利，
     *     绝不能压住「必须点」的东西。
     *  3. 与列表底栏「下一页」的横向重叠由 .dshpm-listFooter 的 padding-right 让开，
     *     按钮本身**不做**时隐时现——滚到底部正是最需要它的时候。
     *  4. 滚动监听是 passive 且随卸载移除，不参与 React 渲染循环，也不拖滚动性能。
     * 挂在 .dshpm-root **外面**（与弹窗同级）还有两个好处：不进入 root.children
     * （e2e [8] 逐个子项查「有没有被压扁」），也不受 root 的 overflow 影响。
     */
    /** 嵌入态返回最近的滚动祖先（overflowY auto/scroll 且有溢出），找不到退回 document.scrollingElement。 */
    function getScrollContainer(el) {
      var node = el && el.parentElement;
      while (node && node !== document.body) {
        try {
          var style = window.getComputedStyle(node);
          if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
        } catch (_) {}
        node = node.parentElement;
      }
      return (typeof document !== 'undefined' && document.scrollingElement) || (typeof window !== 'undefined' ? window : null);
    }

    function scrollNodeToTop(node, instant) {
      if (!node) return;
      var reduce = false;
      try { reduce = !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) {}
      var behavior = (instant === true || reduce) ? 'auto' : 'smooth';
      if (typeof node.scrollTo === 'function' && typeof window !== 'undefined' && node === window) node.scrollTo({ top: 0, behavior: behavior });
      else if (typeof node.scrollTo === 'function') node.scrollTo({ top: 0, behavior: behavior });
      else node.scrollTop = 0;
    }

    function BackToTop(props) {
      var visibleState = React.useState(false);
      var visible = visibleState[0];
      var setVisible = visibleState[1];
      function targetNode() {
        return typeof props.getTarget === "function"
          ? props.getTarget()
          : (props.scrollRef && props.scrollRef.current);
      }

      React.useEffect(function () {
        var node = targetNode();
        if (!node || typeof node.addEventListener !== "function") return undefined;
        function onScroll() {
          var next = node.scrollTop > BACK_TOP_AT;
          if (typeof props.onScrollPos === "function") props.onScrollPos(node.scrollTop);
          // 只在状态真的变了时才 setState：滚动事件每秒能来几十次，
          // 每次都 setState 就算值相同也会白白重渲整页。
          setVisible(function (previous) { return previous === next ? previous : next; });
        }
        onScroll();   // 挂载时先同步一次（切页签回来时可能已经滚过了）
        node.addEventListener("scroll", onScroll, { passive: true });
        return function () { node.removeEventListener("scroll", onScroll); };
      }, []);

      if (!visible) return null;

      var button = el("button", {
        type: "button",
        className: "dshpm-topBtn",
        "data-top-btn": "true",
        "aria-label": t("action.backTop"),
        title: t("action.backTop"),
        onClick: function () { scrollNodeToTop(targetNode(), false); }
      }, el(IconArrowUp, { size: 15 }));

      return el("div", { className: "dshpm-top" },
        OfficialTooltip
          ? el(OfficialTooltip, { label: t("action.backTop"), side: "left", delayMs: 500 }, button)
          : button);
    }

    function IconExternal(props) {
      var size = (props && props.size) || 12;
      return svgRoot(size, [
        el("path", { key: "a", d: "M6.6 3.6H3.9c-.5 0-.9.4-.9.9v7c0 .5.4.9.9.9h7c.5 0 .9-.4.9-.9V8.8" }),
        el("path", { key: "b", d: "M9.6 2.7h3.7v3.7" }),
        el("path", { key: "c", d: "M13.3 2.7 7.9 8.1" })
      ]);
    }

    function IconCheck(props) {
      var size = (props && props.size) || 13;
      return svgRoot(size, el("path", { d: "M3 8.6 6.2 11.8 13 4.8" }));
    }

    function IconCopy(props) {
      var size = (props && props.size) || 13;
      return svgRoot(size, [
        el("path", { key: "a", d: "M6 5.4h5.7c.5 0 .9.4.9.9v5.8c0 .5-.4.9-.9.9H6c-.5 0-.9-.4-.9-.9V6.3c0-.5.4-.9.9-.9z" }),
        el("path", { key: "b", d: "M3.9 10.4h-.6c-.5 0-.9-.4-.9-.9V3.8c0-.5.4-.9.9-.9h5.4c.5 0 .9.4.9.9v.6" })
      ]);
    }

    function IconInfo(props) {
      var size = (props && props.size) || 14;
      return svgRoot(size, [
        el("circle", { key: "a", cx: 8, cy: 8, r: 6 }),
        el("path", { key: "b", d: "M8 7.4v3.4" }),
        el("path", { key: "c", d: "M8 5.1h.01" })
      ]);
    }

    function IconAlert(props) {
      var size = (props && props.size) || 14;
      return svgRoot(size, [
        el("path", { key: "a", d: "M8 2.4 14.2 13.4H1.8z" }),
        el("path", { key: "b", d: "M8 6.4v3" }),
        el("path", { key: "c", d: "M8 11.5h.01" })
      ]);
    }

    // ───────────────────────────── 样式 ─────────────────────────────

    // ───────────────────────────── 样式托管（OPT-5：官方 meta.stylesheets）─────────────────────
    // 官方 renderer（dsh-client-ui-renderer 的 DocumentStyles）读取模块的 meta().stylesheets，
    // 在模块活跃时往 document.head 挂 <style data-plugin data-path>，模块禁用/替换/卸载时自动移除。
    // 这里保留幂等 ensureStyles() 仅作测试桩 / 极端降级兜底（渲染路径与崩溃卡仍能读到样式），
    // 不再挂常驻 MutationObserver（宿主每次往 head 加任何标签都会触发一次全文档查询，且样式回收
    // 已由 renderer 负责，手动摘除/补回反而会与 renderer 的 records 冲突）。
    function ensureStyles() {
      if (typeof document === "undefined" || !document.head) return;
      if (document.getElementById(STYLE_ID)) return;
      // 若 renderer 已挂上托管样式（data-path 对应本包），不再重复挂手动节点。
      if (typeof document.querySelectorAll === "function" && document.querySelectorAll('style[data-plugin="deepseek-harness-market"]').length > 0) return;
      var node = document.createElement("style");
      node.id = STYLE_ID;
      node.textContent = STYLES;
      document.head.appendChild(node);
    }

    // ───────────────────────────── 可更新插件数（入口与页面共享） ─────────────────────────────
    // 侧边栏入口拿不到页面 state，所以计数放在模块级：谁读到新结果就 publishChange()，
    // 入口角标与页面头部按钮跟着一起重渲染。5 分钟内不重复打网络；请求在途时复用同一个 promise
    // （入口与面板可能同时挂载，那样只会发一次）。
    var UPDATE_COUNT_TTL_MS = 5 * 60 * 1000;
    var updateCountState = { count: 0, at: 0, known: false, inflight: null };

    function updateCountSnapshot() {
      return { count: updateCountState.count, known: updateCountState.known === true };
    }

    /** 页面自己拉过 /installed 之后把结果交进来：省掉入口那次重复请求。 */
    function publishUpdateCount(bundles, catalogAvailable) {
      var count = 0;
      if (Array.isArray(bundles)) {
        for (var i = 0; i < bundles.length; i++) {
          // 角标只统计可执行、未暂缓的更新（暂缓不等于「没有更新」也不计入一键更新）
          if (bundles[i] && bundles[i].updateAvailable === true && bundles[i].updateSnoozed !== true) count++;
        }
      }
      // 目录不可用时角标状态标为 unknown（known=false 不渲染数字 0），不冒充「0 个更新」。
      if (catalogAvailable === false) {
        updateCountState.known = false;
        publishChange();
        return count;
      }
      var changed = count !== updateCountState.count || updateCountState.known !== true;
      updateCountState.count = count;
      updateCountState.at = Date.now();
      updateCountState.known = true;
      if (changed) publishChange();
      return count;
    }

    /**
     * 读一次可更新数：TTL 内用上次结果，否则打一次 /installed。
     * 失败不抛——入口只是少一个角标，不该把异常冒进 React 的 effect。
     */
    function ensureUpdateCount(force) {
      var now = Date.now();
      if (!force && updateCountState.known && now - updateCountState.at < UPDATE_COUNT_TTL_MS) {
        return Promise.resolve(updateCountSnapshot());
      }
      if (updateCountState.inflight) return updateCountState.inflight;
      var request = api.installed(undefined).then(function (payload) {
        updateCountState.inflight = null;
        var catOk = !(payload && payload.catalog && payload.catalog.available === false);
        publishUpdateCount(payload && payload.bundles, catOk);
        return { count: updateCountState.count, known: updateCountState.known };
      }, function () {
        updateCountState.inflight = null;
        return updateCountSnapshot();
      });
      updateCountState.inflight = request;
      return request;
    }

    // ───────────────────────── 自动检查规则（用户定的） ─────────────────────────
    // 1) 每次启动 DSH：client 模块随宿主 apply 一次 → 立刻检查一次**市场本体**更新；
    // 2) 启动后每 1 小时 → 检查一次**插件**更新（读 /installed，宿主已把目录 join 进来），
    //    结果同时喂给侧边栏角标与「可更新」页签。
    // 状态放模块级，但自动检查**不替用户按下**：没更新时停在初始态——第一次进页面按钮是
    // 「插件市场更新」而不是「再次检查」（用户报的问题）；发现新版本才亮「更新到 x.y.z」。
    var PLUGIN_CHECK_INTERVAL_MS = 60 * 60 * 1000;
    // 装完的「更新成功」停留时长：装完立刻跳回「插件市场更新」，用户看不到装好了这一步。
    var SELF_DONE_MS = 3000;
    var selfCheckState = { phase: "idle", data: null, error: null, at: 0 };
    var selfCheckListeners = [];
    var installedListeners = [];
    var schedulerStarted = false;
    var selfDoneTimer = null;

    /** 装完进「更新成功」态，SELF_DONE_MS 后自动回到 idle（按钮回到「插件市场更新」）。
     *  定时器放模块级：新装的代码要重启才生效，这里回 idle 不是谎称已生效，只是把按钮复位。 */
    function markSelfDone() {
      if (selfDoneTimer !== null) clearTimeout(selfDoneTimer);
      setSelfCheck({ phase: "done", data: null, error: null, at: Date.now() });
      selfDoneTimer = setTimeout(function () {
        selfDoneTimer = null;
        if (selfCheckState.phase === "done") {
          setSelfCheck({ phase: "idle", data: null, error: null, at: Date.now() });
        }
      }, SELF_DONE_MS);
    }

    function notifyListeners(list, payload) {
      var copy = list.slice();
      for (var i = 0; i < copy.length; i++) {
        try { copy[i](payload); } catch (listenerError) {
          // 命名单个订阅者失败：一个组件的问题不能让其余订阅者收不到这次检查结果。
        }
      }
    }

    function subscribeSelfCheck(listener) {
      selfCheckListeners.push(listener);
      return function () {
        var at = selfCheckListeners.indexOf(listener);
        if (at >= 0) selfCheckListeners.splice(at, 1);
      };
    }

    function subscribeInstalledRefresh(listener) {
      installedListeners.push(listener);
      return function () {
        var at = installedListeners.indexOf(listener);
        if (at >= 0) installedListeners.splice(at, 1);
      };
    }

    function getSelfCheck() { return selfCheckState; }

    function setSelfCheck(next) {
      selfCheckState = next;
      notifyListeners(selfCheckListeners, next);
    }

    /** 检查市场本体更新：启动规则与页面按钮共用同一个状态机。
     *  onResult 可选——页面用它把结果翻译成回执气泡；启动时的那次检查没有回执。
     *  manual 标记这次是不是**用户按按钮**发起的（用户报「第一次进入这个界面怎么会是再次检查」：
     *  「再次检查」是给点过的人看的态，第一次进页面还没点过就该是初始的「插件市场更新」）。
     *  启动那次自动检查没更新时留在 idle；发现新版本照常亮「更新到 x.y.z」——那是给用户的信息，
     *  不是替他把状态机按到「已检查过」。
     *  fetch/URL 不可用的环境（回归测试会调用 apply）不能让 apply 崩掉，所以这里兜住同步异常。 */
    function runSelfCheck(onResult, manual) {
      if (selfCheckState.phase === "checking") return;
      setSelfCheck({ phase: "checking", data: selfCheckState.data, error: null, at: selfCheckState.at });
      var request = null;
      try {
        request = api.selfUpdate(false);
      } catch (error) {
        setSelfCheck({ phase: "error", data: null, error: error, at: Date.now() });
        if (typeof onResult === "function") onResult(error, null);
        return;
      }
      request.then(function (payload) {
        var info = payload && payload.selfUpdate ? payload.selfUpdate : {};
        // 手动查完没更新也真查过 → ready（「再次检查」）；自动查、没更新 → 回 idle（仍是
        // 「插件市场更新」）；自动查、有更新 → ready，交给 available 分支配「更新到 x.y.z」。
        var phase = manual === true || (info && info.updateAvailable === true) ? "ready" : "idle";
        setSelfCheck({ phase: phase, data: info, error: null, at: Date.now() });
        if (typeof onResult === "function") onResult(null, info);
      }, function (error) {
        setSelfCheck({ phase: "error", data: null, error: error, at: Date.now() });
        if (typeof onResult === "function") onResult(error, null);
      });
    }

    /** 每小时的插件更新检查：绕过 5 分钟计数 TTL，再通知页面重读并给出回执。 */
    function checkPluginUpdates() {
      var before = updateCountState.count;
      return ensureUpdateCount(true).then(function (snapshot) {
        var increased = snapshot.known === true && snapshot.count > before;
        notifyListeners(installedListeners, { count: snapshot.count, increased: increased });
        return { count: snapshot.count, increased: increased };
      });
    }

    /** 守卫：apply 可能被调用多次（HMR / 重新注册），定时器只准有一个。 */
    function startUpdateScheduler() {
      if (schedulerStarted) return function () {};
      schedulerStarted = true;
      runSelfCheck();
      var handle = null;
      if (typeof setInterval === "function") {
        handle = setInterval(function () {
          // 回调里不许把异常抛到定时器外（测试环境没有可用的网络栈时会炸掉整个进程）。
          try { checkPluginUpdates(); } catch (checkError) { /* 下一小时再试 */ }
        }, PLUGIN_CHECK_INTERVAL_MS);
        // Node（回归测试里会调用 apply）返回带 unref 的 Timeout：不 unref 的话测试进程会被这个
        // 每小时一次的定时器拖住、永远不退出。浏览器返回的是数字，没有 unref，跳过即可。
        if (handle && typeof handle.unref === "function") handle.unref();
      }
      return function () {
        if (handle !== null && typeof clearInterval === "function") clearInterval(handle);
        handle = null;
        schedulerStarted = false;
      };
    }

    // ───────────────────────────── 运行期接线（apply 填，组件读） ─────────────────────────────
    // ───────────────────────────── 入口偏好、门控与官方插件页跳转 ─────────────────────────────
    var entryPrefsState = { loaded: false, pluginsTab: true, sidebarEntry: false, channel: undefined, tabsSlotSupported: true };
    var entryPrefsListeners = [];
    var entryGates = { pluginsTab: null, sidebar: null };

    function effectivePrefs() {
      var pluginsTab = entryPrefsState.tabsSlotSupported && entryPrefsState.pluginsTab !== false;
      var sidebarEntry = entryPrefsState.sidebarEntry === true;
      if (!pluginsTab && !sidebarEntry) sidebarEntry = true;
      return { pluginsTab: pluginsTab, sidebarEntry: sidebarEntry, channel: entryPrefsState.channel };
    }

    function notifyPrefsListeners() {
      var pref = effectivePrefs();
      for (var i = 0; i < entryPrefsListeners.length; i += 1) {
        try { entryPrefsListeners[i](pref); } catch (_) {}
      }
    }

    function applyEntryGates() {
      var pref = effectivePrefs();
      if (entryGates.pluginsTab) entryGates.pluginsTab.setWanted(pref.pluginsTab);
      if (entryGates.sidebar) entryGates.sidebar.setWanted(pref.sidebarEntry);
      notifyPrefsListeners();
    }

    function applyMarketPrefsPayload(raw, markLoaded) {
      if (!raw || typeof raw !== 'object') return;
      var p = raw.marketPrefs && typeof raw.marketPrefs === 'object' ? raw.marketPrefs : raw;
      if (typeof p.pluginsTab === 'boolean') entryPrefsState.pluginsTab = p.pluginsTab;
      if (typeof p.sidebarEntry === 'boolean') entryPrefsState.sidebarEntry = p.sidebarEntry;
      if (typeof p.channel === 'string' && p.channel !== '') entryPrefsState.channel = p.channel;
      else if (p.channel === null) entryPrefsState.channel = undefined;
      if (markLoaded) entryPrefsState.loaded = true;
    }

    function createSlotGate(registerFn) {
      var ready = false, wanted = false, retired = false, dispose = null;
      function run() {
        if (!ready) return;
        var shouldShow = wanted && !retired;
        if (shouldShow && !dispose) {
          try {
            var off = registerFn();
            dispose = typeof off === 'function' ? off : function () {};
          } catch (_) { dispose = null; }
        } else if (!shouldShow && dispose) {
          var stop = dispose;
          dispose = null;
          try { stop(); } catch (_) {}
        }
      }
      return {
        available: function () { ready = true; run(); },
        setWanted: function (v) { wanted = !!v; run(); },
        retire: function () { retired = true; run(); },
        visible: function () { return dispose !== null; }
      };
    }

    function selectMarketTab(ctxRef) {
      if (typeof document === 'undefined') return false;
      function findTab() {
        var list = document.querySelectorAll('[role="tab"][id$="-' + PANEL_KEY + '"]');
        for (var i = 0; i < list.length; i += 1) {
          if (!list[i].closest('[role="dialog"]')) return list[i];
        }
        return null;
      }
      var found = findTab();
      if (found) { found.click(); return true; }
      var ctxObj = ctxRef || RUNTIME.ctx;
      var nav = ctxObj && typeof readService === 'function' ? readService(ctxObj, 'pluginNavigation') : null;
      if (nav && typeof nav.openList === 'function') { try { nav.openList(); } catch (_) {} }
      else if (RUNTIME.selectPanel) { try { RUNTIME.selectPanel('plugins'); } catch (_) {} }
      var tries = 0;
      var timer = setInterval(function () {
        var elTab = findTab();
        if (elTab) { clearInterval(timer); elTab.click(); }
        else if (++tries >= 75) { clearInterval(timer); }
      }, 40);
      if (timer && typeof timer.unref === 'function') timer.unref();
      return true;
    }

    function MarketAddActionItem(ownerProps) {
      return el('button', {
        type: 'button',
        role: 'menuitem',
        className: 'dshpm-addMenuItem',
        onClick: function () {
          if (ownerProps && typeof ownerProps.onDismiss === 'function') ownerProps.onDismiss();
          selectMarketTab();
        }
      },
        el('span', { className: 'dshpm-addMenuTitle' }, t("addMenu.marketTitle")),
        el('span', { className: 'dshpm-addMenuDesc' }, t("addMenu.marketHint"))
      );
    }
    var RUNTIME = {
      panelAvailable: false,
      selectPanel: null,
      timer: null,
      search: null
    };

    // 搜索防抖优先用宿主的 timer 服务（不过它在插件 fiber 上注册，必须在 apply 里建一次），
    // 拿不到服务时退化为自写实现。cancel 只丢弃待提交的回调，不做无意义的空请求。
    function createSearchScheduler(timerService) {
      if (timerService && typeof timerService.debounce === "function") {
        try {
          var pending = null;
          var fire = timerService.debounce(function () {
            var next = pending;
            pending = null;
            if (next) next();
          }, SEARCH_DEBOUNCE_MS);
          return {
            schedule: function (fn) { pending = fn; fire(); },
            cancel: function () { pending = null; }
          };
        } catch (debounceError) {
          // 命名此处空 catch 的原因：宿主 timer 不可用时必须退化为自写防抖，不能让搜索失效。
        }
      }
      var handle = null;
      return {
        schedule: function (fn) {
          if (handle !== null) clearTimeout(handle);
          handle = setTimeout(function () {
            handle = null;
            fn();
          }, SEARCH_DEBOUNCE_MS);
        },
        cancel: function () {
          if (handle !== null) {
            clearTimeout(handle);
            handle = null;
          }
        }
      };
    }

    function ensureSearchScheduler() {
      if (!RUNTIME.search) RUNTIME.search = createSearchScheduler(RUNTIME.timer);
      return RUNTIME.search;
    }

    /**
     * 渲染崩溃兜底：**最后一道防线**。
     *
     * 为什么必须有（实测出来的，不是推测）：
     * DSH 宿主**确实**在 `@deepseek-ai/dsh-client-ui-renderer` 里给每个 slot entry 套了
     * `SlotErrorBoundary`，但它的兜底面是 `div[data-slot-error]`——**无文案、无样式、
     * 无子节点**（`[data-slot-error]` 在 app.css / vendor.css 里零命中）。更糟的是崩溃时
     * 渲染层用 `abdicate: spec.kind !== "chain"` 上报，而 `main` 是 keyed、
     * `sidebar.footer.action` 是 list——**都不是 chain**，于是 entry 被塞进 `SlotCore.abdicated`
     * 的 WeakSet，「excluded from `entriesOfSlot` projections for the rest of their
     * registration's life」，cell 干涸后落到 `deadCell()`：同一块空 div。
     *
     * 净效果：一旦这里抛异常，用户看到的是一块**永久空白**，且**毫无提示**——没有文案、
     * 没有按钮、连导出日志都点不到（上游 dshmarket 的 #293 就是白屏几个月、报告全空，
     * 因为它连「导出日志」按钮都一起没了）。只能靠刷新页面恢复，而用户根本不知道要刷新。
     *
     * 还有一条：我们的插件在 profile 里是 **bundle**，不走动态沙箱面，所以
     * `dsh-cordis-client-runner` 的 `owners` 索引（`owners.set` 全档只有 1 处，在
     * `guardedSurface` 的 `claim()` 里）**够不着我们**——`this.owners.get(component)`
     * 返回 undefined 后直接 `return`，Cordis 面板那行 `role="alert"`
     * 「Rendering failed in {slot}」是**动态插件的待遇，不是我们的**。
     * 也就是说：我们没有第二条可见通道，必须自己给自己兜底。
     *
     * 边界放在 entry **内部**（包住我们自己的树），这样崩溃被限制在我们这一格，
     * 不会触发宿主的 abdicate，也就不会永久留白——重试即可就地恢复。
     *
     * 刻意不做自动重试循环：同样的渲染再抛一次还是会回到这里，这比在「坏界面」和
     * 「恢复卡」之间闪烁、两边都读不了要诚实。
     */
    var LAST_CRASH = null;

    /**
     * React.Component 的**构造器**（不是它的 prototype）。必须防御式取：
     * 直接写 `React.Component.prototype` 会在模块级求值，任何 React 桩缺 `Component`
     * 的宿主（含 verify/ 下两个只桩了 hooks 的测试）都会在 `factory()` 阶段就抛错——
     * 那是「加载期崩溃」，比没有边界更糟。
     * 注意取的是构造器本身：`ReactComponent.prototype` 与 `ReactComponent.call(...)` 都要用，
     * 取成 prototype 对象的话这两处都会失败（第一版就是这么错的，被 crash-boundary 测试抓到）。
     * 真宿主一定给得了 Component；拿不到时退化成空函数，边界语义仍然成立
     * （render 由 React 调用，我们不依赖基类的任何行为）。
     */
    var ReactComponentBase = (React && typeof React.Component === "function") ? React.Component : function () {};

    var CrashBoundary = (function () {
      function CrashBoundary(props) {
        ReactComponentBase.call(this, props);
        this.state = { error: null, generation: 0, copied: false };
        this.retry = this.retry.bind(this);
        this.reload = this.reload.bind(this);
        this.copy = this.copy.bind(this);
      }
      CrashBoundary.prototype = Object.create(ReactComponentBase.prototype);
      CrashBoundary.prototype.constructor = CrashBoundary;

      CrashBoundary.getDerivedStateFromError = function (error) {
        return { error: error };
      };

      CrashBoundary.prototype.componentDidCatch = function (error, info) {
        // componentStack 说的是「哪里」——打包压缩后 JS 栈已经指不出来，而用户
        // 手工拿不到任何一条。
        LAST_CRASH = {
          message: error && error.message ? String(error.message) : String(error),
          stack: (info && info.componentStack) || (error && error.stack) || null,
          at: new Date().toISOString(),
          slot: this.props && this.props.slot
        };
        // 同时留在控制台：开发者在现场不该为了看一眼被吞掉的错误去导文件。
        if (typeof console !== "undefined" && console.error) {
          console.error("[plugin-market] 市场界面渲染崩溃，已换成恢复卡", error, info && info.componentStack);
        }
      };

      CrashBoundary.prototype.retry = function () {
        // 换 generation 是为了连子树的 identity 一起换掉：只把 error 清空也能重挂，
        // 但 key 变了才能保证「上一棵已经崩掉的树」不会以任何形式被复用。
        this.setState(function (prev) {
          return { error: null, generation: prev.generation + 1, copied: false };
        });
      };

      CrashBoundary.prototype.reload = function () {
        if (typeof window !== "undefined" && window.location && window.location.reload) {
          window.location.reload();
        }
      };

      CrashBoundary.prototype.copy = function () {
        var self = this;
        var text = LAST_CRASH
          ? LAST_CRASH.message + "\n\n" + (LAST_CRASH.stack || "")
          : "";
        var done = function () { self.setState({ copied: true }); };
        try {
          if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, done);
            return;
          }
        } catch (error) { /* 剪贴板不可用就退回不提示，别为此再抛一次 */ }
        done();
      };

      CrashBoundary.prototype.render = function () {
        var error = this.state.error;
        if (error === null) {
          // 用 generation 当 key：重试后子树必然是全新挂载。
          return el("div", {
            className: "dshpm-crashSlot",
            key: "gen" + this.state.generation
          }, this.props.children);
        }
        var compact = this.props.variant === "entry";
        var message = error && error.message ? String(error.message) : String(error);
        var stack = (LAST_CRASH && LAST_CRASH.stack) || "";

        // translate="no" + notranslate：浏览器整页翻译会**替换 React 掌握的文本节点**，
        // 下一次提交就抛 NotFoundError 把整棵树带崩（上游 #293 的原凶，白屏了几个月）。
        // 恢复卡本身绝不能再被翻译改写。
        var body = [
          el("div", { className: "dshpm-crashTitle", key: "title" }, t("crash.title")),
          el("div", { className: "dshpm-crashHint", key: "hint" }, t("crash.hint")),
          el("div", { className: "dshpm-crashActions", key: "actions" },
            el("button", {
              type: "button",
              className: "dshpm-btn dshpm-btn--primary",
              onClick: this.retry,
              "data-crash-action": "retry"
            }, t("crash.retry")),
            compact ? null : el("button", {
              type: "button",
              className: "dshpm-btn",
              onClick: this.reload,
              "data-crash-action": "reload"
            }, t("crash.reload")),
            compact ? null : el("button", {
              type: "button",
              className: "dshpm-btn",
              onClick: this.copy,
              "data-crash-action": "copy"
            }, this.state.copied ? t("crash.copied") : t("crash.copy"))
          ),
          compact ? null : el("details", { className: "dshpm-crashDetails", key: "details" },
            el("summary", { className: "dshpm-crashSummary" }, t("crash.details")),
            el("pre", { className: "dshpm-crashPre" }, message + (stack ? "\n\n" + stack : ""))
          )
        ];

        return el("div", {
          className: "dshpm-crash" + (compact ? " dshpm-crash--compact" : ""),
          role: "alert",
          "data-plugin-market-crashed": this.props.slot || "market",
          translate: "no",
          lang: "en",
          // 同时留 console 之外的结构标记：e2e 与日志工具靠它区分
          // 「崩了」和「没挂载」——这两件是不同的事，不能被读成同一件。
          "data-dshpm-crash-message": message.slice(0, 200)
        }, body);
      };

      return CrashBoundary;
    })();

    /** 崩溃信息，给测试与日志用（可能为 null）。 */
    function lastCrash() { return LAST_CRASH; }

    /** 把组件包进崩溃边界。边界在 entry 内部，所以不会触发宿主的 abdicate。 */
    function withCrashBoundary(Component, variant, slot) {
      return function GuardedComponent(props) {
        // 在最外层就补样式，而不是只靠 MarketPage/MarketEntry 内部那一次：
        // 面板可能在走到自己的 ensureStyles() **之前**就抛（useChangeTick 是第一个 hook），
        // 那样恢复卡会连 .dshpm-crash 的样式都没有——一张裸奔的恢复卡等于没有恢复卡。
        // ensureStyles 本身幂等（先查 getElementById），这里重复调用没有代价。
        ensureStyles();
        return el(CrashBoundary, { variant: variant, slot: slot }, el(Component, props));
      };
    }

    /**
     * **只画图标**的面板行组件（v1.4.5，修「插件市场」显示两次）。
     *
     * 官方 sidebar 把 `sidebar.panellist` 的每一项渲染成：
     *   div.panelEntry > button.panelRow > [ span.panelGlyph(我们的组件) , span.panelTitle(官方用 label 渲染) ]
     * 文字由官方渲染，我们这一格**只该给一个图标**。官方自己就是这么写的：
     *   function PluginsPanelIcon({size}) { return jsx(IconPluginPinwheelOutlineRegular, {size}) }
     *
     * v1.4.4 第一版把整个 MarketEntry（自绘的图标+文字+角标按钮）塞进去，
     * 于是文字出现两遍：我们画一遍、官方旁边又画一遍（用户截图就是这个）。
     */
    function MarketPanelIcon(props) {
      useChangeTick();
      ensureStyles();
      var size = props && typeof props.size === "number" ? props.size : 16;
      var available = RUNTIME.panelAvailable;
      var updates = updateCountSnapshot();
      // 入口是「有更新」最该被看见的地方：挂载时读一次可更新数（模块级 TTL 去重）。
      // 原先这段在 MarketEntry 里；v1.4.4 把入口换成只画图标的组件后它丢了，
      // 于是角标再也不出现（v1.4.6 修）。
      React.useEffect(function () {
        if (!available) return undefined;
        ensureUpdateCount(false);
        return undefined;
      }, [available]);
      return el("span", {
        className: "dshpm-panelGlyph",
        "data-available": available ? "true" : "false",
        "data-hasUpdates": updates.known && updates.count > 0 ? "true" : "false"
      }, el(IconMarket, { size: size }));
    }

    /**
     * 侧栏数字角标：挂在官方 sidebar.panellist.trailing 槽位（官方 PanelRow 为每个面板
     * 预留的行尾区域）。宽栏显示在「插件市场」文字右侧，不遮图标；收起栏官方 CSS
     * 把 .panelTrailing 定位到行右上角，这里只负责胶囊外观。
     */
    function MarketPanelBadge(props) {
      useChangeTick();
      var updates = updateCountSnapshot();
      React.useEffect(function () {
        ensureUpdateCount(false);
        return undefined;
      }, []);
      if (!updates.known || updates.count <= 0) return null;
      var wide = props && props.wide === false ? false : true;
      return el("span", {
        className: "dshpm-panelBadge",
        "data-compact": wide ? "false" : "true",
        "aria-label": t("updates.entryBadge", { count: updates.count })
      }, String(updates.count > 99 ? "99+" : updates.count));
    }
    // ───────────────────────────── 通用小组件 ─────────────────────────────
    function Badge(props) {
      var tone = props.tone ? " dshpm-badge--" + props.tone : "";
      return el("span", { className: "dshpm-badge" + tone }, props.children);
    }

    function ErrorLines(props) {
      var copy = errorCopy(props.error);
      var lines = [
        el("div", { className: "dshpm-errorLine", key: "what" },
          el("span", { className: "dshpm-errorKey" }, t("error.label.what")),
          el("span", null, copy.title)),
        el("div", { className: "dshpm-errorLine", key: "why" },
          el("span", { className: "dshpm-errorKey" }, t("error.label.why")),
          el("span", null, copy.why)),
        el("div", { className: "dshpm-errorLine", key: "next" },
          el("span", { className: "dshpm-errorKey" }, t("error.label.next")),
          el("span", null, copy.next))
      ];
      // 「服务端说明」只在它**真的带来线索**时才显示。
      //
      // 两轮判据都试过，记下来免得再绕（用户报的是「还是安装失败」，实际就卡在这句上）：
      //   ① `copy.message !== copy.title` —— 太松。宿主对 already-installed 回的 message
      //      是「宿主拒绝了这个操作。」，与 title 不同 ⇒ 又渲染一遍。于是三段式刚说完
      //      「这不是失败，什么都没坏」，下一行又写「宿主拒绝了这个操作。」——自相矛盾。
      //   ② 要求与 title **和** why 都不同 —— 还是不行。它跟三段都不相等，但它是**零信息**：
      //      没有路径、没有错误码、没有英文报错。用户在正文里已经知道「被拒了」。
      //
      // 正确判据是「有没有**具体线索**」而不是「相不相等」：宿主的通用句
      // （「宿主拒绝了这个操作。」「宿主执行这个操作时报错。」）没有诊断价值；
      // 有价值的是 pnpm 的报错尾巴、EPERM 路径、ECONNRESET、退出码这类**能拿去搜**的东西。
      // 所以要求 message 里出现至少一个技术特征（下划线大写码 / 路径 / 冒号后的细节 / 数字）。
      var detail = String(copy.message || "").trim();
      var hasTechnicalSignal = /[A-Z]{2,}_[A-Z_]{2,}|ERR_[A-Z_]+|:\s*\S|[\\/][\w.-]+|exit code|\d{2,}/i.test(detail);
      if (detail && hasTechnicalSignal) {
        lines.push(el("div", { className: "dshpm-errorLine", key: "detail" },
          el("span", { className: "dshpm-errorKey" }, t("error.label.detail")),
          el("code", { className: "dshpm-errorCode" }, copy.message)));
      }
      if (copy.hint) {
        lines.push(el("div", { className: "dshpm-errorLine", key: "hint" },
          el("span", { className: "dshpm-errorKey" }, t("error.label.hint")),
          el("span", null, copy.hint)));
      }
      return el("div", { className: "dshpm-errorBody" }, lines);
    }

    function ErrorState(props) {
      return el("div", { className: "dshpm-error", role: "alert" },
        el("div", { className: "dshpm-errorTitle" }, t("error.label.what") + "：" + errorCopy(props.error).title),
        el(ErrorLines, { error: props.error }),
        props.onRetry ? el("div", { className: "dshpm-bannerActions" },
          el("button", { type: "button", className: "dshpm-btn dshpm-btn--primary", onClick: props.onRetry },
            props.retrying ? el(IconSpinner, { size: 12 }) : null,
            props.retrying ? t("action.working") : t("action.retry"))
        ) : null
      );
    }

    function LoadingState(props) {
      return el("div", { className: "dshpm-loading", role: "status", "aria-busy": "true" },
        el(IconSpinner, { size: 15 }),
        el("span", null, props.text || t("state.loadingCatalog")),
        props.hint ? el("span", null, props.hint) : null
      );
    }

    function SkeletonGrid() {
      var cells = [];
      for (var i = 0; i < 6; i++) cells.push(el("div", { className: "dshpm-skeleton", key: "s" + i }));
      return el("div", { className: "dshpm-skeletonGrid", "aria-hidden": "true" }, cells);
    }

    function EmptyState(props) {
      return el("div", { className: "dshpm-empty" },
        el("div", { className: "dshpm-emptyTitle" }, props.title),
        props.body ? el("div", { className: "dshpm-emptyBody" }, props.body) : null,
        props.actionLabel && props.onAction
          ? el("button", { type: "button", className: "dshpm-btn", onClick: props.onAction }, props.actionLabel)
          : null
      );
    }

    /** 成功/信息类提示会自己收起：渲染时打标记，NoticeBar 才画那条倒计时线。 */
    function withAutoDismiss(notice) {
      if (!notice) return notice;
      if (notice.kind !== "success" && notice.kind !== "info") return notice;
      return { kind: notice.kind, text: notice.text, error: notice.error, autoDismiss: true };
    }

    function NoticeBar(props) {
      var notice = props.notice;
      var kind = notice.kind || "info";
      var icon = kind === "error" ? el(IconAlert, { size: 14 })
        : kind === "warn" ? el(IconAlert, { size: 14 })
          : kind === "success" ? el(IconCheck, { size: 14 })
            : el(IconInfo, { size: 14 });
      return el("div", {
        className: "dshpm-notice",
        "data-kind": kind,
        // data-open 只在**退场**那 200ms 里是 false：气泡先沉下去再卸载，不是凭空消失。
        "data-open": props.open === false ? "false" : "true",
        role: kind === "error" ? "alert" : "status",
        "aria-live": kind === "error" ? "assertive" : "polite"
      },
        el("span", { className: "dshpm-noticeIcon" }, icon),
        el("div", { className: "dshpm-noticeBody" },
          notice.text ? el("div", { className: "dshpm-noticeTitle" }, notice.text) : null,
          notice.error ? el(ErrorLines, { error: notice.error }) : null
        ),
        props.onDismiss
          ? el("button", { type: "button", className: "dshpm-iconBtn", onClick: props.onDismiss, "aria-label": t("action.clear"), title: t("action.clear") },
            el(IconClose, { size: 12 }))
          : null
      );
    }

    function Banner(props) {
      return el("div", { className: "dshpm-banner", "data-kind": props.kind || "info", role: props.kind === "error" ? "alert" : "status" },
        el("div", { className: "dshpm-noticeTitle" }, props.title),
        props.body ? el("div", null, props.body) : null,
        props.children || null
      );
    }

    /**
     * 重启询问弹窗（v1.2.0）：装完之后**主动问一次**「立即重启 / 稍后重启」。
     *
     * 为什么要它：以前装完只把「有待重启的改动」横幅亮在页面顶部，用户得自己注意到、再找到那颗
     * 按钮——「装完还要手动找重启」正是被抱怨的那件事。
     *
     * 几个刻意的决定：
     *   - **默认是「稍后重启」**：重启会截断正在流式输出的回复，破坏性动作不能做默认项；
     *   - **Esc 与点遮罩 = 稍后重启**（同义于「先不重启」，而不是「取消安装」——东西已经装好了）；
     *   - 弹窗挂成 `.dshpm-root` 的**兄弟节点**（Fragment），不做它的子项：子项会被 e2e [8]
     *     的几何断言盯上（「任何直接子项都不得被压扁」），而这个覆盖层天然比 root 高。
     *   - 组件本身无状态：开/关由父级的 restartAsk 决定，重启中切换成「正在重启」态并隐藏按钮。
     */
    function RestartAskModal(props) {
      var names = Array.isArray(props.names) ? props.names : [];
      var restarting = props.phase === "restarting";
      var layer = React.useRef(null);
      // Esc = 稍后重启。用 document 级监听而不是给遮罩加 onKeyDown：弹窗里没有可聚焦的输入控件，
      // 依赖元素自身获焦会在某些路径下收不到按键。
      React.useEffect(function () {
        function onKey(event) {
          if (event && (event.key === "Escape" || event.key === "Esc")) props.onLater();
        }
        document.addEventListener("keydown", onKey);
        return function () { document.removeEventListener("keydown", onKey); };
      }, [props.onLater]);
      // 打开时把焦点移到「稍后重启」上：键盘用户 Tab 的第一站是安全选项，不是破坏性那个。
      React.useEffect(function () {
        var node = layer.current;
        if (node && typeof node.querySelector === "function") {
          var later = node.querySelector('[data-action="later"]');
          if (later && typeof later.focus === "function") later.focus();
        }
      }, []);
      // 名字太多就折叠：只列前 3 个，其余用「等 N 个」表示（弹窗不是清单页）。
      var shown = names.slice(0, 3);
      var more = names.length - shown.length;
      var namesText = shown.join("、") + (more > 0 ? " " + t("restartAsk.listMore", { count: more }) : "");
      var body = props.marketVersion
        ? t("restartAsk.bodyMarket", { version: props.marketVersion })
        : t("restartAsk.body", { names: namesText });
      return el("div", {
        className: "dshpm-modalLayer",
        ref: layer,
        role: "presentation",
        onClick: function (event) { if (event.target === event.currentTarget) props.onLater(); }
      },
        el("div", {
          className: "dshpm-modalCard",
          role: "dialog",
          "aria-modal": "true",
          "aria-label": t("restartAsk.title"),
          "data-open": "true"
        },
          el("div", { className: "dshpm-modalTitle" }, t("restartAsk.title")),
          el("div", { className: "dshpm-modalBody" }, body),
          restarting
            ? el("div", { className: "dshpm-modalState" }, el(IconSpinner, { size: 13 }), t("restartAsk.restarting"))
            : el("div", { className: "dshpm-modalHint" }, t("restartAsk.hint")),
          el("div", { className: "dshpm-modalActions" },
            el("button", {
              type: "button",
              className: "dshpm-btn dshpm-btn--quiet",
              "data-action": "later",
              disabled: restarting,
              onClick: props.onLater
            }, t("restartAsk.later")),
            el("button", {
              type: "button",
              className: "dshpm-btn dshpm-btn--primary dshpm-restartNowBtn",
              "data-action": "now",
              disabled: restarting,
              "aria-busy": restarting ? "true" : "false",
              title: t("restart.title"),
              onClick: props.onNow
            }, restarting ? el(IconSpinner, { size: 13 }) : el(IconUpgrade, { size: 13 }),
              t("restartAsk.now"))))
      );
    }

    /**
     * 列表底栏：结果摘要（总数 + 页码）与翻页按钮**凑成一组、整体靠右**。
     *
     * 为什么是这个形状（用户前后两次要求，方向是一致的）：
     *  1.「结果摘要应该放在上下页那个位置，上下页放在右边」——原来摘要在网格**上方**、
     *     分页器在**下方**，页码被拆到两处，眼睛要上下跑才能对上；
     *  2.「和分页器放一起吧，不然不直观地看到当前在第几页」——合成一行之后我又用
     *     space-between 把摘要甩到了最左边，页码与翻页按钮隔着一整行，仍然要对角找。
     *     所以改成 flex-end：摘要紧挨着「上一页」，整组贴右边。
     *     实测的间距就是 footer 的 gap（12px），e2e [14] 有断言钉着这个距离。
     *
     * 页码**只在摘要里出现一次**——翻页按钮中间原来还有个「第 x/y 页」，
     * 凑成一组后那就是相邻两处写同一件事，所以删掉了（e2e [14] 钉着「只出现一次」）。
     *
     * 这一行**总是渲染**，哪怕只有 1 页：结果总数不能因为「不需要翻页」就消失——
     * 摘要原来挂在网格上方时对任意页数都可见，挪进来不能把这个性质弄丢。
     * 按钮组只在 pages > 1 时出现。
     */
    function Pager(props) {
      var page = props.page || 1;
      var pages = props.pages || 1;
      return el("div", { className: "dshpm-listFooter" },
        el("div", { className: "dshpm-listSummary" },
          el("span", null, props.summary),
          props.loading ? el("span", null, t("list.updating")) : null),
        pages > 1
          ? el("nav", { className: "dshpm-pager", "aria-label": t("pager.label") },
            page > 1
              ? el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet", disabled: props.busy, onClick: props.onFirst }, t("action.firstPage"))
              : null,
            el("button", {
              type: "button",
              className: "dshpm-btn",
              disabled: props.busy || page <= 1,
              onClick: props.onPrev
            }, t("pager.prev")),
            el("button", {
              type: "button",
              className: "dshpm-btn",
              disabled: props.busy || page >= pages,
              onClick: props.onNext
            }, t("pager.next"))
          )
          : null
      );
    }

    // 分类图标由本地 SVG 绘制，目录和更新清单共用。未分类的包用通用包图标。
    var CATEGORY_MARKS = {
      ui: ["#367be6", "M2 3h12v10H2z M2 6h12 M6 6v7"],
      theme: ["#b14bbe", "M8 2a6 6 0 1 0 0 12c1 0 1.5-1 .8-2s0-2 1.2-2h2c2 0 2-2 2-2a6 6 0 0 0-6-6Z M5 7h.2 M7 5h.2 M10 5.5h.2 M12 7.5h.2"],
      session: ["#0d9a80", "M3.5 2.5h9A1.5 1.5 0 0 1 14 4v6a1.5 1.5 0 0 1-1.5 1.5H7L3 14v-2.5A1.5 1.5 0 0 1 2 10V4a1.5 1.5 0 0 1 1.5-1.5Z M5 6h6 M5 8.5h4"],
      tools: ["#d48122", "M9 3a4 4 0 0 1 4-1l-2.5 2.5 1 1L14 3a4 4 0 0 1-5 5L4 13a1.4 1.4 0 0 1-2-2l5-5a4 4 0 0 1 2-3Z"],
      browser: ["#397ceb", "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2 M2 8h12 M8 2Q3 8 8 14Q13 8 8 2Z"],
      model: ["#8759de", "M8 1.5Q9 7 14.5 8Q9 9 8 14.5Q7 9 1.5 8Q7 7 8 1.5Z M12.5 1.5v3 M11 3h3"],
      remote: ["#11978e", "M5 1.5h6a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 13V3A1.5 1.5 0 0 1 5 1.5Z M7 12h2"],
      workflow: ["#cf692d", "M2 2h4v4H2z M10 10h4v4h-4z M6 4h4q2 0 2 2v4 M4 6v4q0 2 2 2h4"],
      memory: ["#b75d97", "M2.5 4c0-3 11-3 11 0s-11 3-11 0v8c0 3 11 3 11 0V4 M2.5 8c0 3 11 3 11 0"],
      dev: ["#4975d5", "M5 4 1.5 8 5 12 M11 4l3.5 4-3.5 4 M9.5 2 6.5 14"],
      docs: ["#1488a7", "M3.5 1.5H10l3 3v10H3.5Z M9.5 2v3H13 M6 8h4.5 M6 11h4.5"],
      usage: ["#138863", "M2 13h12 M4 10V7 M8 10V2 M12 10V5"],
      other: ["#64748b", "M8 1.5 14 5v6l-6 3.5L2 11V5Z M2 5l6 3.5L14 5 M8 8.5v6 M5 3.25l6 3.5"]
    };

    function PluginMark(props) {
      var mark = CATEGORY_MARKS[props.category];
      if (!Array.isArray(mark)) mark = CATEGORY_MARKS.other;
      return el("span", { className: "dshpm-pluginMark", "aria-hidden": "true", style: { "--pm-ink": mark[0] } },
        svgRoot(20, el("path", { d: mark[1] })));
    }

    function CategoryFilters(props) {
      var expanded = React.useState(false);
      var selected = props.category || "all";
      var items = [{ id: "all" }].concat(props.items);
      var visible = expanded[0] ? items : items.filter(function (entry, index) {
        return index < 6 || entry.id === selected;
      });
      return el("div", { className: "dshpm-chips", role: "group", "aria-label": t("filter.category") },
        visible.map(function (item) {
          return el("button", {
            key: item.id, type: "button", className: "dshpm-chip",
            "data-active": item.id === selected ? "true" : "false",
            "aria-pressed": item.id === selected,
            onClick: function () { props.onCategory(item.id); }
          }, item.id === "all" ? t("filter.all") : categoryLabel(props.categories, item.id),
            item.count != null ? el("span", { className: "dshpm-chipCount" }, formatCount(item.count)) : null);
        }),
        items.length > 6 ? el("button", {
          type: "button", className: "dshpm-chip dshpm-moreFilters", "aria-expanded": expanded[0],
          onClick: function () { expanded[1](!expanded[0]); }
        }, expanded[0] ? t("filter.less") : t("filter.more"), svgRoot(13, el("path", { d: "m4 6 4 4 4-4" }))) : null);
    }

    // ───────────────────────────── 发现页 ─────────────────────────────
    function sourceLabel(item) {
      if (item.sourceKind === "tarball") return t("filter.archive");
      if (item.sourceKind === "git") return "Git";
      if (item.sourceKind === "npm" || item.npm) return "npm";
      return t("filter.unknown");
    }

    function PluginCard(props) {
      var item = props.item;
      var busy = props.busy;
      var installed = !!item.installed;
      var version = item.installedVersion ? "v" + item.installedVersion.replace(/^v/i, "") : "";
      var status = props.installedKnown === false ? t("detail.statusUnknown")
        : busy ? t("action.installing")
        : !installed ? "" : item.enabled === false ? t("detail.disabled")
        : version ? t("detail.installedVersion", { version: version }) : t("action.installed");
      return el("article", {
        className: "dshpm-card",
        // 错峰入场：整页卡片依次浮起，但延迟封顶，翻到第 24 张也不会等。
        style: { animationDelay: Math.min(props.index || 0, 8) * 22 + "ms" }
      },
        el("div", { className: "dshpm-cardHead" },
          el(PluginMark, { category: item.category }),
          el("div", { className: "dshpm-cardIdentity" },
            el("h3", { className: "dshpm-cardName", title: item.name || item.id }, item.name || item.id),
            el("span", { className: "dshpm-cardOwner", title: item.owner || "" },
              [item.owner ? "@" + item.owner : "", item.version ? "v" + String(item.version).replace(/^v/i, "") : ""].filter(Boolean).join(" · "))),
          item.updateAvailable ? el(Badge, { tone: "warn" }, t("action.installed") + " · " + t("badge.update"))
            : status ? el(Badge, { tone: installed && item.enabled !== false ? "ok" : "muted" }, status) : null),
        el("p", { className: "dshpm-cardDesc" }, descriptionText(item.description)),
        el("div", { className: "dshpm-cardMeta" },
          el("span", null, t("meta.stars", { count: formatCount(item.stars || 0) })),
          item.downloads != null
            ? el("span", null, t("meta.downloads", { count: formatCount(item.downloads) }))
            : el("span", { className: "dshpm-cardMetaMuted" }, t("meta.downloadsNoData")),
          item.category ? el("span", { className: "dshpm-cardCategory" }, categoryLabel(props.categories, item.category)) : null
        ),
        el("div", { className: "dshpm-cardActions" },
          el("div", { className: "dshpm-cardFacts" },
            el("span", { className: "dshpm-source" }, sourceLabel(item)),
            el("span", null, item.dshRange ? t("detail.range", { range: item.dshRange }) : t("detail.unverified"))),
          el("button", {
            type: "button",
            className: "dshpm-btn dshpm-openDetail",
            "aria-haspopup": "dialog",
            "aria-expanded": props.expanded ? "true" : "false",
            "data-detail-opener": props.expanded ? "true" : "false",
            onClick: function () { props.onToggleDetails(item.viewKey || item.id || item.name); }
          }, props.expanded ? t("action.hideDetails") : t("action.details"))
        )
        // 详情**不在卡片里**（用户反馈「展开太丑」，后又要求改成弹出对话框）：它以前是
        // <article> 的子节点，被塞进 232px 的网格窄列里，行高被撑到几百像素、同排其它卡片
        // 跟着变高。现在由 DiscoverPane 在网格外渲染一张浮层对话框（见 PluginDetailDialog）。
      );
    }

    /**
     * 详情对话框（用户要求）：点「详情」弹出一个**居中对话框**，
     * 形态参照 dsh-dialogue-cleanup 的「确认删除」框——标题、内容区、底部操作按钮。
     *
     * ## 为什么从「跨行卡片」改成「对话框」
     * 上一版是跨整行的独立卡片（因为内嵌在 232px 窄列里太丑）。但卡片在**文档流**里，
     * 展开时会把下面的内容整体顶下去：用户点详情，视线要跟着滚动，关掉又跳回来。
     * 对话框浮在页面之上，列表位置不动，进出都不丢上下文。
     *
     * ## 与官方 Modal 的语义对齐（照 dsh-dialogue-cleanup 的做法拷贝行为，不 require 包）
     *   · `position:fixed` 覆盖层 + 高 z-index，**不用原生 <dialog>**：官方自己没用它，
     *     而且原生 dialog 会带来 ::backdrop 叠加、DOM 里多一个 dialog 元素被样式/选择器误命中、
     *     以及「关闭时机交给浏览器」这三件事——我们要求 Esc 能被明确控制。
     *   · **不 portal 到 document.body**：覆盖层就渲染在它该在的位置，靠 z-index 取胜。
     *   · Esc 关闭；Tab / Shift+Tab 在卡片内**循环**（焦点陷阱）；关掉后焦点**还给**打开它的那颗按钮。
     *   · 点遮罩关闭，但点卡片本身不关。
     *
     * 关闭入口三处：右上角 ×、底部「关闭」按钮、Esc。总之用户点开就一定能退出来。
     */
    function PluginDetailDialog(props) {
      var item = props.item;
      var blocked = item.ambiguous ? t("detail.ambiguous")
        : props.installedKnown === false ? t("detail.checkStatus")
        : props.readOnly ? t("readonly.body")
        : !item.spec || item.installable === false || item.sourceKind === "tarball" || item.sourceKind === "unknown" ? t("list.notInstallable") : "";
      // 全屏截图的状态放在这层：它是对话框的最外层可交互容器，
      // PluginDetails 只是渲染函数、不该自己持有跨节点的浮层状态。
      var shotState = React.useState(null);
      var shot = shotState[0];
      var setShot = shotState[1];
      var cardRef = React.useRef(null);
      // 关闭回调走 ref：它是每次渲染都会变的新闭包，而 effect 只该在挂载时绑一次。
      var closeRef = React.useRef(props.onClose);
      closeRef.current = props.onClose;

      React.useEffect(function () {
        var card = cardRef.current;
        var FOCUSABLE = "button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex='-1'])";
        // 记录打开前的焦点元素：关掉后要还回去，否则焦点掉到 body，键盘用户丢失位置。
        //
        // 两次踩坑，记下来：
        //   ① 只在挂载时读一次 document.activeElement —— 实测拿到的是**卡片里那颗按钮被
        //      重渲染换掉后的旧节点**（或干脆是 body），关掉后 previous.focus() 落空，
        //      焦点停在对话框标题的 H2 上（探针实测 focusReturned:false）。
        //   ② 所以改成「双保险」：优先用打开前那个元素（若它还在文档里且可见），
        //      否则按 data-detail-opener 标记找回来（DiscoverPane 渲染卡片时打的）。
        //      标记法不依赖节点身份，React 换 DOM 也照样能找回同一个按钮。
        var previous = document.activeElement;
        function focusables() {
          if (!card || typeof card.querySelectorAll !== "function") return [];
          return Array.prototype.slice.call(card.querySelectorAll(FOCUSABLE));
        }
        // 打开时把焦点移进卡片：优先关闭键（安全出口），没有就第一个可聚焦元素。
        var list = focusables();
        var first = card && card.querySelector("[data-autofocus]");
        if (!first) first = list.length ? list[0] : null;
        if (first && typeof first.focus === "function") first.focus();

        function onKey(event) {
          var key = event.key;
          if (key === "Escape" || key === "Esc") {
            // repeat 不重复触发：按住 Esc 不应该反复调用 onClose。
            if (!event.repeat) closeRef.current();
            return;
          }
          if (key !== "Tab") return;
          var items = focusables();
          if (items.length === 0) return;
          var head = items[0];
          var tail = items[items.length - 1];
          var active = document.activeElement;
          // 焦点陷阱：在首尾之间循环，别让 Tab 走到背后的页面上。
          if (event.shiftKey) {
            if (active === head || !card.contains(active)) { event.preventDefault(); tail.focus(); }
          } else if (active === tail || !card.contains(active)) {
            event.preventDefault(); head.focus();
          }
        }
        document.addEventListener("keydown", onKey);
        return function () {
          document.removeEventListener("keydown", onKey);
          // 焦点归还 —— 三层兜底，任一层成功即可：
          //   ① 打开前那个元素（若它还在文档里）——最精确；
          //   ② 按 data-detail-opener 标记找回卡片上那颗「详情」按钮 ——
          //      React 重渲染换掉 DOM 节点时 ① 会落空，但标记法照样找得回来；
          //   ③ 都不行就不动焦点（让浏览器按默认走），总比强行 focus 一个已卸载节点强。
          var target = null;
          if (previous && typeof previous.focus === "function" && document.contains(previous)) {
            target = previous;
          } else {
            target = document.querySelector("[data-detail-opener]");
          }
          if (target && typeof target.focus === "function" && document.contains(target)) target.focus();
        };
      }, []);

      return el(React.Fragment, null,
        el("div", {
          className: "dshpm-modalLayer dshpm-detailDialogLayer",
          role: "presentation",
          onClick: function (event) { if (event.target === event.currentTarget) props.onClose(); }
        },
          el("div", {
            className: "dshpm-modalCard dshpm-detailDialog",
            ref: cardRef,
            role: "dialog",
            "aria-modal": "true",
            "aria-label": (item.name || item.id || "") + " " + t("action.details"),
            "data-detail-for": item.id || item.name
          },
            el("div", { className: "dshpm-detailDialogHead" },
              el("h3", { className: "dshpm-detailDialogName" }, item.name || item.id),
              item.owner ? el("span", { className: "dshpm-detailDialogOwner" }, "@" + item.owner) : null,
              el("button", {
                type: "button",
                className: "dshpm-iconBtn",
                title: t("action.closeDetails"),
                "aria-label": t("action.closeDetails"),
                "data-autofocus": "true",
                onClick: function () { props.onClose(); }
              }, el(IconClose, { size: 14 }))
            ),
            // 内容区可滚动：详情长短不一（有的带 3650 张截图里的几张、有的有长安装命令），
            // 让**内容**滚，对话框本身不超出视口。
            el("div", { className: "dshpm-detailDialogBody" },
              el(PluginDetails, {
                item: item,
                onCopy: props.onCopy,
                copied: props.copied,
                onZoomShot: function (src, alt) { setShot({ src: src, alt: alt || "" }); }
              })
            ),
            el("div", { className: "dshpm-detailDialogActions" },
              item.installed || blocked ? el("span", { className: "dshpm-detailHint" }, item.installed ? t("detail.mine") : blocked) : null,
              el("button", { type: "button", className: "dshpm-btn", onClick: props.onClose }, t("action.closeDetails")),
              item.installed && item.updateAvailable
                ? el("button", { type: "button", className: "dshpm-btn dshpm-btn--primary", onClick: function () { props.onClose(); props.onUpdates(); } }, t("detail.viewUpdates"))
                : el("button", {
                  type: "button",
                  className: "dshpm-btn dshpm-installAction" + (item.installed ? "" : " dshpm-btn--primary"),
                  disabled: !!blocked || !!props.busy || !!item.installed,
                  onClick: function () {
                    if (blocked || props.busy || item.installed) return;
                    props.onClose();
                    props.onInstall(item);
                  }
                }, props.busy ? t("action.installing") : item.installed ? t("action.installed") : t("action.install"))
            )
          )
        ),
        // 截图全屏浮层挂在对话框之后：它层级更高，且是兄弟节点（同一套「不做 portal」约定）。
        shot
          ? el(ScreenshotLightbox, { shot: shot, onClose: function () { setShot(null); } })
          : null
      );
    }

    /**
     * 能力披露：三种状态必须分开显示（上游 build-site.mjs 的硬要求）。
     *
     *   capabilities === null        ⇒ **未扫描**：说「未扫描（不代表安全）」，绝不写「无风险」
     *   capabilities === []          ⇒ 扫过、没发现能力
     *   capabilityRedLines 非空      ⇒ **风险提示**（597 条真实数据里有告警，例如
     *                                  「reads credentials/secrets AND has network access」481 条、
     *                                  「runs code at install time (postinstall)」22 条）
     *   capabilityRedLines === []    ⇒ 扫过、未发现风险模式
     *
     * 为什么红线要单独一块而不是并进「能力」：能力标签是中性描述（能读文件），
     * 红线是**风险组合**（读凭据 + 能联网 = 可能外传）。混在一起用户会滑过去。
     */
    function CapabilityDisclosure(props) {
      var item = props.item;
      var scanned = Array.isArray(item.capabilities) || Array.isArray(item.capabilityRedLines);
      if (!scanned) {
        return el("div", { className: "dshpm-detailRow" },
          el("span", { className: "dshpm-detailKey" }, t("detail.capabilities")),
          el("span", { className: "dshpm-detailValue dshpm-detailValue--muted" }, t("detail.capabilitiesNotScanned")));
      }
      var capabilities = Array.isArray(item.capabilities) ? item.capabilities : [];
      var redLines = Array.isArray(item.capabilityRedLines) ? item.capabilityRedLines : [];
      return el(React.Fragment, null,
        capabilities.length
          ? el("div", { className: "dshpm-detailRow" },
            el("span", { className: "dshpm-detailKey" }, t("detail.capabilities")),
            el("span", { className: "dshpm-tags" }, capabilities.map(function (token) {
              return el("span", { className: "dshpm-tag", key: token }, capabilityLabel(token));
            })))
          : null,
        el("div", { className: "dshpm-detailRow" },
          el("span", { className: "dshpm-detailKey" }, t("detail.redLines")),
          el("span", { className: "dshpm-detailValue" },
            redLines.length
              ? el("span", { className: "dshpm-tags" }, redLines.map(function (line) {
                // 红线原文来自目录（英文），**不翻译**：它是检测器的原话，
                // 改写会让用户以为我们自己也验证过。
                return el("span", { className: "dshpm-tag dshpm-tag--warn", key: line }, line);
              }))
              : el("span", { className: "dshpm-detailValue--muted" }, t("detail.redLinesNone")),
            item.capabilityCheckedAt
              ? el("div", { className: "dshpm-detailHint" }, t("detail.redLinesCheckedAt", { date: formatDate(item.capabilityCheckedAt) }))
              : null)));
    }

    /**
     * 截图缩略图：点一下**全屏看**（用户要求），加载失败降级成可点链接。
     *
     * 为什么要全屏：详情卡里的缩略图再怎么放大也只有 320px，而截图里是界面/图表，
     * 经常要看清一行字或一条曲线。再点一次开原图会离开市场页面，全屏浮层则原地放大、
     * Esc 就回来，不打断浏览。
     *
     * 全屏浮层复用现有 `.dshpm-modalLayer` 的那套约定（fixed 覆盖层 + Esc + 点遮罩关闭 +
     * role=dialog/aria-modal），不另造一套——它的 z-index 与「不能挡住必须点的东西」这条
     * 规则都是现成验证过的（见 .dshpm-top 的注释：回顶按钮 55 < 通知条 60 < 弹层 70）。
     *
     * 加载失败时**不给全屏**（那会打开一个空浮层），直接给原图链接：
     * 图床（GitHub raw）在国内时通时断，实测一轮 9/12 成功。
     */
    function ScreenshotThumb(props) {
      var failedState = React.useState(false);
      var failed = failedState[0];
      var setFailed = failedState[1];
      if (failed) {
        return el("a", {
          className: "dshpm-shot dshpm-shot--failed",
          href: props.src,
          target: "_blank",
          rel: "noreferrer",
          title: props.src
        }, t("detail.screenshotFailed"));
      }
      return el("button", {
        type: "button",
        className: "dshpm-shotBtn",
        title: t("detail.screenshotZoom"),
        "aria-label": t("detail.screenshotZoom"),
        onClick: function () { props.onZoom(props.src, props.alt); }
      }, el("img", {
        className: "dshpm-shot",
        src: props.src,
        loading: "lazy",
        referrerPolicy: "no-referrer",
        alt: props.alt,
        onError: function () { setFailed(true); }
      }));
    }

    /**
     * 截图全屏浮层。
     *
     * 关键取舍（与既有弹层一致，别改成别的样子）：
     *   · `position:fixed` 覆盖层，**不放进 .dshpm-root** —— 否则会成为 root 的直接子项，
     *     撞上 e2e [8]「任何直接子项都不得被压扁」那条几何断言（.dshpm-modalLayer 的注释里
     *     记着同一件事）。所以它和重启弹窗一样，挂成 root 的兄弟节点。
     *   · Esc / 点遮罩关闭：键盘用户必须能退出来，不能只剩鼠标点 × 一条路。
     *   · 图片 `object-fit:contain` + `max-*:100%`：不裁切、不放大失真，全屏是为了**看清**，
     *     不是为了铺满。
     *   · 底部给一个「在浏览器里打开原图」的链接：需要保存/分享时仍有出口。
     */
    function ScreenshotLightbox(props) {
      var shot = props.shot;
      var layer = React.useRef(null);
      React.useEffect(function () {
        function onKey(event) {
          if (event && (event.key === "Escape" || event.key === "Esc")) props.onClose();
        }
        document.addEventListener("keydown", onKey);
        return function () { document.removeEventListener("keydown", onKey); };
      }, [props.onClose]);
      // 打开时把焦点放到关闭键上：键盘用户 Tab 的第一站就是出口。
      React.useEffect(function () {
        var node = layer.current;
        if (node && typeof node.querySelector === "function") {
          var close = node.querySelector("[data-action='close']");
          if (close && typeof close.focus === "function") close.focus();
        }
      }, []);
      if (!shot) return null;
      return el("div", {
        className: "dshpm-modalLayer dshpm-lightboxLayer",
        ref: layer,
        role: "presentation",
        onClick: function (event) { if (event.target === event.currentTarget) props.onClose(); }
      },
        el("div", {
          className: "dshpm-lightbox",
          role: "dialog",
          "aria-modal": "true",
          "aria-label": shot.alt || t("detail.screenshots")
        },
          el("img", {
            className: "dshpm-lightboxImg",
            src: shot.src,
            alt: shot.alt || "",
            referrerPolicy: "no-referrer"
          }),
          el("div", { className: "dshpm-lightboxBar" },
            el("a", {
              className: "dshpm-link",
              href: shot.src,
              target: "_blank",
              rel: "noreferrer"
            }, t("detail.screenshotOpen"), el(IconExternal, { size: 11 })),
            el("button", {
              type: "button",
              className: "dshpm-iconBtn dshpm-lightboxClose",
              "data-action": "close",
              "aria-label": t("action.clear"),
              title: t("action.clear"),
              onClick: props.onClose
            }, el(IconClose, { size: 16 }))
          )
        )
      );
    }

    function PluginDetails(props) {
      var item = props.item;
      // 安装命令：上游 tarball 是「只能这样装」的兜底（有些插件只发布构建产物，
      // 用 github: 装会给用户一条坏命令）。命令串优先用目录给的 install；
      // 若目录没给而我们拿到了 tarball，就用它拼一条，别退回那条坏的 github: 命令。
      var command = item.install || (item.tarball ? 'dsh plugin --profile web add "' + item.tarball + '"' : (item.spec ? "dsh plugin add " + item.spec : ""));
      var screenshots = Array.isArray(item.screenshots) ? item.screenshots : [];
      return el("div", { className: "dshpm-detail" },
        el("div", { className: "dshpm-detailRow" },
          el("span", { className: "dshpm-detailKey" }, t("detail.description")),
          el("span", { className: "dshpm-detailValue" }, descriptionText(item.description) || "—")),
        el("div", { className: "dshpm-detailRow" },
          el("span", { className: "dshpm-detailKey" }, t("detail.version")),
          el("span", { className: "dshpm-detailValue" }, item.version || "—",
            item.installedVersion ? " · " + t("detail.installedVersion", { version: item.installedVersion }) : "")),
        el("div", { className: "dshpm-detailRow" },
          el("span", { className: "dshpm-detailKey" }, t("filter.source")),
          el("span", { className: "dshpm-detailValue" }, sourceLabel(item), " · ", item.npm || item.spec || "—")),
        el("div", { className: "dshpm-detailRow" },
          el("span", { className: "dshpm-detailKey" }, t("detail.compat")),
          el("span", { className: "dshpm-detailValue" }, item.dshRange ? t("detail.range", { range: item.dshRange }) : t("detail.compatHint"))),
        el("div", { className: "dshpm-detailRow" },
          el("span", { className: "dshpm-detailKey" }, t("detail.changes")),
          el("span", { className: "dshpm-detailValue" },
            item.changelog || (!item.releasesUrl ? t("detail.noChanges") : ""),
            item.releasesUrl ? el("a", { className: "dshpm-link", href: item.releasesUrl, target: "_blank", rel: "noreferrer" }, t("detail.releases"), el(IconExternal, { size: 11 })) : null)),
        el(CapabilityDisclosure, { item: item }),
        screenshots.length
          ? el("div", { className: "dshpm-detailRow" },
            el("span", { className: "dshpm-detailKey" }, t("detail.screenshots")),
            el("span", { className: "dshpm-shots" }, screenshots.map(function (src, index) {
              // loading=lazy：详情展开时才下载，1289 条目录项里 3650 张图，
              // 一次性全拉会拖慢列表。referrerPolicy=no-referrer 不把当前地址带给图床。
              // 加载失败降级成链接（见 ScreenshotThumb）：GitHub 图床在国内常常连不上。
              return el(ScreenshotThumb, {
                key: src,
                src: src,
                alt: t("detail.screenshotsAlt", { name: item.name, index: index + 1 }),
                onZoom: props.onZoomShot
              });
            })))
          : null,
        el("div", { className: "dshpm-detailRow" },
          el("span", { className: "dshpm-detailKey" }, t("detail.links")),
          el("span", { className: "dshpm-detailValue" },
            el("span", { className: "dshpm-tags" },
              item.url ? el("a", { className: "dshpm-link", href: item.url, target: "_blank", rel: "noreferrer", key: "repo" }, t("detail.repo"), el(IconExternal, { size: 11 })) : null,
              item.page ? el("a", { className: "dshpm-link", href: item.page, target: "_blank", rel: "noreferrer", key: "page" }, t("detail.page"), el(IconExternal, { size: 11 })) : null,
              !item.url && !item.page ? el("span", null, "—") : null))),
        item.downloads !== null && item.downloads !== undefined
          ? el("div", { className: "dshpm-detailRow" },
            el("span", { className: "dshpm-detailKey" }, t("meta.downloads", { count: formatCount(item.downloads) })),
            el("span", { className: "dshpm-detailValue dshpm-detailValue--muted" },
              item.downloadsStart && item.downloadsEnd
                ? t("detail.downloadsRange", { start: item.downloadsStart, end: item.downloadsEnd })
                : "—"))
          : null,
        // 预构建产物：有些插件只发布构建产物、从源码装不了（上游说明），
        // 所以这个字段本身就是「该怎么装」的信息，值得单独一行并可点开。
        item.tarball
          ? el("div", { className: "dshpm-detailRow" },
            el("span", { className: "dshpm-detailKey" }, t("detail.tarball")),
            el("span", { className: "dshpm-detailValue" },
              el("a", { className: "dshpm-link", href: item.tarball, target: "_blank", rel: "noreferrer" },
                t("detail.tarball"), el(IconExternal, { size: 11 }))))
          : null,
        item.added
          ? el("div", { className: "dshpm-detailRow" },
            el("span", { className: "dshpm-detailKey" }, t("detail.added")),
            el("span", { className: "dshpm-detailValue" }, formatDate(item.added)))
          : null,
        command
          ? el("div", { className: "dshpm-detailRow" },
            el("span", { className: "dshpm-detailKey" }, t("detail.command")),
            el("span", { className: "dshpm-detailValue" },
              el("code", { className: "dshpm-code" }, command),
              el("button", {
                type: "button",
                className: "dshpm-btn dshpm-btn--quiet",
                onClick: function () { props.onCopy(command); }
              }, el(IconCopy, { size: 11 }), props.copied ? t("action.copied") : t("action.copy"))))
          : null
      );
    }

    function DiscoverPane(props) {
      var state = props.state;
      if (state.phase === "loading" && !state.data) {
        return el("div", { className: "dshpm-installed" },
          el(LoadingState, { text: t("state.loadingCatalog"), hint: t("state.loadingHint") }),
          el(SkeletonGrid, null));
      }
      if (state.phase === "error" && !state.data) {
        return el(ErrorState, { error: state.error, onRetry: props.onRetry });
      }
      var payload = state.data || {};
      var items = payload.items || [];
      var page = payload.page || { page: 1, pages: 1, total: items.length };
      var categories = payload.categories || [];
      var summary = page.total === 0
        ? t("list.summaryEmpty")
        : t("list.summary", { total: page.total, page: page.page || 1, pages: page.pages || 1 });
      // 当前打开详情的条目：从当前页里按 key 找回来（只存 key 而不是 item 对象，
      // 这样刷新/换页后条目内容变了，对话框显示的是**最新**数据而不是打开那一刻的旧值）。
      // 找不到（换页了 / 被筛掉了）就视为没打开——对话框自然消失，不留一个悬着的浮层。
      var detailKey = null;
      for (var dk in props.expanded) {
        if (Object.prototype.hasOwnProperty.call(props.expanded, dk) && props.expanded[dk]) { detailKey = dk; break; }
      }
      var detailItem = null;
      if (detailKey !== null) {
        for (var di = 0; di < items.length; di += 1) {
          if ((items[di].viewKey || items[di].id || items[di].name) === detailKey) { detailItem = items[di]; break; }
        }
      }
      return el("div", { className: "dshpm-installed" },
        el("div", { className: "dshpm-toolbar" },
          el("div", { className: "dshpm-search" },
            el("span", { className: "dshpm-searchIcon" }, el(IconSearch, { size: 15 })),
            el("input", {
              className: "dshpm-input",
              type: "search",
              value: props.queryInput,
              maxLength: MAX_QUERY_LENGTH,
              placeholder: t("search.placeholder"),
              "aria-label": t("search.label"),
              onChange: function (event) { props.onQueryInput(event.target.value); },
              onKeyDown: function (event) {
                if (event.key === "Enter") {
                  event.preventDefault();
                  props.onQuerySubmit();
                }
              }
            }),
            props.queryInput
              ? el("button", { type: "button", className: "dshpm-iconBtn", title: t("action.clear"), "aria-label": t("action.clear"), onClick: props.onQueryClear },
                el(IconClose, { size: 12 }))
              : null),
          categories.length ? el("select", {
            className: "dshpm-select dshpm-categorySelect", value: props.category || "all",
            "aria-label": t("filter.category"), onChange: function (event) { props.onCategory(event.target.value); }
          }, el("option", { value: "all" }, t("filter.all")), categories.map(function (item) {
            return el("option", { key: item.id, value: item.id }, categoryLabel(props.categories, item.id));
          })) : null,
          el("select", {
            className: "dshpm-select dshpm-sourceSelect", value: props.source,
            "aria-label": t("filter.source"), onChange: function (event) { props.onSource(event.target.value); }
          }, el("option", { value: "all" }, t("filter.sources")),
            el("option", { value: "npm" }, "npm"), el("option", { value: "git" }, "Git"),
            el("option", { value: "tarball" }, t("filter.archive")),
            el("option", { value: "unknown" }, t("filter.unknown"))),
          el("label", { className: "dshpm-sr", htmlFor: "dshpm-sort" }, t("filter.sort")),
          el("select", {
            className: "dshpm-select",
            id: "dshpm-sort",
            value: props.sort,
            "aria-label": t("filter.sort"),
            onChange: function (event) { props.onSort(event.target.value); }
          }, SORTS.filter(function (option) { return props.query || option.id !== "relevance"; }).map(function (option) {
            return el("option", { key: option.id, value: option.id }, t(option.key));
          }))
        ),
        categories.length ? el(CategoryFilters, {
          items: categories, categories: props.categories, category: props.category, onCategory: props.onCategory
        }) : null,
        payload.installedKnown === false && !props.readOnly
          ? el("div", { className: "dshpm-staleNote", role: "status" }, t("detail.checkStatus"),
              el("button", { className: "dshpm-btn", type: "button", onClick: props.onRetry }, t("action.retry"))) : null,
        state.phase === "error" && state.data
          ? el(ErrorState, { error: state.error, onRetry: props.onRetry })
          : null,
        items.length
          ? el("div", { className: "dshpm-grid" }, items.map(function (item, index) {
            var key = item.viewKey || item.id || item.name;
            var expanded = !!props.expanded[key];
            // 详情**不在网格里**（用户要求改成居中对话框）：它以前是卡片子节点（挤在 232px
            // 窄列里太丑），后来改成跨行卡片（会顶动列表、视线要跟着滚）。现在是浮层对话框，
            // 列表位置完全不动。对话框在网格**外面**单独渲染（见下面的 detailItem）。
            return el(PluginCard, {
              key: key,
              index: index,
              item: item,
              categories: props.categories,
              expanded: expanded,
              // 读 key **集合**：同时装多个时每张卡各自转圈（原先只认 busyKey 单个 key，
              // 装 A 又点 B 会让 A 的转圈消失——见 index 里 busyKeys 的注释）。
              busy: typeof props.isBusyKey === "function"
                ? props.isBusyKey("install:" + key)
                : props.busyKey === "install:" + key,
              busyKind: props.busyKind,
              copied: props.copied === key,
              readOnly: props.readOnly,
              installedKnown: payload.installedKnown,
              onToggleDetails: props.onToggleDetails,
              onCopy: function (command) { props.onCopy(command, key); }
            });
          }))
          : el(EmptyState, {
            title: t("list.empty.title"),
            body: t("list.empty.body"),
            actionLabel: t("list.empty.action"),
            onAction: props.onResetFilters
          }),
        // 底栏总是渲染：结果总数原先挂在网格上方、对任意页数都可见，挪进底栏后
        // 不能因为「只有 1 页」就把它藏起来（`pages > 1` 只决定里面有没有翻页按钮）。
        el(Pager, {
          page: page.page || 1,
          pages: page.pages || 1,
          summary: summary,
          loading: state.phase === "loading",
          busy: state.phase === "loading",
          onPrev: function () { props.onPage((page.page || 1) - 1); },
          onNext: function () { props.onPage((page.page || 1) + 1); },
          onFirst: function () { props.onPage(1); }
        }),
        // 详情对话框：固定定位的浮层，放在这里（而**不是**网格内）——
        // 它不参与网格布局，所以打开/关闭不会顶动列表，用户视线不丢。
        detailItem
          ? el(PluginDetailDialog, {
            key: detailKey,
            item: detailItem,
            readOnly: props.readOnly,
            installedKnown: payload.installedKnown,
            busy: state.phase !== "ready" || props.isBusyKey("install:" + detailKey),
            onInstall: props.onInstall,
            onUpdates: props.onUpdates,
            copied: props.copied === detailKey,
            onClose: function () { props.onToggleDetails(detailKey); },
            onCopy: function (command) { props.onCopy(command, detailKey); }
          })
          : null
      );
    }

    // ───────────────────────────── 结果提示 ─────────────────────────────
    /** applied：这次调用到底**装上没有**——回执行不行、批量计成功还是失败，都看它，
     * 与气泡的严重级别（success/warn/info）解耦。restart-required 是「装好了，重启 DSH
     * 才换到新代码」：文件已就位，算成功；以前按 kind!=='success' 计失败，于是带重启的
     * 更新永远汇成「成功 0、失败 2」，看起来像更新坏了。 */
    /**
     * 激活状态 → 文案（v1.1.7）。**这是「不说谎」的落点**：以前只要宿主回 applied 就写
     * 「已安装 {name}」，而 applied 也可能意味着「装进了 node_modules，但 profile 的 bundle
     * 列表里从来没有它」——用户看到绿色回执，插件却永远不出现。
     *
     * 返回 null 表示这次不谈激活（卸载、没有 activation 字段、或状态是 unknown 但用户
     * 已经在别的文案里得到答复），调用方保持原样。
     */
    function activationNotice(activation, name) {
      if (!activation || typeof activation.state !== "string") return null;
      var state = activation.state;
      var installed = activation.installed ? String(activation.installed) : "";
      var expected = activation.expected ? String(activation.expected) : "";
      if (state === "live") {
        // 版本回读对不上：目录说 0.63.0、磁盘上还是 0.62.3，不能照样写「已更新到 0.63.0」。
        if (activation.versionMatches === false && installed) {
          if (activation.versionIssue === "downgrade") {
            return { kind: "error", applied: false, text: t("notice.installDowngrade", { name: name, installed: installed }) };
          }
          if (activation.versionIssue === "mirror-lag") {
            return { kind: "warn", applied: true, text: t("notice.installMirrorLag", { name: name, installed: installed, expected: expected }) };
          }
          return { kind: "warn", applied: true, text: t("notice.installLiveMismatch", { name: name, installed: installed, expected: expected }) };
        }
        return { kind: "success", applied: true, text: t("notice.installLive", { name: name }) };
      }
      if (state === "inert") return { kind: "warn", applied: false, text: t("notice.installInert", { name: name }) };
      if (state === "broken") return { kind: "error", applied: false, text: t("notice.installBroken", { name: name }) };
      if (state === "disabled") return { kind: "warn", applied: true, text: t("notice.installDisabled", { name: name }) };
      if (state === "unknown") return { kind: "info", applied: true, text: t("notice.installUnknown", { name: name }) };
      // restart 交给原来那条「重启 DSH 后生效」的文案，那里已经有重启横幅配合。
      return null;
    }

    /**
     * 宿主 `ChangeResult.application` 的封闭集合（契约 §2.4）。
     *
     * 为什么客户端也要有一份：宿主半在进程里被 Loader 缓存，**装完新版本后要重启才换**
     * （docs/RELEASING.md §5），而客户端半随包更新即生效。于是存在一个真实的混版本窗口：
     * **新客户端 + 旧宿主半**。若那时的内核回了一个旧宿主半没见过的状态，旧半按
     * `application !== 'failed'` 会回 ok:true，客户端照原样落到「else 成功」分支——
     * 一次没人确认过的操作被渲染成绿色成功（实测 `_verify/unknown-application-client.mjs`：
     * 'unknown' / 'appliedd' / 数字 1 全部 ⇒ kind=success, applied=true，批量还按 applied
     * 计成功）。服务端半收紧后这条只在混版本窗口里可达，但那正是最容易出事的窗口。
     * 缺 application 字段仍按原样默认 applied（那是既有契约形状，不在这里改）。
     */
    var CHANGE_APPLICATIONS = {
      "applied": true,
      "restart-required": true,
      "overridden": true,
      "failed": true,
      "cancelled": true
    };

    function applicationKnown(raw) {
      return typeof raw === "string" && CHANGE_APPLICATIONS[raw] === true;
    }

    function noticeFromResult(payload, kind, name) {
      var applicationRaw = payload && payload.application ? String(payload.application) : null;
      // 只有**给了值但读不懂**才拦（没给值沿用既有的 applied 默认，不改既有形状）。
      if (applicationRaw !== null && !applicationKnown(applicationRaw)) {
        return { kind: "error", applied: false, text: t("notice.unknownApplication", { name: name, application: applicationRaw }) };
      }
      var application = applicationRaw === null ? "applied" : applicationRaw;
      var changed = !payload || payload.changed !== false;
      var warnings = payload && payload.warnings && payload.warnings.length ? payload.warnings.join("；") : "";
      // 热挂载的结果**优先于** application 那条默认文案。原因：宿主回 restart-required 是
      // 它对「自己能不能热应用」的判断，而市场随后替它挂上了（见 host 半的 hot-mount.js）。
      // 此时若照着 application 写「重启 DSH 后生效」，用户会看到一条**假的**待重启提示——
      // 东西已经在跑了，而重启横幅也会跟着亮起来。反过来，挂载失败时必须把失败原因说出来，
      // 否则用户只知道「要重启」，不知道市场替他试过、以及为什么没成。
      var hotMounted = payload && payload.hotMounted === true;
      var hotFailed = payload && payload.hotMounted === false;
      var base;
      // N3：官方更新失败后回装旧版成功，绝不能渲染成「已安装/成功」。
      if (payload && payload.restoreFailed === true) {
        base = { kind: "error", applied: false, text: t("notice.updateRestoreFailed", { name: name }) };
      } else if (payload && payload.updated === false && payload.restored === true) {
        base = { kind: "error", applied: false, text: t("notice.updateRestored", { name: name }) };
      } else if (hotMounted && changed !== false) {
        base = { kind: "success", applied: true, text: t("notice.installHotMounted", { name: name }) };
      } else if (hotFailed && changed !== false) {
        var reason = payload.hotMountReason ? String(payload.hotMountReason) : "";
        base = {
          kind: "warn",
          applied: true,
          text: reason === ""
            ? t("notice.installRestart", { name: name })
            : t("notice.installHotMountFailed", { name: name, reason: reason })
        };
      } else if (!changed && application !== "restart-required" && application !== "overridden" && application !== "cancelled") {
        base = { kind: "info", applied: false, text: t("notice.noChange") };
      } else if (application === "restart-required") {
        base = { kind: "warn", applied: true, text: kind === "remove" ? t("notice.removeRestart", { name: name }) : t("notice.installRestart", { name: name }) };
      } else if (application === "cancelled") {
        base = { kind: "info", applied: false, text: kind === "remove" ? t("notice.removeCancelled", { name: name }) : t("notice.installCancelled", { name: name }) };
      } else if (application === "overridden") {
        base = { kind: "warn", applied: true, text: t("notice.installOverridden", { name: name }) };
      } else {
        base = { kind: "success", applied: true, text: kind === "remove" ? t("notice.removeApplied", { name: name }) : t("notice.installApplied", { name: name }) };
      }      // 激活回读**覆盖**默认那句「已安装」：默认那句是在没证据的情况下说的，
      // 现在有证据了（或有「读不到」的证据），就该按证据说。
      // 唯一例外：`changed === false`（宿主说这次什么都没改）时保留「没有产生变更」——
      // 那句本身是重要信息，用「并已在运行」盖掉就等于把「你的更新其实没落地」瞒下来了。
      // 但**版本对不上**时必须盖：那正是「说更新了、磁盘还是旧版」的那一类。
      // 热挂载成功时也**不**覆盖：市场已经给了比 activation 更准的一句（上面那条），
      // 再用「并已在运行」盖一遍反而丢掉了「不用重启」这个对用户最关键的信息。
      var detailed = activationNotice(payload && payload.activation, name);
      var mismatch = !!(payload && payload.activation && payload.activation.versionMatches === false);
      if (detailed !== null && !hotMounted && (changed !== false || mismatch)) base = detailed;
      if (warnings) base.text = base.text + " · " + t("notice.installWarnings", { warnings: warnings });
      return base;
    }

    /**
     * 开关结果 → 回执。**必须看 `changed` / `application`，不能只看有没有 `error`**：
     * 宿主的 `/toggle` 用 `ok = application === 'cancelled' ? true : (error === null && application !== 'failed')`，
     * 所以 `{application:'cancelled'}`（不带 error）会**正常 resolve**，`changed:false` 也一样。
     * 以前两条开关路径各自手写 `kind: payload.error ? "error" : "success"` 且文案恒为
     * 「已启用/已停用 {name}」——于是宿主明明说「什么都没改 / 已取消」，界面照样报绿色成功；
     * 而带 error 的 cancelled 还会渲染成「红壳 + 成功文案」（级别与正文自相矛盾）。
     * 安装/卸载早就走 noticeFromResult 处理这两种情况，开关是唯一漏掉的两处。
     */

    var SORTS = [
      { id: "relevance", key: "sort.relevance" },
      { id: "top", key: "sort.top" },
      { id: "new", key: "sort.new" },
      { id: "downloads", key: "sort.downloads" },
      { id: "name", key: "sort.name" }
    ];

    // ───────────────────── 可更新插件页（第三个页签：发现 / 已安装 / 可更新） ─────────────────────
    // 由「头部按钮就地展开的抽屉」搬成页签——用户圈的那个位置（已安装右边再开一个）。
    // 页头右侧两个按钮（用户指定）：左边是**合并后的单按钮状态机**——没检查过显示
    //「检查更新」，按下重读列表；检查过且有更新变成「一键更新（N）」，没有则变成
    //「重新检查」（原页脚那颗独立按钮合并进来了）。右边管市场本体（插件市场更新）。
    // 两颗按钮样式统一（primary）；忙碌态与回执气泡沿用原来那套。
    // 逐个点仍然保留：一次只改一个依赖、失败不连坐，想稳就一条条来。
    // 只根据这次 /installed 返回的目录状态判断检查结论。
    function installedCountOf(payload) {
      if (payload && typeof payload.installedCount === "number") return payload.installedCount;
      return ((payload && payload.bundles) || []).filter(function (b) {
        return b.installed !== false && !b.official && (!b.availability || b.availability === "profile");
      }).length;
    }

    function updateCheck(payload) {
      var catalog = payload && payload.catalog;
      var bundles = payload && payload.bundles || [];
      if (payload && payload.manager && payload.manager.available === false) {
        return { unavailable: true, text: t("err.manager-unavailable.title") };
      }
      if (catalog && !catalog.available) return { unavailable: true, text: t("updates.noCatalog.title") };
      var messages = [];
      if (catalog && catalog.stale) messages.push(t("updates.cached"));
      var unknownBundles = bundles.filter(function (b) { return b.update && b.latest === null && b.latestSource !== "registry"; });
      var unknown = catalog && typeof catalog.unknown === "number" ? catalog.unknown : unknownBundles.length;
      if (unknown) {
        var names = unknownBundles.slice(0, 3).map(function (b) { return b.name; });
        messages.push(t("updates.unknown", { count: unknown, names: names.length ? names.join("、") + (unknownBundles.length > 3 ? "…" : "") : t("updates.unknownNoName") }));
      }
      var blocked = bundles.filter(function (b) { return b.updateBlocked; });
      if (blocked.length) messages.push(t("updates.blocked", { count: blocked.length }) + " " +
        blocked.slice(0, 4).map(function (b) { return b.name; }).join(", ") + (blocked.length > 4 ? "…" : ""));
      if (blocked.some(function (b) { return b.updateBlocked === "git-commit"; })) messages.push(t("updates.gitBlocked"));
      return { text: messages.join(" "), stale: !!(catalog && catalog.stale) };
    }

    

    function UpdatesPane(props) {
      var state = props.state || {};
      var bundles = props.bundles || [];
      var results = props.results || {};
      var snoozedList = props.snoozedBundles || [];
      var batch = props.batch || null;
      var batchRunning = !!(batch && batch.running);
      var check = updateCheck(state.data);
      var self = props.self || {};
      var selfInstalling = self.phase === "installing";
      var selfChecking = self.phase === "checking";
      var subtitle = batchRunning ? t("updates.batchProgress", { done: batch.done, total: batch.total })
      : state.phase === "loading" ? t("updates.checking")
      : state.phase === "error" ? t("updates.failed.title")
      : bundles.length ? t("updates.subtitle", { installed: props.installedCount || 0, count: props.count || 0 })
      : check.text || t("updates.subtitleEmpty", { installed: props.installedCount || 0 });
      var selected = props.selected || {};
      var selectedCount = 0;
      var allSelected = bundles.length > 0;
      for (var bi = 0; bi < bundles.length; bi++) {
        if (selected[bundles[bi].name]) selectedCount += 1; else allSelected = false;
      }
      var failedNames = [];
      var resKeys = Object.keys(results);
      for (var rk = 0; rk < resKeys.length; rk++) {
        if (results[resKeys[rk]] && results[resKeys[rk]].ok === false) failedNames.push(resKeys[rk]);
      }
      var staleFailure = state.phase === "error" && state.data ? errorCopy(state.error) : null;

      function rowActions(bundle, busy, isSnoozedRow) {
        if (isSnoozedRow) {
          return el("div", { className: "dshpm-updateActions" },
          el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-restoreSnoozeBtn", disabled: props.readOnly === true, onClick: function () { if (props.onRestoreSnooze) props.onRestoreSnooze(bundle); } }, t("snooze.restore")),
          el("button", { type: "button", className: "dshpm-btn", disabled: props.readOnly === true || batchRunning, onClick: function () { if (props.onUpdate) props.onUpdate(bundle, false); } }, t("snooze.manualUpdate")));
        }
        return el("div", { className: "dshpm-updateActions" },
        el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-snoozeBtn", disabled: batchRunning || props.readOnly === true, title: t("snooze.hint"), onClick: function () { if (props.onSnooze) props.onSnooze(bundle); } }, t("snooze.action")),
        bundle.changesLink ? el("a", { className: "dshpm-btn dshpm-btn--quiet dshpm-actionLink", href: bundle.changesLink, target: "_blank", rel: "noopener noreferrer", title: t("updates.changesTitle") }, t("updates.viewProject")) : null,
        el("button", { type: "button", className: "dshpm-btn dshpm-btn--primary", disabled: busy || props.readOnly === true || batchRunning, "aria-busy": busy ? "true" : "false", "aria-label": bundle.name + " " + t("updates.action"), title: props.readOnly ? t("readonly.body") : t("action.update", { version: bundle.latest }), onClick: function () { props.onUpdate(bundle); } }, el(busy ? IconSpinner : IconDownload, { size: 14 }), busy ? t("action.updating") : t("action.update", { version: bundle.latest })));
      }

      function body() {
        if (state.phase === "loading" && !state.data) {
          return el("div", { className: "dshpm-drawerList" },
          el("div", { className: "dshpm-drawerLoading" }, el(IconSpinner, { size: 12 }), el("span", null, t("updates.loading"))),
          el("div", { className: "dshpm-updateRow dshpm-updateRow--ghost" }),
          el("div", { className: "dshpm-updateRow dshpm-updateRow--ghost" }));
        }
        if (state.phase === "error" && !state.data) {
          return el(EmptyState, { title: t("updates.failed.title"), body: t("updates.failed.body", { reason: staleFailure && (staleFailure.message || staleFailure.title) || "" }), actionLabel: t("action.retry"), onAction: props.onReload });
        }
        if (bundles.length === 0 && check.unavailable && !props.readOnly) {
          return el(EmptyState, { title: t("updates.noCatalog.title"), body: t("updates.noCatalog.body"), actionLabel: t("action.refresh"), onAction: props.onRefreshCatalog });
        }
        if (!bundles.length) {
          if (props.readOnly) return null;
          return el(EmptyState, { title: t("updates.subtitleEmpty", { installed: props.installedCount || 0 }), body: check.text || "", actionLabel: t("action.refresh"), onAction: props.onRefreshCatalog });
        }
        return el("div", { className: "dshpm-drawerList" },
        el("div", { className: "dshpm-updateLabels", "aria-hidden": "true" }, el("span", null, t("updates.package")), el("span", null, t("updates.versions")), el("span", null, t("updates.operation"))),
        el("div", { className: "dshpm-updateToolbar" },
        el("label", { className: "dshpm-updateSelectAll" },
        el("input", { type: "checkbox", className: "dshpm-updateSelectAllBox", "aria-label": t("updates.selectAll"), checked: allSelected, disabled: batchRunning || props.readOnly === true, onChange: function () { if (props.onSelectAll) props.onSelectAll(!allSelected); } }),
        el("span", null, t("updates.selectAll"))),
        el("span", { className: "dshpm-detailHint", "data-selected-count": String(selectedCount) }, t("updates.selectedCount", { count: selectedCount })),
        el("button", { type: "button", className: "dshpm-btn dshpm-btn--primary dshpm-updateSelectedBtn", disabled: selectedCount === 0 || batchRunning || props.readOnly || !!props.busyKey || selfInstalling || state.phase !== "ready", "aria-busy": batchRunning ? "true" : "false", onClick: function () { var picked = bundles.filter(function (b) { return !!selected[b.name]; }); if (props.onUpdateSelected) props.onUpdateSelected(picked); } }, t("action.updateSelected", { count: selectedCount })),
        failedNames.length > 0 && !batchRunning ? el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-retryFailedBtn", onClick: function () { if (props.onSelectFailed) props.onSelectFailed(failedNames); } }, t("updates.retryFailed", { count: failedNames.length })) : null),
        bundles.map(function (bundle, index) {
          var key = bundle.name;
          var busy = props.isBusyKey ? props.isBusyKey("install:" + key) : (props.busyKey === "install:" + key || props.busyKey === key);
          var result = results[key] || null;
          var riskState = bundle.riskState || null;
          var description = descriptionText(bundle.description);
          return el("article", { key: key, className: "dshpm-updateRow", "data-busy": busy ? "true" : "false", "data-done": result && result.ok ? "true" : "false", "data-name": key, style: { animationDelay: Math.min(index, 8) * 22 + "ms" } },
          el("div", { className: "dshpm-updateMain" },
          el("label", { className: "dshpm-updateCheck", title: t("updates.selectRow") },
          el("input", { type: "checkbox", className: "dshpm-updateCheckbox", "aria-label": t("updates.selectRow") + " " + key, checked: !!selected[key], disabled: batchRunning || props.readOnly === true, onChange: function () { if (props.onToggleSelect) props.onToggleSelect(key); } })),
          el(PluginMark, { category: bundle.catalogCategory }),
          el("div", { className: "dshpm-updateText" },
          el("div", { className: "dshpm-updateName" }, bundle.name),
          description ? el("p", { className: "dshpm-updateDesc", title: description }, description) : null,
          el("div", { className: "dshpm-updateMetaLine" },
          bundle.update === "git" ? el("span", null, t("updates.reasonGit"))
            : bundle.update === "registry" ? el("span", null, t("updates.reasonNpm")) : null,
          riskState === "found" ? el("span", { className: "dshpm-tag dshpm-tag--warn" }, t("updates.riskFound")) : riskState === "none-found" ? el("span", { className: "dshpm-tag" }, t("updates.riskNone")) : el("span", { className: "dshpm-tag" }, t("trust.scanUnscanned")),
          bundle.pendingRestart === true ? el("span", null, t("updates.pendingRestartNote")) : null),
          result ? el("div", { className: "dshpm-updateResult", role: "status", "data-ok": String(!!result.ok) }, el(result.ok ? IconCheck : IconAlert, { size: 14 }), el("span", null, result.text)) : null)),
          el("div", { className: "dshpm-updateVersions" },
          el("span", { className: "dshpm-versionFrom" }, "v" + (bundle.version || "?")),
          el("span", { className: "dshpm-versionArrow", "aria-hidden": "true" }, "→"),
          el("span", { className: "dshpm-versionTo" }, "v" + (bundle.latest || "?"))),
          rowActions(bundle, busy, false));
        }));
      }

      function snoozedSection() {
        if (!snoozedList.length) return null;
        return el("div", { className: "dshpm-snoozedSection", "data-testid": "snoozed-group" },
        el("div", { className: "dshpm-snoozedHeader" }, t("snooze.groupTitle", { count: snoozedList.length })),
        el("div", { className: "dshpm-snoozedHint" }, t("snooze.groupHint")),
        snoozedList.map(function (b) {
          return el("div", { className: "dshpm-updateRow dshpm-snoozedRow", "data-snoozed-name": b.name, key: "snoozed-" + b.name },
          el("div", { className: "dshpm-updateMain" },
          el(PluginMark, { category: b.catalogCategory }),
          el("div", { className: "dshpm-updateText" }, el("div", { className: "dshpm-updateName" }, b.name), el("div", { className: "dshpm-detailHint" }, t("snooze.snoozedVersion", { version: b.latest })))),
          rowActions(b, false, true));
        }),
        el("div", { className: "dshpm-featureActions" },
        props.snoozePrunePreview
        ? el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-confirmPruneSnooze", onClick: function () { if (props.onPruneSnooze) props.onPruneSnooze(true); } }, t("snooze.confirmPrune", { count: props.staleSnoozeCount }))
        : el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-pruneSnoozeBtn", onClick: function () { if (props.onPruneSnooze) props.onPruneSnooze(false); } }, t("snooze.checkPrune"))));
      }

      return el("section", { className: "dshpm-updatesPanel dshpm-updatesPage", "aria-label": t("updates.title") },
      el("div", { className: "dshpm-drawerHead" },
      el("div", { className: "dshpm-drawerHeading" }, el("h2", { className: "dshpm-drawerTitle" }, t("updates.title")), el("div", { className: "dshpm-drawerSubtitle" }, subtitle)),
      bundles.length > 1 || batchRunning ? el("button", { type: "button", className: "dshpm-btn dshpm-btn--primary dshpm-updateAll", disabled: batchRunning || props.readOnly || !!props.busyKey || selfInstalling || state.phase !== "ready", "aria-busy": batchRunning ? "true" : "false", onClick: function () { props.onUpdateAll(); } }, el(batchRunning ? IconSpinner : IconDownload, { size: 15 }), t("action.updateAllCount", { count: batchRunning ? batch.total : bundles.length })) : null),
      check.text && bundles.length > 0 ? el("div", { className: "dshpm-staleNote", role: "status" }, el(IconInfo, { size: 15 }), el("span", null, check.text), check.stale ? el("button", { type: "button", className: "dshpm-btn", onClick: props.onRefreshCatalog }, t("action.refresh")) : null) : null,
      check.stale && !bundles.length ? el("button", { type: "button", className: "dshpm-btn", onClick: props.onRefreshCatalog }, t("action.refresh")) : null,
      self.available || selfInstalling || self.phase === "done"
      ? el("div", { className: "dshpm-selfBanner" }, el("span", { className: "dshpm-rowMeta" }, selfInstalling ? t("action.updatingSelf") : t("self.available", { version: self.version || "" })), el("button", { type: "button", className: "dshpm-btn dshpm-btn--primary", disabled: !self.available || self.busy || batchRunning, "aria-busy": self.busy ? "true" : "false", onClick: function () { if (self.onApply) self.onApply(); } }, selfInstalling || selfChecking ? el(IconSpinner, { size: 12 }) : null, self.label))
      : null,
      staleFailure !== null && bundles.length > 0 ? el("div", { className: "dshpm-staleNote", role: "status" }, el(IconAlert, { size: 12 }), el("span", null, t("updates.staleFailure", { reason: staleFailure.message || staleFailure.title })), el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet", onClick: props.onReload }, t("action.retry"))) : null,
      resKeys.length ? el("details", { className: "dshpm-receipts", open: true },
        el("summary", null, t("updates.receipts")),
        resKeys.map(function (name) {
          var result = results[name];
          if (!result) return null;
          var current = state.phase === "ready" && state.data && (state.data.bundles || []).find(function (b) { return b.name === name && b.installed === true; });
          return el("div", { key: name, className: "dshpm-updateResult", "data-ok": String(!!result.ok) },
            el("strong", null, name), el("span", null, result.text),
            el("span", { className: "dshpm-detailHint" }, current && current.version
              ? t("updates.actual", { version: current.version }) : t("updates.unconfirmed")));
        })) : null,
      el("div", { className: "dshpm-drawerBody" }, body()),
      snoozedSection());
    };
    // ── 管理工具页（UI-01～UI-04）：健康检查与清单迁移独立成区，各自独立状态与竞态令牌 ──
    var HEALTH_RESULT_MAX_AGE_MS = 10 * 60 * 1000;
    var COMPARE_MAX_BODY_BYTES = 64 * 1024;

    function utf8ByteLength(text) {
      if (typeof TextEncoder === "function") return new TextEncoder().encode(text).length;
      return unescape(encodeURIComponent(text)).length;
    }

    function compareRequestBytes(rawText) {
      return utf8ByteLength(JSON.stringify({ manifest: rawText }));
    }

    function healthFindingTitle(code) {
      if (code === "manager-unavailable") return t("health.code.manager-unavailable");
      if (code === "bundles-read-failed") return t("health.code.bundles-read-failed");
      if (code === "plugins-read-failed") return t("health.code.plugins-read-failed");
      if (code === "bundle-load-error") return t("health.code.bundle-load-error");
      if (code === "plugin-fiber-failed") return t("health.code.plugin-fiber-failed");
      if (code === "enabled-but-not-running") return t("health.code.enabled-but-not-running");
      if (code === "update-source-unverified") return t("health.code.update-source-unverified");
      if (code === "pending-restart") return t("health.code.pending-restart");
      if (code === "catalog-unavailable") return t("health.code.catalog-unavailable");
      if (code === "catalog-stale") return t("health.code.catalog-stale");
      if (code === "restore-failed") return t("health.code.restore-failed");
      if (code === "update-unverified") return t("health.code.update-unverified");
      if (code === "manifest-warning") return t("health.code.manifest-warning");
      return t("health.code.unknown");
    }
    function compareGroupTitle(key, count) {
      if (key === "sourceConflict") return t("export.cConflict", { count: count });
      if (key === "unportable") return t("export.cUnportable", { count: count });
      if (key === "versionDifferent") return t("export.cVerDiff", { count: count });
      if (key === "missingCatalogMatched") return t("export.cMatched", { count: count });
      if (key === "missingUnknown") return t("export.cUnknown", { count: count });
      return t("export.cAlready", { count: count });
    }
    function unusedHealthKeyHelper(code) {
      if (code === "bundle-load-error") return "health.code.bundle-load-error";
      if (code === "plugin-fiber-failed") return "health.code.plugin-fiber-failed";
      if (code === "enabled-but-not-running") return "health.code.enabled-but-not-running";
      if (code === "update-source-unverified") return "health.code.update-source-unverified";
      if (code === "pending-restart") return "health.code.pending-restart";
      if (code === "catalog-unavailable") return "health.code.catalog-unavailable";
      if (code === "catalog-stale") return "health.code.catalog-stale";
      if (code === "restore-failed") return "health.code.restore-failed";
      if (code === "update-unverified") return "health.code.update-unverified";
      if (code === "manifest-warning") return "health.code.manifest-warning";
      return "";
    }

    function HealthSection(props) {
      var data = props.healthData || null;
      var busy = props.healthBusy === true;
      var reqError = props.healthError || null;
      var verdict = busy ? "loading" : reqError ? "unknown" : data ? data.verdict : "idle";
      var isStale = props.healthStale === true;
      var ts = data && data.checkedAt ? Date.parse(data.checkedAt) : NaN;
      if (!isNaN(ts) && Date.now() - ts > HEALTH_RESULT_MAX_AGE_MS) isStale = true;
      var findings = data && Array.isArray(data.findings) ? data.findings : [];
      var groups = [
        { key: "error", label: t("health.groupError", { count: 0 }), items: [] },
        { key: "warn", label: t("health.groupWarn", { count: 0 }), items: [] },
        { key: "info", label: t("health.groupInfo", { count: 0 }), items: [] }
      ];
      for (var i = 0; i < findings.length; i++) {
        var f = findings[i];
        if (!f) continue;
        if (f.severity === "error") groups[0].items.push(f);
        else if (f.severity === "warn") groups[1].items.push(f);
        else groups[2].items.push(f);
      }
      groups[0].label = t("health.groupError", { count: groups[0].items.length });
      groups[1].label = t("health.groupWarn", { count: groups[1].items.length });
      groups[2].label = t("health.groupInfo", { count: groups[2].items.length });
      var statusText = t("health.idle");
      if (busy) statusText = t("health.checking");
      else if (verdict === "unknown") statusText = t("health.unknown");
      else if (verdict === "ok") statusText = t("health.ok");
      else if (verdict === "warnings" || verdict === "issues") {
        var counts = [];
        if (groups[0].items.length) counts.push(t("health.summaryIssues", { count: groups[0].items.length }));
        if (groups[1].items.length) counts.push(t("health.summaryWarnings", { count: groups[1].items.length }));
        statusText = counts.join(" · ") || t("health.unknown");
      } else if (data) statusText = t("health.unknown");
      var expandedGroups = props.expandedGroups || {};
      var toggleGroup = props.onToggleGroup || function () {};
      return el("section", { className: "dshpm-toolSection dshpm-healthSection", "aria-label": t("health.shortTitle") },
        el("div", { className: "dshpm-toolSectionHead" },
          el("div", null,
            el("div", { className: "dshpm-toolTitle" }, t("health.shortTitle")),
            el("p", { className: "dshpm-toolDesc" }, t("health.shortDesc"))),
          el("div", { className: "dshpm-toolActions" },
            el("button", { type: "button", className: "dshpm-btn dshpm-healthRunBtn dshpm-toolBtn", disabled: busy, "aria-busy": busy ? "true" : "false", onClick: function () { if (props.onRunHealth) props.onRunHealth(); } },
              busy ? el(IconSpinner, { size: 14 }) : null,
              data ? t("health.rerun") : t("health.start")))),
        el("div", { className: "dshpm-toolStatusLine", "aria-live": "polite", "data-health-verdict": verdict, "data-state": verdict },
          el("span", null, statusText),
          el("span", { className: "dshpm-detailHint" }, t("health.readOnlyBadge"))),
        reqError && !busy ? el("div", { className: "dshpm-staleNote", role: "alert", "data-health-error": "true" },
          el(IconAlert, { size: 14 }),
          el("span", null, data ? t("health.staleAfterFail") : t("health.failHint", { reason: (props.errorMessageOf ? props.errorMessageOf(reqError) : String(reqError.message || "")) }))) : null,
        isStale && data && !reqError ? el("div", { className: "dshpm-detailHint", role: "status" }, t("health.staleHint")) : null,
        data ? el("div", { className: "dshpm-detailHint" },
          t("health.meta", { profile: data.profile || "-", host: data.hostVersion || "-", time: isNaN(ts) ? "-" : new Date(ts).toLocaleString() }) + " · " + t("health.sources", { list: (data.sources || []).join(", ") })) : null,
        data ? groups.map(function (g) {
          if (!g.items.length) return null;
          var open = expandedGroups[g.key] === true;
          return el("div", { className: "dshpm-healthGroup", "data-severity": g.key, key: "hg-" + g.key },
            el("button", { type: "button", className: "dshpm-healthGroupHead", "aria-expanded": open ? "true" : "false", onClick: function () { toggleGroup(g.key); } },
              el("span", { "aria-hidden": "true" }, open ? "▾" : "▸"),
              el("span", null, g.label)),
            open ? g.items.map(function (f, idx) {
              return el("div", { className: "dshpm-healthFinding", "data-code": f.code, "data-severity": f.severity, key: g.key + "-" + idx },
                el("div", null,
                  el("span", { className: "dshpm-findingName" }, f.package ? f.package + " · " : ""),
                  el("span", null, healthFindingTitle(f.code))),
                el("div", { className: "dshpm-healthEvidence" }, t("health.evidenceLabel", { text: f.evidence || "-" })),
                el("div", { className: "dshpm-healthSuggest" }, t("health.suggestion", { text: f.suggestion || "-" })),
                el("details", { className: "dshpm-detailHint" }, el("summary", null, t("health.codeLabel")), el("div", null, String(f.code || ""))));
            }) : null);
        }) : null,
        data ? el("div", { className: "dshpm-toolActions", style: { marginTop: "10px" } },
          el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-toolBtn", onClick: function () { if (props.onCopyJobDiagnostics) props.onCopyJobDiagnostics(); } }, t("jobs.copyRecentDiag"))) : null);
    }

    var COMPARE_GROUP_DEFS = [
      { key: "sourceConflict", labelKey: "export.cConflict", field: "sourceConflict" },
      { key: "unportable", labelKey: "export.cUnportable", field: "unportable" },
      { key: "versionDifferent", labelKey: "export.cVerDiff", field: "versionDifferent" },
      { key: "missingCatalogMatched", labelKey: "export.cMatched", field: "missingCatalogMatched" },
      { key: "missingUnknown", labelKey: "export.cUnknown", field: "missingUnknown" },
      { key: "alreadyInstalled", labelKey: "export.cAlready", field: "alreadyInstalled" }
    ];

    function formatFileSize(size) {
      var n = Number(size);
      if (!isFinite(n) || n < 0) return "-";
      if (n < 1024) return n + " B";
      return (Math.round(n / 102.4) / 10) + " KB";
    }

    function renderCompareEntry(groupKey, item, idx, unknownLabel) {
      var name = item && item.name ? item.name : "-";
      var meta = "";
      if (groupKey === "versionDifferent") meta = t("export.itemVerDiff", { cur: item.installedVersion || unknownLabel, want: item.manifestVersion || unknownLabel });
      else if (groupKey === "missingCatalogMatched") meta = t("export.itemMatched", { id: item.catalogId || unknownLabel, cur: item.manifestVersion || unknownLabel, cat: item.catalogVersion || unknownLabel });
      else if (groupKey === "alreadyInstalled") meta = t("export.itemInstalledVer", { ver: item.version || unknownLabel });
      else if (groupKey === "sourceConflict") meta = (item.installedVersion ? "v" + item.installedVersion + " · " : "") + (item.reason || "");
      else if (groupKey === "unportable") meta = (item.version ? "v" + item.version + " · " : "") + t("export.reasonUnportable");
      else if (groupKey === "missingUnknown") meta = (item.version ? "v" + item.version + " · " : "") + (item.reason || "");
      return el("li", { className: "dshpm-compareItem", "data-name": name, key: groupKey + "-" + idx },
        el("div", null, name),
        meta ? el("div", { className: "dshpm-compareItemMeta" }, meta) : null);
    }

    function ManifestSection(props) {
      var result = props.compareResult || null;
      var busy = props.compareBusy === true;
      var localState = React.useState({ openGroups: { sourceConflict: true, unportable: true, versionDifferent: true, missingCatalogMatched: true, missingUnknown: true, alreadyInstalled: false }, limits: {}, pasteOpen: false });
      var local = localState[0];
      var setLocal = localState[1];
      function toggleGroup(key) {
        var nextOpen = Object.assign({}, local.openGroups);
        nextOpen[key] = !nextOpen[key];
        setLocal(Object.assign({}, local, { openGroups: nextOpen }));
      }
      function showMore(key, currentLimit) {
        var nextLimits = Object.assign({}, local.limits);
        nextLimits[key] = currentLimit + 20;
        setLocal(Object.assign({}, local, { limits: nextLimits }));
      }
      var text = props.compareText || "";
      var raw = text.trim();
      var tooLarge = false;
      var invalidHint = "";
      if (raw) {
        if (compareRequestBytes(raw) > COMPARE_MAX_BODY_BYTES) tooLarge = true;
        else {
          try {
            var parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalidHint = t("export.errNotObject");
          } catch (_) { invalidHint = t("export.errInvalidJson"); }
        }
      }
      var fileInfo = props.compareFileInfo || null;
      if (fileInfo && fileInfo.size > COMPARE_MAX_BODY_BYTES) tooLarge = true;
      else if (fileInfo && !raw) invalidHint = t("export.errInvalidJson");
      var canRun = !!raw && !busy && !tooLarge && !invalidHint;
      var summary = result && result.summary ? result.summary : null;
      var needCount = summary ? (Number(summary.versionDifferent || 0) + Number(summary.missingCatalogMatched || 0) + Number(summary.missingUnknown || 0) + Number(summary.sourceConflict || 0) + Number(summary.unportable || 0)) : 0;
      var serverErrText = props.compareError ? (props.errorMessageOf ? props.errorMessageOf(props.compareError) : String(props.compareError.message || "")) : "";
      return el("section", { className: "dshpm-toolSection dshpm-exportCard dshpm-manifestSection", "aria-label": t("export.shortTitle") },
        el("div", { className: "dshpm-toolSectionHead" },
          el("div", null,
            el("div", { className: "dshpm-toolTitle" }, t("export.shortTitle")),
            el("p", { className: "dshpm-toolDesc" }, t("export.shortDesc"))),
          el("div", { className: "dshpm-toolActions" },
            el("button", { type: "button", className: "dshpm-btn dshpm-exportBtn dshpm-toolBtn", disabled: props.exportBusy === true, "aria-busy": props.exportBusy ? "true" : "false", onClick: function () { if (props.onExportManifest) props.onExportManifest(); } },
              props.exportBusy ? el(IconSpinner, { size: 14 }) : null, t("export.downloadShort")),
            el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-toggleCompareBtn dshpm-toolBtn", "aria-expanded": props.compareOpen ? "true" : "false", onClick: function () { if (props.onToggleCompare) props.onToggleCompare(); } }, t("export.compareBtn")))),
        props.compareOpen ? el("div", { className: "dshpm-filePanel", "data-testid": "compare-panel" },
          el("div", { className: "dshpm-toolActions" },
            el("label", { className: "dshpm-btn dshpm-btn--quiet dshpm-toolBtn dshpm-pickFileLabel" },
              t("export.pickFile"),
              el("input", { type: "file", accept: ".json,application/json", className: "dshpm-sr", onChange: function (ev) { var f = ev.target && ev.target.files && ev.target.files[0]; if (props.onCompareFile) props.onCompareFile(f || null); ev.target.value = ""; } })),
            el("button", { type: "button", className: "dshpm-disclosureBtn dshpm-pasteToggleBtn", "aria-expanded": local.pasteOpen ? "true" : "false", onClick: function () { setLocal(Object.assign({}, local, { pasteOpen: !local.pasteOpen })); } }, local.pasteOpen ? t("export.hidePaste") : t("export.pasteToggle")),
            !fileInfo && text ? el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-toolBtn dshpm-clearCompareBtn", onClick: props.onClearCompare }, t("action.clear")) : null),
          fileInfo ? el("div", { className: "dshpm-fileMeta", "data-testid": "compare-file-meta" },
            el("span", null, t("export.fileInfo", { name: fileInfo.name, size: formatFileSize(fileInfo.size) })),
            el("label", { className: "dshpm-btn dshpm-btn--quiet dshpm-toolBtn" }, t("export.replaceFile"),
              el("input", { type: "file", accept: ".json,application/json", className: "dshpm-sr", onChange: function (ev) { var f = ev.target && ev.target.files && ev.target.files[0]; if (props.onCompareFile) props.onCompareFile(f || null); ev.target.value = ""; } })),
            el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-toolBtn dshpm-clearCompareBtn", onClick: function () { if (props.onClearCompare) props.onClearCompare(); } }, t("action.clear"))) : null,
          local.pasteOpen ? el("textarea", { className: "dshpm-compareInput dshpm-compareArea", rows: 4, placeholder: t("export.placeholder"), "aria-label": t("export.pasteLabel"), value: text, onChange: function (ev) { if (props.onCompareTextChange) props.onCompareTextChange(ev.target.value); } }) : null,
          (tooLarge || invalidHint || props.compareError) ? el("div", { className: "dshpm-staleNote", role: "alert", "data-compare-error": tooLarge ? "too-large" : (invalidHint ? "invalid" : "server"), style: { marginTop: "8px" } },
            el(IconAlert, { size: 14 }),
            el("span", null, tooLarge ? t("export.tooLargeHint") : (invalidHint || serverErrText))) : null,
          props.duplicatesCount ? el("div", { className: "dshpm-detailHint", style: { marginTop: "6px" } }, t("export.duplicatesIgnored", { count: props.duplicatesCount })) : null,
          el("div", { className: "dshpm-toolActions", style: { marginTop: "10px", justifyContent: "flex-end" } },
            el("button", { type: "button", className: "dshpm-btn dshpm-btn--primary dshpm-runCompareBtn dshpm-toolBtn", disabled: !canRun, "aria-busy": busy ? "true" : "false", onClick: function () { if (props.onRunCompare) props.onRunCompare(); } },
              busy ? el(IconSpinner, { size: 14 }) : null,
              busy ? t("health.checking") : t("export.runCompareShort")))) : null,
        result ? el("div", { className: "dshpm-compareResult", "aria-live": "polite" },
          el("div", { className: "dshpm-detailHint" }, t("export.readOnlyNote")),
          summary ? el("div", { className: "dshpm-compareSummary" }, t("export.summaryLine", { total: summary.total || 0, same: summary.alreadyInstalled || 0, rest: needCount })) : null,
          COMPARE_GROUP_DEFS.map(function (def) {
            var list = Array.isArray(result[def.field]) ? result[def.field] : [];
            if (!list.length) return null;
            var open = local.openGroups[def.key] === true;
            var limit = local.limits[def.key] || 20;
            var shown = list.slice(0, limit);
            return el("div", { className: "dshpm-compareGroup", "data-group": def.key, key: "cg-" + def.key },
              el("button", { type: "button", className: "dshpm-healthGroupHead", "aria-expanded": open ? "true" : "false", onClick: function () { toggleGroup(def.key); } },
                el("span", { "aria-hidden": "true" }, open ? "▾" : "▸"),
                el("span", null, compareGroupTitle(def.key, list.length))),
              open ? el("ul", { className: "dshpm-compareGroupList" },
                shown.map(function (x, i) { return renderCompareEntry(def.key, x, i, t("export.unknownValue")); })) : null,
              open && limit < list.length ? el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-toolBtn dshpm-compareMoreBtn", style: { marginTop: "6px" }, onClick: function () { showMore(def.key, limit); } }, t("export.showMore", { count: list.length - limit })) : null);
          })) : null);
    }

    function opResultLabel(code) {
      if (code === "ok") return t("tools.opOk");
      if (code === "restore-failed") return t("tools.opRestoreFailed");
      if (code === "version-mismatch") return t("tools.opVersionMismatch");
      if (code === "update-failed") return t("tools.opFailedRollback");
      return t("tools.opFailed");
    }

    function ToolsPane(props) {
      var ops = Array.isArray(props.recentOps) ? props.recentOps.slice() : [];
      ops.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      return el("div", { className: "dshpm-toolsPane" },
        el(HealthSection, props),
        el(ManifestSection, props),
        (props.healthData && ops.length > 0) ? el("section", { className: "dshpm-toolSection dshpm-recentOpsSection", "aria-label": t("tools.recentOps") },
          el("div", { className: "dshpm-toolTitle" }, t("tools.recentOps")),
          el("ul", { className: "dshpm-opList" },
            ops.map(function (op, i) {
              return el("li", { className: "dshpm-opRow", key: "op-" + i },
                el("span", null, op.kind === "update" ? t("tools.opUpdate") : op.kind === "install" ? t("tools.opInstall") : String(op.kind || "")),
                el("strong", null, String(op.packageName || "-")),
                el("span", null, opResultLabel(op.code)),
                el("span", { className: "dshpm-opTime" }, typeof op.at === "number" ? new Date(op.at).toLocaleString() : formatDate(op.at)));
            }))) : null);
    }
    // 切走官方标签（plugins.tab 的 { only: tab } 会卸载非激活标签）再切回时，保留搜索/分类/页码与滚动位置。
    var lastAutoCatalogRefreshMs = 0;
    var lastAutoUpdatesCheckMs = 0;
    var marketViewState = { tab: 'discover', queryInput: '', query: '', category: 'all', source: 'all', sort: 'relevance', page: 1, scrollTop: 0 };
    function persistViewField(field, value) {
      marketViewState[field] = value;
    }

    function MarketPage(props) {
      var embedded = !!(props && props.surface === 'embedded');
      useChangeTick();
      ensureStyles();

      var tabState = React.useState(function () { return marketViewState.tab === "updates" || marketViewState.tab === "tools" ? marketViewState.tab : "discover"; });
      var tab = tabState[0];
      var rawSetTab = tabState[1];
      function setTab(value) {
        var next = typeof value === "function" ? value(tabRefForCb.current) : value;
        persistViewField("tab", next);
        rawSetTab(next);
      }
      var tabRefForCb = React.useRef(tabState[0]);
      tabRefForCb.current = tabState[0];

      var statusState = React.useState({ phase: "loading", data: null, error: null });
      var status = statusState[0];
      var setStatus = statusState[1];

      var discoverState = React.useState({ phase: "loading", data: null, error: null });
      var discover = discoverState[0];
      var setDiscover = discoverState[1];

      var installedState = React.useState({ phase: "loading", data: null, error: null });
      var installed = installedState[0];
      var setInstalled = installedState[1];

      var queryInputState = React.useState(marketViewState.queryInput || "");
      var queryInput = queryInputState[0];
      var rawSetQueryInput = queryInputState[1];
      function setQueryInput(value) { persistViewField("queryInput", value); rawSetQueryInput(value); }
      var queryInputRef = React.useRef(queryInput);

      var queryState = React.useState(marketViewState.query || "");
      var query = queryState[0];
      var rawSetQuery = queryState[1];
      function setQuery(value) { persistViewField("query", value); rawSetQuery(value); }

      var categoryState = React.useState(marketViewState.category || "all");
      var category = categoryState[0];
      var rawSetCategory = categoryState[1];
      function setCategory(value) { persistViewField("category", value); rawSetCategory(value); }

      var sourceState = React.useState(marketViewState.source || "all");
      var source = sourceState[0];
      function setSource(value) { persistViewField("source", value); sourceState[1](value); }
      var sortState = React.useState(marketViewState.sort || "relevance");
      var sort = !query && sortState[0] === "relevance" ? "top" : sortState[0];
      var rawSetSort = sortState[1];
      function setSort(value) { persistViewField("sort", value); rawSetSort(value); }

      var pageState = React.useState(marketViewState.page || 1);
      var page = pageState[0];
      var rawSetPage = pageState[1];
      function setPage(value) {
        var next = typeof value === "function" ? value(marketViewState.page || 1) : value;
        persistViewField("page", next);
        rawSetPage(next);
      }

      // 滚动容器（.dshpm-root）的 ref。真正滚动的是**面板自己**（实测
      // scrollHeight 1616 > clientHeight 885），不是 window——所以「回到顶部」与翻页
      // 都要滚它。声明放在这里（而不是 return 之前）：`goToPage` 要用它，
      // 而函数在模块级顺序上先于 return 出现更容易读。
      var scrollRef = React.useRef(null);

      /**
       * 翻页：改页码，并**把列表滚回顶部**（用户要求）。
       *
       * 为什么翻页必须回顶：分页器长在列表**最底部**，所以点完「下一页」时用户正看着
       * 新页的**末尾**——最想看的第一条在屏幕外上方，还得自己往回滚一整页。
       * 这与搜索/排序/分类不同：那些控件在**顶部**，能点到它们就说明人已经在顶部了，
       * 所以那些 `setPage(1)` 不需要回顶（多做反而会在用户已经置顶时白滚一次）。
       *
       * `instant`：翻页时用**瞬时**而不是平滑滚动。列表内容马上会被整体换掉，
       * 在正在重排的列表上放长距离动画容易显得"打架"；而且用户要的就是「自动调转到
       * 最顶部」，瞬时本来就是他说的那个效果。
       *
       * **一条实测更正**：我起初把 instant 的理由写成「异步滚动会与内容替换打架」。
       * 用变异体把这两句**调换顺序**（先回顶再 setPage）真跑了一遍 e2e，量到的数值与基线
       * **逐位相同**（scrollTop 526 → 0、第 1/195 页 → 第 2/195 页、头部都在视口内）
       * ⇒ 在这条路径上**顺序无所谓**，`behavior:"auto"` 是同步的、容器节点又被 React 复用，
       * scrollTop 不会被带回去。所以那是 **UX 取舍**，不是「避免某个已复现的 bug」；
       * 「smooth 会打架」我没量过，不当结论用。
       *
       * reduced-motion 的判定在 scrollContainerToTop 里，两条路都受它管。
       */
      function scrollTargetNode() {
        var el = scrollRef.current;
        if (!embedded) return el;
        return getScrollContainer(el);
      }
      function scrollPageToTop(instant) {
        var node = scrollTargetNode();
        if (!node) return;
        if (typeof node.scrollTo === "function") node.scrollTo({ top: 0, behavior: instant || marketReducedMotion() ? "auto" : "smooth" });
        else node.scrollTop = 0;
      }
      function marketReducedMotion() {
        try { return !!(typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (_) { return false; }
      }
      React.useEffect(function () {
        if (!embedded) return undefined;
        var node = scrollTargetNode();
        var saved = marketViewState.scrollTop || 0;
        if (node && saved > 0) {
          var raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : function (cb) { return setTimeout(cb, 16); };
          raf(function () { node.scrollTop = saved; });
        }
        return function () {
          var cur = scrollTargetNode();
          if (cur) persistViewField("scrollTop", cur.scrollTop || 0);
        };
      }, [embedded]);
      function goToPage(value) {
        var next = value < 1 ? 1 : value;
        setPage(next);
        scrollPageToTop(true);
      }

      // 两个独立的重读计数器（性能）：写操作只该重读**已安装列表**，刷新目录才该重读**目录**。
      // 早先这里是一个共享 tick，三个 effect 全挂在它上面——点一次「停用/卸载」会连带触发
      // /status + /catalog + /installed 三个请求，其中前两个是浪费（status 只在启动时定下来，
      // catalog 与写操作无关，却要整份重抓 4412 条）。拆开后每个动作只打它真正需要的那一路。
      var installedTickState = React.useState(0);
      var installedTick = installedTickState[0];
      var bumpInstalledTick = installedTickState[1];

      var catalogTickState = React.useState(0);
      var catalogTick = catalogTickState[0];
      var bumpCatalogTick = catalogTickState[1];

      var jobState = React.useState(null);
      var job = jobState[0];
      var setJob = jobState[1];

      var pendingState = React.useState(null);
      var pending = pendingState[0];
      var setPending = pendingState[1];

      var noticeState = React.useState(null);
      var notice = noticeState[0];
      var setNotice = noticeState[1];
      // 退场动画：收到关闭信号先让气泡「沉下去」（data-open="false"），200ms 后才真正卸载。
      // 直接 setNotice(null) 的话，气泡是凭空消失的——这是这轮「弹出显示效果」的一部分。
      var noticeClosingState = React.useState(false);
      var noticeClosing = noticeClosingState[0];
      var setNoticeClosing = noticeClosingState[1];
      var noticeTimerRef = React.useRef(null);
      // 退场计时器是为**哪一条**回执起的：到期时只准清掉同一条。
      // 不记这个的话，退场途中（200ms 窗口内）来了新回执，旧计时器会把**新回执**一起
      // setNotice(null)——用户刚看到 200ms 就没了，而新回执本该活 NOTICE_DISMISS_MS。
      var noticeClosingRef = React.useRef(null);

      function dismissNotice() {
        // 减弱动效下 CSS 过渡已关闭：不要等 200ms 留一块透明内联占位把列表往下顶，立即卸载。
        if (marketReducedMotion()) {
          if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
          noticeTimerRef.current = null;
          noticeClosingRef.current = null;
          var closingNow = notice;
          setNotice(function (cur) { return cur === closingNow ? null : cur; });
          setNoticeClosing(false);
          return;
        }
        if (noticeClosing) return;
        setNoticeClosing(true);
        if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
        noticeClosingRef.current = notice;
        noticeTimerRef.current = setTimeout(function () {
          noticeTimerRef.current = null;
          if (!mountedRef.current) return;
          // 「要关的那条」必须先**取值存进局部变量**再交给 updater：函数式 updater 是
          // **排队等渲染时才执行**的，若在它之前就把 ref 清成 null，比较时两边都是 null，
          // 判定失败 → 回执永远关不掉（页面会一直挂着那张气泡）。
          // 这个 bug 真发生过：正则形状断言没抓住，**真实浏览器 e2e 抓到了**。
          var closing = noticeClosingRef.current;
          noticeClosingRef.current = null;
          setNotice(function (current) {
            return current === closing ? null : current;
          });
          setNoticeClosing(false);
        }, NOTICE_CLOSE_MS);
      }

      // 退场途中来了新回执：立刻回到「开着」的状态显示它，不能顶着 opacity:0 装消失。
      React.useEffect(function () {
        if (notice) setNoticeClosing(false);
      }, [notice]);

      // 新回执顶掉上一条的退场计时，避免旧计时器把新回执提前卸载。
      React.useEffect(function () {
        return function () {
          if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
        };
      }, []);

      // ── 重启助手 ── pending：本轮会话里有改动装好待重启；phase：idle / restarting / failed。
      // **不能只放页面内存**（v1.2.0 第六轮修）：以前这里写着「刷新后没了就没了」，
      // 但「待重启」是**磁盘上的事实**，不会因为刷新而消失——主机进程仍在跑旧代码。
      // 后果：用户更新完插件随手刷新一下，横幅消失 → 他以为已经生效（真实案例：用户更新
      // dsh-mobile 后问「是默认生效的吗」）。
      // 现在由**宿主半**记账（node 模块级变量，`/status` 的 `pendingRestart`），页面挂载时水合；
      // 宿主真重启时那个变量自然清空，语义自动正确，不需要任何落盘或过期逻辑。
      var restartState = React.useState(null);
      var restart = restartState[0];
      var setRestart = restartState[1];
      var restartProbeRef = React.useRef(null);
      var restartSawDownRef = React.useRef(false);

      // ── 重启询问弹窗（v1.2.0）──
      // ask = null | { names: string[], marketVersion: string|null, phase: "idle"|"restarting" }
      var restartAskState = React.useState(null);
      var restartAsk = restartAskState[0];
      var setRestartAsk = restartAskState[1];
      /** 本轮待重启的包名（累积去重；批量更新会连续写很多条）。 */
      var restartNamesRef = React.useRef([]);
      /** 已经就「哪些名字」问过用户了：**新名字才会再问一次**。
       *  没有它的话，用户点过「稍后重启」之后再装同一个包会被反复打扰；
       *  而完全不再问又会漏掉「后来又装了别的东西」这种真的需要再提醒的情况。 */
      var askedRestartRef = React.useRef({ names: {}, market: false });
      /** 弹窗开着时的同步可见判定（读 ref，而不是 state——同一批事件里 state 还是旧值）。 */
      var restartAskRef = React.useRef(null);
      restartAskRef.current = restartAsk;

      /**
       * 宿主能不能一键重启（`/status` 的 `restart.available`），以及**为什么不能**。
       *
       * 宿主半按部署环境判（systemd / 桌面壳 / 调试器 / 显式关闭，见 restart-policy.js），
       * 并在 `restart.reason` 里给出是哪一种。原因不同则下一步动作不同，所以文案也分四条
       * （`restart.manualBody.<reason>`）——把它们压成一句会让用户去试一个不可能成功的办法。
       *
       * 还有一条**独立**的原因：`restart.available` 为 true 但当前请求过不了围墙
       * （`reachable === false`，例如经过反向代理）。那种情况下按钮点下去必然 403，
       * 所以也当作"不可用"处理，文案走 `unreachable`。
       *
       * 默认 true（读不到 /status 时保持旧行为）；只有宿主明确说 false 才降级。
       */
      var restartInfo = (status.data && status.data.restart) || null;
      var restartAvailable = !(restartInfo && restartInfo.available === false);
      var restartReason = restartInfo && restartInfo.reason ? String(restartInfo.reason) : null;
      // 可点 = 宿主允许 **且** 这个来源过得了围墙。缺一条都不给按钮。
      if (restartAvailable && restartInfo && restartInfo.reachable === false) {
        restartAvailable = false;
        restartReason = "unreachable";
      }

      /**
       * 「不能一键重启」时该说的那句话。
       *
       * v1.3.0：原因不同则**下一步动作不同**，所以文案分四份，回落到通用的那条。
       * 用 `t("restart.manualBody." + reason)` 这种**字面量前缀**写法，而不是自己拼
       * `"restart.manualBody." + reason` 再交给 t()——后者静态扫描看不到这些键，
       * 会被 verify/client-copy 的「没有僵尸文案」那条判成五个没人用的键（它真的报了）。
       * t() 对缺失键会回键名本身，所以这里要先确认拿到的是文案而不是键名，
       * 否则用户会看到 `restart.manualBody.systemd` 这种东西。
       */
      var RESTART_MANUAL_REASONS = ["desktop", "systemd", "inspector", "disabled", "unreachable"];
      function restartManualBody() {
        if (restartReason !== null && RESTART_MANUAL_REASONS.indexOf(restartReason) !== -1) {
          var text = t("restart.manualBody." + restartReason);
          if (text !== "restart.manualBody." + restartReason) return text;
        }
        return t("restart.manualBody");
      }

      /**
       * 记一笔「这个改动要重启才生效」，并在**合适的时机**弹一次询问。
       *
       * 为什么要 `defer`：`noteRestartFrom` 有 5 个调用点，其中安装那个是安装/更新/
       * 批量共用的一条路径。如果每次写操作都直接弹窗，「一键更新（N）」就会**弹 N 次**——
       * 这是这个功能最容易做坏的地方。所以批量里的每一步都带 `defer:true` 只记账，
       * 由批量收尾（finish）统一弹一次；单个操作则当场弹。
       */
      function noteRestartFrom(payload, options) {
        if (!payload) return;
        // 热挂载成功 = 这次改动**已经生效**（市场替宿主把新插件挂进了运行中的组合，
        // 见 host 半的 hot-mount.js）。此时宿主虽然回的是 restart-required，但那条横幅
        // 会说一句假话：「还有 1 项变更需重启」——东西明明在跑。
        // 宿主半的 sendChangeResult 同样不为它记账（两边一致），这里再挡一道：
        // 客户端的这条路径是横幅**当场**亮起的来源。
        if (payload.hotMounted === true) return;
        var needs = payload.application === "restart-required" || payload.requiresRestart === true;
        if (!needs) return;
        var opts = options || {};
        var label = opts.label ? String(opts.label) : null;
        if (label !== null && restartNamesRef.current.indexOf(label) === -1) {
          restartNamesRef.current.push(label);
        }
        setRestart(function (previous) {
          return { pending: true, phase: previous && previous.phase === "restarting" ? "restarting" : "idle" };
        });
        if (opts.defer !== true) maybeAskRestart(opts.marketVersion ? String(opts.marketVersion) : null);
      }

      /**
       * 用 `/status` 的 `pendingRestart` 水合横幅（v1.2.0 第六轮）。
       *
       * 为什么需要：`noteRestartFrom` 只在**收到写操作响应那一刻**记一笔，记在页面内存里，
       * 刷新即失。而「待重启」是磁盘事实，刷新不会让它消失——宿主仍在跑旧代码。
       * 用户随手刷新后横幅消失，就会以为已经生效（真实案例：更新 dsh-mobile 后问「是默认生效的吗」）。
       *
       * 三条边界：
       *   - **不覆盖正在进行中的重启**（phase 已是 restarting 就别退回 idle，否则按钮会
       *     从「正在重启」突然变回可点）；
       *   - **不弹窗**。刷新页面不该突然跳出「立即重启 / 稍后重启」——那是一次打扰；
       *     横幅常驻已经足够说明「为什么还没生效」，用户想重启会自己去点。
       *     （弹窗只在**当场做完写操作**时弹，见 maybeAskRestart。）
       *   - 宿主说没有待重启项时**什么都不做**，而不是把已有的清掉：宿主刚重启过的话
       *     页面本来也会重载，这里保守一点不会造成假阳性。
       */
      function hydrateRestartFromStatus(payload) {
        var pendingRestart = payload && payload.pendingRestart;
        if (!pendingRestart || typeof pendingRestart !== "object") return;
        var names = Array.isArray(pendingRestart.names) ? pendingRestart.names : [];
        var marketVersion = pendingRestart.marketVersion ? String(pendingRestart.marketVersion) : null;
        if (names.length === 0 && marketVersion === null) return;
        // 宿主同一份快照里的热挂载清单。宿主半已经保证这两者不会互相矛盾
        // （热挂载成功的不进 pendingRestart，见 sendChangeResult），这里再按它滤一道：
        // 万一两半的版本对不上（旧宿主半 + 新客户端），也不会因为一个已经在跑的插件
        // 亮起「还有 1 项变更需重启」——横幅说假话比少说一次更坏。
        var hot = Array.isArray(payload.hotMounts) ? payload.hotMounts.map(function (entry) { return String(entry).toLowerCase(); }) : [];
        for (var i = 0; i < names.length; i++) {
          var name = String(names[i]);
          if (hot.indexOf(name.toLowerCase()) !== -1) continue;
          if (restartNamesRef.current.indexOf(name) === -1) restartNamesRef.current.push(name);
        }
        if (restartNamesRef.current.length === 0 && marketVersion === null) return;
        setRestart(function (previous) {
          return { pending: true, phase: previous && previous.phase === "restarting" ? "restarting" : "idle" };
        });
      }

      /**
       * 该不该弹询问：**只有出现「没问过的名字」时才弹**。
       * 已经问过、用户选了「稍后重启」的那些不再打扰（横幅还在，随时能重启）。
       */
      function maybeAskRestart(marketVersion) {
        if (restartAskRef.current !== null) return; // 已经开着，不重复弹
        // 宿主自己说了不能一键重启（桌面壳持有单实例锁）：这里**不弹**「立即重启」。
        // 弹了就等于把一个必然失败、且失败代价是「应用整个关掉不回来」的动作摆给用户点。
        // 改为走下面的横幅/提示文案说明「手动重启」。
        if (!restartAvailable) return;
        var fresh = [];
        var names = restartNamesRef.current;
        for (var i = 0; i < names.length; i++) {
          if (askedRestartRef.current.names[names[i]] !== true) fresh.push(names[i]);
        }
        var freshMarket = marketVersion && !askedRestartRef.current.market ? marketVersion : null;
        if (fresh.length === 0 && freshMarket === null) return;
        for (var j = 0; j < fresh.length; j++) askedRestartRef.current.names[fresh[j]] = true;
        if (freshMarket !== null) askedRestartRef.current.market = true;
        setRestartAsk({ names: fresh, marketVersion: freshMarket, phase: "idle" });
      }

      /** 「稍后重启」= 关掉弹窗；**不改动已装好的东西**，横幅仍在顶部等待。 */
      function dismissRestartAsk() {
        setRestartAsk(null);
      }

      /** 「立即重启」：弹窗切到重启中（比 toast 更醒目地说明「正在重启」），并真的发起重启。 */
      function restartNow() {
        setRestartAsk(function (previous) {
          return previous === null ? previous : { names: previous.names, marketVersion: previous.marketVersion, phase: "restarting" };
        });
        startRestart();
      }

      function stopRestartProbe() {
        if (restartProbeRef.current !== null) {
          clearInterval(restartProbeRef.current);
          restartProbeRef.current = null;
        }
      }

      /**
       * 探活回路：宿主退出期间 /status 必然打不通（先见过「死」），宿主回来后
       * /status 才重新通——那一下才刷新页面。没有「先见过死」这道闸，旧进程
       * 还没退出时的 200 会被误判成新进程，页面白刷新而重启还没发生。
       */
      function beginRestartProbe() {
        stopRestartProbe();
        restartSawDownRef.current = false;
        var deadline = Date.now() + 60000;
        restartProbeRef.current = setInterval(function () {
          if (!mountedRef.current) {
            stopRestartProbe();
            return;
          }
          if (Date.now() >= deadline) {
            stopRestartProbe();
            setRestart({ pending: true, phase: "failed" });
            setNotice({ kind: "warn", text: t("notice.restartTimeout") });
            return;
          }
          api.status().then(function () {
            if (restartSawDownRef.current) {
              stopRestartProbe();
              window.location.reload();
            }
          }).catch(function () {
            // 宿主死掉期间的一切失败都是预期的：这就是「正在重启」的那一下。
            restartSawDownRef.current = true;
          });
        }, 1500);
      }

      function startRestart() {
        if (restart && restart.phase === "restarting") return Promise.resolve();
        // 与横幅按钮同一口径的兜底：写操作还在跑就**不发**重启请求（v1.2.0 第六轮）。
        // 按钮已经禁用，但弹窗里的「立即重启」是另一个入口，这里不挡就留了个后门。
        // 重启会让宿主在 900ms 后退出，写了一半的 package.json / patch 文件就那样留在磁盘上。
        if (job || (batch && batch.running)) {
          setNotice({ kind: "warn", text: t("restart.busy") });
          return Promise.resolve();
        }
        setRestart({ pending: true, phase: "restarting" });
        setNotice({ kind: "info", text: t("notice.restartQueued") });
        return api.restart().then(function () {
          beginRestartProbe();
        }).catch(function (error) {
          // 助手没起来：宿主**没有**退出，如实报错并把按钮交还给用户（可以再点一次）。
          setRestart({ pending: true, phase: "failed" });
          // 弹窗必须关掉：否则它会永远停在「正在重启」，而重启根本没发生。
          setRestartAsk(null);
          setNotice({ kind: "error", error: error });
        });
      }

      React.useEffect(function () {
        return function () { stopRestartProbe(); };
      }, []);

      var expandedState = React.useState({});
      var expanded = expandedState[0];
      var setExpanded = expandedState[1];

      var copiedState = React.useState(null);
      var copied = copiedState[0];
      var setCopied = copiedState[1];

      // 市场自身更新的状态机：idle → checking → ready（可能 updateAvailable）→ installing → ready
      // 状态在**模块级**（启动时的自动检查写过一次），这里只是订阅它——有新版本时页面一打开
      // 就是「更新到 x.y.z」；没更新时仍是初始的「插件市场更新」（「再次检查」只属于手动点过的那次）。
      var selfState = React.useState(getSelfCheck);
      var selfUpdate = selfState[0];
      var setSelfUpdate = selfState[1];
      React.useEffect(function () {
        return subscribeSelfCheck(function (next) { setSelfUpdate(next); });
      }, []);

      // 可更新页里每一条的更新结果，按包名记：进度与成功/失败都留在原地，不用去翻提示条。
      var updateResultsState = React.useState({});
      var updateResults = updateResultsState[0];
      var setUpdateResults = updateResultsState[1];

      // 一键更新的进度：null = 没在跑；{ running, total, done, ok, fail } = 进行中。
      var batchState = React.useState(null);
      var batch = batchState[0];
      var setBatch = batchState[1];
      var trustPreviewState = React.useState(null);
      var trustPreview = trustPreviewState[0];
      var setTrustPreview = trustPreviewState[1];
      // MARKET-UPDATE-01：更新选择状态（默认全不选，刷新页面后保留选择，但版本/来源以服务端最新回读为准）。
      var updateSelectionState = React.useState(function () {
        var saved = marketViewState.updateSelection;
        var out = {};
        if (saved && typeof saved === "object") for (var k in saved) { if (Object.prototype.hasOwnProperty.call(saved, k) && saved[k] === true) out[k] = true; }
        return out;
      });
      var updateSelection = updateSelectionState[0];
      var setUpdateSelection = updateSelectionState[1];
      function setSelection(next) {
        var val = typeof next === "function" ? next(updateSelection) : next;
        var clean = {};
        for (var k in val) { if (Object.prototype.hasOwnProperty.call(val, k) && val[k] === true) clean[k] = true; }
        persistViewField("updateSelection", clean);
        setUpdateSelection(clean);
      }
      function toggleUpdateSelected(name) {
        var next = Object.assign({}, updateSelection);
        if (next[name]) delete next[name]; else next[name] = true;
        setSelection(next);
      }
      function selectAllUpdates(flag) {
        var next = {};
        if (flag) for (var i = 0; i < updateBundles.length; i++) next[updateBundles[i].name] = true;
        setSelection(next);
      }
      function selectFailedUpdates(names) {
        var next = {};
        for (var i = 0; i < names.length; i++) {
          // 只把当前仍可更新（未成功升上去）的失败项重新选中
          for (var j = 0; j < updateBundles.length; j++) if (updateBundles[j].name === names[i]) next[names[i]] = true;
        }
        setSelection(next);
      }

      // 「检查更新」按钮的三态（用户指定）：idle（没点过）→ 按下重读列表 → checked，
      // checked 后按钮按结果变成「一键更新（N）」或「重新检查」。
      // 列表在页签打开时就自动加载，但那不算「检查过」——按钮不抢跑。

      /** 「发现 N 个可更新」每次挂载只提示一次，别在每次重读列表时重复弹。 */
      var announcedRef = React.useRef(false);
      // 待触发的「检查更新」回调；见 loadInstalled。跨请求保留，成功时消费一次。

      var mountedRef = React.useRef(true);
      var registryRef = React.useRef({});
      var tokenRef = React.useRef(0);
      // 在跑作业的 key 集合（同步可见）：守卫重复点击时不能读 state，见 jobRunning。
      var jobKeysRef = React.useRef({});
      // 当前这批安装的开始时刻：轮询间隔按「已经等了多久」调整（见 installPollDelay）。
      var installStartedAtRef = React.useRef(0);
      /**
       * 安装/更新作业的轮询间隔（N1 修复：函数此前只在注释里被承诺，从未定义）。
       * 刚提交时 1s 一次；超过 15s 放宽到 2s；超过 1 分钟放宽到 3s。
       * backoff=true 用于网络/宿主繁忙时退避（翻倍，封顶 8s）。
       */
      function installPollDelay(backoff, startedAtMs) {
        var started = Number.isFinite(Number(startedAtMs)) && Number(startedAtMs) > 0
          ? Number(startedAtMs)
          : (typeof installStartedAtRef !== "undefined" && installStartedAtRef && installStartedAtRef.current
            ? installStartedAtRef.current : Date.now());
        var elapsed = Math.max(0, Date.now() - started);
        var base = elapsed < 15000 ? 1000 : elapsed < 60000 ? 2000 : 3000;
        return backoff ? Math.min(base * 2, 8000) : base;
      }
      // 已经在本地挂上 awaitJob 的作业 id：刷新恢复时靠它跳过重复订阅。
      var installingJobsRef = React.useRef({});
      // 服务端作业队列的快照（用于顶部「正在装 N 个」）。轮询由 awaitJob 驱动，
      // 这里只是把最近一次已知状态留给渲染。
      var installJobsState = React.useState({ active: [], finished: [] });
      var installJobs = installJobsState[0];
      var setInstallJobs = installJobsState[1];
      // 「现在」这个时刻本身也要是 state：只有它能驱动「已跑 Ns」每秒重渲染。
      var jobsNowState = React.useState(Date.now());
      var jobsNowMs = jobsNowState[0];
      var setJobsNowMs = jobsNowState[1];
      /** 拉一次服务端队列快照（失败不报错：它只影响那个提示条，不影响安装本身）。 */
      function trackJobs() {
        fetchInstallJobsShared(api).then(function (payload) {
          if (!mountedRef.current) return;
          setInstallJobs({
            active: payload && payload.active ? payload.active : [],
            finished: payload && payload.finished ? payload.finished : []
          });
        }).catch(function () { /* 队列快照是可选信息，拿不到就不显示 */ });
      }

      /**
       * 队列条要**持续刷新**（v1.4.1）。
       *
       * 原先只有「提交/取消」时调一次 trackJobs，于是安装过程中那一条永远停在提交那一刻的
       * 快照上：状态一直是 `queued`、耗时数字不动。用户看到「正在装 1 个」十几分钟没有变化，
       * 主观上就是「装得太慢 / 卡死了」——**进度不刷新比真的慢更糟**，因为它连「还在动」都看不出来。
       *
       * 频率按需求定：队列里有活作业时 2s 一次（要能看见状态从 queued→running 与秒数在走），
       * 空队列不轮询（省掉后台无意义的请求）。卸载时清掉定时器。
       */
      React.useEffect(function () {
        var hasActive = !!(installJobs && installJobs.active && installJobs.active.length > 0)
        if (!hasActive) return undefined
        var timer = setInterval(function () {
          if (!mountedRef.current) return
          // OPT-3：页面隐藏时跳过非必要的顶部队列条轮询（awaitJob 的推进轮询仍在跑）。
          if (typeof document !== "undefined" && document.hidden) return
          trackJobs()
          // 同时推进「现在」这个时刻：**秒数要真的在跳**，否则两次拉取之间那 2s 里
          // 界面仍是静止的，等于没改善「看不出它在动」。
          setJobsNowMs(Date.now())
        }, 2000)
        return function () { clearInterval(timer) }
      }, [installJobs && installJobs.active ? installJobs.active.length : 0])

      /**
       * 取消一个安装作业。
       *
       * 排队中的**立刻**能取消；正在跑的只能转达宿主（pnpm 已启动，要等它退出），
       * 宿主还可能回 `too-late`（应用阶段已开始）——那时如实说「已经停不下来了」，
       * 而不是从队列里划掉假装取消成功（那会让用户以为没装，实际装上了）。
       */
      function copyJobDiagnostics(id) {
        api.installJobDiagnostics(id).then(function (payload) {
          var text = payload && payload.text ? String(payload.text) : "";
          var done = function () { if (mountedRef.current) setNotice({ kind: "success", text: t("notice.diagCopied") }); };
          if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            navigator.clipboard.writeText(text).then(done, function () {
              if (mountedRef.current) setNotice({ kind: "warn", text: t("action.copyFailed") });
            });
          } else if (mountedRef.current) {
            setNotice({ kind: "warn", text: t("action.copyFailed") });
          }
        }).catch(function (error) {
          if (mountedRef.current) setNotice({ kind: "error", error: error });
        });
      }

      function cancelJob(id) {
        api.cancelInstallJob(id).then(function (verdict) {
          if (!mountedRef.current) return;
          var status = verdict && verdict.status ? verdict.status : "requested";
          if (status === "too-late") {
            setNotice({ kind: "warn", text: t("notice.installCancelTooLate") });
          } else if (status === "not-cancellable") {
            // N7：removing / restoring 阶段宿主不接受取消——如实说明，不显示「取消已请求」。
            setNotice({ kind: "warn", text: (verdict.message && String(verdict.message)) || t("notice.installCancelLocked") });
          } else if (status === "already-finished") {
            // 刚好装完，没什么可取消的：不弹错误，刷一次列表让结果落位。
            bumpTick();
          }
          trackJobs();
        }).catch(function (error) {
          if (!mountedRef.current) return;
          setNotice({ kind: "error", error: error });
        });
      }

      function startRequest(key) {
        var previous = registryRef.current[key];
        if (previous && previous.controller) {
          try {
            previous.controller.abort();
          } catch (abortError) {
            // 命名单个 abort 失败：旧请求已结束或控制器已失效，继续发新请求即可。
          }
        }
        var controller = typeof AbortController === "function" ? new AbortController() : null;
        var token = ++tokenRef.current;
        registryRef.current[key] = { controller: controller, token: token };
        return { token: token, signal: controller ? controller.signal : undefined };
      }

      function isCurrent(key, token) {
        if (!mountedRef.current) return false;
        var bag = registryRef.current[key];
        return !!bag && bag.token === token;
      }

      function abortKey(key) {
        var bag = registryRef.current[key];
        if (!bag) return;
        try {
          if (bag.controller) bag.controller.abort();
        } catch (abortError) {
          // 单个请求的控制器已失效时无需上报，下一批请求会自己拿到新 token。
        }
        // 抬高 token：即使宿主忽略 abort，旧响应也会被 isCurrent 丢掉。
        bag.token = ++tokenRef.current;
      }

      function abortAll() {
        var keys = Object.keys(registryRef.current);
        for (var i = 0; i < keys.length; i++) {
          var bag = registryRef.current[keys[i]];
          if (bag && bag.controller) {
            try {
              bag.controller.abort();
            } catch (abortError) {
              // 卸载路径：尽力取消在途请求，失败不需要上报。
            }
          }
        }
        registryRef.current = {};
      }

      React.useEffect(function () {
        mountedRef.current = true;
        return function () {
          mountedRef.current = false;
          abortAll();
          if (RUNTIME.search) RUNTIME.search.cancel();
        };
      }, []);

      function loadStatus() {
        var bag = startRequest("status");
        setStatus(function (previous) {
          return { phase: "loading", data: previous.data, error: null };
        });
        api.status(bag.signal).then(function (payload) {
          if (!isCurrent("status", bag.token)) return;
          setStatus({ phase: "ready", data: payload, error: null });
          hydrateRestartFromStatus(payload);
        }).catch(function (error) {
          if (error && error.aborted) return;
          if (!isCurrent("status", bag.token)) return;
          setStatus(function (previous) {
            return { phase: "error", data: previous.data, error: error };
          });
        });
      }

      function loadCatalog() {
        var bag = startRequest("catalog");
        setDiscover(function (previous) {
          return { phase: "loading", data: previous.data, error: null };
        });
        api.catalog({ query: query, category: category, source: source, sort: sort, page: page, pageSize: PAGE_SIZE }, bag.signal)
          .then(function (payload) {
            if (!isCurrent("catalog", bag.token)) return;
            setDiscover({ phase: "ready", data: payload, error: null });
          })
          .catch(function (error) {
            if (error && error.aborted) return;
            if (!isCurrent("catalog", bag.token)) return;
            setDiscover(function (previous) {
              // 保留上一份数据：分页或搜索失败时页面不该变成空白。
              return { phase: "error", data: previous.data, error: error };
            });
          });
      }

      /**
       * options.announce：由头部「更新插件」主动触发时置位——**每次都给一句回执**
       * （有更新 / 全部最新 / 失败），和「检查市场更新」一个待遇；页面挂载与后台重读
       * 不置位，免得每次 tick 重读都弹一条提示。
       */
      function loadInstalled(options) {
        var announce = !!(options && options.announce);
        // 「检查更新」的回调要能挺过一次被顶替的重读（v1.2.0 修）：
        // startRequest 会 abort 掉同 key 的上一个请求，而 abort 路径在 isCurrent 处
        // 直接 return，**永远走不到下面的 onDone**。于是「点了检查更新，紧接着又点
        // 可更新页签」会让按钮永远停在「检查更新」，而 toast 已经说了有几个新版本
        // ——回执与按钮状态自相矛盾。
        // 把待执行的回调挂在这里，由**最终完成的那次**请求统一触发。
        var bag = startRequest("installed");
        setInstalled(function (previous) {
          return { phase: "loading", data: previous.data, error: null };
        });
        api.installed(bag.signal).then(function (payload) {
          if (!isCurrent("installed", bag.token)) return;
          setInstalled({ phase: "ready", data: payload, error: null });
          var count = publishUpdateCount(payload && payload.bundles, payload && payload.catalog ? payload.catalog.available !== false : true);
          if (announce) {
            announcedRef.current = true;
            var check = updateCheck(payload);
            if (check.unavailable || check.stale || (count === 0 && check.text)) {
              setNotice({ kind: check.unavailable ? "warn" : "info", text: check.text });
              return;
            }
            var installedTotal = installedCountOf(payload);
            setNotice(count > 0
              ? { kind: "info", text: t("notice.updatesFound", { count: count }) }
              : { kind: "success", text: t("notice.updatesNone", { installed: installedTotal }) });
            return;
          }
          if (count > 0 && !announcedRef.current) {
            announcedRef.current = true;
            setNotice({ kind: "info", text: t("notice.updatesFound", { count: count }) });
          }
        }).catch(function (error) {
          if (error && error.aborted) return;
          if (!isCurrent("installed", bag.token)) return;
          setInstalled(function (previous) {
            return { phase: "error", data: previous.data, error: error };
          });
          // 用户主动点的按钮必须有失败回执：静默失败看起来就是「点了没反应」。
          if (announce) setNotice({ kind: "error", error: error });
        });
      }

      // 挂载时从 /status 恢复宿主能力、热挂载和待重启记录。
      // 因此只在挂载时读一次，不挂任何 tick：早先挂在 tick 上会让每次「停用/卸载」都白打一个请求，
      // 并把面板推回 loading 相态闪一下。
      React.useEffect(function () {
        loadStatus();
      }, []);

      // 进入「发现」页自动刷新目录：先照常渲染当前缓存（loadCatalog），同时后台调 /refresh 拉取上游最新目录。
      // 60s 内重复进入不重复触发，避免来回切页签频繁全量抓目录；静默执行不弹 toast 打扰浏览。
      var autoRefreshSeqRef = React.useRef(0);
      React.useEffect(function () {
        if (tab !== "discover") return undefined;
        var now = Date.now();
        if (now - lastAutoCatalogRefreshMs < 60000) return undefined;
        lastAutoCatalogRefreshMs = now;
        var seq = ++autoRefreshSeqRef.current;
        api.refresh().then(function () {
          if (seq !== autoRefreshSeqRef.current) return;
          bumpCatalog();
          bumpInstalledTick(function (n) { return n + 1; });
        }).catch(function () {
          // 自动刷新失败不打断浏览：已有缓存照常展示，错误横幅按原规则提示。
        });
        return undefined;
      }, [tab]);

      React.useEffect(function () {
        if (tab !== "discover") return undefined;
        loadCatalog();
        return function () {
          // 换页签或改搜索条件时立刻放弃上一批结果，避免旧响应盖住新查询。
          abortKey("catalog");
        };
      }, [tab, query, category, source, sort, page, catalogTick]);

      var currentProfileKey = status.data && status.data.host && status.data.host.profile || "";
      var firstProfileRef = React.useRef(currentProfileKey);
      React.useEffect(function () {
        if (!currentProfileKey || firstProfileRef.current === currentProfileKey) return undefined;
        if (!firstProfileRef.current) {
          firstProfileRef.current = currentProfileKey;
          return undefined;
        }
        firstProfileRef.current = currentProfileKey;
        resetCompareState(true);
        setUpdateResults({});
        setSelection({});
        setHealthState({ data: null, recentOps: [], busy: false, error: null, stale: false });
        abortKey("healthCheck");
        return undefined;
      }, [currentProfileKey]);

      // 进入「可更新」页自动检查：插件更新（重读已安装并给回执）+ 市场本体更新（检查，有新版页内出横幅）。
      React.useEffect(function () {
        if (tab !== "updates") return undefined;
        var now = Date.now();
        if (installed.data && now - lastAutoUpdatesCheckMs < 30000) return undefined;
        lastAutoUpdatesCheckMs = now;
        loadInstalled({ announce: true });
        try {
          if (selfUpdate.phase !== "checking" && selfUpdate.phase !== "installing") {
            runSelfCheck(function () {}, true);
          }
        } catch (_) {}
        return undefined;
      }, [tab]);

      // 成功/信息类提示自己收起（下面的进度线走完就是它消失的时刻）；
      // 警告与错误留着——它们要求用户先做决定。
      React.useEffect(function () {
        if (!notice || (notice.kind !== "success" && notice.kind !== "info")) return undefined;
        var timer = setTimeout(function () {
          if (!mountedRef.current) return;
          dismissNotice();
        }, NOTICE_DISMISS_MS);
        return function () { clearTimeout(timer); };
      }, [notice]);

      // 已安装列表两个页签都要拉：头部「更新插件」的角标、抽屉列表，以及侧边栏入口的
      // 角标都靠它；装完/更新/开关/卸载后 bumpInstalledTick 也要重读一次。
      React.useEffect(function () {
        if (installedTick > 0 || tab !== "updates") loadInstalled();
        return function () {
          abortKey("installed");
        };
      }, [installedTick]);

      /**
       * 挂载时接管**已经存在的**安装作业（v1.3.5）。
       *
       * 这是异步安装必须具备的一半：作业活在宿主进程里，页面刷新/切页签/关掉再打开
       * 都不该让进度消失——否则用户「装到一半刷新一下」就只能看到一个装不完的东西。
       * 作业在服务端，所以这里只要重新订阅：
       *  1. 拉一次快照，把队列条显示出来；
       *  2. 对每一个还活着的作业重新挂上 awaitJob，装完照常弹回执、刷列表。
       * 已有本地作业在等的（刚点的那些）不重复挂：按 jobId 记在 installingJobsRef 里。
       */
      React.useEffect(function () {
        if (!mountedRef.current) return undefined;
        var cancelled = false;
        api.installJobs().then(function (payload) {
          if (cancelled || !mountedRef.current) return;
          var active = payload && payload.active ? payload.active : [];
          setInstallJobs({
            active: active,
            finished: payload && payload.finished ? payload.finished : []
          });
          for (var i = 0; i < active.length; i += 1) {
            var job = active[i];
            if (!job || !job.id) continue;
            if (installingJobsRef.current[job.id] === true) continue;
            installingJobsRef.current[job.id] = true;
            // 恢复出来的作业没有原始 target（用户这次刷新前的那个对象已经不在内存里），
            // 只能用作业自带的名字重建一份**够用**的 target：收尾逻辑只用到 spec/kind/key。
            awaitJob(
              job.id,
              { name: job.name, spec: job.spec, kind: job.kind, expectedVersion: job.expectedVersion, packageName: job.packageName },
              job.label || job.name || job.key,
              job.name || job.key,
              job.key,
              job.approvedBuilds || [],
              true, // silent：不是这次点击发起的，别弹一堆迟到的回执
              function () { if (mountedRef.current) bumpTick(); },
              undefined
            );
          }
        }).catch(function () { /* 宿主不支持/暂时不可达：当作没有作业，不影响其他功能 */ });
        return function () {
          cancelled = true;
        };
      }, []);

      // 每小时的自动检查（见 startUpdateScheduler）会通知这里重读已安装列表；
      // 只有「多出新更新」时才给回执，否则每小时弹一条提示会很吵。角标不依赖这里，
      // 它读的是模块级计数，后台那次检查会直接更新它。
      React.useEffect(function () {
        return subscribeInstalledRefresh(function (info) {
          if (!mountedRef.current) return;
          loadInstalled({ announce: !!(info && info.increased && info.count > 0) });
        });
      }, []);

      // 当前页从宿主缓存重读安装标记。只有显式刷新才额外请求 /refresh。
      function bumpTick() {
        bumpInstalledTick(function (n) { return n + 1; });
        if (tabRefForCb.current === "discover") bumpCatalog();
      }

      function bumpCatalog() {
        bumpCatalogTick(function (n) { return n + 1; });
      }

      function startJob(next) {
        if (next && typeof next.key === "string") jobKeysRef.current[next.key] = true;
        setJob(next);
      }

      /**
       * 结束一个作业：**只清掉自己的那把 key**。
       *
       * 早先无条件 `setJob(null)`：装 A 的同时点装 B 会先把 job 覆盖成 B，A 完成时把
       * job 清空 → B 还在跑，界面却显示空闲（卡片按钮解除禁用、spinner 消失），
       * 用户以为没事了又点一次，就发起了重复安装。现在按 key 归位：谁结束谁清自己，
       * 别的作业的忙碌态不受影响。
       */
      function clearJob(key) {
        if (key !== undefined) jobKeysRef.current[key] = false;
        else jobKeysRef.current = {};
        setJob(function (previous) {
          if (!previous) return previous;
          if (key !== undefined && previous.key !== key) return previous;
          return null;
        });
      }

      /**
       * 该 key 是否正在跑。读的是 **ref** 而不是 `job` state：同一批事件里连点两次时
       * `job` 还是渲染时的旧值，守卫会失效——ref 是同步的，第二次点击当场就能看见第一次的登记。
       */
      function jobRunning(key) {
        return jobKeysRef.current[key] === true;
      }

      // 搜索：输入即时入 state，300ms 防抖后提交；回车立即可提交。
      function commitQueryInput(immediate) {
        var scheduler = ensureSearchScheduler();
        var submit = function () {
          var next = queryInputRef.current;
          setQuery(next);
          setPage(function (previous) { return previous === 1 ? previous : 1; });
        };
        if (immediate) {
          scheduler.cancel();
          submit();
          return;
        }
        scheduler.schedule(submit);
      }

      function handleQueryInput(value) {
        queryInputRef.current = value;
        setQueryInput(value);
        commitQueryInput(false);
      }

      function resetFilters() {
        queryInputRef.current = "";
        ensureSearchScheduler().cancel();
        setQueryInput("");
        setQuery("");
        setCategory("all");
        setSource("all");
        setSort("relevance");
        setPage(1);
      }

      // silent：一键更新时用——逐条的结果记进该条（updateResults），不再每条都顶一条回执，
      // 否则批量跑到第三条时，前两条的回执已经把「开始更新」那条盖掉了。
      function submitInstall(target, approvedBuilds, onDone, silent) {
        var requestName = target.name;
        var label = target.label || target.name;
        var key = target.key || requestName;
        // 安装与更新走同一个接口，作业键统一用 install: 前缀，卡片与已安装行才能共享“进行中”状态。
        var jobKey = "install:" + key;
        // 抽屉里的每一条都要把自己的结果留在原地：onDone 是可选的，卡片/已安装行不需要它。
        var report = function (outcome) {
          if (typeof onDone === "function") onDone(outcome);
        };
        // 同一个包已经在装/更新时吞掉重复点击：卡片与已安装行各有一套「更新到 x.y.z」入口，
        // 两处同时点（或批量跑到一半又手动点同一条）会各自发一次安装请求。
        // 宿主对同一个包并发安装没有幂等保证，这里先挡一层。
        //
        // **必须回调 report 再返回**：一键更新的顺序执行靠 onDone 推进下一步，
        // 静默 return 会让那个包既不装、也不回调 → step() 再也无人调用、batch 永远停在
        // running，批量按钮被自己的守卫挡住，整个会话内「一键更新」彻底失效。
        if (jobRunning(jobKey)) {
          report({ ok: false, text: t("notice.installBusy", { name: label }), skipped: true });
          return;
        }
        startJob({ key: jobKey, kind: target.kind || "install" });
        var body = { name: requestName, requestId: newRequestId() };
        if (target.id) body.id = target.id;
        if (target.confirmTarget) body.confirmTarget = target.confirmTarget;
        if (target.spec) body.spec = target.spec;
        // 告诉服务端这是「更新」还是「首次安装」：服务端对 update 优先调用官方
        // pluginManager.updateBundle（带兼容预检与失败回装）；旧宿主没有该方法时才退回 installBundle。
        if (target.kind) body.kind = target.kind;
        if (target.expectedInstalledVersion) body.expectedInstalledVersion = target.expectedInstalledVersion;
        else if (target.previousVersion) body.expectedInstalledVersion = target.previousVersion;
        if (target.skipIfChanged === true) body.skipIfChanged = true;
        if (target.gitSpec) body.gitSpec = target.gitSpec;
        if (approvedBuilds && approvedBuilds.length) body.approvedBuilds = approvedBuilds;
        // **异步提交（v1.3.5）**：宿主那边 pnpm 要跑几十秒到几分钟，把它留在 HTTP 里
        // 等于让用户盯着一个挂起的请求、且一次只能等一个。现在立刻拿 jobId，结果靠
        // /install-jobs 追。校验类错误（not-in-catalog / bad-request / manager-unavailable）
        // 仍然当场返回 4xx —— 那一段没进队列，见 index.js 的 install。
        api.installAsync(body).then(function (accepted) {
          // **这里原本是 `if (!mountedRef.current) return;`**——最致命的一处（v1.4.3）：
          // 提交请求发出后如果面板正好重挂（宿主热挂载、或用户切页签），
          // 响应回来时组件已卸载 → 直接 return → `awaitJob` 根本不启动 →
          // `report` 永不触发 → 批量的 `step()` 断在第一个包上。
          // 用户看到的就是「一键更新只装一个」。
          //
          // 作业在宿主那边已经受理并在跑，跟这个页面是否还挂着无关；
          // 所以只有 UI 写入要判 mounted，流程必须走完。
          // 去重命中时区分仍在执行和已完成的作业。
          var acceptedJob = accepted && accepted.job ? accepted.job : null;
          if (accepted && accepted.deduped && accepted.alreadyDone) {
            clearJob(jobKey);
            if (target.kind === "update") {
              confirmAfterJobGone(label, report, target, silent);
            } else {
              var doneText = t("notice.installAlreadyDone", { name: label });
              if (mountedRef.current) setNotice({ kind: "info", text: doneText });
              report({ ok: true, text: doneText });
              if (mountedRef.current) bumpTick();
            }
            return;
          }
          // 在队列里的重复请求也要跟到终态，才能决定是否成功及何时推进下一项。
          if (accepted && accepted.deduped && !silent && mountedRef.current) {
            setNotice({ kind: "info", text: t("notice.installQueued", { name: label }) });
          }
          if (!acceptedJob) {
            clearJob(jobKey);
            var oddText = t("notice.installNotQueued", { name: label });
            if (mountedRef.current) setNotice({ kind: "warn", text: oddText });
            report({ ok: false, text: oddText });
            return;
          }
          // 作业已经在队列里跑：本地只等**这一个**作业的终态，拿到后走与同步路径
          // 完全相同的收尾（pendingBuilds / notice / restart / report）。
          awaitJob(acceptedJob.id, target, label, requestName, key, approvedBuilds, silent, report, onDone);
          trackJobs();
        }).catch(function (error) {
          clearJob(jobKey);
          if (error && error.code === "target-changed") {
            var changedText = t("updates.targetChanged", { name: label });
            if (mountedRef.current && !silent) setNotice({ kind: "warn", text: changedText });
            report({ ok: false, skipped: true, text: changedText });
            return;
          }
          if (mountedRef.current) {
            if (!silent) setNotice({ kind: "error", error: error });
          }
          // 被占用的失败给一句能照做的短话（行内放不下三段式），而不是宿主的通用句。
          report({ ok: false, text: shortFailureText(error) || t("updates.failed", { name: label }) });
        });
      }

      /**
       * 等一个安装作业到终态，然后走**与同步路径完全相同**的收尾。
       *
       * 为什么坚持同一套收尾：pendingBuilds 的「保留确认条」、restart-required 的弹窗、
       * 批量更新的 defer……这些都是踩出来的，异步只是一个新的**到达方式**，不该有第二套规则。
       * 所以这里只负责「等到结果」，剩下的原样交给 handleInstallResult。
       */
      function awaitJob(jobId, target, label, requestName, key, approvedBuilds, silent, report, onDone) {
        var timer = null;
        var stopped = false;
        installStartedAtRef.current = Date.now();
        installingJobsRef.current[jobId] = true;
        function stop() {
          stopped = true;
          delete installingJobsRef.current[jobId];
          if (timer !== null) { clearTimeout(timer); timer = null; }
        }
        function poll() {
          // **不再因组件卸载而放弃轮询**（v1.4.3 修「一键更新只装一个」）。
          //
          // 原先是 `if (stopped || !mountedRef.current) return;`——组件一卸载就
          // 既不轮询也不回调 `report`，而批量的串行推进**完全依赖**那个回调：
          // `updateAll` 的 `step()` 只在 `onDone` 里被再次调用。
          //
          // 后果：宿主每次成功安装后都会热挂载/重载插件树（见 hot-mount.js），
          // 面板随之卸载重挂，`mountedRef.current` 变 false → 第一个包的回调永远不来
          // → `step()` 断在那里、batch 永远 running。用户看到的就是「一键更新只装了第一个」。
          //
          // 正确做法：**回调与 UI 更新分开**。作业在宿主那边是自己跑完的
          // （不依赖页面），所以这里照旧轮询、照旧 report；只有 setNotice / setUpdateResults
          // 这类 UI 写入才在卸载后跳过（handleInstallResult 与各分支里已经各自判了
          // `mountedRef.current`，所以不用在这里拦）。
          if (stopped) return;
          fetchInstallJobsShared(api).then(function (payload) {
            if (stopped) return;
            // N7：轮询顺手刷新顶部队列快照，让阶段文案（phase）随 1s 轮询实时更新。
            if (mountedRef.current) {
              setInstallJobs({
                active: payload && payload.active ? payload.active : [],
                finished: payload && payload.finished ? payload.finished : []
              });
            }
            var all = []
              .concat(payload && payload.active ? payload.active : [])
              .concat(payload && payload.finished ? payload.finished : []);
            var found = null;
            for (var i = 0; i < all.length; i++) {
              if (all[i] && all[i].id === jobId) { found = all[i]; break; }
            }
            if (!found) {
              // 作业不见了 = 宿主重载过（作业只活在进程内存里）。
              //
              // **但「作业不见了」不等于「没装上」**：2026-11-11 在真实宿主上实测到——
              // 热挂载会把插件树重载一遍，重载期间新装的包**已经落盘**（bundle 从 36 变 38），
              // 而队列是空的。这时如果说「必要时重装」，用户会去重装一个已经装好的东西。
              // 正确做法：**先回读已安装列表**再说话。
              stop();
              clearJob("install:" + key);
              confirmAfterJobGone(label, report, target, silent);
              return;
            }
            if (found.state === "succeeded") {
              stop();
              clearJob("install:" + key);
              handleInstallResult(found.result, target, label, requestName, key, approvedBuilds, silent, report, onDone);
              return;
            }
            if (found.state === "failed") {
              stop();
              clearJob("install:" + key);
              var detail = (found.result && found.result.error) || found.error;
              if ((found.error && found.error.skipped === true) || (found.result && found.result.skipped === true)) {
                var skipTxt = (detail && detail.message) || t("updates.targetChanged", { name: label });
                if (mountedRef.current && !silent) setNotice({ kind: "warn", text: skipTxt });
                report({ ok: false, skipped: true, text: skipTxt });
                if (mountedRef.current && !silent) bumpTick();
                return;
              }
              var failText = found.result && found.result.updated === false && (found.result.restored || found.result.restoreFailed)
                ? noticeFromResult(found.result, "install", label).text
                : (detail && typeof detail === "object" ? shortFailureText(detail) || detail.hint : detail)
                  || t("updates.failed", { name: label });
              // 同上一条：**report 必须送达**（批量的 step() 靠它推进），UI 才看 mounted。
              if (mountedRef.current && !silent) setNotice({ kind: "error", text: failText });
              report({ ok: false, text: failText });
              // **失败也要重读列表**（v1.4.1）：失败前 pnpm 可能已经改过 package.json /
              // node_modules（EPERM 那种就是在写盘中途失败的），界面上的「更新到 x.y.z」
              // 与「已安装」角标可能已经和磁盘不一致。不刷新的话用户会看着一个
              // 既装不上、又永远显示「有更新」的条目反复点。
              if (mountedRef.current && !silent) bumpTick();
              return;
            }
            if (found.state === "cancelled") {
              stop();
              clearJob("install:" + key);
              var cancelText = t("notice.installCancelled", { name: label });
              if (mountedRef.current && !silent) setNotice({ kind: "info", text: cancelText });
              report({ ok: false, text: cancelText, cancelled: true });
              return;
            }
            timer = setTimeout(poll, installPollDelay(false, installStartedAtRef.current));
          }).catch(function () {
            // 轮询失败不立刻判死：宿主可能在忙（安装期间事件循环被 pnpm 占着）。
            // 退避重试，直到作业出现终态或被显式 stop()——**不因组件卸载而放弃**，
            // 否则批量的推进链会在这里静默断掉（见 poll 顶部的长注释）。
            if (stopped) return;
            try {
              timer = setTimeout(poll, installPollDelay(true, installStartedAtRef.current));
            } catch (scheduleError) {
              // 连排程本身都抛了也不能让轮询悄悄死掉：固定 3s 兜底，宁可慢也不能失联。
              timer = setTimeout(poll, 3000);
            }
          });
        }
        poll();
        return { stop: stop, settled: function () { return settled; } };
      }

      /**
       * 作业追丢了之后，**先回读真实状态再说话**。
       *
       * 为什么不能直接说「作业不见了，必要时重装」：2026-11-11 在真实宿主上实测过这条——
       * 热挂载会重载插件树，重载期间新装的包**已经落盘**（bundle 36 → 38），而作业队列
       * 因为模块重载被清空了。此时喊「重装」就是让用户把一个装好的东西再装一遍。
       *
       * 三种结论分开说，宁可不结论也不下错结论：
       *   已装上 → 「其实已经装好了」（success，并刷新列表）
       *   没装上 → 「作业追丢了，装没装上不确定」（warn）
       *   读不到 → 同上，但**不猜**（把「读不到」当「没装」会诱导用户重装）
       */
      function confirmAfterJobGone(label, report, target, silent) {
        var expected = String(target.expectedVersion || "").replace(/^v/i, "");
        var identity = String(target.packageName || target.name || label).toLowerCase();
        function settle(landed) {
          var text = landed ? t("notice.installJobGoneButInstalled", { name: label })
            : t("notice.installJobGone", { name: label });
          if (mountedRef.current && !silent) {
            setNotice({ kind: landed ? "success" : "warn", text: text });
            bumpTick();
          }
          report({ ok: landed, text: text, unverified: !landed });
        }
        api.installed().then(function (payload) {
          var bundles = payload && payload.bundles || [];
          return bundles.some(function (bundle) {
            if (!identity || !bundle || bundle.installed === false || bundle.error) return false;
            if (String(bundle.name || "").toLowerCase() !== identity) return false;
            if (target.kind !== "update") return true;
            // 旧版本本来就存在，回读必须确认本次目标版本。
            return !!expected && String(bundle.version || "").replace(/^v/i, "") === expected &&
              String(target.previousVersion || "").replace(/^v/i, "") !== expected;
          });
        }).then(settle, function () { settle(false); });
      }

      /**
       * 安装结果的**唯一**收尾路径（同步/异步共用）。
       *
       * 抽出来是因为这些规则全是踩出来的、不能有第二份：
       *  - `pendingBuilds` 非空时**保留确认条**（哪怕是带批准重提又被打回）——
       *    关掉它等于移除唯一的批准入口，那个插件从此永远装不上；
       *  - `restart-required` 要点横幅 + 弹窗，批量里 defer 掉；
       *  - 批量计成功看 `applied`，不看气泡级别（否则「装好待重启」会被汇成失败）。
       */
      function handleInstallResult(payload, target, label, requestName, key, approvedBuilds, silent, report, onDone) {
        // **先上报结果，再谈 UI**（v1.4.3）。原先这里是 `if (!mountedRef.current) return;`
        // 挡在最前面，于是组件一卸载就连 `report` 都不发——批量串行靠它推进，
        // 面板重挂（宿主热挂载会触发）之后「一键更新」就只装了第一个。
        // 现在：上报永远送达；UI 写入各自判 mountedRef。
        var mounted = mountedRef.current;
        var result = payload || {};
        var finish = function (outcome) {
          report(outcome);
          if (mounted && !silent) bumpTick();
        };
        if (result.pendingBuilds && result.pendingBuilds.length) {
          if (approvedBuilds && approvedBuilds.length) {
            // 已经带着批准重提了一次、宿主仍说待批准（常见于 `stale-approval`：
            // pnpm 这一轮没写出占位，宿主的 approveBuilds 因此拒绝了这次批准）。
            // **绝不能在这里关掉确认条**：那会移除唯一的批准入口，而宿主的
            // hint 写的是「重新点一次安装」——入口没了，hint 就指向一个不存在的 UI，
            // 用户点一次即断头、这个插件永远装不上。
            // 正确做法是**保留确认条**（换上这一轮真实的包名），让用户再点一次：
            // 第二次往往会命中 pnpm 写出的占位、真的批准成功。
            var stillText = t("notice.buildsStillPending", { builds: result.pendingBuilds.join(", ") });
            if (mounted) {
              setPending({ name: requestName, label: label, key: key, kind: target.kind, spec: target.spec,
                gitSpec: target.gitSpec, packageName: target.packageName, expectedVersion: target.expectedVersion,
                previousVersion: target.previousVersion, builds: result.pendingBuilds });
              setNotice({ kind: "warn", text: stillText });
            }
            finish({ ok: false, text: stillText, pending: true });
          } else {
            var pendingText = t("notice.buildsPending", { name: label });
            if (mounted) {
              setPending({ name: requestName, label: label, key: key, kind: target.kind, spec: target.spec,
                gitSpec: target.gitSpec, packageName: target.packageName, expectedVersion: target.expectedVersion,
                previousVersion: target.previousVersion, builds: result.pendingBuilds });
              setNotice({ kind: "warn", text: pendingText });
            }
            finish({ ok: false, text: pendingText, pending: true });
          }
          return;
        }
        var outcome = noticeFromResult(result, "install", label);
        if (mounted) {
          setPending(null);
          // 批量（silent）里的每一步只记账、不弹窗——否则「一键更新（N）」会弹 N 次，
          // 由批量的 finish 统一问一次。
          noteRestartFrom(result, { label: label, defer: silent === true });
          if (!silent) setNotice(outcome);
        }
        // 计成功看 applied（restart-required 也算装上了），不看气泡级别——
        // 否则「装好待重启」的更新会被批量汇成失败（用户截图里的「成功 0、失败 2」）。
        finish({ ok: outcome.applied === true && !(target.kind === "update" && result.activation && result.activation.versionMatches === false), text: outcome.text });
      }

      function installItem(item) {
        if (item.ambiguous || item.installable === false || (item.installed && !item.updateAvailable)) return;
        var kind = item.installed ? "update" : "install";
        openTrustPreview([{
          id: item.id,
          name: item.installedName || item.id,
          label: item.name || item.id,
          packageName: item.installedName || item.npm || item.name,
          expectedVersion: item.version,
          previousVersion: item.installedVersion,
          gitSpec: item.gitSpec,
          spec: item.spec,
          kind: kind,
          key: item.id,
          isUpdate: kind === "update"
        }], function (targets) {
          // 单项确认后复用 submitInstall（目标携带预览指纹；changeBuilds 重提时保留指纹）
          if (targets.length) submitInstall(targets[0], null);
        });
      }

      /** MARKET-TRUST-01：安装/更新确认预检流（预览与提交共用目录目标身份）。 */
      function closeTrustPreview(notifyCancel) {
        if (typeof abortKey === "function") abortKey("trustPreview");
        var cur = trustPreview;
        setTrustPreview(null);
        if (notifyCancel && cur && typeof cur.onCancel === "function") cur.onCancel();
      }

      function openTrustPreview(entries, onConfirm, onCancel) {
        if (!entries || entries.length === 0) {
          closeTrustPreview(false);
          if (typeof onCancel === "function") onCancel();
          return;
        }
        // 每次预览独立请求令牌：打开 B 或关闭弹窗会使 A 的迟到响应失效（防确认对象错位）。
        var bag = startRequest("trustPreview");
        setTrustPreview({ loading: true, items: [], entries: entries, onConfirm: onConfirm, onCancel: onCancel, requestToken: bag.token });
        var results = new Array(entries.length);
        var nextIndex = 0;
        var CONCURRENCY = 2;
        function worker() {
          if (!isCurrent("trustPreview", bag.token)) return Promise.resolve();
          var idx = nextIndex;
          nextIndex += 1;
          if (idx >= entries.length) return Promise.resolve();
          var e = entries[idx];
          var body = { kind: e.kind || (e.isUpdate ? "update" : "install"), installedVersion: e.previousVersion || null };
          if (e.id) body.id = e.id;
          if (e.name && !e.id) body.name = e.name;
          else if (e.id && e.spec) body.spec = e.spec;
          return api.targetPreview(body, bag.signal).then(function (payload) {
            if (!isCurrent("trustPreview", bag.token)) return;
            var preview = payload.preview;
            var inspect = preview && preview.inspect;
            var reason = "";
            if (!preview || !preview.fingerprint || (e.id && e.id !== preview.id)) reason = t("trust.inspectMismatch");
            else if (inspect && inspect.state === "verified-registry" &&
                (inspect.nameMatches === false || (preview.npmVersion && inspect.versionMatches === false))) reason = t("trust.inspectMismatch");
            else if (inspect && inspect.state === "refused" &&
                !(preview.kind === "update" && inspect.problem === "already-installed")) {
              reason = t("trust.inspectRefused", { problem: inspect.problem || "" });
            }
            results[idx] = reason
              ? { ok: false, error: { message: reason }, entry: e }
              : { ok: true, preview: preview, entry: e };
          }).catch(function (err) {
            if (isCurrent("trustPreview", bag.token)) results[idx] = { ok: false, error: err, entry: e };
          }).then(worker, worker);
        }
        var workers = [];
        for (var w = 0; w < Math.min(CONCURRENCY, entries.length); w++) workers.push(worker());
        Promise.all(workers).then(function () {
          if (!isCurrent("trustPreview", bag.token)) return;
          setTrustPreview(function (prev) {
            if (!prev || prev.requestToken !== bag.token) return prev;
            return { loading: false, items: results, entries: prev.entries, onConfirm: prev.onConfirm, onCancel: prev.onCancel, requestToken: bag.token };
          });
        });
      }

      function confirmTrustPreview() {
        var cur = trustPreview;
        if (!cur || cur.loading) return;
        var confirmed = [];
        for (var i = 0; i < cur.items.length; i++) {
          var row = cur.items[i];
          // 只有拿到预览（含指纹）的目标才允许提交；预览失败的行展示原因，不盲装。
          if (!row || !row.ok || !row.preview || !row.preview.fingerprint) continue;
          var e = Object.assign({}, row.entry, {
            id: row.preview.id || row.entry.id,
            confirmTarget: row.preview.fingerprint,
            expectedVersion: row.preview.version || row.entry.expectedVersion
          });
          confirmed.push(e);
        }
        var cb = cur.onConfirm;
        closeTrustPreview(false);
        if (typeof cb === "function") cb(confirmed);
      }

      function TrustPreviewModal(props) {
        var tp = props.tp;
        var loading = !!tp.loading;
        var items = tp.items || [];
        var readyCount = 0;
        for (var i = 0; i < items.length; i++) {
          if (items[i] && items[i].ok && items[i].preview && items[i].preview.fingerprint) readyCount += 1;
        }
        var entries = tp.entries || [];
        var isBatch = entries.length > 1;
        var isUpdate = entries.length > 0 && (entries[0].kind === "update" || entries[0].isUpdate);
        var title = isBatch
          ? t("trust.batchTitle", { count: entries.length })
          : (isUpdate ? t("trust.titleUpdate", { name: entries[0] ? entries[0].label : "" }) : t("trust.titleInstall", { name: entries[0] ? entries[0].label : "" }));
        var hostDsh = (status && status.data && status.data.host && status.data.host.dsh) || "";
        function renderRow(row, idx) {
          if (!row || !row.ok) {
            var errText = row && row.error ? (row.error.message || shortFailureText(row.error) || "preview-failed") : "";
            return el("div", { className: "dshpm-trustRow dshpm-trustRow--warn", key: idx },
              el("div", { className: "dshpm-trustHead" }, el("strong", null, row && row.entry ? row.entry.label : "")),
              el("div", { className: "dshpm-detailHint" }, t("trust.previewFailed", { reason: errText })));
          }
          var p = row.preview;
          var risk = p.risk || { state: "unscanned" };
          var riskLabel = risk.state === "found" ? t("trust.scanFound") : risk.state === "none-found" ? t("trust.scanNone") : t("trust.scanUnscanned");
          var insp = p.inspect || { state: "unknown" };
          var inspText = "";
          if (insp.state === "unsupported" || insp.state === "skipped") inspText = t("trust.inspectUnavailable");
          else if (insp.state === "verified-registry") inspText = insp.nameMatches && insp.versionMatches ? t("trust.inspectRegistryOk") : t("trust.unpinned");
          else if (insp.state === "refused" && insp.problem === "already-installed" && isUpdate) inspText = t("trust.existing");
          else if (insp.state === "refused") inspText = t("trust.inspectRefused", { problem: insp.problem || "" });
          else if (insp.state === "form-only") inspText = t("trust.inspectFormOnly", { host: insp.host || p.repo || p.sourceKind });
          else if (insp.state === "failed") inspText = t("trust.inspectFailed", { reason: insp.reason || "" });
          var badgeTone = risk.state === "none-found" ? "ok" : "warn";
          return el("div", { className: "dshpm-trustRow", "data-risk-state": risk.state, key: idx },
            el("div", { className: "dshpm-trustHead" },
              el("strong", null, p.name || row.entry.label),
              el(Badge, { tone: badgeTone }, riskLabel)),
            el("div", { className: "dshpm-detailHint" }, t("trust.source") + (p.source && p.source.label ? p.source.label : p.sourceKind)),
            el("div", { className: "dshpm-detailHint" }, t("trust.version") + (p.version || "") + (row.entry.previousVersion ? "（当前 " + row.entry.previousVersion + "）" : "")),
            hostDsh ? el("div", { className: "dshpm-detailHint" }, t("trust.dsh") + hostDsh) : null,
            risk.checkedAt ? el("div", { className: "dshpm-detailHint" }, t("trust.scanDate", { date: formatDate(risk.checkedAt) })) : null,
            risk.state === "found" && risk.redLines && risk.redLines.length
              ? el("div", { className: "dshpm-tags" }, risk.redLines.map(function (line) { return el("span", { className: "dshpm-tag dshpm-tag--warn", key: line }, line); }))
              : null,
            inspText ? el("div", { className: "dshpm-detailHint" }, inspText) : null,
            p.sourceKind !== "npm" ? el("div", { className: "dshpm-detailHint" }, t("trust.gitWarning")) : null);
        }
        return el("div", { className: "dshpm-modalLayer", role: "presentation", onClick: function (ev) { if (ev.target === ev.currentTarget) props.onClose(); } },
          el("div", { className: "dshpm-modalCard dshpm-trustModal", role: "dialog", "aria-modal": "true", "aria-label": title },
            el("h3", { className: "dshpm-modalTitle" }, title),
            loading
              ? el("div", { className: "dshpm-detailHint", "data-trust-loading": "true" }, el(IconSpinner, { size: 12 }), " " + t("trust.loading"))
              : el("div", { className: "dshpm-trustList" },
                  isBatch ? el("p", { className: "dshpm-detailHint" }, t("trust.batchHint")) : null,
                  items.map(renderRow)),
            el("div", { className: "dshpm-modalActions" },
              el("button", { type: "button", className: "dshpm-btn", "data-action": "trust-cancel", onClick: props.onClose }, t("pending.cancel")),
              el("button", {
                type: "button",
                className: "dshpm-btn dshpm-btn--primary",
                "data-action": "trust-confirm",
                disabled: loading || readyCount === 0,
                onClick: props.onConfirm
              }, isBatch ? t("trust.confirmBatch", { count: readyCount }) : (isUpdate ? t("trust.confirmUpdate") : t("trust.confirm"))))
          ));
      }

      /**
       * 「更新这一条」到底该发什么 spec。
       *
       * 为什么不能直接用 bundle.name：宿主 install() 对**显式 spec** 只做
       * `sameKey(item.spec|item.npm|item.url, spec)` 精确匹配，**不认 item.name**；
       * 而决定「哪条算可更新」的 matchBundle 是认 name 的。两处口径不一致，于是
       * 「npm 为空、只有仓库地址」的条目（实测真实目录 5786 条里 2819 条）会显示
       * 「更新到 x.y.z」，点下去发的是包名 → 400 not-in-catalog，更新永远失败。
       *
       * 修法：宿主在 /installed 里为每条 join 出 `updateSpec`（目录那条真正的 spec），
       * 这里优先用它。拿不到（老宿主 / 没匹配上 / 空串）就退回 bundle.name ——
       * 行为与修复前完全一致，不给老宿主制造新的失败面。
       *
       * 为什么不在宿主放宽匹配（把 name 加进 spec 分支）：那会破坏「装什么只能落在
       * 目录里唯一确定的条目上」这条安全约束——name 有重名（真实目录里 dsh-pua 属于
       * 两个 owner），按 name 猜就会装错包。
       */
      function updateSpecFor(bundle) {
        var given = bundle && typeof bundle.updateSpec === "string" ? bundle.updateSpec.trim() : "";
        if (given !== "") return given;
        return bundle && typeof bundle.name === "string" ? bundle.name : "";
      }

      /** 「可更新」页里点「更新到 x.y.z」：走同一条安装接口，把结果记回该条。
       *  silent 用于一键更新（回执只发汇总那一条）；onDone 用于顺序执行的下一步。 */
      function updateBundle(bundle, silent, onDone, confirmTarget) {
        // 若调用方已带预览确认指纹（confirmTarget）直接执行；否则先开确认预览，拿到用户确认后再执行。
        var run = function (targets) {
          var t0 = targets && targets[0];
          if (!t0) { if (typeof onDone === "function") onDone({ ok: false, skipped: true }); return; }
          submitInstall({ name: bundle.name, id: t0.id || bundle.catalogId, label: bundle.name, spec: updateSpecFor(bundle), kind: "update", key: bundle.name,
            packageName: bundle.name, expectedVersion: t0.expectedVersion || bundle.latest, previousVersion: bundle.version, gitSpec: bundle.gitSpec,
            confirmTarget: t0.confirmTarget || confirmTarget }, null, function (outcome) {
            setUpdateResults(function (previous) {
              var next = {};
              var keys = Object.keys(previous);
              for (var i = 0; i < keys.length; i++) next[keys[i]] = previous[keys[i]];
              next[bundle.name] = outcome;
              return next;
            });
            if (typeof onDone === "function") onDone(outcome);
          }, silent === true);
        };
        if (confirmTarget) { run([{ confirmTarget: confirmTarget }]); return; }
        openTrustPreview([{
          id: bundle.catalogId, name: bundle.name, label: bundle.name,
          kind: "update", isUpdate: true, spec: updateSpecFor(bundle),
          expectedVersion: bundle.latest, previousVersion: bundle.version
        }], run, function () { if (typeof onDone === "function") onDone({ ok: false, skipped: true }); });
      }

      /**
       * 一键更新：**按顺序逐个执行**（仍然一次只改一个依赖），跑完给一条汇总回执。
       * 与「逐个点」共用同一条安装接口与同一份结果记录，所以中途失败也只影响那一条。
       * 卡在「要先批准构建脚本」上就暂停：决定权交回给用户，批准后再点一次即可。
       */
      function updateAll(selectedList) {
        if (batch && batch.running) return;
        var targets = Array.isArray(selectedList) && selectedList.length ? selectedList.slice() : updateBundles.slice();
        if (typeof selectedList === "function") targets = updateBundles.slice();
        // 兼容 React 事件对象作为首参（onClick 直接传 updateAll 时第一参是 event）
        if (selectedList && typeof selectedList === "object" && !Array.isArray(selectedList)) targets = updateBundles.slice();
        if (!targets.length) {
          setNotice({ kind: "info", text: t("notice.updateAllNone") });
          return;
        }
        // MARKET-UPDATE-01 / TRUST-01：批量更新只确认一次明确清单（含每个目标的来源与风险三态）。
        openTrustPreview(targets.map(function (b) {
          return { id: b.catalogId, name: b.name, label: b.name, kind: "update", isUpdate: true, spec: updateSpecFor(b), expectedVersion: b.latest, previousVersion: b.version };
        }), function (confirmed) {
          var byKey = {};
          for (var ci = 0; ci < confirmed.length; ci++) byKey[confirmed[ci].name] = confirmed[ci];
          // 用户确认过但预览失败的项不放进可执行清单（不盲装）；确认清单里保留的所有项带上确认指纹。
          var executable = [];
          for (var ti = 0; ti < targets.length; ti++) {
            if (byKey[targets[ti].name]) executable.push(Object.assign({}, targets[ti], { _confirmTarget: byKey[targets[ti].name].confirmTarget }));
          }
          runBatchUpdate(executable);
        });
      }

      function runBatchUpdate(targets) {
        var done = 0, ok = 0, fail = 0, cancelled = 0, skipped = 0, unknown = 0;
        var succeededNames = {};
        setBatch({ running: true, total: targets.length, done: 0, ok: 0, fail: 0 });
        setNotice({ kind: "info", text: t("notice.updateAllStart", { count: targets.length }) });

        function finish(stoppedText) {
          // 同上：批量跑到最后时面板若已重挂，至少要把 batch 状态清掉，
          // 否则下一次点「一键更新」会被 `if (batch && batch.running) return;` 挡住。
          setBatch(null);
          // 更新选择集：去掉本次已成功/已跳过的项（它们不再需要更新），保留失败项可手动勾选重试
          var nextSel = Object.assign({}, marketViewState.updateSelection || {});
          for (var sn in succeededNames) if (Object.prototype.hasOwnProperty.call(succeededNames, sn)) delete nextSel[sn];
          persistViewField("updateSelection", nextSel);
          setUpdateSelection(nextSel);
          if (!mountedRef.current) return;
          // 跑完批量 = 已经「检查过一轮」：按钮按重读后的结果给「一键更新」或「重新检查」。
          if (stoppedText) setNotice({ kind: "warn", text: stoppedText });
          else {
            var summary = t("notice.updateAllDone", { ok: ok, fail: fail });
            if (cancelled || skipped || unknown) summary += " " + t("notice.batchOther", { cancelled: cancelled, skipped: skipped, unknown: unknown });
            setNotice({ kind: ok === targets.length ? "success" : "warn", text: summary });
          }
          // 已成功的项从选择集中移除；失败/跳过的项保留在列表里供用户点「重新选择失败项」手动重试，绝不自动重跑。
          maybeAskRestart(null);
          bumpTick();
        }
        function step() {
          // **这里也不能因卸载而停**（v1.4.3）：批量的下一步必须自己发起，
          // 宿主不会替我们继续。原先 `if (!mountedRef.current) return;` 会让
          // 面板一重挂（宿主热挂载会触发）就永久停在「进行中 1/N」。
          // UI 写入（setBatch / setNotice）都在 setBatch 之外各自判了 mounted 吗？
          // 没有——React 18 对已卸载组件 setState 是安全 no-op，所以这里保持调用；
          // 真正要保证的是「下一个包必须被提交」。
          if (done >= targets.length) { finish(null); return; }
          var bundle = targets[done];
          // 计划已确认并冻结指纹：直接提交给 submitInstall（每项执行前服务端按 confirmTarget 复核身份/版本）。
          submitInstall({ name: bundle.name, id: bundle.catalogId, label: bundle.name, spec: updateSpecFor(bundle), kind: "update", key: bundle.name,
            packageName: bundle.name, expectedVersion: bundle.latest, previousVersion: bundle.version, expectedInstalledVersion: bundle.version,
            skipIfChanged: true, gitSpec: bundle.gitSpec, confirmTarget: bundle._confirmTarget }, null, function (outcome) {
            setUpdateResults(function (previous) {
              var next = {};
              var keys = Object.keys(previous);
              for (var i = 0; i < keys.length; i++) next[keys[i]] = previous[keys[i]];
              next[bundle.name] = outcome;
              return next;
            });
            done++;
            // skipped = 那个包本来就在装/更新（守卫挡住），既不是成功也不是失败：
            // 不计数，但要继续推进——否则 step() 断在那一刻，batch 永远 running。
            if (outcome && outcome.skipped) skipped++;
            else if (outcome && outcome.cancelled) cancelled++;
            else if (outcome && outcome.unverified) unknown++;
            else if (outcome && outcome.ok) { ok++; succeededNames[bundle.name] = true; } else fail++;
            setBatch({ running: true, total: targets.length, done: done, ok: ok, fail: fail });
            if (outcome && outcome.pending) { finish(outcome.text); return; }
            step();
          });
        }
        step();
      }

      function approvePending() {
        if (!pending) return;
        var target = pending;
        setPending(null);
        // N5.4：市场自更新的构建脚本批准走自己的通道（updateBundle 带 approvedBuilds），
        // 不能当成目录里的普通插件去 submitInstall——那样会被 not-in-catalog 拒掉。
        if (target.kind === "self-update") {
          setNotice({ kind: "info", text: t("notice.buildsApproved", { name: target.label }) });
          applySelfUpdate(target.builds);
          return;
        }
        setNotice({ kind: "info", text: t("notice.buildsApproved", { name: target.label }) });
        submitInstall(target, target.builds);
      }

      var exportBusyState = React.useState(false);
      var exportBusy = exportBusyState[0];
      var setExportBusy = exportBusyState[1];
      var compareOpenState = React.useState(false);
      var compareOpen = compareOpenState[0];
      var setCompareOpen = compareOpenState[1];
      var compareTextState = React.useState("");
      var compareText = compareTextState[0];
      var setCompareText = compareTextState[1];
      var compareFileInfoState = React.useState(null);
      var compareFileInfo = compareFileInfoState[0];
      var setCompareFileInfo = compareFileInfoState[1];
      var compareStateTuple = React.useState({ busy: false, result: null, error: null, duplicates: 0 });
      var compareState = compareStateTuple[0];
      var setCompareState = compareStateTuple[1];

      function resetCompareState(clearText) {
        abortKey("compareManifest");
        if (clearText) { setCompareText(""); setCompareFileInfo(null); }
        setCompareState({ busy: false, result: null, error: null, duplicates: 0 });
      }

      function handleCompareTextChange(next) {
        // 文件读取与手动粘贴共用一个 compareManifest 令牌域：任一方新输入都立即作废另一方在途操作。
        abortKey("compareManifest");
        setCompareFileInfo(null);
        setCompareState({ busy: false, result: null, error: null, duplicates: 0 });
        setCompareText(next);
      }

      function handleCompareFileSelect(file) {
        if (!file) return;
        resetCompareState(true);
        if (file.size > COMPARE_MAX_BODY_BYTES) {
          setCompareFileInfo({ name: String(file.name || "manifest.json"), size: file.size });
          return;
        }
        var bag = startRequest("compareManifest");
        var p = typeof file.text === "function" ? file.text() : Promise.reject(new Error("no-file-text"));
        Promise.resolve(p).then(function (txt) {
          if (!isCurrent("compareManifest", bag.token)) return;
          setCompareFileInfo({ name: String(file.name || "manifest.json"), size: Number(file.size) || 0 });
          setCompareText(String(txt || ""));
          setCompareState({ busy: false, result: null, error: null, duplicates: 0 });
        }).catch(function () {
          if (!isCurrent("compareManifest", bag.token)) return;
          setNotice({ kind: "warn", text: t("export.fileReadFailed") });
        });
      }

      var runExportManifest = function () {
        if (exportBusy) return;
        setExportBusy(true);
        api.exportManifest().then(function (res) {
          if (!mountedRef.current) return;
          setExportBusy(false);
          if (!res || !res.manifest) { setNotice({ kind: "warn", text: t("export.exportFailed") }); return; }
          try {
            var blob = new Blob([JSON.stringify(res.manifest, null, 2) + "\n"], { type: "application/json" });
            var url = URL.createObjectURL(blob);
            var a = document.createElement("a");
            a.href = url;
            a.download = "dsh-market-manifest.json";
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { try { URL.revokeObjectURL(url); } catch (_) {} }, 5000);
            setNotice({ kind: "success", text: t("export.exported", { count: (res.manifest.packages || []).length }) });
          } catch (_) {
            setNotice({ kind: "error", text: t("export.exportFailed") });
          }
        }).catch(function (err) {
          if (!mountedRef.current) return;
          setExportBusy(false);
          setNotice({ kind: "error", error: err });
        });
      };

      var runCompareManifest = function () {
        var raw = (compareText || "").trim();
        if (!raw || compareState.busy) return;
        if (compareRequestBytes(raw) > COMPARE_MAX_BODY_BYTES) {
          setNotice({ kind: "warn", text: t("export.tooLargeHint") });
          return;
        }
        var bag = startRequest("compareManifest");
        setCompareState({ busy: true, result: null, error: null, duplicates: 0 });
        api.compareManifest(raw, bag.signal).then(function (res) {
          if (!isCurrent("compareManifest", bag.token)) return;
          setCompareState({ busy: false, result: (res && res.comparison) || null, error: null, duplicates: res && res.duplicatesIgnored ? res.duplicatesIgnored.length : 0 });
        }).catch(function (err) {
          if (!isCurrent("compareManifest", bag.token)) return;
          setCompareState({ busy: false, result: null, error: err, duplicates: 0 });
        });
      };

      var healthStateTuple = React.useState({ data: null, recentOps: [], busy: false, error: null, stale: false });
      var healthState = healthStateTuple[0];
      var setHealthState = healthStateTuple[1];
      var healthExpandedState = React.useState({ error: true });
      var healthExpanded = healthExpandedState[0];
      var setHealthExpanded = healthExpandedState[1];
      var runHealth = function () {
        if (healthState.busy) return;
        var bag = startRequest("healthCheck");
        setHealthState(function (prev) { return { data: prev.data, recentOps: prev.recentOps, busy: true, error: null, stale: false }; });
        api.health(bag.signal).then(function (res) {
          if (!isCurrent("healthCheck", bag.token)) return;
          setHealthState({ data: (res && res.health) || null, recentOps: (res && res.recentOps) || [], busy: false, error: null, stale: false });
          setHealthExpanded({ error: true });
        }).catch(function (err) {
          if (!isCurrent("healthCheck", bag.token)) return;
          setHealthState(function (prev) { return { data: prev.data, recentOps: prev.recentOps, busy: false, error: err, stale: prev.data !== null }; });
        });
      };

      var staleSnoozeState = React.useState({ count: 0, preview: false });
      var staleSnooze = staleSnoozeState[0];
      var setStaleSnooze = staleSnoozeState[1];
      // 失效规则清理采用按需预览（不随每次列表刷新自动发请求，避免无谓后台读取）：
      // 初次挂载时若用户展开暂缓分组再查——这里简化为「点击检查失效规则」入口。

      function snoozeBundle(bundle) {
        api.updateSnooze({ action: "snooze", name: bundle.name, version: bundle.latest }).then(function () {
          setNotice({ kind: "info", text: t("snooze.done", { name: bundle.name, version: bundle.latest }) });
          bumpTick();
        }).catch(function (err) {
          setNotice({ kind: "error", error: err });
          bumpTick();
        });
      }

      function restoreSnooze(bundle) {
        api.updateSnooze({ action: "restore", name: bundle.name, version: bundle.latest }).then(function () {
          setNotice({ kind: "success", text: t("snooze.restored", { name: bundle.name }) });
          bumpTick();
        }).catch(function (err) {
          setNotice({ kind: "error", error: err });
          bumpTick();
        });
      }

      function pruneSnooze(confirm) {
        var reqBody = { action: "prune", confirm: confirm === true };
        if (confirm === true) reqBody.staleKeys = (staleSnooze && Array.isArray(staleSnooze.keys)) ? staleSnooze.keys : [];
        api.updateSnooze(reqBody).then(function (res) {
          if (!confirm) {
            setStaleSnooze({ count: res.count || 0, preview: (res.count || 0) > 0, keys: Array.isArray(res.staleKeys) ? res.staleKeys : [] });
            if (!res.count) setNotice({ kind: "info", text: t("snooze.noStale") });
          } else {
            setStaleSnooze({ count: 0, preview: false, keys: [] });
            setNotice({ kind: "success", text: t("snooze.pruned", { count: res.removed || 0 }) });
            bumpTick();
          }
        }).catch(function (err) { setNotice({ kind: "error", error: err }); });
      }

      function refreshCatalog() {
        var bag = startRequest("refresh");
        startJob({ key: "refresh", kind: "refresh" });
        api.refresh(bag.signal).then(function (payload) {
          if (!isCurrent("refresh", bag.token)) return;
          clearJob("refresh");
          setNotice({ kind: "success", text: t("notice.refreshOk", { count: formatCount(payload.count || 0) }) });
          // 刷新目录改变了目录内容：重抓目录，同时重读已安装（updateAvailable 依赖目录 join）。
          bumpTick();
        }).catch(function (error) {
          if (error && error.aborted) return;
          if (!isCurrent("refresh", bag.token)) return;
          clearJob("refresh");
          setNotice({ kind: "error", error: error });
          // 刷新失败也要重读，这样目录的 stale 提示会立刻反映当前缓存状态。
          bumpTick();
        });
      }

      /**
       * 「插件市场更新」（已搬进「可更新」页）：走模块级状态机，这次是**手动**（manual=true）——
       * 没更新才落「再次检查」，那是给点过的人看的；启动时的自动检查只负责把**有的**新版本亮成
       * 「更新到 x.y.z」，没更新时留在初始态（用户报「第一次进入就是再次检查」）。宿主侧有
       * 10 分钟缓存，连点不会打爆 CDN；结果进回执气泡。
       */
      /** 「更新到 x.y.z」：下载 → 三道校验 → 交给宿主安装。宿主半要重启 DSH 才会换代码。 */
      function applySelfUpdate(approvedBuilds) {
        if (selfUpdate.phase === "installing") return;
        var target = selfUpdate.data && selfUpdate.data.latest ? selfUpdate.data.latest : "";
        startJob({ key: "self-update", kind: "self-update" });
        setSelfCheck({ phase: "installing", data: selfUpdate.data, error: null });
        var builds = Array.isArray(approvedBuilds) ? approvedBuilds : [];
        api.applySelfUpdate(builds.length ? { approvedBuilds: builds } : null).then(function (payload) {
          if (!mountedRef.current) return;
          clearJob("self-update");
          var to = payload && payload.to ? payload.to : null;
          // **必须读 application，不能无条件亮绿灯**（与 sendChangeResult 同一条规则）：
          // 宿主的 ChangeResult 里 error 是可选的，`application:'failed'` 完全可能不带 error，
          // 而 /self-update 的 ok 规则在无 pendingBuilds 时会判 false——但只要有 pendingBuilds
          // 或 cancelled，HTTP 就是 200，`.then` 照样进。
          var application = payload && typeof payload.application === "string" ? payload.application : "failed";
          // N5.4：pendingBuilds 非空时 ok 为 true 但 application 仍是 failed——不能走进
          // 失败分支把批准入口吞掉。先处理构建脚本批准条（与普通安装同一条路径）。
          var pendingBuilds = payload && Array.isArray(payload.pendingBuilds)
            ? payload.pendingBuilds.filter(function (item) { return typeof item === "string" && item !== ""; })
            : [];
          if (pendingBuilds.length > 0) {
            setSelfCheck({ phase: "ready", data: selfUpdate.data, error: null, at: Date.now() });
            setPending({
              name: "deepseek-harness-market",
              label: "deepseek-harness-market",
              spec: null,
              kind: "self-update",
              key: "self-update",
              builds: pendingBuilds
            });
            setNotice({ kind: "warn", text: t("notice.selfUpdatePendingBuilds", { builds: pendingBuilds.join(", ") }) });
            return;
          }
          // N5.3：更新失败但旧版已回装 / 回装也失败——必须如实告知，不能显示「没有改动已生效」。
          if (payload && (payload.restored === true || payload.restoreFailed === true)) {
            var restoreFailed = payload.restoreFailed === true;
            var restoreText = restoreFailed
              ? t("notice.selfUpdateRestoreFailed")
              : t("notice.selfUpdateRestored", { version: target });
            var restoreError = marketError(restoreFailed ? "install-failed" : "operation-error", restoreText, "");
            setSelfCheck({ phase: "error", data: selfUpdate.data, error: restoreError, at: Date.now() });
            setNotice({ kind: "error", error: restoreError });
            return;
          }
          var failed = application === "failed";
          var cancelled = application === "cancelled";
          if (failed) {
            var failError = (payload && payload.error) || null;
            setSelfCheck({ phase: "error", data: selfUpdate.data, error: failError, at: Date.now() });
            setNotice({
              kind: "error",
              error: failError || marketError("self-update-unavailable", t("notice.selfUpdateFailed", { version: target }), "")
            });
            return;
          }
          if (cancelled) {
            setSelfCheck({ phase: "ready", data: selfUpdate.data, error: null, at: Date.now() });
            setNotice({ kind: "info", text: t("notice.selfUpdateCancelled", { version: target }) });
            return;
          }
          markSelfDone();
          // 市场自更新是**独立**的一件事（不是插件列表里的一条），正文改说市场版本。
          noteRestartFrom(payload, { marketVersion: to || target });
          setNotice({ kind: "success", text: to ? t("notice.selfUpdated", { version: to }) : t("notice.selfCurrent", { version: target }) });
        }).catch(function (error) {
          if (!mountedRef.current) return;
          clearJob("self-update");
          if (error && (error.restored === true || error.restoreFailed === true)) {
            // 回装分支经 requestJSON 的 ok:false 走到这里：用专属回装文案而不是笼统失败。
            var restoreFailedCatch = error.restoreFailed === true;
            var restoreText = restoreFailedCatch
              ? t("notice.selfUpdateRestoreFailed")
              : t("notice.selfUpdateRestored", { version: target });
            error.message = restoreText;
            setSelfCheck({ phase: "error", data: selfUpdate.data, error: error, at: Date.now() });
            setNotice({ kind: "error", error: error });
            return;
          }
          setSelfCheck({ phase: "error", data: null, error: error });
          setNotice({ kind: "error", error: error });
        });
      }
      // 切换时由 effect 执行一次检查，重复点击当前页签才主动重查。
      function goUpdates() {
        if (tab === "updates") loadInstalled({ announce: true });
        else setTab("updates");
      }

      function toggleDetails(key) {
        setExpanded(function (previous) {
          var next = Object.create(null);
          if (previous[key] !== true) next[key] = true;
          return next;
        });
      }

      function copyCommand(command, key) {
        function done() {
          setCopied(key);
          setNotice({ kind: "success", text: t("action.copied") });
          setTimeout(function () {
            if (!mountedRef.current) return;
            setCopied(function (previous) { return previous === key ? null : previous; });
          }, 2000);
        }
        try {
          if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            navigator.clipboard.writeText(command).then(done, function () {
              setNotice({ kind: "warn", text: t("action.copyFailed") });
            });
            return;
          }
        } catch (copyError) {
          // 剪贴板被策略禁用时降级为提示用户手动选中命令。
        }
        setNotice({ kind: "warn", text: t("action.copyFailed") });
      }

      var statusData = status.data || null;
      var readOnly = !!(statusData && statusData.manager && statusData.manager.available === false);
      var catalogData = discover.data || null;
      var categoriesList = catalogData && catalogData.categories ? catalogData.categories : [];
      var categoriesById = {};
      for (var i = 0; i < categoriesList.length; i++) {
        if (categoriesList[i] && categoriesList[i].id) categoriesById[categoriesList[i].id] = categoriesList[i];
      }
      var catalogMeta = catalogData && catalogData.catalog ? catalogData.catalog : statusData && statusData.catalog ? statusData.catalog : null;
      var metaText = "";
      if (catalogMeta && typeof catalogMeta.count === "number") {
        metaText = catalogMeta.updated
          ? t("market.catalogMeta", { count: formatCount(catalogMeta.count), updated: catalogMeta.updated })
          : t("market.catalogMetaUnknown", { count: formatCount(catalogMeta.count) });
      }
      var version = statusData && statusData.plugin && statusData.plugin.version ? statusData.plugin.version : "";
      var staleSource = catalogData && catalogData.catalog ? catalogData.catalog : catalogMeta;
      var staleInfo = staleSource && staleSource.stale === true
        ? {
          updated: staleSource.updated || "?",
          // 服务端两种形态：/status 的 catalog.error 是**字符串错误码**（catalog.js 里置的
          // `current.error = result.code`），/catalog 的 catalog 对象根本不带 error。
          // 早先只按对象读 error.message/.code，于是「目录过期」横幅的原因**永远**是
          // 「原因未知」——真实原因拿不到，用户没法判断是网络、限流还是源站挂了。
          reason: staleReason(staleSource)
        }
        : null;
      var refreshing = !!job && job.kind === "refresh";
      // 早先这里是 `var busyKey = job ? job.key : null`：**只存一个 key**。
      // 装 A 的过程中点装 B，job 被覆盖成 B —— A 的卡片当场解除禁用、转圈消失，
      // 用户以为 A 装完了又点一次（重复安装）。v1.3.5 起安装可以并行排队，
      // 这个缺陷从「偶发」变成「必然」。
      //
      // 现在按 **key 集合**判：每个卡片/行自己问「我这个 key 在不在进行中」
      // （读 ref，同步可见，见 jobRunning）。同时保留 `busyKey`/`busyKind` 给
      // 那些确实只关心「当前这一个」的地方（抽屉里的单条操作提示）。
      var busyKeys = jobKeysRef.current;
      function isBusyKey(key) {
        return typeof key === "string" && busyKeys[key] === true;
      }
      var busyKey = job ? job.key : null;

      // ── 头部两个按钮与抽屉要用的派生值 ──
      var installedPayload = installed.data || {};
      var allBundles = installedPayload.bundles || [];
      var profileCount = installedCountOf(installedPayload);
      var pendingRestartNames = (status.data && status.data.pendingRestart && status.data.pendingRestart.names) || [];
      var updateBundles = [];
      var snoozedBundles = [];
      for (var bundleIndex = 0; bundleIndex < allBundles.length; bundleIndex++) {
        var candidate = allBundles[bundleIndex];
        // 已暂缓分组只看「当前目标版本仍等于被暂缓的版本」——目标版本升了（2.1.1）自然回到可更新列表。
        if (candidate && candidate.updateAvailable === true && candidate.latest && candidate.updateSnoozed === true) {
          snoozedBundles.push(candidate);
          continue;
        }
        if (candidate && candidate.updateAvailable === true && candidate.latest) {
          var hasPendingRestart = false;
          for (var pr = 0; pr < pendingRestartNames.length; pr++) if (pendingRestartNames[pr] === candidate.name) hasPendingRestart = true;
          updateBundles.push(Object.assign({}, candidate, { pendingRestart: hasPendingRestart }));
        }
      }
      var updateCount = updateBundles.length;
      var selfPhase = selfUpdate.phase;
      var selfInfo = selfUpdate.data || null;
      var selfAvailable = !!(selfInfo && selfInfo.updateAvailable === true);
      // 按钮文字的状态机（用户定的四态）：初始「插件市场更新」→ 点击「正在更新…」→
      // 装完「更新成功」（停留 SELF_DONE_MS）→ 检查完没有更新「再次检查」。
      // 启动时的自动检查没更新不算「检查过」——首次进入停在初始态，见 runSelfCheck(manual)。
      var selfLabel = selfPhase === "installing" || selfPhase === "checking" ? t("action.updatingSelf")
        : selfPhase === "done" ? t("action.selfDone")
          : t("action.updateSelf", { version: selfInfo && selfInfo.latest ? selfInfo.latest : "" });
      var selfBusy = selfPhase === "checking" || selfPhase === "installing";

      // ── 页签注册表：页签栏与页面渲染**都**从这里读，顺序与 id 只有这一处真相 ──
      // 新增一个页面 = 在 MARKET_TABS 加一行（顺序即成页签顺序）+ 在 MARKET_PANES 加一份渲染函数。
      // 页签按钮、计数角标、页面外壳（.dshpm-page：统一的间距与高度）都自动套上，渲染循环不用改。
      // badge: 取计数的函数，返回 0/undefined 时不画角标——页签高度由 CSS 的 min-height 固定，
      // 所以「有没有角标」不会影响任何一页的起始位置。
      // 统一的内部视图切换（所有入口完全一致）：发现 | 可更新。
      // 已安装插件的启停/卸载交给官方「插件 → 我的」页管理，这里不再内置「已安装」页。
      var MARKET_TABS = [
        { id: 'discover', label: t("tab.discover"), badge: null, onClick: function () { setTab('discover'); } },
        { id: 'updates', label: t("tab.updates"), badge: function () { return updateCount; }, onClick: goUpdates },
      ];
      var MARKET_PANES = {
        discover: function () {
          return el(DiscoverPane, {
            state: discover,
            categories: categoriesById,
            queryInput: queryInput,
            query: query,
            sort: sort,
            source: source,
            onSource: function (value) { setSource(value); setPage(1); },
            category: category,
            expanded: expanded,
            copied: copied,
            readOnly: readOnly || !!(batch && batch.running),
            busyKey: busyKey,
            isBusyKey: isBusyKey,
            busyKind: job ? job.kind : null,
            onQueryInput: handleQueryInput,
            onQuerySubmit: function () { commitQueryInput(true); },
            onQueryClear: function () { queryInputRef.current = ""; setQueryInput(""); setQuery(""); setPage(1); },
            onSort: function (value) { setSort(value); setPage(1); },
            onCategory: function (value) { setCategory(value); setPage(1); },
            onPage: goToPage,
            onResetFilters: resetFilters,
            onInstall: installItem,
            onUpdates: goUpdates,
            onToggleDetails: toggleDetails,
            onCopy: copyCommand,
            onRetry: function () { bumpCatalog(); }
          });
        },
        updates: function () {
          return el(UpdatesPane, {
            state: installed,
            bundles: updateBundles,
            count: updateCount,
            installedCount: profileCount,
            results: updateResults,
            busyKey: busyKey,
            readOnly: readOnly,
            batch: batch,
            self: {
              version: selfInfo && selfInfo.latest ? selfInfo.latest : "",
              phase: selfPhase,
              label: selfLabel,
              busy: selfBusy,
              available: selfAvailable,
              onApply: applySelfUpdate
            },
            onUpdate: updateBundle,
            onUpdateAll: updateAll,
            selected: updateSelection,
            onToggleSelect: toggleUpdateSelected,
            onSelectAll: selectAllUpdates,
            onSelectFailed: selectFailedUpdates,
            onUpdateSelected: function (picked) { updateAll(picked); },
            snoozedBundles: snoozedBundles,
            onSnooze: snoozeBundle,
            onRestoreSnooze: restoreSnooze,
            onPruneSnooze: pruneSnooze,
            staleSnoozeCount: staleSnooze.count,
            snoozePrunePreview: staleSnooze.preview,
            onReload: function () { loadInstalled({ announce: true }); },
            onRefreshCatalog: refreshCatalog
          });
        },
        tools: function () {
          return el(ToolsPane, {
            healthData: healthState.data,
            recentOps: healthState.recentOps,
            healthBusy: healthState.busy,
            healthError: healthState.error,
            healthStale: healthState.stale,
            errorMessageOf: function (err) { var c = errorCopy(err); return c.message || c.title; },
            onRunHealth: runHealth,
            expandedGroups: healthExpanded,
            onToggleGroup: function (key) {
              setHealthExpanded(function (prev) {
                var next = Object.assign({}, prev);
                next[key] = !next[key];
                return next;
              });
            },
            onCopyJobDiagnostics: function () { copyJobDiagnostics(undefined); },
            exportBusy: exportBusy,
            onExportManifest: runExportManifest,
            compareOpen: compareOpen,
            onToggleCompare: function () { setCompareOpen(!compareOpen); },
            compareText: compareText,
            onCompareTextChange: handleCompareTextChange,
            onCompareFile: handleCompareFileSelect,
            onClearCompare: function () { resetCompareState(true); },
            compareFileInfo: compareFileInfo,
            compareBusy: compareState.busy,
            compareResult: compareState.result,
            compareError: compareState.error,
            duplicatesCount: compareState.duplicates,
            onRunCompare: runCompareManifest
          });
        }
      };
      // 当前页：未知 id 退回第一页（受控 prop 不可能凭空变成别的值，这里只是防御）。
      var activePane = MARKET_PANES[tab] || MARKET_PANES.discover;

      // 是否有写操作正在进行（安装 / 更新 / 开关 / 一键更新整轮）。
      // **必须声明在 return 之前**：`el(...)` 的参数列表里不能放 `var` 语句（写了就是
      // SyntaxError: Unexpected token 'var'——我第一版就放在里面，被 `node --check` 当场拦下）。
      // `job` 只覆盖单个写操作，「一键更新」每一步之间 job 会短暂为空，所以要并上 batch。
      var writeInFlight = !!job || !!(batch && batch.running);

      // （滚动容器的 ref 与 goToPage 在组件顶部声明——见「翻页：改页码并回顶」那一段。）

      // 弹窗挂成 .dshpm-root 的**兄弟节点**（Fragment 包一层），不做它的子项：
      // .dshpm-root 的直接子项被 e2e [8] 的几何断言盯着（「任何直接子项都不得被压扁」），
      // 而这个覆盖层是 fixed、天然比 root 高，塞进去只会让那条断言变得含糊。
      return el(React.Fragment, null,
        el("div", {
          className: embedded ? "dshpm-root dshpm-root--embedded" : "dshpm-root",
          ref: scrollRef,
          "data-surface": embedded ? "embedded" : "standalone",
          "data-busy": job ? "true" : "false"
        },
        // 简洁元信息行（不放管理已安装/刷新目录按钮）：顶栏整合页签与目录/版本元信息，窄屏自动换行。
        el("div", { className: "dshpm-marketBar" },
          el("div", { className: "dshpm-tabs", role: "tablist" },
            MARKET_TABS.map(function (entry) {
              var entryCount = entry.badge ? entry.badge() : 0;
              return el("button", { key: entry.id, type: "button", role: "tab", className: "dshpm-tab", "data-tab": entry.id, "data-active": tab === entry.id ? "true" : "false", "aria-selected": tab === entry.id ? "true" : "false", onClick: entry.onClick },
                entry.label, entryCount > 0 ? el("span", { className: "dshpm-count" }, String(entryCount)) : null);
            })),
          el("div", { className: "dshpm-embeddedMeta" }, [version ? t("market.version", { version: version }) : "", metaText, installed.phase === "ready" ? t("updates.installedCount", { count: profileCount }) : ""].filter(Boolean).join(" · ")),
          el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet dshpm-toolsEntry",
            "aria-pressed": tab === "tools", onClick: function () { setTab("tools"); } }, t("tab.tools"))
        ),
        notice
          ? el(NoticeBar, {
            notice: withAutoDismiss(notice),
            open: noticeClosing ? false : true,
            onDismiss: dismissNotice
          })
          : null,
        // 安装队列条（v1.3.5）：装 A 的同时可以继续点 B，它们在宿主侧排队。
        // **只在有作业时渲染**，且不抢 notice 的位置——它是常驻状态，不是一次性回执。
        // 说清「几个在装/装什么」而不是一个转圈：用户点了三个就该看到三个名字。
        installJobs && installJobs.active && installJobs.active.length
          ? el("div", { className: "dshpm-queue", role: "status", "aria-live": "polite" },
            el("span", { className: "dshpm-queueIcon" }, el(IconSpinner, { size: 12 })),
            el("div", { className: "dshpm-queueBody" },
              el("div", { className: "dshpm-queueTitle" },
                t("jobs.active", {
                  count: installJobs.active.length,
                  names: installJobs.active.map(function (entry) {
                    return entry.label || entry.name || entry.key;
                  }).join("、")
                })
              ),
              el("div", { className: "dshpm-queueRows" },
                installJobs.active.map(function (entry) {
                  // 带上**实时耗时**：一次真实安装 pnpm 要 3–42s，加上宿主排队与 reload，
                  // 单条 70–86s 是常态。只显示「安装中」而不显示它跑了多久，用户无法区分
                  // 「在正常跑」和「卡死了」，而人面对不动的界面只会得出「太慢」。
                  var elapsed = entry.state === "running" && entry.startedAt
                    ? Math.max(0, Math.round((jobsNowMs - Date.parse(entry.startedAt)) / 1000))
                    : 0
                  // N7：官方 update-state 阶段优先（checking/removing/installing/restoring），
                  // 让用户看到卡在预检还是正在回装；没有阶段信息时退回原来的耗时文案。
                  var phaseKey = entry.phase ? "jobs.phase." + entry.phase : null;
                  var phaseText = phaseKey === "jobs.phase.checking" ? t("jobs.phase.checking")
                    : phaseKey === "jobs.phase.removing" ? t("jobs.phase.removing")
                    : phaseKey === "jobs.phase.installing" ? t("jobs.phase.installing")
                    : phaseKey === "jobs.phase.restoring" ? t("jobs.phase.restoring")
                    : phaseKey === "jobs.phase.cancelling" ? t("jobs.phase.cancelling")
                    : phaseKey === "jobs.phase.applying" ? t("jobs.phase.applying") : "";
                  var attemptText = entry.attempt && Number.isFinite(entry.attempt.index) && Number.isFinite(entry.attempt.total) && entry.attempt.total > 1
                    ? t("jobs.attemptHint", { index: entry.attempt.index, total: entry.attempt.total }) : "";
                  var stateText = entry.state === "running"
                    ? ((phaseText || (elapsed > 0 ? t("jobs.runningFor", { seconds: elapsed }) : t("jobs.running"))) + attemptText)
                    : t("jobs.queuedHint");
                  var lockedPhase = entry.phase === "removing" || entry.phase === "restoring";
                  var cancelDisabled = lockedPhase || entry.cancelRequested === true;
                  return el("div", { className: "dshpm-queueRow", key: entry.id },
                    // 排队 ≠ 安装中：排队的那几个 pnpm 根本还没启动（宿主侧靠文件锁串行），
                    // 把两者画成一模一样会让用户以为「三个都在装，怎么这么慢」。
                    el("span", { className: "dshpm-queueState" }, stateText),
                    el("button", {
                      type: "button",
                      className: "dshpm-btn dshpm-btn--quiet dshpm-queueCancel",
                      onClick: function () { copyJobDiagnostics(entry.id); }
                    }, t("jobs.copyDiag")),
                    el("button", {
                      type: "button",
                      className: "dshpm-btn dshpm-btn--quiet dshpm-queueCancel",
                      disabled: cancelDisabled,
                      title: lockedPhase ? t("jobs.cancelLockedHint") : "",
                      onClick: function () { cancelJob(entry.id); }
                    }, entry.cancelRequested === true ? t("jobs.cancelling") : t("jobs.cancel"))
                  );
                })
              )
            )
          )
          : null,
        pending
          ? el(Banner, {
            kind: "warn",
            title: pending.kind === "self-update" ? t("pending.selfTitle") : t("pending.title"),
            body: t("pending.body", { name: pending.label, builds: pending.builds.join(", ") })
          }, el("div", { className: "dshpm-bannerActions" },
            el("button", { type: "button", className: "dshpm-btn dshpm-btn--primary", disabled: !!job, onClick: approvePending },
              pending.kind === "self-update" ? t("pending.selfApprove") : t("pending.approve")),
            el("button", { type: "button", className: "dshpm-btn dshpm-btn--quiet", onClick: function () { setPending(null); } },
              t("pending.cancel"))))
          : null,
        // 重启横幅：有待重启的改动就常驻（回答「为什么还没生效」+ 给一键动作）。
        // 重启中按钮进入忙碌态；探活回路见 beginRestartProbe——宿主死过一次才刷新页面。
        // **宿主说不能一键重启时不给按钮**（桌面壳持有单实例锁，点了必然失败且代价是应用
        // 整个关掉不回来）：横幅照留（用户仍需要知道「要重启才生效」），但正文改成
        // 「请关掉窗口再打开」，不再摆一个点了会出事的按钮。
        //
        // **写操作进行中也不给点**（v1.2.0 第六轮，用户问「开关和重启是不是有冲突」）：
        // 重启是**进程级**动作（宿主 900ms 后 process.exit），而安装/更新/开关是
        // **文件级**写入（宿主写 package.json、cordis.patch.yml，pnpm 子树可能还在跑）。
        // 在写没落地时点重启，宿主会带着「写了一半的 profile」退出——重启后状态未知。
        // `job` 覆盖单个写操作，`batch` 覆盖「一键更新」整轮（每一步之间 job 会短暂为空，
        // 只看 job 会留出可乘之机）。两者任一在跑就禁用。
        restart && restart.pending
          ? el(Banner, {
            kind: "warn",
            title: t("restart.bannerTitle"),
            body: restart.phase === "restarting"
              ? t("notice.restartQueued")
              : writeInFlight ? t("restart.busy")
                : restartAvailable ? t("restart.bannerBody") : restartManualBody()
          }, restartAvailable
            ? el("div", { className: "dshpm-bannerActions" },
              el("button", {
                type: "button",
                className: "dshpm-btn dshpm-btn--primary dshpm-restartBtn",
                disabled: restart.phase === "restarting" || writeInFlight,
                "aria-busy": restart.phase === "restarting" ? "true" : "false",
                "data-phase": restart.phase || "idle",
                "data-write-busy": writeInFlight ? "true" : "false",
                title: writeInFlight ? t("restart.busy") : t("restart.title"),
                onClick: startRestart
              }, restart.phase === "restarting" ? el(IconSpinner, { size: 13 }) : el(IconUpgrade, { size: 13 }),
                restart.phase === "restarting" ? t("action.restarting") : t("action.restart")))
            : null)
          : null,
        readOnly ? el(Banner, { kind: "warn", title: t("readonly.title"), body: t("readonly.body") }) : null,
        status.phase === "error"
          ? el(Banner, { kind: "info", title: t("status.error.title"), body: t("status.error.body") })
          : null,
        staleInfo
          ? el(Banner, { kind: "warn", title: t("catalog.stale.title"), body: t("catalog.stale.body", { reason: staleInfo.reason, updated: staleInfo.updated }) },
            el("div", { className: "dshpm-bannerActions" },
              el("button", { type: "button", className: "dshpm-btn", disabled: refreshing, onClick: refreshCatalog }, t("catalog.stale.refresh"))))
          : null,
        // 页面内容：同一时刻只渲染当前页（切走即卸载），并且统一套一层 .dshpm-page 外壳——
        // 三页共享同一套间距与高度，新增页面也自动对齐。
        el("div", { className: "dshpm-page", "data-page": tab, role: tab === "tools" ? "region" : "tabpanel", "aria-label": tab === "tools" ? t("tab.tools") : undefined }, activePane())
        ),
        // 重启询问弹窗：装完主动问一次「立即重启 / 稍后重启」（v1.2.0）。
        restartAsk
          ? el(RestartAskModal, {
            names: restartAsk.names,
            marketVersion: restartAsk.marketVersion,
            phase: restartAsk.phase,
            onNow: restartNow,
            onLater: dismissRestartAsk
          })
          : null,
        trustPreview
          ? el(TrustPreviewModal, { tp: trustPreview, onClose: function () { closeTrustPreview(true); }, onConfirm: confirmTrustPreview })
          : null,
        // 「回到顶部」：与弹窗同级挂在 root 外面 —— 既躲开 e2e [8] 对 root 直接子项的
        // 逐项检查，也不受 root 的 overflow 影响。它自带滚动阈值，未超过时渲染 null。
        el(BackToTop, { scrollRef: scrollRef, getTarget: scrollTargetNode, onScrollPos: function (v) { persistViewField("scrollTop", v); } })
      );
    }

    // ───────────────────────────── 装载 ─────────────────────────────
    function readService(ctx, name) {
      try {
        if (typeof ctx.get === "function") {
          var service = ctx.get(name);
          return service === undefined ? null : service;
        }
        return ctx[name] || null;
      } catch (serviceError) {
        // 命名单个服务读取失败：宿主没有该服务时市场要能降级，而不是让 apply 抛错。
        return null;
      }
    }

    function wireLocale(locale) {
      var initial = null;
      var subscribeCleanup = null;
      // 官方快照里的语言定义也要一起读：active 是第三方语言包时，只有它才能给出 fallback 链。
      function readSnapshot() {
        if (!locale || typeof locale.getLocale !== "function") return null;
        try {
          var snapshot = locale.getLocale();
          if (snapshot && Array.isArray(snapshot.locales)) LOCALE_DEFINITIONS = snapshot.locales;
          return snapshot && snapshot.active ? snapshot.active : null;
        } catch (readError) {
          return null;
        }
      }
      initial = readSnapshot();
      if (!initial) initial = detectLocale();
      setActiveLocale(initial);
      if (locale && typeof locale.subscribe === "function") {
        try {
          var result = locale.subscribe(function () {
            try {
              setActiveLocale(readSnapshot());
            } catch (readError) {
              // 读不到新语言就保持当前语言，等下一次通知。
            }
          });
          if (typeof result === "function") subscribeCleanup = result;
        } catch (subscribeError) {
          // 语言订阅失败不应阻塞注册：文案退化为初次读取的语言。
        }
      }
      return function () {
        if (typeof subscribeCleanup === "function") {
          try { subscribeCleanup(); } catch (unsubscribeError) { /* 宿主已回收订阅 */ }
        }
        subscribeCleanup = null;
      };
    }

    exports.inject = ["slots", "layout", "locale"];
    exports.apply = function (ctx) {
      ensureStyles();
      // 自动检查规则在这里启动（模块级守卫保证只跑一次）：
      // 启动时查一次市场本体更新，之后每小时查一次插件更新。
      var stopScheduler = startUpdateScheduler();
      var registerDisposer = function (dispose, label) {
        if (typeof dispose !== "function") return;
        try {
          if (ctx && typeof ctx.effect === "function") {
            ctx.effect(function () { return dispose; }, MODULE_ID + ": " + label);
            return;
          }
        } catch (effectError) { /* 拿不到 fiber 生命周期时退到 dispose 事件 */ }
        try {
          if (ctx && typeof ctx.on === "function") ctx.on("dispose", dispose);
        } catch (onError) { /* 什么都没有时它的生命周期跟着页面走 */ }
      };
      registerDisposer(stopScheduler, "update scheduler");

      var layout = readService(ctx, "layout");
      RUNTIME.selectPanel = layout && typeof layout.selectPanel === "function"
        ? function (id) { layout.selectPanel(id); }
        : null;
      RUNTIME.panelAvailable = !!RUNTIME.selectPanel;

      var locale = readService(ctx, "locale");
      registerDisposer(wireLocale(locale), "locale subscription");

      RUNTIME.timer = readService(ctx, "timer");
      RUNTIME.search = createSearchScheduler(RUNTIME.timer);

      var slots = readService(ctx, "slots");
      if (!slots || typeof slots.inject !== "function" || typeof slots.register !== "function") return;

      RUNTIME.ctx = ctx;
      var marketPageEmbedded = function (ownerProps) {
        return el(MarketPage, { surface: 'embedded', hostProps: ownerProps });
      };
      var pluginsTabAvailable = false;
      var pluginsTabGate = createSlotGate(function () {
        return slots.register({ name: 'plugins.tab', id: PANEL_KEY, order: -1, label: function () { return t("market.title"); } },
          withCrashBoundary(marketPageEmbedded, 'panel', 'plugins.tab'));
      });
      var sidebarGate = createSlotGate(function () {
        var disposers = [];
        disposers.push(slots.inject('main', function () { return slots.register({ name: 'main', key: PANEL_KEY }, withCrashBoundary(function (props) { return el(MarketPage, { surface: 'standalone' }); }, 'panel', 'main')); }));
        disposers.push(slots.inject('sidebar.panellist', function () { return slots.register({ name: 'sidebar.panellist', id: PANEL_KEY, order: 30, label: function () { return t("market.title"); } }, withCrashBoundary(MarketPanelIcon, 'entry', 'sidebar.panellist')); }));
        disposers.push(slots.inject('sidebar.panellist.trailing', function () { return slots.register({ name: 'sidebar.panellist.trailing', id: PANEL_KEY }, withCrashBoundary(MarketPanelBadge, 'entry', 'sidebar.panellist.trailing')); }));
        return function () {
          for (var i = disposers.length - 1; i >= 0; i -= 1) { try { if (typeof disposers[i] === 'function') disposers[i](); } catch (_) {} }
        };
      });
      entryGates.pluginsTab = pluginsTabGate;
      entryGates.sidebar = sidebarGate;
      registerDisposer(function () { pluginsTabGate.retire(); sidebarGate.retire(); }, 'entry gates');

      slots.inject('plugins.tab', function () {
        pluginsTabAvailable = true;
        entryPrefsState.tabsSlotSupported = true;
        pluginsTabGate.available();
        applyEntryGates();
        return function () { pluginsTabAvailable = false; entryPrefsState.tabsSlotSupported = false; applyEntryGates(); };
      });
      // 设置卡片由主包客户端模块注册，UI 模块不再注册设置槽位（关闭 UI 时设置依然保留）。
      slots.inject('plugins.add.actions', function () {
        return slots.register({ name: 'plugins.add.actions', id: 'dshpm-browse-market', order: -10 }, MarketAddActionItem);
      });

      var onPrefsChanged = function (event) {
        var prefs = event && event.detail;
        if (!prefs || typeof prefs !== "object") return;
        applyMarketPrefsPayload({ marketPrefs: prefs }, true);
        applyEntryGates();
      };
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener(PREFS_EVENT, onPrefsChanged);
        registerDisposer(function () { window.removeEventListener(PREFS_EVENT, onPrefsChanged); }, "market prefs sync");
      }
      api.status().then(function (st) {
        applyMarketPrefsPayload(st, true);
      }).catch(function () { entryPrefsState.loaded = true; }).finally(function () {
        applyEntryGates();
      });
      if (pluginsTabAvailable) pluginsTabGate.available();
      sidebarGate.available();
      applyEntryGates();
    };

    return module.exports;
  },
  // OPT-5：交给官方 renderer 托管样式生命周期（禁用/替换插件时不再残留样式）。
  meta: () => ({
    stylesheets: {
      "client.css": {
        text: () => STYLES
      }
    }
  })
});
