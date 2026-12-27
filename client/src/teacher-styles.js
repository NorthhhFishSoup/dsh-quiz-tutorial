// Scoped shell styles. Module panels retain their own layout and theme.
const teacherStyles = `
.dsht-shell {
  --teacher-accent: var(--dsw-alias-brand-primary);
  --teacher-tint: color-mix(in srgb, var(--teacher-accent) 9%, transparent);
  --teacher-line: var(--dsw-alias-border-l1);
  --teacher-muted: var(--dsw-alias-label-secondary);
  height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
  font-size: 14px; line-height: 1.55; overflow-wrap: anywhere;
}
.dsht-controls, .dsht-controls * { box-sizing: border-box; }
.dsht-controls button, .dsht-controls input, .dsht-controls textarea {
  font: inherit; color: inherit; border: 1px solid var(--teacher-line); border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1); min-width: 0; max-width: 100%;
}
.dsht-controls button {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  cursor: pointer; padding: 7px 13px; font-size: 13px; line-height: 1.5; font-weight: 500;
}
.dsht-controls svg { flex: none; }
.dsht-controls button:hover:not(:disabled), .dsht-controls button[aria-current="page"] {
  color: var(--teacher-accent); border-color: currentColor; background: var(--teacher-tint);
}
.dsht-controls button:disabled { opacity: .56; cursor: default; }
.dsht-controls .dsht-primary {
  background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-inverted);
  border-color: transparent; padding: 9px 16px;
}
.dsht-controls .dsht-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover); color: var(--dsw-alias-label-primary-inverted); border-color: transparent;
}
.dsht-controls .dsht-link { background: transparent; border-color: transparent; color: var(--teacher-muted); }
.dsht-controls :is(button,input,textarea,summary):focus-visible { outline: 2px solid var(--teacher-accent); outline-offset: 3px; }
.dsht-bar, .dsht-heading, .dsht-actions, .dsht-brand, .dsht-list li, .dsht-plan-meta {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
}
.dsht-bar, .dsht-heading, .dsht-list li { justify-content: space-between; }
.dsht-bar {
  padding: 12px clamp(14px, 3vw, 36px); border-bottom: 1px solid var(--teacher-line);
  flex: 0 0 auto; background: var(--dsw-alias-bg-layer-1);
}
.dsht-brand { font-size: 17px; font-weight: 650; letter-spacing: -.02em; }
.dsht-brand svg { color: var(--teacher-accent); width: 27px; height: 27px; }
.dsht-module, .dsht-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
.dsht-scroll { container-type: inline-size; }
.dsht-content { max-width: 1080px; margin: 0 auto; padding: clamp(20px, 3.5cqi, 36px); display: grid; gap: 20px; }
.dsht-content > * { min-width: 0; }
.dsht-content > .dsht-link { justify-self: start; margin: -8px 0 -12px -10px; }
.dsht-content :is(h1,h2,p,ul) { margin: 0; }
.dsht-content h1 { font-size: clamp(23px, 3cqi, 31px); font-weight: 650; letter-spacing: -.035em; line-height: 1.25; }
.dsht-content h2 { font-size: 18px; font-weight: 600; }
.dsht-content > h2 { margin: 4px 0 -8px; }
.dsht-content p, .dsht-secondary { font-size: 13px; font-weight: 400; color: var(--teacher-muted); }
.dsht-heading > div { flex: 1 1 140px; min-width: 0; }
.dsht-heading > button { color: var(--teacher-accent); }
.dsht-heading p { margin-top: 8px; white-space: pre-wrap; }
.dsht-plan {
  position: relative; isolation: isolate; overflow: hidden;
  padding-block: clamp(20px, 3cqi, 30px); padding-inline: clamp(20px, 3.5cqi, 36px) 34%;
  border: 1px solid color-mix(in srgb, var(--teacher-accent) 14%, var(--teacher-line));
  border-radius: 18px; background: linear-gradient(107deg, var(--teacher-tint), transparent 65%),
    radial-gradient(ellipse at 84% 75%, color-mix(in srgb, var(--teacher-accent) 14%, transparent), transparent 55%),
    var(--dsw-alias-bg-layer-1);
}
.dsht-kicker { color: var(--teacher-accent); font-weight: 600; font-size: 12px; letter-spacing: .055em; }
.dsht-plan h2 { font-size: clamp(20px, 2.6cqi, 27px); line-height: 1.35; letter-spacing: -.025em; margin: 6px 0; text-wrap: balance; }
.dsht-plan-meta { margin: 6px 0 18px; font-size: 13px; color: var(--teacher-muted); }
.dsht-plan .dsht-actions button { min-height: 40px; }
.dsht-plan .dsht-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill)); }
.dsht-books { position: absolute; width: 25%; height: 86%; inset: 7% 5% auto auto; color: var(--teacher-accent); z-index: -1; }
.dsht-grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 246px), 1fr)); }
.dsht-tools { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.dsht-controls .dsht-card {
  text-align: start; border-radius: 14px; padding: 20px; display: grid; gap: 12px;
  grid-template-columns: auto minmax(0, 1fr) auto; grid-template-rows: auto 1fr;
  align-items: center; box-shadow: 0 2px 4px color-mix(in srgb, var(--dsw-alias-label-primary) 3%, transparent);
}
.dsht-card strong { grid-area: 1 / 2; font-size: 17px; font-weight: 600; }
.dsht-card-top { display: contents; }
.dsht-card-top > svg { grid-area: 1 / 3; color: var(--dsw-alias-label-tertiary); }
.dsht-card .dsht-secondary { grid-column: 1 / -1; align-self: start; line-height: 1.65; text-wrap: balance; }
.dsht-icon {
  display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px;
  color: var(--teacher-accent); background: color-mix(in srgb, currentColor 10%, transparent);
}
.dsht-icon[data-module="notes"] { color: var(--dsw-alias-state-success-primary, var(--teacher-accent)); }
.dsht-icon[data-module="lab"] { color: color-mix(in srgb, var(--teacher-accent) 60%, var(--dsw-alias-state-error-primary)); }
.dsht-icon[data-module="tutorial"] { color: var(--dsw-alias-label-primary-inverted); background: var(--dsw-alias-button-primary-fill); }
.dsht-progress { display: grid; gap: 7px; min-width: 0; font-size: 12px; color: var(--teacher-muted); font-variant-numeric: tabular-nums; }
.dsht-heading .dsht-progress { width: 20%; min-width: 150px; }
.dsht-card .dsht-progress { grid-column: 1 / -1; }
.dsht-progress progress { width: 100%; height: 6px; border-radius: 6px; border: 0; appearance: none; overflow: hidden; background: var(--dsw-alias-fill-l1); }
.dsht-progress progress::-webkit-progress-bar { background: var(--dsw-alias-fill-l1); }
.dsht-progress progress::-webkit-progress-value { background: var(--teacher-accent); border-radius: 6px; }
.dsht-progress progress::-moz-progress-bar { background: var(--teacher-accent); }
.dsht-list, .dsht-empty, .dsht-form, .dsht-alert { border: 1px solid var(--teacher-line); border-radius: 14px; padding: 16px 20px; }
.dsht-list { background: var(--dsw-alias-bg-layer-1); }
.dsht-list + .dsht-list { margin-top: -10px; }
.dsht-list summary, .dsht-alert summary { cursor: pointer; font-weight: 600; }
.dsht-list summary { display: flex; align-items: center; gap: 10px; margin: -16px -20px; padding: 16px 20px; border-radius: inherit; }
.dsht-list summary::-webkit-details-marker { display: none; }
.dsht-list summary:hover { color: var(--teacher-accent); }
.dsht-list[open] summary { margin-bottom: -11px; }
.dsht-list[open] summary svg { transform: rotate(90deg); }
.dsht-list ul { padding: 0; list-style: none; }
.dsht-list li { border-top: 1px solid var(--teacher-line); margin-top: 11px; padding-top: 11px; font-size: 13px; }
.dsht-list li span + span { color: var(--teacher-muted); }
.dsht-list p { margin-top: 10px; }
.dsht-form { display: grid; gap: 14px; background: var(--dsw-alias-bg-layer-1); }
.dsht-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.dsht-form label { display: grid; gap: 5px; min-width: 0; font-size: 13px; font-weight: 500; }
.dsht-form :is(input,textarea) { padding: 9px 12px; width: 100%; background: var(--dsw-alias-bg-base); }
.dsht-form textarea { min-height: 68px; resize: vertical; }
.dsht-alert, .dsht-content [role="alert"] { color: var(--dsw-alias-state-error-primary); }
.dsht-alert button { margin-inline-start: 10px; }
@container (max-width: 850px) {
  .dsht-tools { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container (max-width: 570px) {
  .dsht-content { padding: 18px 15px; gap: 16px; }
  .dsht-heading .dsht-progress { width: 100%; min-width: 0; }
  .dsht-books { display: none; }
  .dsht-plan { padding-inline-end: 18px; }
  .dsht-grid { gap: 10px; }
  .dsht-controls .dsht-card { padding: 16px; gap: 8px; }
  .dsht-tools .dsht-card { padding: 12px; gap: 7px; }
  .dsht-tools .dsht-icon { width: 30px; height: 30px; border-radius: 9px; }
  .dsht-tools strong { font-size: 15px; }
  .dsht-fields { grid-template-columns: minmax(0, 1fr); }
}
@container (max-width: 349px) {
  .dsht-tools { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 620px) {
  .dsht-bar { padding: 10px 14px; }
  .dsht-actions { gap: 6px; }
  .dsht-bar button { font-size: 12px; padding: 6px 9px; }
  header.dsht-bar button { gap: 5px; padding-inline: 7px; }
}
`
