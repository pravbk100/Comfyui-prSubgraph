// Reorder subgraph inputs and outputs by dragging them up or down.
//
// Inside a subgraph:
//   Drag a slot row (the label) on the "Subgraph Inputs" / "Subgraph Outputs"
//   node. Dragging the socket itself still draws a link.
//
// On a subgraph node (anywhere, including the root graph):
//   Hold Ctrl+Alt (Cmd+Alt) and drag anywhere on a slot row - label or promoted
//   widget such as seed - and the whole row moves, widget and links included.
//   Plain presses are left to LiteGraph and the widgets, so editing a value,
//   moving the node and dragging the socket dot to link still work.
//
// Ctrl+Alt is deliberately kept free of the frontend's own left-drag gestures:
// Alt alone clones a node, Ctrl alone box-selects, and Ctrl+Alt is only read by
// the slot dot, which this extension never claims.
//
// Drags are claimed on the DOM capture phase, before LiteGraph, the widget
// layer or the Vue node renderer get the event, which is what makes widget rows
// grabbable while leaving their clicks alone.

const { app } = window.comfyAPI.app

const SET_INSIDE = "prSubgraph.dragReorder"
const SET_ON_NODE = "prSubgraph.nodeReorder"
const SET_FEEDBACK = "prSubgraph.rowFeedback"

/** Half the height of a slot row hit band. */
const ROW_HALF = 12
/** Keep clear of the socket dot - dragging it must still create a link. */
const SOCKET_GRAB = 10

const patchedPrototypes = new WeakSet()

/** Active or finished drag session. */
let session = null

function setting(id) {
  return app.ui?.settings?.getSettingValue?.(id)
}

function settingOn(id) {
  return setting(id) !== false
}

function rootGraph() {
  return app.rootGraph ?? app.graph
}

/** Every graph reachable through subgraph node instances, root first. */
function* eachGraph(graph) {
  const seen = new Set()
  const stack = [graph]
  while (stack.length) {
    const current = stack.pop()
    if (!current || seen.has(current)) continue
    seen.add(current)
    yield current
    for (const node of current.nodes ?? []) {
      if (node.isSubgraphNode?.()) stack.push(node.subgraph)
    }
  }
}

function moveInArray(list, from, to) {
  const [item] = list.splice(from, 1)
  list.splice(to, 0, item)
}

/** Old index -> new index for moving one entry. */
function remapTable(length, from, to) {
  const order = Array.from({ length }, (_, index) => index)
  moveInArray(order, from, to)
  const remap = new Array(length)
  order.forEach((oldIndex, newIndex) => (remap[oldIndex] = newIndex))
  return remap
}

/**
 * Applies the index permutation to the links hanging off one endpoint.
 *
 * An input slot holds a single link, so a swap cannot be written straight away:
 * the link store rejects a target slot that is still occupied ("occupied-target")
 * and drops the write. Links are therefore placed in dependency order, and only
 * the ones caught in a cycle are parked on a temporary negative index to free
 * their old slot first.
 */
function remapEndpoints(graph, idField, slotField, nodeId, remap) {
  if (!graph) return

  const entries = []
  for (const links of [graph.links, graph.floatingLinks]) {
    if (!links) continue
    for (const link of links.values()) {
      if (!link || String(link[idField]) !== String(nodeId)) continue
      const to = remap[link[slotField]]
      if (to === undefined || to === link[slotField]) continue
      entries.push({ link, from: link[slotField], to })
    }
  }
  if (!entries.length) return

  const occupied = new Map(entries.map((e) => [e.from, e.link]))
  const pending = [...entries]
  let moved = true
  while (pending.length && moved) {
    moved = false
    for (let i = pending.length - 1; i >= 0; i--) {
      const entry = pending[i]
      const blocker = occupied.get(entry.to)
      if (blocker && blocker !== entry.link) continue
      entry.link[slotField] = entry.to
      occupied.delete(entry.from)
      occupied.set(entry.to, entry.link)
      pending.splice(i, 1)
      moved = true
    }
  }

  // Whatever is left forms a cycle: park it out of the way, then move it in.
  pending.forEach((entry, index) => {
    entry.link[slotField] = -index - 1
    occupied.delete(entry.from)
  })
  for (const { link, to } of pending) {
    link[slotField] = to
    if (link[slotField] !== to) {
      console.warn(`prSubgraph: failed to move link ${link.id} to ${slotField} ${to}`)
    }
  }
}

/**
 * Moves one subgraph input or output, retargeting the links of every subgraph
 * node instance that uses the subgraph so they keep pointing at the same slot.
 */
function moveSlot(subgraph, kind, from, to) {
  const list = kind === "input" ? subgraph?.inputs : subgraph?.outputs
  if (!Array.isArray(list)) return false
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length)
    return false

  const remap = remapTable(list.length, from, to)
  moveInArray(list, from, to)

  // Links inside the subgraph hang off its virtual input/output node.
  const ioNode = kind === "input" ? subgraph.inputNode : subgraph.outputNode
  if (kind === "input") {
    remapEndpoints(subgraph, "origin_id", "origin_slot", ioNode.id, remap)
  } else {
    remapEndpoints(subgraph, "target_id", "target_slot", ioNode.id, remap)
  }

  for (const graph of eachGraph(rootGraph())) {
    for (const node of graph.nodes ?? []) {
      if (!node.isSubgraphNode?.() || node.subgraph !== subgraph) continue
      if (kind === "input") {
        moveInArray(node.inputs, from, to)
        remapEndpoints(graph, "target_id", "target_slot", node.id, remap)
      } else {
        moveInArray(node.outputs, from, to)
        remapEndpoints(graph, "origin_id", "origin_slot", node.id, remap)
      }
      // Re-sync the concrete slot cache so row positions follow the new order
      // without waiting for the next render pass.
      node._setConcreteSlots?.()
      node.arrange?.()
      node.invalidatePromotedViews?.()
      node.setDirtyCanvas(true, true)
      graph.change()
    }
  }

  ioNode.arrange?.()
  subgraph.setDirtyCanvas(true, true)
  subgraph.change()
  return true
}

/** Index of the row the pointer is over, from row centre positions. */
function indexAtY(positions, y) {
  for (let i = 0; i < positions.length; ++i) {
    if (y < positions[i][1]) return i
  }
  return positions.length - 1
}

/** Graph-space centre of every slot of this kind, in list order. */
function rowPositions(node, kind) {
  const list = kind === "input" ? node.inputs : node.outputs
  return (list ?? []).map((_, index) =>
    kind === "input" ? node.getInputPos(index) : node.getOutputPos(index)
  )
}

function canvasOffset(canvas, e) {
  if (typeof canvas.convertEventToCanvasOffset === "function")
    return canvas.convertEventToCanvasOffset(e)
  return canvas.convertOffsetToCanvas([e.clientX, e.clientY])
}

/** Only claim presses that belong to the graph view itself. */
function isCanvasTarget(e, canvas) {
  const target = e.target
  if (!target || typeof target.closest !== "function") return false
  if (target === canvas.canvas) return true
  // Widgets such as multiline text inputs are real DOM elements floating over
  // the canvas; they live in the same container, and grabbing their row is
  // exactly what makes those rows reorderable.
  const host = canvas.canvas?.parentNode
  if (host && host.contains(target)) return true
  // Vue node renderer: the node body is DOM instead of canvas.
  return !!target.closest(".lg-node")
}

/** True when the widget under the pointer belongs to this slot's row. */
function coversWidget(slot, widget) {
  if (!slot || !widget) return false
  if (slot._widget && slot._widget === widget) return true
  const label = slot.label ?? slot.name
  return widget.name === slot.name || widget.name === label
}

/**
 * Row of a subgraph node under the pointer.
 * Returns { node, kind, index } or null when the press is left alone.
 */
function rowUnderPointer(canvas, e) {
  if (!settingOn(SET_ON_NODE)) return null

  const [cx, cy] = canvasOffset(canvas, e)
  const node = canvas.graph?.getNodeOnPos?.(cx, cy, canvas.visible_nodes)
  if (!node?.isSubgraphNode?.() || node.flags?.collapsed) return null

  // node.pos is the body; the title bar sits above it.
  if (cy < node.pos[1] || cy > node.pos[1] + node.size[1]) return null
  if (cx < node.pos[0] || cx > node.pos[0] + node.size[0]) return null

  const widget = node.getWidgetOnPos?.(cx, cy)
  const candidates = []

  for (const kind of ["input", "output"]) {
    const slots = kind === "input" ? node.inputs : node.outputs
    for (const [index, [slotX, slotY]] of rowPositions(node, kind).entries()) {
      const onRowLine = Math.abs(cy - slotY) <= ROW_HALF
      // Promoted widgets can be tall (multiline text, sliders). Their slot sits
      // at the top of the widget, so anywhere over the widget counts as that
      // row.
      if (!onRowLine && (kind === "output" || !coversWidget(slots?.[index], widget)))
        continue
      // Leave the socket dot to link creation.
      if (Math.abs(cx - slotX) <= SOCKET_GRAB) continue
      candidates.push({ node, kind, index, distance: Math.abs(cx - slotX) })
    }
  }

  if (!candidates.length) return null
  // A press can land on an input row and an output row at the same height; the
  // socket it is closest to is the one being grabbed.
  candidates.sort((a, b) => a.distance - b.distance)
  return candidates[0]
}

function startRowDrag(canvas, hit) {
  const { node, kind, index } = hit
  const subgraph = node.subgraph
  const list = kind === "input" ? subgraph?.inputs : subgraph?.outputs
  const dragged = list?.[index]
  if (!dragged) return false

  session = { node, kind, subgraph, list, dragged, moved: false }
  canvas.emitBeforeChange?.()

  window.addEventListener("pointermove", onPointerMove, true)
  window.addEventListener("pointerup", endRowDrag, true)
  window.addEventListener("pointercancel", endRowDrag, true)
  canvas.setDirty?.(true, true)
  return true
}

function onPointerMove(e) {
  const canvas = app.canvas
  if (!session || !canvas?.graph) return
  if (!session.node.graph) return endRowDrag()

  const [, cy] = canvasOffset(canvas, e)
  const { node, kind, list, dragged, subgraph } = session
  const target = indexAtY(rowPositions(node, kind), cy)
  const current = list.indexOf(dragged)
  if (current < 0 || target === current) return

  if (moveSlot(subgraph, kind, current, target)) {
    session.moved = true
    canvas.setDirty?.(true, true)
  }
}

function endRowDrag() {
  const { node, subgraph, moved } = session ?? {}
  window.removeEventListener("pointermove", onPointerMove, true)
  window.removeEventListener("pointerup", endRowDrag, true)
  window.removeEventListener("pointercancel", endRowDrag, true)

  const canvas = app.canvas
  session = null
  // Always close the transaction opened in startRowDrag; the change tracker
  // counts nesting and records one undo step per pair.
  canvas?.emitAfterChange?.()
  if (moved) {
    node?.arrange?.()
    subgraph?.change?.()
  }
  canvas?.setDirty?.(true, true)
}

/**
 * The only gesture that reorders a row on a subgraph node. Without it the press
 * belongs to the promoted widget under the pointer, the node itself, or the
 * link connector.
 */
function hasReorderKeys(e) {
  return (e.ctrlKey || e.metaKey) && e.altKey
}

function onPointerDown(e) {
  if (session || e.button !== 0 || e.defaultPrevented) return
  if (!hasReorderKeys(e)) return

  const canvas = app.canvas
  if (!canvas?.graph || !canvas.allow_interaction || canvas.read_only) return
  if (canvas.selectOnly) return
  if (!isCanvasTarget(e, canvas)) return

  const hit = rowUnderPointer(canvas, e)
  if (!hit) return

  // Claim the press before LiteGraph (link drag, node move) and before the
  // widgets, which is how widget-backed rows such as seed become draggable.
  e.preventDefault()
  e.stopPropagation()
  startRowDrag(canvas, hit)
}

/* ------------------------------------------------------------------ *
 * Drag highlight (canvas rendered nodes only)
 * ------------------------------------------------------------------ */

function drawRowBands(node, ctx) {
  if (!settingOn(SET_FEEDBACK) || !session || session.node !== node) return

  const kind = session.kind
  const slots = kind === "input" ? node.inputs : node.outputs
  const index = session.list.indexOf(session.dragged)
  if (index < 0 || index >= (slots?.length ?? 0)) return

  const [, y] = kind === "input" ? node.getInputPos(index) : node.getOutputPos(index)
  ctx.fillStyle = "rgba(224, 224, 255, 0.10)"
  ctx.fillRect(node.pos[0], y - ROW_HALF, node.size[0], ROW_HALF * 2)
}

/**
 * Draws the drag highlight. Hooked on the canvas rather than on the node:
 * LGraphNode has no onDrawForeground on its prototype, so there is nothing to
 * wrap there.
 */
function drawForeground(ctx, canvas) {
  if (!settingOn(SET_FEEDBACK) || !canvas.graph) return
  for (const node of canvas.graph.nodes ?? []) {
    if (node.isSubgraphNode?.() && !node.flags?.collapsed) drawRowBands(node, ctx)
  }
}

/* ------------------------------------------------------------------ *
 * Reordering inside a subgraph: drag a row on its IO node
 * ------------------------------------------------------------------ */

function ioKind(ioNode) {
  return ioNode?.subgraph?.outputNode === ioNode ? "output" : "input"
}

/**
 * Slot row of a subgraph IO node under the pointer, or null when the pointer is
 * on the socket column (leave that to link creation) or outside the rows.
 */
function slotRowUnder(ioNode, e) {
  const slots = ioNode.slots ?? []
  if (!slots.length) return null

  const half = (window.LiteGraph?.NODE_SLOT_HEIGHT ?? 20) * 0.5
  const socketX =
    ioNode.slotAnchorX ??
    (ioKind(ioNode) === "input"
      ? ioNode.pos[0] + ioNode.size[0] - half
      : ioNode.pos[0] + half)
  if (Math.abs(e.canvasX - socketX) <= SOCKET_GRAB) return null

  if (e.canvasX < ioNode.pos[0] || e.canvasX > ioNode.pos[0] + ioNode.size[0])
    return null
  if (e.canvasY < ioNode.pos[1] || e.canvasY > ioNode.pos[1] + ioNode.size[1])
    return null

  let nearest = null
  let nearestDistance = Infinity
  for (const slot of slots) {
    const distance = Math.abs(e.canvasY - slot.pos[1])
    if (distance <= ROW_HALF && distance < nearestDistance) {
      nearestDistance = distance
      nearest = slot
    }
  }
  return nearest
}

function patchIONode(ioNode) {
  const proto = ioNode && Object.getPrototypeOf(ioNode)
  if (!proto || patchedPrototypes.has(proto) || typeof proto.onPointerDown !== "function")
    return
  patchedPrototypes.add(proto)

  const original = proto.onPointerDown
  proto.onPointerDown = function (e, pointer, linkConnector) {
    const kind = ioKind(this)
    // Held modifier keys stay with LiteGraph's own slot behaviour.
    const slot =
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      e.button === 0 &&
      !this.getWidgetOnPos?.(e.canvasX, e.canvasY) &&
      settingOn(SET_INSIDE)
        ? slotRowUnder(this, e)
        : null
    if (!slot) return original.call(this, e, pointer, linkConnector)

    const canvas = app.canvas
    pointer.onDoubleClick = () => this.handleSlotDoubleClick?.(slot, e)

    let open = false
    const close = () => {
      if (!open) return
      open = false
      canvas?.setDirty?.(true, true)
      canvas?.emitAfterChange?.()
    }
    pointer.onDragStart = () => {
      open = true
      canvas?.emitBeforeChange?.()
    }
    pointer.onDrag = (move) => {
      const slots = this.slots
      const current = slots.indexOf(slot)
      const target = indexAtY(slots.map((entry) => entry.pos), move.canvasY)
      if (current === -1 || target === current) return
      if (moveSlot(this.subgraph, kind, current, target)) this.arrange?.()
    }
    pointer.onDragEnd = close
    pointer.onDragCancel = close
  }
}

/* ------------------------------------------------------------------ *
 * Install
 * ------------------------------------------------------------------ */

let domHooked = false
const canvasesHooked = new WeakSet()

function install() {
  const graph = rootGraph()
  if (graph) {
    for (const current of eachGraph(graph)) {
      for (const node of current.nodes ?? []) {
        if (!node.isSubgraphNode?.()) continue
        patchIONode(node.subgraph?.inputNode)
        patchIONode(node.subgraph?.outputNode)
      }
    }
  }

  const canvas = app.canvas
  if (canvas && !canvasesHooked.has(canvas)) {
    canvasesHooked.add(canvas)
    const previous = canvas.onDrawForeground
    canvas.onDrawForeground = function (ctx, ...rest) {
      previous?.apply(this, [ctx, ...rest])
      drawForeground(ctx, this)
    }
  }

  if (domHooked) return
  domHooked = true
  // Capture phase on window: runs before the canvas element and before the Vue
  // node renderer, so the claim is not raced by link or widget handlers.
  window.addEventListener("pointerdown", onPointerDown, true)
}

app.registerExtension({
  name: "prSubgraph.reorderSlots",

  settings: [
    {
      id: SET_INSIDE,
      name: "prSubgraph: drag slot labels inside a subgraph to reorder",
      type: "boolean",
      defaultValue: true,
    },
    {
      id: SET_ON_NODE,
      name: "prSubgraph: Ctrl+Alt-drag subgraph node rows to reorder, widget rows included",
      type: "boolean",
      defaultValue: true,
    },
    {
      id: SET_FEEDBACK,
      name: "prSubgraph: highlight the row while dragging it",
      type: "boolean",
      defaultValue: true,
    },
  ],

  async setup() {
    install()
  },

  async init() {
    install()
  },

  async nodeCreated(node) {
    if (node.isSubgraphNode?.()) {
      patchIONode(node.subgraph?.inputNode)
      patchIONode(node.subgraph?.outputNode)
    }
  },

  async loadedGraphNode(node) {
    if (node.isSubgraphNode?.()) {
      patchIONode(node.subgraph?.inputNode)
      patchIONode(node.subgraph?.outputNode)
    }
  },

  async afterConfigureGraph() {
    install()
  },

  async afterLoadGraph() {
    install()
  },
})
