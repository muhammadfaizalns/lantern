/* Panel styles, injected into the panel's closed shadow root (Odoo's CSS can't reach it). */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  NS.css = `
:host { all: initial; }
* { box-sizing: border-box; }
.root {
  --bg: #ffffff; --bg2: #f7f8fa; --bg3: #eef1f5; --fg: #101828; --fg2: #475467; --fg3: #667085;
  --line: #e4e7ec; --line2: #d0d5dd; --brand: #0f766e; --brand2: #115e59; --brand-bg: #e6f4f2;
  --accent: #d97706; --ok: #067647; --ok-bg: #ecfdf3; --warn: #b54708; --warn-bg: #fffaeb;
  --bad: #b42318; --bad-bg: #fef3f2; --info: #175cd3; --info-bg: #eff8ff;
  --add-bg: #e7f8ee; --del-bg: #fdecec; --shadow: 0 12px 40px rgba(16,24,40,.18), 0 2px 8px rgba(16,24,40,.08);
  --radius: 10px; --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  color: var(--fg);
}
.root.dark {
  --bg: #111418; --bg2: #171b21; --bg3: #1f252d; --fg: #e9edf2; --fg2: #b4bcc8; --fg3: #8a94a3;
  --line: #2a313b; --line2: #39424e; --brand: #2dd4bf; --brand2: #5eead4; --brand-bg: #0f2e2b;
  --accent: #f59e0b; --ok: #4ade80; --ok-bg: #0f2a1c; --warn: #fbbf24; --warn-bg: #2d2410;
  --bad: #f87171; --bad-bg: #321717; --info: #7cb4ff; --info-bg: #13233b; --add-bg: #12301f; --del-bg: #3a1a1a;
  --shadow: 0 12px 40px rgba(0,0,0,.5);
}
.panel {
  position: fixed; top: 0; right: 0; height: 100vh; width: var(--w, 560px); max-width: 100vw;
  background: var(--bg); border-left: 1px solid var(--line); box-shadow: var(--shadow);
  display: flex; z-index: 2147483000; color: var(--fg);
}
.panel[hidden] { display: none; }
.resizer { position: absolute; left: -4px; top: 0; bottom: 0; width: 8px; cursor: ew-resize; z-index: 2; }
.rail { width: 52px; flex: none; background: var(--bg2); border-right: 1px solid var(--line); display: flex; flex-direction: column; align-items: center; padding: 8px 0; gap: 2px; }
.rail-logo { color: var(--accent); margin: 4px 0 10px; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; background: var(--bg3); }
.rail-btn { position: relative; width: 40px; height: 40px; border: 0; background: transparent; color: var(--fg3); border-radius: 9px; cursor: pointer; display: grid; place-items: center; }
.rail-btn:hover { background: var(--bg3); color: var(--fg); }
.rail-btn.active { background: var(--brand-bg); color: var(--brand); }
.rail-btn .tip { position: absolute; right: calc(100% + 8px); top: 50%; transform: translateY(-50%); background: var(--fg); color: var(--bg); padding: 3px 8px; border-radius: 6px; font-size: 12px; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity .12s; }
.rail-btn:hover .tip, .rail-btn:focus-visible .tip { opacity: 1; }
.rail-spacer { flex: 1; }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.top { display: flex; align-items: center; gap: 8px; padding: 10px 12px 10px 16px; border-bottom: 1px solid var(--line); min-height: 52px; }
.top h2 { font-size: 15px; margin: 0; font-weight: 650; letter-spacing: -.01em; }
.top .ctx { margin-left: auto; display: flex; gap: 6px; align-items: center; min-width: 0; }
.chip { display: inline-flex; align-items: center; gap: 4px; max-width: 220px; padding: 2px 8px; border-radius: 999px; background: var(--bg3); color: var(--fg2); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.chip.brand { background: var(--brand-bg); color: var(--brand); }
.body { flex: 1; overflow: auto; padding: 14px 16px 40px; }
.body:focus { outline: none; }
.foot { border-top: 1px solid var(--line); padding: 6px 12px; font-size: 11.5px; color: var(--fg3); display: flex; gap: 10px; align-items: center; }
.foot .db { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
h3 { font-size: 13.5px; margin: 0; font-weight: 650; }
h4 { font-size: 12.5px; margin: 14px 0 6px; font-weight: 650; color: var(--fg2); text-transform: none; }
p { margin: 0 0 8px; }
.muted { color: var(--fg3); }
.small { font-size: 12px; }
.mono { font-family: var(--mono); font-size: 12px; }
.pad { padding: 12px; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.row.nowrap { flex-wrap: nowrap; }
.grow { flex: 1; min-width: 0; }
.stack { display: flex; flex-direction: column; gap: 10px; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.sep { height: 1px; background: var(--line); margin: 12px 0; }
.ico { flex: none; display: block; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--line2); background: var(--bg); color: var(--fg); font: inherit; font-weight: 550; cursor: pointer; white-space: nowrap; }
.btn:hover:not(:disabled) { background: var(--bg2); }
.btn:disabled { opacity: .5; cursor: not-allowed; }
.btn:focus-visible, .input:focus-visible, .rail-btn:focus-visible, .seg-btn:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
.btn-primary { background: var(--brand); border-color: var(--brand); color: #fff; }
.root.dark .btn-primary { color: #04201d; }
.btn-primary:hover:not(:disabled) { background: var(--brand2); border-color: var(--brand2); }
.btn-danger { background: var(--bad); border-color: var(--bad); color: #fff; }
.btn-ghost { border-color: transparent; background: transparent; color: var(--fg2); }
.btn-ghost:hover:not(:disabled) { background: var(--bg3); color: var(--fg); }
.btn-sm { height: 26px; padding: 0 8px; font-size: 12px; border-radius: 7px; }
.btn-icon { width: 32px; padding: 0; }
.btn-sm.btn-icon { width: 26px; }
.input { width: 100%; height: 32px; padding: 0 10px; border: 1px solid var(--line2); border-radius: 8px; background: var(--bg); color: var(--fg); font: inherit; }
textarea.input { height: auto; min-height: 90px; padding: 8px 10px; resize: vertical; line-height: 1.5; }
select.input { padding-right: 6px; }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.field-label { font-size: 12px; font-weight: 600; color: var(--fg2); }
.field-help { font-size: 11.5px; color: var(--fg3); }
.check { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; color: var(--fg2); }
.check input { accent-color: var(--brand); margin: 0; }
.seg { display: inline-flex; background: var(--bg3); border-radius: 9px; padding: 3px; gap: 2px; flex-wrap: wrap; }
.seg-btn { border: 0; background: transparent; padding: 4px 10px; border-radius: 7px; color: var(--fg2); font: inherit; font-weight: 550; cursor: pointer; }
.seg-btn.active { background: var(--bg); color: var(--fg); box-shadow: 0 1px 2px rgba(16,24,40,.12); }
.badge { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 999px; font-size: 11.5px; font-weight: 600; white-space: nowrap; }
.badge-neutral { background: var(--bg3); color: var(--fg2); }
.badge-ok { background: var(--ok-bg); color: var(--ok); }
.badge-warn { background: var(--warn-bg); color: var(--warn); }
.badge-bad { background: var(--bad-bg); color: var(--bad); }
.badge-info { background: var(--info-bg); color: var(--info); }
.badge-brand { background: var(--brand-bg); color: var(--brand); }
.card { border: 1px solid var(--line); border-radius: var(--radius); background: var(--bg); margin-bottom: 12px; }
.card-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--line); }
.card-actions { margin-left: auto; display: flex; gap: 6px; }
.card-body { padding: 12px; }
.callout { display: flex; gap: 8px; padding: 9px 11px; border-radius: 9px; margin: 6px 0; align-items: flex-start; }
.callout .ico { margin-top: 2px; }
.callout-body { min-width: 0; flex: 1; }
.callout-ok { background: var(--ok-bg); color: var(--ok); }
.callout-deny { background: var(--bad-bg); color: var(--bad); }
.callout-warn { background: var(--warn-bg); color: var(--warn); }
.callout-fix { background: var(--brand-bg); color: var(--brand); }
.callout-info { background: var(--info-bg); color: var(--info); }
.callout .callout-body { color: var(--fg); }
.loading { display: flex; gap: 8px; align-items: center; color: var(--fg3); padding: 12px 0; }
.spin { width: 14px; height: 14px; border: 2px solid var(--line2); border-top-color: var(--brand); border-radius: 50%; animation: spin .8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.empty { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 6px; padding: 28px 12px; color: var(--fg3); }
.empty-title { color: var(--fg); font-weight: 650; }
.progress { margin: 10px 0; }
.progress-track { height: 6px; background: var(--bg3); border-radius: 999px; overflow: hidden; }
.progress-bar { height: 100%; width: 0; background: var(--brand); transition: width .2s; }
.progress-label { font-size: 12px; color: var(--fg3); margin-top: 4px; }
.table-wrap { overflow: auto; border: 1px solid var(--line); border-radius: 9px; max-height: 60vh; }
.tbl { border-collapse: collapse; width: 100%; font-size: 12.5px; }
.tbl th { position: sticky; top: 0; background: var(--bg2); text-align: left; font-weight: 600; color: var(--fg2); padding: 6px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; z-index: 1; }
.tbl td { padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
.tbl tr:last-child td { border-bottom: 0; }
.tbl tr.clickable { cursor: pointer; }
.tbl tr.clickable:hover td { background: var(--bg2); }
.tbl tr.sel td { background: var(--brand-bg); }
.tbl td.num, .tbl th.num { text-align: right; font-variant-numeric: tabular-nums; }
.tbl tr.bad td { background: var(--bad-bg); }
.tbl tr.warn td { background: var(--warn-bg); }
.more { padding: 8px; text-align: center; }
.before { color: var(--bad); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--bad) 50%, transparent); }
.after { color: var(--ok); font-weight: 550; }
.combo { position: relative; }
.combo-menu { position: absolute; left: 0; right: 0; top: calc(100% + 4px); background: var(--bg); border: 1px solid var(--line2); border-radius: 9px; box-shadow: var(--shadow); max-height: 280px; overflow: auto; z-index: 20; padding: 4px; }
.combo-item { padding: 6px 8px; border-radius: 6px; cursor: pointer; display: flex; gap: 8px; justify-content: space-between; }
.combo-item.active, .combo-item:hover { background: var(--bg3); }
.combo-hint { color: var(--fg3); font-size: 11.5px; font-family: var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.combo-empty { padding: 8px; color: var(--fg3); }
.details { border: 1px solid var(--line); border-radius: 9px; margin: 6px 0; }
.details > summary { cursor: pointer; padding: 8px 10px; font-weight: 600; list-style: none; display: flex; gap: 6px; align-items: center; }
.details > summary::before { content: "▸"; color: var(--fg3); transition: transform .12s; }
.details[open] > summary::before { transform: rotate(90deg); }
.details-body { padding: 0 10px 10px; }
pre.code { margin: 0; padding: 8px 10px; background: var(--bg2); border: 1px solid var(--line); border-radius: 8px; font: 12px/1.5 var(--mono); white-space: pre-wrap; word-break: break-word; max-height: 50vh; overflow: auto; }
.diffline { font: 12px/1.45 var(--mono); white-space: pre-wrap; word-break: break-word; padding: 0 8px; }
.diffline.add { background: var(--add-bg); }
.diffline.del { background: var(--del-bg); }
.diffline.gap { color: var(--fg3); text-align: center; }
.kv { display: grid; grid-template-columns: 140px 1fr; gap: 4px 10px; }
.kv > :nth-child(odd) { color: var(--fg3); }
.stat { border: 1px solid var(--line); border-radius: 9px; padding: 10px; }
.stat .n { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
.stat .l { color: var(--fg3); font-size: 12px; }
.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.tile { text-align: left; border: 1px solid var(--line); border-radius: 11px; background: var(--bg); padding: 12px; cursor: pointer; font: inherit; color: inherit; display: flex; flex-direction: column; gap: 6px; }
.tile:hover { border-color: var(--brand); background: var(--brand-bg); }
.tile .t { font-weight: 650; display: flex; gap: 8px; align-items: center; }
.tile .t .ico { color: var(--brand); }
.tile .d { color: var(--fg3); font-size: 12px; }
.cluster { border: 1px solid var(--line); border-radius: 10px; margin-bottom: 10px; overflow: hidden; }
.cluster-head { display: flex; gap: 8px; align-items: center; padding: 8px 10px; background: var(--bg2); cursor: pointer; }
.cluster-body { padding: 10px; border-top: 1px solid var(--line); }
.cmp { border-collapse: collapse; width: 100%; font-size: 12.5px; }
.cmp th, .cmp td { border-bottom: 1px solid var(--line); padding: 5px 6px; text-align: left; vertical-align: top; }
.cmp th { color: var(--fg3); font-weight: 600; white-space: nowrap; }
.cmp td.pick { cursor: pointer; border-radius: 6px; }
.cmp td.pick:hover { background: var(--bg3); }
.cmp td.chosen { background: var(--brand-bg); box-shadow: inset 0 0 0 1px var(--brand); }
.cmp td.diffv { color: var(--warn); }
.cmp .keep { background: var(--brand-bg); }
.toasts { position: fixed; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px; z-index: 2147483001; }
.toast { min-width: 240px; max-width: 420px; padding: 10px 12px; border-radius: 10px; background: var(--fg); color: var(--bg); box-shadow: var(--shadow); display: flex; gap: 8px; align-items: flex-start; }
.toast.bad { background: var(--bad); color: #fff; }
.toast .btn { height: 24px; font-size: 12px; background: transparent; color: inherit; border-color: currentColor; }
.modal-back { position: absolute; inset: 0; background: rgba(16,24,40,.35); display: grid; place-items: center; z-index: 30; padding: 16px; }
.modal { background: var(--bg); border-radius: 12px; box-shadow: var(--shadow); width: 100%; max-width: 440px; padding: 16px; }
.modal h3 { margin-bottom: 8px; font-size: 15px; }
.modal .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.fab { position: fixed; right: 16px; bottom: 16px; width: 44px; height: 44px; border-radius: 50%; border: 0; background: var(--brand); color: #fff; box-shadow: var(--shadow); cursor: pointer; display: grid; place-items: center; z-index: 2147483000; }
.fab[hidden] { display: none; }
.opline { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1.4fr) auto; gap: 6px; align-items: start; padding: 8px; border: 1px solid var(--line); border-radius: 9px; margin-bottom: 6px; background: var(--bg2); }
.opline .extra { grid-column: 1 / -1; display: flex; gap: 10px; flex-wrap: wrap; }
.tree { border-left: 2px solid var(--line2); padding-left: 10px; margin: 6px 0 6px 4px; }
.tree-head { display: flex; gap: 6px; align-items: center; margin-bottom: 6px; }
.leaf { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1.3fr) auto auto; gap: 6px; align-items: center; margin-bottom: 6px; }
.kbd { font: 11px var(--mono); padding: 1px 5px; border: 1px solid var(--line2); border-bottom-width: 2px; border-radius: 5px; color: var(--fg2); }
.result-json { max-height: 55vh; }
.hist-item { padding: 6px 8px; border-radius: 7px; cursor: pointer; display: flex; gap: 8px; align-items: center; }
.hist-item:hover { background: var(--bg3); }
.ok-text { color: var(--ok); }
.bad-text { color: var(--bad); }
.warn-text { color: var(--warn); }
a { color: var(--brand); }
.link { color: var(--brand); background: none; border: 0; padding: 0; font: inherit; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.cell-tint-ok { background: var(--ok-bg); }
.cell-tint-bad { background: var(--bad-bg); }
.cell-tint-warn { background: var(--warn-bg); }
.drop { border: 2px dashed var(--line2); border-radius: 12px; padding: 22px; text-align: center; color: var(--fg3); cursor: pointer; }
.drop.over { border-color: var(--brand); background: var(--brand-bg); color: var(--brand); }
.score { font-variant-numeric: tabular-nums; font-weight: 700; }
.meter { height: 6px; background: var(--bg3); border-radius: 99px; overflow: hidden; min-width: 60px; }
.meter > div { height: 100%; background: var(--brand); }
.meter.low > div { background: var(--bad); }
.meter.mid > div { background: var(--accent); }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
`;
})();
