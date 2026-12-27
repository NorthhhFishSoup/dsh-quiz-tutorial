# Question quality review (v1.6, unreleased)

After submitting, choose **Clear**, **Unclear wording**, **Possibly wrong answer key**
or **Ambiguous**. Remove rating clears the current label. The dashboard shows
the latest rating and any repeated wrong selection. This is a local review aid.
One learner's answers cannot establish difficulty, discrimination or a defective key.

## Interpretation

- Group by deck ID, question ID and the existing answer-semantics fingerprint.
  A wording or answer change can create a new version. Editing a solution alone
  does not. Earlier versions still count as exposure.
- Count all retained valid attempts on the current version. Count at most one
  independent first attempt across versions of a question, requiring attempt
  number one, no prior explanation and neither retry nor mistake review.
  This measure is per item. It does not require a single tagged skill.
- A repeated distractor means the same incorrect choice was selected at least
  twice, including retries. Omitted options do not count. The dashboard shows
  counts without revealing option labels. A clear rating leaves this independent
  review hint intact. Review flags sort first, then deck ID and question number.
- Counts cover all retained local history regardless of the dashboard date filter.
  Clearing or pruning history can remove evidence. No population estimates,
  score overrides or automatic edits to questions are made.

## Local event contract

A separate `quiz.quality` event uses the standard v1 envelope, source `quiz`,
and the exact payload `{deckId, questionId, questionVersion, rating}`.
The allowed ratings are `clear`, `unclear`, `incorrect`, `ambiguous`, and
`reset`. Last valid append wins within a version even if the clock moves
backwards. Reset records a new action and retains the earlier events. A known
rating, including reset, indicates prior exposure for question selection. It
adds no attempt, grade, diagnosis, or knowledge update and sends no data.

The existing schema-2 store and keys remain unchanged. Older readers preserve
feedback as opaque, so their per-deck deletion does not remove it. In this
version, deleting a deck purges matching known feedback and attempts after
Host confirmation. Clearing learning history removes both the store and backup.
Valid feedback is evicted before attempts under count, byte or quota pressure.
A rating cannot displace an attempt. If necessary the rating fails visibly.
Unknown and quarantined records are never pruned automatically. See
[history details](learning-model.md#appending-pruning-and-quota-fallback).
