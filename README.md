# prSubgraph

Reorder subgraph inputs and outputs by dragging them up or down.

## Inside a subgraph

Drag a slot row (the label, not the dot) on the subgraph **input** or **output**
node and drop it where you want it. Dragging the socket dot still creates a
link, and double-clicking a label still renames it.

## On a subgraph node (outside)

Hold ctrl+alt and left click Drag anywhere on the row – and drop it where you want it.


The whole row, socket, widget and link set moves together, and the node
re-lays-out immediately so the rows you moved are where you dropped them.

## Settings

ComfyUI settings → search `prSubgraph`:

| Setting | Meaning | Default |
| --- | --- | --- |
| `prSubgraph.dragReorder` | drag slot rows inside a subgraph | on |
| `prSubgraph.nodeReorder` | drag slot rows on a subgraph node, widget rows included | on |
| `prSubgraph.rowFeedback` | shade the row while you drag it | on |

## Installation

1. Open your ComfyUI `custom_nodes` directory in the terminal:
   ```bash
   cd ComfyUI/custom_nodes/

   git clone [https://github.com/pravbk100/Comfyui-prSubgraph.git](https://github.com/pravbk100/Comfyui-prSubgraph.git)

