# prSubgraph

Reorder subgraph inputs and outputs by dragging them up or down.

## Changelog

### 2026-12-03
- Bug fixes when re-ordering on the subgraph. Now re-ordering happens only when - Holding ctrl+alt and left click dragging. Just left click dragging works as default comfyui intended.

## Inside a subgraph

Drag a slot row (the label, not the socket dot) on the subgraph **input** or **output** node, then drop it where you want it.

![Inside Subgraph Demo](showcase/inside.gif)

## On a subgraph node (outside)

Hold **Ctrl+Alt**, then left-click and drag anywhere on a row. Drop it where you want it.

![on Subgraph Demo](showcase/outside.gif)

The entire row—including its socket, widget, and links—moves together. The node relays out immediately, placing the reordered rows where you dropped them.
> [!WARNING]
> Re-ordering does not work "on subgraph" or from outside subgraph in nodes 2.0 but it works inside subgraph.

## Settings

In ComfyUI, open **Settings** and `prSubgraph`:

| Setting | Meaning | Default |
| --- | --- | --- |
| `prSubgraph.dragReorder` | left click Drag slot names inside a subgraph | On |
| `prSubgraph.nodeReorder` | ctrl+alt + left click Drag slot rows on a subgraph node (including widgets) | On |
| `prSubgraph.rowFeedback` | Shade the row while dragging | On |

## Installation

1. Open your ComfyUI `custom_nodes` directory in a terminal:

   ```bash
   cd ComfyUI/custom_nodes/
   git clone https://github.com/pravbk100/Comfyui-prSubgraph.git
   ```
