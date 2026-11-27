# prSubgraph

Reorder subgraph inputs and outputs by dragging them up or down.

## Inside a subgraph

Drag a slot row (the label, not the dot) on the subgraph **input** or **output**
node and drop it where you want it. Dragging the socket dot still creates a
link, and double-clicking a label still renames it.

## On a subgraph node (outside)

Drag anywhere on the row – label or promoted widget such as `seed` or a
multiline text prompt – and drop it where you want it. The socket dot itself is
left alone, so dragging from the dot still draws a link.

The whole row, socket, widget and link set moves together, and the node
re-lays-out immediately so the rows you moved are where you dropped them.

## What a reorder touches

- the subgraph definition, and every instance of it in the workflow,
- links inside the subgraph and links between the subgraph node and the rest of
  the graph, including floating (dangling) links,
- promoted widget values, which stay attached to their input,
- one undo entry: `Ctrl+Z` puts the previous order back.

The new order is saved with the workflow.

## Settings

ComfyUI settings → search `prSubgraph`:

| Setting | Meaning | Default |
| --- | --- | --- |
| `prSubgraph.dragReorder` | drag slot rows inside a subgraph | on |
| `prSubgraph.nodeReorder` | drag slot rows on a subgraph node, widget rows included | on |
| `prSubgraph.rowFeedback` | shade the row while you drag it | on |

## Troubleshooting

- **You drew a link instead of reordering** – you grabbed the socket dot; grab a
  few pixels further into the row.
- **A promoted widget no longer scrubs on drag** – dragging its row reorders it
  now; click the widget or type the value instead.

Frontend only; no nodes are added.
