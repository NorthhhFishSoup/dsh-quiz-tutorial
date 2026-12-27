const tutorialStyles = `
.dsht-tutorial { margin: 0 auto; max-width: 1060px; padding: clamp(14px, 3vw, 36px); }
.dsht-tutorial :is(h1,h2,h3,p) { margin: 0; }
.dsht-tutorial h1 { font-size: 23px; line-height: 1.4; }
.dsht-tutorial h2 { font-size: 17px; }
.dsht-tutorial .tut-layout { display: grid; grid-template-columns: minmax(0, 2fr) minmax(245px, 1fr); gap: 18px; align-items: start; }
.dsht-tutorial :is(.tut-card,.tut-stack,label) { display: grid; gap: 12px; min-width: 0; }
.dsht-tutorial .tut-card { border: 1px solid var(--teacher-line); border-radius: 16px; padding: clamp(14px, 2vw, 24px); background: var(--dsw-alias-bg-layer-1); }
.dsht-tutorial .tut-prompt { background: var(--teacher-tint); padding: 16px; border-radius: 12px; font-size: 16px; line-height: 1.75; }
.dsht-tutorial .tut-tag { color: var(--teacher-accent); font-weight: 600; }
.dsht-tutorial small { font-size: 13px; color: var(--teacher-muted); }
.dsht-tutorial label { gap: 6px; }
.dsht-tutorial label:has([type=checkbox]) { display: flex; align-items: center; }
.dsht-tutorial :is(input:not([type=checkbox]),textarea,select) { font: inherit; padding: 9px 12px; width: 100%; color: inherit; border: 1px solid var(--teacher-line); border-radius: 9px; background: var(--dsw-alias-bg-layer-1); }
.dsht-tutorial textarea { resize: vertical; min-height: 82px; }
.dsht-tutorial summary { cursor: pointer; padding-block: 6px; color: var(--teacher-accent); }
.dsht-tutorial [role=alert] { color: var(--dsw-alias-state-error-primary); }
.dsht-tutorial ol { margin: 0; padding-inline-start: 22px; line-height: 2; }
@media (max-width: 760px) { .dsht-tutorial .tut-layout { grid-template-columns: minmax(0,1fr); } }
`
