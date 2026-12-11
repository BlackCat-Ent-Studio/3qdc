// admin-events-css.mjs — the look of "Quà chia sẻ" (picture review) and "Sự kiện" (event manager). Shared pieces (buttons, badges, cards,
// the filter bar, dialogs) come from admin-ui-css.mjs and the phone table-to-card rules from admin-parts-css.mjs. Class prefixes: qc- (review), ev- (events).
export const EVENTS_CSS = `
/* ---- picture review ---- */
.qc-su{min-width:200px;max-width:100%}
.qc-su1{font-size:var(--text-md)}
.qc-evline{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin:0 0 var(--s4);font-size:var(--text-sm);color:var(--tx-2)}
.qc-all{display:inline-flex;align-items:center;gap:8px;min-height:32px;font-size:var(--text-sm);color:var(--tx);cursor:pointer}
.qc-all input{width:18px;height:18px;margin:0;accent-color:var(--accent)}
.qc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));gap:var(--s4);align-items:start}
.qc-card{display:flex;flex-direction:column;min-width:0;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);overflow:hidden;color:var(--tx)}
.qc-card.sel{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.qc-pic{position:relative;background:var(--surface-2);border-bottom:1px solid var(--border)}
.qc-img{box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:100%;height:260px;padding:var(--s2);border:0;background:none;cursor:zoom-in;overflow:hidden}
.qc-img img{display:block;flex:none;width:auto;height:auto;max-width:100%;max-height:100%;border-radius:var(--radius-sm)}
.qc-tick{position:absolute;top:8px;left:8px;width:44px;height:44px;display:grid;place-items:center;background:var(--surface);border:1px solid var(--border-strong);border-radius:var(--radius);cursor:pointer;box-shadow:0 1px 3px rgba(20,20,18,.18)}
.qc-tick input{width:24px;height:24px;margin:0;accent-color:var(--accent);cursor:pointer}
.qc-tick:focus-within{box-shadow:var(--focus)}
.qc-main{display:flex;flex-direction:column;gap:var(--s2);padding:var(--s3) var(--s4) var(--s4);min-width:0}
.qc-top{display:flex;align-items:center;justify-content:space-between;gap:var(--s2)}
.qc-name{font-size:var(--text-lg);font-weight:600;overflow-wrap:anywhere;min-width:0}
.qc-meta{display:flex;flex-wrap:wrap;gap:2px 14px;font-size:var(--text-sm);color:var(--tx-2)}
.qc-mail{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:var(--text-sm);color:var(--tx-2);overflow-wrap:anywhere}
.qc-mail .sh-ic{width:14px;height:14px;flex:none}
.qc-by{font-size:var(--text-xs);color:var(--tx-3)}
.qc-code{display:flex;align-items:center;gap:6px;padding:6px var(--s2);border-radius:var(--radius);background:var(--ok-bg);color:var(--ok);font-size:var(--text-sm);overflow-wrap:anywhere}
.qc-code .sh-ic{width:14px;height:14px;flex:none}
.qc-code b{font-family:var(--font-mono);letter-spacing:.02em}
.qc-acts{display:flex;flex-wrap:wrap;gap:var(--s2);margin-top:var(--s1)}
.qc-acts[hidden]{display:none}
.qc-btn{min-height:44px;padding:0 var(--s4);font-size:var(--text-md)}
.qc-acts .qc-btn[data-ok],.qc-acts .qc-btn[data-no]{flex:1 1 120px}
.qc-replybox{display:flex;flex-direction:column;gap:var(--s2);margin-top:var(--s1);padding:var(--s3);border:1px solid var(--border);border-radius:var(--radius);background:var(--surface-2)}
.qc-rl{font-size:var(--text-sm);font-weight:500}
.qc-presets{display:flex;flex-wrap:wrap;gap:6px}
.qc-preset{height:auto;min-height:36px;padding:6px 10px;white-space:normal;text-align:left}
.qc-rin{width:100%;height:44px;font-size:16px}
.qc-rf{display:flex;align-items:center;gap:var(--s2);flex-wrap:wrap;justify-content:flex-end}
.qc-count{margin-right:auto;font-size:var(--text-xs);color:var(--tx-3)}
.qc-more{display:flex;justify-content:center;margin:var(--s5) 0}
.qc-trunc{margin-top:var(--s4)}
.qc-empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px;padding:var(--s8) var(--s4)}
.qc-empty .sh-ic{width:28px;height:28px;color:var(--tx-3)}
.qc-empty h3{margin:0;font-size:var(--text-md);font-weight:600}
.qc-empty p{margin:0;font-size:var(--text-sm);color:var(--tx-2)}
.qc-bar{position:sticky;bottom:var(--s3);z-index:15;display:flex;align-items:center;gap:var(--s3);flex-wrap:wrap;margin-top:var(--s4);padding:var(--s3) var(--s4);background:var(--surface);border:1px solid var(--border-strong);border-radius:var(--radius-lg);box-shadow:var(--shadow-pop)}
.qc-bar[hidden]{display:none}
.qc-bar-n{margin-right:auto;font-size:var(--text-md)}
/* the picture in a window */
.sh-dlg.qc-view{width:min(1100px,calc(100vw - 16px));height:min(900px,calc(100vh - 16px));height:min(900px,calc(100dvh - 16px));display:flex;flex-direction:column}
.qc-view-h{display:flex;align-items:center;justify-content:space-between;gap:var(--s3);flex-wrap:wrap;padding:var(--s3) var(--s4);border-bottom:1px solid var(--border);font-size:var(--text-sm);color:var(--tx-2)}
.qc-view-t{display:flex;align-items:center;gap:var(--s2);margin-left:auto}
.qc-zoom{min-width:44px;text-align:center;font-size:var(--text-sm)}
.qc-view-b{flex:1 1 auto;min-height:0;overflow:auto;background:var(--surface-2);display:grid;place-items:center;padding:var(--s2);-webkit-overflow-scrolling:touch}
.qc-view-b img{display:block;max-width:100%;max-height:100%;object-fit:contain;cursor:zoom-in}
.qc-view-b img.big{max-width:none;max-height:none;height:auto;cursor:zoom-out}
.qc-view-b:has(img.big){display:block;place-items:unset}
/* blocked Gmail */
.sh-dlg.qc-blk{width:min(560px,calc(100vw - 16px));max-height:calc(100vh - 32px);display:flex;flex-direction:column}
.qc-blk-l{list-style:none;margin:0;padding:0 var(--s5);overflow:auto;flex:1 1 auto;min-height:60px}
.qc-blk-i{display:flex;align-items:center;justify-content:space-between;gap:var(--s3);padding:var(--s3) 0;border-top:1px solid var(--border)}
.qc-blk-i b{display:block;overflow-wrap:anywhere;font-weight:600;font-size:var(--text-md)}
.qc-blk-i small{display:block;color:var(--tx-3);font-size:var(--text-xs)}
.qc-blk-none{padding:var(--s4) 0;color:var(--tx-2);font-size:var(--text-sm)}

/* ---- event manager ---- */
.ev-name b{display:block;font-weight:600}
.ev-name small{display:block;margin-top:2px;font-size:var(--text-xs);color:var(--tx-3)}
.ev-when{font-size:var(--text-sm);color:var(--tx-2)}
.ev-when span{display:block;white-space:nowrap}
.ev-acts{align-items:center}
.ev-cl-f{flex-wrap:wrap}
.ev-sw{position:relative;flex:none;width:48px;height:28px;padding:0;border:1px solid var(--border-strong);border-radius:999px;background:var(--surface-2);cursor:pointer;transition:background .15s,border-color .15s}
.ev-sw::after{content:"";position:absolute;inset:-9px -5px}
.ev-sw i{position:absolute;top:2px;left:2px;width:22px;height:22px;border-radius:50%;background:var(--tx-3);transition:transform .15s var(--ease),background .15s}
.ev-sw[aria-checked="true"]{background:var(--accent);border-color:var(--accent)}
.ev-sw[aria-checked="true"] i{transform:translateX(20px);background:var(--accent-ink)}
.ev-sw:disabled{opacity:.5;cursor:wait}
.ev-sw:focus-visible{outline:none;box-shadow:var(--focus)}
.ev-kinds{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:var(--s4)}
.ev-kind{display:flex;flex-direction:column;gap:6px;text-align:left;padding:var(--s4);min-height:44px;border:1px solid var(--border);border-radius:var(--radius-lg);background:var(--surface);color:var(--tx);font:inherit;cursor:pointer}
.ev-kind:hover{border-color:var(--accent);background:var(--surface-hover)}
.ev-kind b{font-size:var(--text-lg)}
.ev-kind span{font-size:var(--text-sm);color:var(--tx-2)}
.ev-formcard{max-width:820px}
.ev-form{display:flex;flex-direction:column;gap:var(--s4)}
.ev-f{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;border:0;min-width:0}
.ev-f label,.ev-f legend{padding:0;font-size:var(--text-sm);font-weight:600}
.ev-f .sh-input{width:100%;height:40px;font-size:16px}
.ev-f textarea.sh-input{height:auto}
.ev-f .ev-num{width:140px}
.ev-help{margin:0;font-size:var(--text-xs);color:var(--tx-3)}
.ev-err{font-size:var(--text-sm);color:var(--danger)}
.ev-err[hidden]{display:none}
.ev-two{display:grid;grid-template-columns:1fr 1fr;gap:var(--s4)}
.ev-dt{display:flex;gap:var(--s2);align-items:center}
.ev-dt .sh-input{flex:1;min-width:0}
.ev-radio{gap:var(--s2)}
.ev-opt{display:flex;align-items:center;gap:10px;min-height:44px;font-weight:400!important;font-size:var(--text-md)!important;cursor:pointer}
.ev-opt input{width:20px;height:20px;margin:0;accent-color:var(--accent)}
.ev-foot{display:flex;justify-content:flex-end;gap:var(--s2);padding-top:var(--s2)}
.ev-table td.ev-name{min-width:220px}

@media (max-width:860px){
  .qc-grid{grid-template-columns:minmax(0,1fr)}
  .qc-img{height:min(70vw,340px)}
  .qc-su{flex:1 1 100%;min-height:44px}
  .qc-all{min-height:44px}
  #qc-seg button{min-height:44px;padding:0 var(--s3)}
  .qc-preset{min-height:44px}
  .qc-bar{position:sticky;bottom:calc(var(--s2) + env(safe-area-inset-bottom,0px));flex-wrap:nowrap;gap:var(--s2);padding:var(--s2) var(--s3)}
  .qc-bar .qc-btn{flex:0 0 auto;padding:0 var(--s3)}
  .qc-bar #qc-bulk{flex:1 1 auto}
  .qc-bar-n{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .ev-table td[data-l]::before{content:attr(data-l) ": ";color:var(--tx-3);font-size:var(--text-xs)}
  .ev-two{grid-template-columns:minmax(0,1fr)}
  .ev-table td{font-size:var(--text-sm)}
  .ev-when span{white-space:normal}
  .ev-acts{justify-content:space-between}
  .ev-cl-f .sh-btn{flex:1 1 100%}
  .ev-sw{width:56px;height:32px}
  .ev-sw i{width:26px;height:26px}
  .ev-sw[aria-checked="true"] i{transform:translateX(24px)}
  .ev-foot .sh-btn{flex:1}
  .ev-dt .sh-btn{min-height:40px}
  .sh-dlg.qc-view{width:calc(100vw - 8px);height:calc(100vh - 8px);height:calc(100dvh - 8px)}
  .qc-view-t{flex:1 0 100%;justify-content:space-between}
}
`;
