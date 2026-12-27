const teacherNotesStyles = `
.dsht-workspace {
  box-sizing: border-box;
  max-width: 1080px;
  margin: 0 auto;
  padding: clamp(12px, 3vw, 30px);
  font-size: 14px;
  line-height: 1.6;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
.dsht-workspace :is(h2, h3, p) { margin: 0; }
.dsht-workspace h2 { font-size: 20px; }
.dsht-workspace h3 { font-size: 16px; }
.dsht-stack { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.dsht-surface {
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 14px;
  padding: clamp(12px, 2vw, 20px);
  background: var(--dsw-alias-bg-layer-1);
}
.dsht-work-controls { display: flex; flex-wrap: wrap; align-items: end; gap: 12px; }
.dsht-field { display: grid; gap: 5px; flex: 0 1 96px; min-width: 0; }
.dsht-field.is-wide { flex: 1 1 240px; }
.dsht-field :is(input,select) {
  width: 100%; min-width: 0; box-sizing: border-box; padding: 7px 10px;
  background: var(--dsw-alias-bg-base); color: inherit; border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2); font: inherit; height: 38px;
}
.dsht-workspace .dshq-button { min-height: 36px; height: auto; padding-block: 6px; }
.dsht-workspace :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 3px; }
.dsht-help { color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dsht-warn { color: var(--dsw-alias-state-error-primary); }
.dsht-workspace pre {
  margin: 0; padding: 12px; background: var(--dsw-alias-bg-base); border-radius: 8px;
  overflow: auto; max-height: 40vh; white-space: pre-wrap; font-size: 13px;
}
.dsht-line { display: grid; grid-template-columns: 6ch minmax(0,1fr); gap: 12px; }
.dsht-line > span:first-child { color: var(--dsw-alias-label-tertiary); text-align: end; user-select: none; }
.dsht-workspace summary { cursor: pointer; font-weight: 600; }
.dsht-workspace summary + .dsht-stack { margin-top: 12px; }
.dsht-study-card > .dsht-stack {
  padding-inline-start: 12px; margin-block-start: 10px;
  border-inline-start: 3px solid var(--dsw-alias-brand-primary);
}
.dsht-study-card .dsht-work-controls { align-items: center; }
.dsht-study-card .dsht-citation-toggle { color: var(--dsw-alias-brand-primary); }
.dsht-policies { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,310px),1fr)); gap: 14px; }
.dsht-prediction { display: flex; flex-wrap: wrap; gap: 8px 20px; border: none; padding: 0; margin: 0; min-width: 0; }
.dsht-prediction legend { margin-bottom: 6px; font-weight: 600; }
.dsht-pages { display: flex; flex-wrap: wrap; gap: 5px; font-variant-numeric: tabular-nums; }
.dsht-pages span {
  display: grid; place-items: center; min-width: 32px; height: 32px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px;
}
.dsht-pages .is-current {
  border: 2px solid var(--dsw-alias-brand-primary); box-sizing: border-box;
  color: var(--dsw-alias-brand-primary); font-weight: 700;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
}
.dsht-pages .is-past { color: var(--dsw-alias-label-tertiary); }
.dsht-frames span { flex: 1; height: 54px; font-size: 20px; }
.dsht-lab-result { border-inline-start: 4px solid var(--dsw-alias-brand-primary); }
`
