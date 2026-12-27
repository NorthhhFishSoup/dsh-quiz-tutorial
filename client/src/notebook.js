/**
 * @module notebook
 * The mistake log: one card per recorded mistake, the notebook body with its
 * filters, and the aside with the review-all action.
 *
 * Provides: NotebookIcon, scoreChip, statBox, MistakeDiagnosisPanel,
 * MistakeCard, NotebookMain, NotebookAside.
 * Requires: h + useState (factory prologue), MathText (components.js),
 * letterOf/text.js, formatTime/state.js, the shared diagnosis row/evidence
 * helpers (learning-ui.js) and buildVariantGenerationRequest (diagnosis.js).
 */

    function NotebookIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        'aria-hidden': true, focusable: false,
      },
      h('path', {
        d: 'M6.5 4.5A1.5 1.5 0 0 1 8 3h9.5v17l-5.5-3.2L6.5 20V4.5Z',
        stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round',
      }))
    }

    function scoreChip(key, className, icon, label) {
      return h('span', { key, className: `dshq-score-chip${className ? ` ${className}` : ''}` }, icon, label)
    }

    function statBox(key, value, label, kind) {
      return h('div', { key, className: `dshq-stat${kind ? ` is-${kind}` : ''}` },
        h('div', { className: 'dshq-stat-value' }, String(value)),
        h('div', { className: 'dshq-stat-label' }, label))
    }

    /**
     * Aggregate targets tied to this question by evidence (any version) or by
     * explicit `verificationTargets`.  Option diagnosis tags are deliberately
     * NOT used here: an unselected or correct option's tag is not evidence that
     * this learner's mistake is tied to that misconception.
     */
    function notebookDiagnosisTargets(diagnosis, deckId, questionId, question) {
      if (diagnosis === null || typeof diagnosis !== 'object') return []
      const aggregates = Array.isArray(diagnosis.aggregates) ? diagnosis.aggregates : []
      if (aggregates.length === 0) return []
      const targetIds = new Set()
      if (question !== null && typeof question === 'object' && Array.isArray(question.verificationTargets)) {
        for (const value of question.verificationTargets) {
          if (typeof value === 'string' && value.trim() !== '') targetIds.add(value.trim())
        }
      }
      const deckKey = typeof deckId === 'string' ? deckId : ''
      const questionKey = typeof questionId === 'string' ? questionId : ''
      const targets = []
      for (const aggregate of aggregates) {
        if (aggregate === null || typeof aggregate !== 'object') continue
        const id = typeof aggregate.id === 'string' ? aggregate.id : ''
        let relevant = id !== '' && targetIds.has(id)
        if (!relevant && deckKey !== '' && questionKey !== '' && Array.isArray(aggregate.evidence)) {
          for (const record of aggregate.evidence) {
            const identity = record !== null && typeof record === 'object'
              && record.questionIdentity !== null && typeof record.questionIdentity === 'object'
              ? record.questionIdentity
              : null
            if (identity !== null && identity.deckId === deckKey && identity.questionId === questionKey) {
              relevant = true
              break
            }
          }
        }
        if (relevant) targets.push(aggregate)
      }
      return targets
    }

    /** Question-level variant/family metadata; family ids never imply a variant type. */
    function notebookDiagnosisQuestionMeta(question, t) {
      if (question === null || typeof question !== 'object') return null
      const familyId = typeof question.variantFamilyId === 'string'
        ? question.variantFamilyId.trim()
        : ''
      const explicitType = question.variant !== null && typeof question.variant === 'object'
        && typeof question.variant.type === 'string'
        ? question.variant.type.trim()
        : ''
      const knownType = LEARNING_DIAGNOSIS_VARIANT_TYPES.includes(explicitType)
      const variantText = explicitType !== ''
        ? learningDiagnosisVariantLabel(explicitType, t)
        : (familyId !== ''
          ? t('analytics.diagnosis.variantType.unknown')
          : t('analytics.diagnosis.variantType.none'))
      return h('div', { className: 'dshq-mistake-diagnosis-meta' },
        h('span', null,
          h('span', { className: 'dshq-mistake-diagnosis-meta-label' },
            t('analytics.diagnosis.familiesLabel')),
          familyId !== ''
            ? h(MathText, { text: familyId, t, inline: true })
            : h('span', { className: 'dshq-mistake-diagnosis-unknown' },
              t('analytics.diagnosis.familyNone'))),
        h('span', null,
          h('span', { className: 'dshq-mistake-diagnosis-meta-label' },
            t('analytics.diagnosis.variantLabel')),
          h('span', {
            className: knownType ? undefined : 'dshq-mistake-diagnosis-unknown',
          }, variantText)))
    }

    /**
     * Per-card diagnosis panel.  Its request state is local to this component,
     * so expanding/copying on one mistake never affects another card.
     */
    function MistakeDiagnosisPanel({ question, targets, decks, t, onOpenQuestion }) {
      const [requestState, setRequestState] = useState(null)
      const safeTargets = Array.isArray(targets) ? targets : []
      if (safeTargets.length === 0) return null
      const safeDecks = Array.isArray(decks) ? decks : []

      function handleCopyRequest(target) {
        if (target === null || typeof target !== 'object') return
        if (learningDiagnosisSupportingCount(target) <= 0) return
        if (typeof buildVariantGenerationRequest !== 'function') return
        let markdown = ''
        try {
          markdown = buildVariantGenerationRequest([target], {
            language: learningLanguage(t),
            targetIds: [target.id],
            includeSourceRefs: true,
          })
        } catch (error) {
          markdown = ''
        }
        const text = typeof markdown === 'string' ? markdown : ''
        const id = typeof target.id === 'string' ? target.id : ''
        setRequestState({ id, text, ok: null })
        learningWriteClipboard(text, (ok) => setRequestState({ id, text, ok }))
      }

      return h('details', { className: 'dshq-mistake-diagnosis' },
        h('summary', { className: 'dshq-mistake-diagnosis-summary' },
          t('analytics.diagnosis.notebookTitle', { n: safeTargets.length })),
        h('div', { className: 'dshq-mistake-diagnosis-body' },
          notebookDiagnosisQuestionMeta(question, t),
          h('div', { className: 'dshq-mistake-diagnosis-limits' },
            h('div', { className: 'dshq-mistake-diagnosis-limits-title' },
              t('analytics.diagnosis.limitations.title')),
            h('p', { className: 'dshq-mistake-diagnosis-limits-body' },
              t('analytics.diagnosis.limitations.body'))),
          h('div', { className: 'dshq-mistake-diagnosis-list' },
            safeTargets.map((target, index) => learningDiagnosisTargetRow(
              target, index, safeDecks, t, onOpenQuestion, handleCopyRequest, requestState)))))
    }

    function MistakeCard({ row, t, onView, onRedo, onToggle, onRemove, diagnosis, decks, onOpenQuestion }) {
      const { question, deck, rec } = row
      const diagnosisTargets = notebookDiagnosisTargets(diagnosis, row.deckId, row.qid, question)
      const mastered = rec.masteredAt !== null
      const lastPick = rec.lastPick
      const hasPick = lastPick !== null && lastPick !== undefined
      const answerText = lettersFor(correctIndexes(question))
      return h('article', { className: 'dshq-mistake' },
        h('div', { className: 'dshq-mistake-top' },
          question && question.level
            ? h('div', { className: 'dshq-tag' }, h(MathText, { text: question.level, t, inline: true }))
            : null,
          h('div', { className: 'dshq-mistake-deck' },
            h(MathText, { text: deck ? deck.title : row.deckId, t, inline: true })),
          question && question.topic
            ? h('div', { className: 'dshq-mistake-topic' }, h(MathText, { text: question.topic, t, inline: true }))
            : null,
          h('span', { className: 'dshq-mistake-badge' }, t('mistakes.wrongTimes', { n: rec.wrong || 1 })),
          mastered ? h('span', { className: 'dshq-mistake-done' }, t('mistakes.filter.mastered')) : null),
        question
          ? h('div', { className: 'dshq-mistake-prompt' }, h(MathText, { text: question.prompt, t }))
          : h('p', { className: 'dshq-mistake-prompt' }, t('mistakes.missingDeck')),
        question
          ? h('div', { className: 'dshq-mistake-meta' },
            hasPick
              ? h('span', null, t('mistakes.lastWrong', { pick: lettersFor(lastPick), answer: answerText }))
              : h('span', null, `${t('quiz.answerLabel')} ${answerText}`),
            h('span', null, t('mistakes.lastAt', { time: formatTime(rec.lastAt) })),
            mastered ? h('span', null, t('mistakes.masteredAt', { time: formatTime(rec.masteredAt) })) : null)
          : null,
        diagnosisTargets.length > 0
          ? h(MistakeDiagnosisPanel, {
            question,
            targets: diagnosisTargets,
            decks,
            t,
            onOpenQuestion,
          })
          : null,
        h('div', { className: 'dshq-mistake-actions' },
          question
            ? h('button', { type: 'button', className: 'dshq-button', onClick: () => onView(row) }, t('mistakes.viewSolution'))
            : null,
          question
            ? h('button', { type: 'button', className: 'dshq-button is-primary', onClick: () => onRedo(row) }, t('mistakes.redo'))
            : null,
          question
            ? h('button', { type: 'button', className: 'dshq-button', onClick: () => onToggle(row) },
              mastered ? t('mistakes.reopen') : t('mistakes.markMastered'))
            : null,
          h('button', { type: 'button', className: 'dshq-button', onClick: () => onRemove(row) }, t('mistakes.remove'))))
    }

    function NotebookMain({
      rows, filter, setFilter, counts, t, onBack, onView, onRedo, onToggle, onRemove,
      diagnosis, decks, onOpenQuestion,
    }) {
      const filtered = rows.filter((row) => (filter === 'all'
        ? true
        : filter === 'mastered'
          ? row.rec.masteredAt !== null
          : row.rec.masteredAt === null))
      const filters = [
        ['open', t('mistakes.filter.open'), counts.open],
        ['mastered', t('mistakes.filter.mastered'), counts.mastered],
        ['all', t('mistakes.filter.all'), counts.total],
      ]
      return h('div', { className: 'dshq-notebook' },
        h('div', { className: 'dshq-notebook-head' },
          h('div', null,
            h('h2', { className: 'dshq-notebook-title' }, t('mistakes.title')),
            h('p', { className: 'dshq-notebook-sub' }, t('mistakes.sub'))),
          h('button', { type: 'button', className: 'dshq-button', onClick: onBack },
            h(ChevronIcon, { direction: 'left' }), t('mistakes.back'))),
        h('div', { className: 'dshq-filters' }, filters.map(([key, label, count]) => h('button', {
          key,
          type: 'button',
          className: `dshq-filter${filter === key ? ' is-active' : ''}`,
          onClick: () => setFilter(key),
        }, `${label} ${count}`))),
        rows.length === 0
          ? h('div', { className: 'dshq-empty', style: { padding: '36px 16px' } },
            h(NotebookIcon, { size: 26 }),
            h('h2', null, t('mistakes.empty')),
            h('p', null, t('mistakes.emptyHint')))
          : filtered.length === 0
            ? h('div', { className: 'dshq-empty', style: { padding: '36px 16px' } },
              h('p', null, t('mistakes.emptyFiltered')))
            : h('div', { className: 'dshq-mistake-list' },
              filtered.map((row) => h(MistakeCard, {
                key: row.key, row, t, onView, onRedo, onToggle, onRemove,
                diagnosis, decks, onOpenQuestion,
              }))))
    }

    function NotebookAside({ counts, t, onReviewAll, onClearMastered }) {
      return h('div', { className: 'dshq-aside-body' },
        h('div', { className: 'dshq-card' },
          h('div', { className: 'dshq-section-title' }, t('mistakes.stats')),
          h('div', { className: 'dshq-mistake-stats' },
            statBox('open', counts.open, t('mistakes.open'), 'open'),
            statBox('mastered', counts.mastered, t('mistakes.mastered'), 'done'),
            statBox('total', counts.total, t('mistakes.total'))),
          h('button', {
            type: 'button',
            className: 'dshq-button is-primary',
            style: { width: '100%', justifyContent: 'center' },
            disabled: counts.openResolved === 0,
            onClick: onReviewAll,
          }, h(NotebookIcon, { size: 14 }), t('mistakes.reviewAll', { n: counts.openResolved })),
          h('button', {
            type: 'button',
            className: 'dshq-button',
            style: { width: '100%', justifyContent: 'center', marginTop: '8px' },
            disabled: counts.mastered === 0,
            onClick: onClearMastered,
          }, t('mistakes.clearMastered', { n: counts.mastered }))),
        h('div', { className: 'dshq-card' },
          h('div', { className: 'dshq-section-title' }, t('mistakes.explainTitle')),
          h('p', { className: 'dshq-step-body' }, t('mistakes.explainBody'))),
        h('div', { className: 'dshq-kbd-hint' },
          h('span', { className: 'dshq-hint' }, t('mistakes.explainHint'))))
    }

