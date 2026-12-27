# Knowledge map (v1.7, unreleased)

Open Learning and expand the map. Search by label or stable skill ID. Select
a practice button to open an existing question. Practice is always optional.
The map is hidden until at least one deck declares a graph.

## Example

Add a top-level field to an existing operating systems deck.

```json
{
  "knowledgeGraph": [
    { "id": "os.mutex", "label": "Mutual exclusion" },
    { "id": "os.lock-order", "label": "Lock order", "prerequisites": ["os.mutex"] },
    { "id": "os.deadlock", "label": "Deadlock", "prerequisites": ["os.lock-order"] }
  ]
}
```

Tag individual questions with the corresponding `knowledgeIds`. The author
asserts the dependency. Shared topics, similar labels or correlation between
answers never create edges. A graph node does not need to have a question.

A deck may declare up to 200 nodes. Each node has a stable `id`, optionally a
nonempty single-line plain text `label` of up to 100 characters and up to
20 distinct `prerequisites`. The host rejects duplicate IDs, unknown fields,
self references and local cycles on save. A prerequisite can be supplied by
another deck. Loading a file with an invalid graph reports a warning and
retains the otherwise valid quiz without that graph.

## Cross-deck evidence

The map merges declarations across the loaded catalogue. A referenced ID with
no declaration or tagged question is missing. Conflicting labels or explicit
prerequisite sets and cycles are shown for author review. An unsafe path
cannot produce a prerequisite suggestion. Direct practice remains available.

For a safe path, the map prefers a distant prerequisite with fewer than two
independent observations or a diagnostic, due or overdue status. Ties use
stable skill IDs. Only fresh, single-skill items from the [adaptive selector](adaptive-selection.md)
can be opened. The recommendation card's subject filter does not hide
cross-subject dependencies in the map. No graph operation writes history,
transfers a probability between skills or modifies the normal top three.
A prerequisite is a study suggestion. It is not evidence of causality.
