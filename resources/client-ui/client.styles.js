/**
 * dsh-qweather Web UI 模块：全部界面样式。
 * 样式集中在单一 CSS 串里由浮窗/胶囊以 <style> 元素挂载，卸载即消失。
 * 改完本文件后 bump 主版本（入口的 CHUNKS_REV 随之变化），分块 URL 才会刷新。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.styles.js',
  factory() {
    return {
      CSS: `
.qw-chip{display:inline-flex;align-items:center;gap:8px;max-width:100%;padding:3px 10px 3px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;text-align:left}
.qw-chip:hover{background:var(--dsw-alias-bg-layer-2)}
.qw-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.qw-chip[data-open="true"]{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.qw-chip[data-tone="warn"]{color:var(--dsw-alias-label-secondary)}
.qw-glyph{display:inline-flex;align-items:center;flex:none}
.qw-place{font-weight:600;max-width:11em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qw-temp{font-variant-numeric:tabular-nums}
.qw-humid{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.qw-air{display:inline-flex;align-items:center;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.qw-alert-icon{flex:none;display:block}

.qw-window{position:fixed;left:50%;bottom:120px;transform:translateX(-50%);width:min(540px,calc(100vw - 20px));max-height:min(76vh,700px);min-width:320px;min-height:200px;overflow:hidden;z-index:40;pointer-events:auto;display:flex;flex-direction:column;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:13px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px rgba(0,0,0,.24);font-size:12px;line-height:1.55;animation:qw-pop .13s ease-out}
.qw-window-footer{display:flex;align-items:center;gap:8px;flex:none;padding:8px 22px 9px 12px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay);justify-content:flex-end}
.qw-window-footer .qw-note{margin-right:auto}
.qw-back{padding:0}
.qw-body{display:flex;flex-direction:column;gap:9px;flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding:11px 12px 10px;scrollbar-gutter:stable;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.qw-body::-webkit-scrollbar{width:8px}
.qw-body::-webkit-scrollbar-track{background:transparent}
.qw-body::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2);border-radius:999px}
.qw-body::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-border-l1)}
.qw-grip{position:absolute;right:3px;bottom:3px;width:13px;height:13px;cursor:nwse-resize;border-right:2px solid var(--dsw-alias-border-l2);border-bottom:2px solid var(--dsw-alias-border-l2);border-radius:0 0 3px 0;opacity:.85;touch-action:none}
.qw-grip:hover{border-color:var(--dsw-alias-brand-primary);opacity:1}
@keyframes qw-pop{from{opacity:0;transform:translateX(-50%) translateY(6px) scale(.98)}to{opacity:1;transform:translateX(-50%) translateY(0) scale(1)}}
@media (prefers-reduced-motion: reduce){.qw-window{animation:none}}
.qw-head{display:flex;align-items:stretch;gap:14px;cursor:grab;user-select:none}
.qw-head:active{cursor:grabbing}
.qw-head--compact{align-items:center;gap:10px;padding:11px 12px 9px;border-bottom:1px solid var(--dsw-alias-border-l1)}

.qw-head-glyph{flex:none;display:flex;align-items:center;justify-content:center;align-self:stretch;width:56px}
.qw-head-pin{display:inline-flex;align-items:center;color:var(--dsw-alias-label-secondary)}
.qw-head-btn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;margin-left:1px;padding:0;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.qw-head-btn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.qw-head-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.qw-head-btn:disabled{cursor:default;opacity:.7}
.qw-head-btn[data-pending="true"]{cursor:progress}
.qw-head-btn[data-pending="true"] .qw-refresh{animation:qw-spin .8s linear infinite}
@keyframes qw-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@media (prefers-reduced-motion: reduce){.qw-head-btn[data-pending="true"] .qw-refresh{animation:none}}
.qw-head-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.qw-head-title{display:flex;align-items:center;gap:6px;font-size:14px;font-weight:600;min-width:0}
.qw-head-region{font-size:11px;font-weight:400;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qw-head-sub{color:var(--dsw-alias-label-secondary);font-size:11.5px}
.qw-head-temp{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap}
.qw-head-temp b{font-size:22px;font-weight:600;line-height:1.05;font-variant-numeric:tabular-nums}
.qw-temp-meta{font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.qw-close{flex:none;width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:none;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:15px;line-height:1;cursor:pointer}
.qw-close:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.qw-caption{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:10.5px;font-weight:600;letter-spacing:.03em;color:var(--dsw-alias-label-secondary);margin-bottom:6px}
.qw-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.qw-cell{display:flex;flex-direction:column;gap:1px;padding:5px 7px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);min-width:0}
.qw-cell span{font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qw-cell b{font-size:12.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qw-hours{display:flex;gap:6px;overflow-x:auto;padding-bottom:3px}
.qw-hour{min-width:52px;display:flex;flex-direction:column;align-items:center;gap:1px;padding:5px 3px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);font-variant-numeric:tabular-nums}
.qw-hour span{font-size:11px}
.qw-hour b{font-size:12.5px;font-weight:600}
.qw-hour[data-now="true"]{box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
.qw-hour[data-now="true"] span{color:var(--dsw-alias-label-primary)}
.qw-days{display:flex;flex-direction:column;gap:4px}
.qw-day{display:flex;flex-direction:column;gap:1px;padding:6px 8px;border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.qw-day-main{display:flex;align-items:center;gap:8px;font-variant-numeric:tabular-nums}
.qw-day-main b{margin-left:auto;font-weight:600;font-size:12.5px;font-variant-numeric:tabular-nums}
.qw-day-sub{display:flex;flex-wrap:wrap;gap:2px 12px;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.qw-day-night{display:flex;flex-direction:column;gap:2px;margin-top:3px;padding:4px 6px;border-radius:6px;background:var(--dsw-alias-bg-layer-2)}
.qw-day-night-row{display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;font-size:10.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.qw-day-night-row b{font-weight:600;color:var(--dsw-alias-label-primary)}
.qw-alert{display:flex;flex-direction:column;gap:2px;padding:7px 9px;border-radius:9px;background:var(--dsw-alias-bg-layer-1);border-left:3px solid var(--dsw-alias-state-warn-primary)}
.qw-alert-details{margin-top:2px}
.qw-alert-details summary{cursor:pointer;font-size:11px;color:var(--dsw-alias-brand-primary);width:max-content}
.qw-alert-details[open] summary{margin-bottom:3px}
.qw-locate{display:flex;flex-direction:column;gap:7px;padding:9px 11px;border:1px solid var(--dsw-alias-border-l2);border-left:3px solid var(--dsw-alias-brand-primary);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.qw-locate-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.qw-locate-title{font-size:12px;font-weight:600}
.qw-pill{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:16px;font-weight:500}
.qw-compare{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.qw-place-card{display:inline-flex;flex-direction:column;flex:1 1 0;min-width:0;padding:4px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-overlay)}
.qw-place-card b{font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qw-place-card span{font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qw-place-card[data-active="true"]{border-color:var(--dsw-alias-brand-primary)}
.qw-between{display:inline-flex;align-items:center;gap:5px;color:var(--dsw-alias-label-secondary);font-size:10.5px;font-variant-numeric:tabular-nums}
.qw-switch{position:relative;flex:none;width:34px;height:18px;padding:0;border:none;border-radius:999px;background:var(--dsw-alias-border-l2);cursor:pointer;transition:background .15s ease}
.qw-switch[data-on="true"]{background:var(--dsw-alias-brand-primary)}
.qw-switch i{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:transform .15s ease}
.qw-switch[data-on="true"] i{transform:translateX(16px)}
.qw-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.qw-row-between{display:flex;align-items:center;justify-content:space-between;gap:10px}
.qw-inline{display:inline-flex;align-items:center;gap:4px;min-width:0}
.qw-polls{display:flex;flex-wrap:wrap;gap:5px}
.qw-poll{display:inline-flex;align-items:baseline;gap:4px;padding:2px 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);font-size:11px;font-variant-numeric:tabular-nums}
.qw-poll b{font-weight:600}
.qw-note{font-size:11px;color:var(--dsw-alias-label-secondary)}
.qw-minutely{display:flex;align-items:flex-end;gap:2px;width:100%;min-height:42px;padding:6px 7px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);overflow-x:auto}
.qw-minutely-bar{flex:1 1 6px;min-width:4px;border-radius:3px 3px 1px 1px;background:var(--dsw-alias-brand-primary);opacity:.88}
.qw-minutely-bar[data-snow="true"]{background:var(--dsw-alias-label-secondary)}
.qw-minutely-axis{display:flex;justify-content:space-between;gap:8px;margin-top:3px;font-size:10px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.qw-indices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
.qw-index{min-width:0;padding:5px 8px;border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.qw-index summary{cursor:pointer;display:flex;align-items:center;gap:5px;font-size:11px;list-style:none}
.qw-index summary::-webkit-details-marker{display:none}
.qw-index summary b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qw-index summary span{color:var(--dsw-alias-brand-primary);font-weight:600;white-space:nowrap}
.qw-index summary i{font-style:normal;color:var(--dsw-alias-label-secondary);font-size:10px;margin-left:auto;white-space:nowrap}
.qw-index p{margin:4px 0 0;font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
.qw-error{font-size:11px;color:var(--dsw-alias-state-error-primary)}
.qw-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-top:1px;border-top:1px solid var(--dsw-alias-border-l1)}
.qw-button{padding:3px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
.qw-button:hover{background:var(--dsw-alias-bg-layer-2)}
.qw-button[data-primary]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.qw-button:disabled{opacity:.6;cursor:default}
.qw-src{font-size:11px;color:var(--dsw-alias-label-secondary);margin-left:auto}
.qw-link{display:inline-flex;align-items:center;gap:4px;color:var(--dsw-alias-brand-primary);text-decoration:none;font-size:11px}
.qw-link:hover{text-decoration:underline}
.qw-muted{color:var(--dsw-alias-label-secondary)}
.qw-aqi{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px;vertical-align:1px}
.qw-tabs{display:flex;gap:4px;padding:3px;border-radius:9px;background:var(--dsw-alias-bg-layer-1)}
.qw-body--fixed > .qw-head{flex:none;padding:11px 12px 9px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.qw-body--fixed{padding:0;overflow:hidden;display:flex;flex-direction:column}

/* ===== 设置窗统一视觉系统：侧栏 / 卡片分区 / 统一行与控件 ===== */
.qw-window--settings{width:min(620px,calc(100vw - 20px));max-height:min(80vh,720px)}
.qw-window--settings .qw-head{align-items:center;padding:12px 14px 11px;gap:10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.qw-window--settings .qw-head-title{font-size:13px}
.qw-window--settings .qw-window-footer{box-sizing:border-box;min-height:50px;padding:10px 14px;gap:10px}
.qw-window--settings .qw-button{padding:5px 11px;border:1px solid var(--dsw-alias-border-l3);border-radius:7px;background:var(--dsw-alias-bg-overlay);font-weight:500;line-height:1.4}
.qw-window--settings .qw-button:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l4)}
.qw-window--settings .qw-button[data-primary]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.qw-window--settings .qw-button[data-primary]:hover{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);opacity:.9}
.qw-window--settings .qw-button.qw-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.qw-window--settings .qw-button.qw-danger:hover{background:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-bg-overlay)}
.qw-window--settings .qw-input,.qw-window--settings .qw-select{box-sizing:border-box;width:100%;height:30px;padding:4px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.4;box-shadow:none;transition:border-color .15s ease,box-shadow .15s ease}
.qw-window--settings .qw-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.75}
.qw-window--settings .qw-input:focus,.qw-window--settings .qw-select:focus{outline:2px solid var(--dsw-alias-border-selected);outline-offset:1px}
.qw-window--settings .qw-button:focus-visible,.qw-window--settings .qw-link:focus-visible,.qw-window--settings .qw-tab:focus-visible,.qw-window--settings .qw-sub-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.qw-settings{display:flex;align-items:stretch;gap:0;flex:1;min-height:0;padding:0}
.qw-tabs--vertical{flex-direction:column;width:108px;flex:none;gap:2px;align-self:stretch;padding:10px 8px;border-right:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.qw-tabs--vertical .qw-tab{flex:none;width:100%;text-align:left;padding:7px 10px;border-radius:7px;font-size:12px;transition:background .15s ease,color .15s ease}
.qw-tabs--vertical .qw-tab:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.qw-tabs--vertical .qw-tab[data-active="true"]{position:relative;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.qw-tabs--vertical .qw-tab[data-active="true"]::before{content:"";position:absolute;left:2px;top:50%;width:3px;height:14px;border-radius:2px;background:var(--dsw-alias-brand-primary);transform:translateY(-50%)}
.qw-tabs--vertical .qw-tab[data-section="true"]{position:relative;margin-top:10px}
.qw-tabs--vertical .qw-tab[data-section="true"]::after{content:"";position:absolute;left:4px;right:4px;top:-6px;height:1px;background:var(--dsw-alias-border-l1)}
.qw-tab-panel{flex:1;min-width:0;overflow-y:auto;overflow-x:hidden;padding:12px 14px 14px;display:flex;flex-direction:column;gap:10px;scrollbar-gutter:stable;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.qw-tab-panel::-webkit-scrollbar{width:8px}
.qw-tab-panel::-webkit-scrollbar-track{background:transparent}
.qw-tab-panel::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2);border-radius:999px}
.qw-req{color:var(--dsw-alias-state-error-primary) !important;font-weight:600;margin-right:2px}
.qw-note.qw-req-note{color:var(--dsw-alias-state-error-primary) !important}
.qw-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.qw-danger:hover{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-bg-overlay)}
.qw-paid{color:var(--dsw-alias-state-error-primary);font-weight:600}
.qw-paid-confirm{display:grid;gap:6px;padding:8px 10px;border:1px solid var(--dsw-alias-state-error-primary);border-left:3px solid var(--dsw-alias-state-error-primary);border-radius:8px;font-size:11.5px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}
.qw-tab{flex:1;padding:4px 8px;border:none;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}
.qw-tab[data-active="true"]{background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-weight:600}
.qw-form{display:grid;gap:10px;align-content:start}
.qw-card{border:1px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.qw-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 11px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.qw-card-title{font-size:11.5px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-primary)}
.qw-card-body{display:grid;gap:14px;padding:12px}
.qw-card-body--tight{gap:10px}
.qw-card-lead{font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.qw-setting{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
.qw-setting-main{display:flex;align-items:flex-start;gap:7px;flex:1;min-width:0}
.qw-setting-text{display:flex;flex-direction:column;gap:3px;min-width:0}
.qw-setting-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);line-height:1.4}
.qw-setting-hint{font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
.qw-setting-end{flex:none;display:inline-flex;align-items:center;gap:6px}
.qw-field{display:grid;gap:5px;min-width:0}
.qw-field-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);line-height:1.4}
.qw-field-hint{font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
.qw-hint-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.qw-sub-group{display:grid;gap:8px}
.qw-row-left{display:flex;align-items:center;gap:6px;min-width:0}
.qw-sub-toggle{flex:none;width:18px;height:18px;padding:0;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.qw-sub-toggle:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}
.qw-sub-toggle[data-expanded="true"]{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.qw-sub-body{display:grid;gap:8px;margin-left:24px;padding:9px 10px;border:1px solid var(--dsw-alias-border-l1);border-left:2px solid var(--dsw-alias-brand-primary);border-radius:8px;background:var(--dsw-alias-bg-overlay)}
.qw-banner{display:grid;gap:6px;padding:9px 11px;border:1px solid var(--dsw-alias-border-l1);border-left:3px solid var(--dsw-alias-brand-primary);border-radius:8px;background:var(--dsw-alias-bg-layer-1);font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.qw-banner-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
.qw-banner--error{border-color:var(--dsw-alias-state-error-primary)}
.qw-banner--error .qw-banner-title,.qw-banner--error .qw-paid{color:var(--dsw-alias-state-error-primary)}
.qw-banner--warn{border-left-color:var(--dsw-alias-state-warn-primary)}
.qw-banner-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.qw-file-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.qw-ok{color:var(--dsw-alias-state-success-primary)}
.qw-fingerprint{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--dsw-alias-label-secondary);word-break:break-all;line-height:1.5;padding:3px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;background:var(--dsw-alias-bg-layer-2)}
.qw-meter{height:8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);overflow:hidden}
.qw-meter-fill{height:100%;border-radius:999px;background:var(--dsw-alias-state-success-primary);transition:width .2s ease}
.qw-meter-fill[data-tone="warn"]{background:var(--dsw-alias-state-warn-primary)}
.qw-meter-fill[data-tone="error"]{background:var(--dsw-alias-state-error-primary)}
.qw-metric{font-size:18px;font-weight:600;line-height:1.3;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}
.qw-kv-list{display:grid;gap:6px}
.qw-kv-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:11.5px;font-variant-numeric:tabular-nums}
.qw-kv-row > span:first-child{color:var(--dsw-alias-label-secondary)}
.qw-kv-row > span:last-child{font-weight:600}
.qw-history-body{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:11px 12px 10px;display:flex;flex-direction:column;gap:9px;scrollbar-gutter:stable;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.qw-history-dates{display:flex;gap:5px;overflow-x:auto;padding-bottom:3px}
.qw-history-date{flex:none;padding:4px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;font-variant-numeric:tabular-nums;cursor:pointer}
.qw-history-date:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.qw-history-date[data-active="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font-weight:600}
.qw-history-hour{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:4px 0;border-bottom:1px solid var(--dsw-alias-border-l1);font-variant-numeric:tabular-nums}
.qw-history-hour:last-child{border-bottom:none}
`,
    }
  },
})
