/**
 * Graph-edit ops: validate (golden-parity with backend/studio_nilo/ops.py),
 * materialise onto the canvas with deterministic layout, describe, and mark.
 *
 * The client re-validates against the *live* canvas because it can change
 * while a request is in flight; a failing list is never partly applied.
 */
import { edgeForConnection, sameWire } from "../edges";
import { PORTS, findPort } from "../ports";
import { NODE_TEMPLATES } from "../templates";
import { tr } from "@/i18n/store";
import { knownKey, type MessageKey } from "@/i18n/translate";
import { NILO_FORBIDDEN_FIELDS, OP_RULES } from "./rules";
import type { HarnessEdge, HarnessNode, NodeData, NodeType } from "../types";
import { EDITABLE, LIMITS, catalogPorts, isCatalogType, type CatalogType } from "./catalog";
import type { StudioNiloConfig, StudioNiloErrorCode, StudioNiloGraph, StudioNiloNode, Op, ValidationResult } from "./contract";

/** Code points, to match Python's `len` on the backend. */
const len = (s: string) => Array.from(s).length;

/** Words a person reads in a refusal or a proposal line: the text lives in the catalogs, the codes stay English. */
const word = (prefix: string, id: string, fallback = id) => {
  const key = knownKey(`${prefix}.${id}`);
  return key ? tr(key) : fallback;
};
const fieldName = (key: string) => word("nilo.field", key);
const opName = (name: string) => word("nilo.op", name);
const opField = (key: string) => word("nilo.opfield", key);

const REF_RE = /^n[0-9]{1,3}$/;
const ID_FIELD_RE = /^[A-Za-z0-9_.-]{0,40}$/;

const SHAPES = Object.fromEntries(Object.entries(OP_RULES).map(([name, rule]) => [name, rule.shape]));

class Fail extends Error {
  constructor(
    readonly code: StudioNiloErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function checkShape(op: Record<string, unknown>, name: string) {
  const shape = SHAPES[name];
  const missing = shape.required.filter((k) => !(k in op));
  if (missing.length) throw new Fail("field_invalid", tr("nilo.val.missing", { op: opName(name), fields: missing.map(opField).join(", ") }));
  const extra = Object.keys(op).filter((k) => !shape.required.includes(k) && !shape.optional.includes(k));
  if (extra.length) throw new Fail("field_invalid", tr("nilo.val.extra", { op: opName(name), fields: extra.map(opField).join(", ") }));
  for (const [key, expected] of Object.entries(shape.types)) {
    if (!(key in op)) continue;
    const v = op[key];
    const ok = expected === "string" ? typeof v === "string" : isPlainObject(v);
    if (!ok) throw new Fail("field_invalid", tr(expected === "string" ? "nilo.val.mustString" : "nilo.val.mustObject", { op: opName(name), key: opField(key) }));
  }
}

type Role = "node" | "near node" | "source node" | "target node";
const ROLE_KEY: Record<Role, MessageKey> = {
  node: "nilo.val.role.node",
  "near node": "nilo.val.role.near",
  "source node": "nilo.val.role.source",
  "target node": "nilo.val.role.target",
};

class Working {
  nodes: StudioNiloNode[];
  edges: StudioNiloGraph["edges"];
  refs = new Map<string, string>();
  usedRefs = new Set<string>();

  constructor(graph: StudioNiloGraph) {
    this.nodes = structuredClone(graph.nodes);
    this.edges = structuredClone(graph.edges);
  }

  find(id: string): StudioNiloNode | undefined {
    // `ref:<ref>` is the validator's private spelling of a new node; an op may
    // only reach it through its ref, or validating and applying would disagree.
    if (id.startsWith("ref:")) return undefined;
    const direct = this.nodes.find((n) => n.id === id);
    if (direct) return direct;
    const synthetic = this.refs.get(id);
    return synthetic ? this.nodes.find((n) => n.id === synthetic) : undefined;
  }

  need(id: string, role: Role = "node"): StudioNiloNode {
    const node = this.find(id);
    if (!node) throw new Fail("unknown_node", tr("nilo.val.unknownNode", { role: tr(ROLE_KEY[role] ?? "nilo.val.role.node"), id }));
    return node;
  }
}

function checkLabel(label: string): string {
  const trimmed = label.trim();
  if (len(trimmed) < 1 || len(trimmed) > LIMITS.labelMax) throw new Fail("field_invalid", tr("nilo.val.label", { max: LIMITS.labelMax }));
  return trimmed;
}

function checkConfig(type: string, config: Record<string, unknown>) {
  const editable = isCatalogType(type) ? EDITABLE[type] : [];
  for (const key of Object.keys(config)) {
    if ((NILO_FORBIDDEN_FIELDS as readonly string[]).includes(key) || !editable.includes(key)) throw new Fail("field_not_editable", tr("nilo.val.notEditable", { key: fieldName(key), type: typeName(type) }));
  }
  for (const [key, value] of Object.entries(config)) {
    if (key === "roleId" || key === "skillId" || key === "gateId") {
      if (typeof value !== "string" || !ID_FIELD_RE.test(value) || len(value) > LIMITS.idFieldMax) {
        throw new Fail("field_invalid", tr("nilo.val.idField", { key: fieldName(key), max: LIMITS.idFieldMax }));
      }
    } else if (key === "systemPrompt" || key === "checklist" || key === "approvalLabel") {
      const limit = key === "systemPrompt" ? LIMITS.systemPromptMax : key === "checklist" ? LIMITS.checklistMax : LIMITS.approvalLabelMax;
      if (typeof value !== "string" || len(value) > limit) throw new Fail("field_invalid", tr("nilo.val.text", { key: fieldName(key), limit }));
    } else if (key === "emits" || key === "consumes") {
      const ok =
        Array.isArray(value) &&
        value.length <= LIMITS.signalListMax &&
        value.every((s) => typeof s === "string" && len(s) >= 1 && len(s) <= LIMITS.signalMax);
      if (!ok) throw new Fail("field_invalid", tr("nilo.val.signals", { key: fieldName(key), max: LIMITS.signalListMax, len: LIMITS.signalMax }));
    }
  }
}

const SIDE_KEY = { in: "nilo.side.in", out: "nilo.side.out" } as const satisfies Record<"in" | "out", MessageKey>;

function pickPort(node: StudioNiloNode, side: "in" | "out", requested: string | undefined): string {
  const ports = catalogPorts(node.type, side);
  if (requested === undefined) {
    if (!ports.length) throw new Fail("bad_port", tr("nilo.val.noPort", { label: node.label, side: tr(SIDE_KEY[side]) }));
    return ports[0];
  }
  if (!ports.includes(requested)) throw new Fail("bad_port", tr("nilo.val.noPortNamed", { label: node.label, side: tr(SIDE_KEY[side]), port: requested }));
  return requested;
}

const edgeKey = (e: { source: string; sourceHandle: string; target: string; targetHandle: string }) =>
  [e.source, e.sourceHandle, e.target, e.targetHandle].join("\u0000");

function addNodeOp(w: Working, op: Record<string, unknown>) {
  const ref = op.ref as string;
  if (!REF_RE.test(ref) || w.usedRefs.has(ref) || w.nodes.some((n) => n.id === ref || n.id === `ref:${ref}`)) {
    throw new Fail("bad_ref", tr("nilo.val.badRef", { ref }));
  }
  const type = op.type as string;
  if (!isCatalogType(type)) throw new Fail("unknown_type", tr("nilo.val.unknownType", { type }));
  const label = checkLabel(op.label as string);
  const config = (op.config ?? {}) as Record<string, unknown>;
  checkConfig(type, config);
  if (op.near !== undefined) w.need(op.near as string, "near node");
  if (w.nodes.length + 1 > LIMITS.maxNodes) throw new Fail("graph_limit", tr("nilo.val.maxNodes", { max: LIMITS.maxNodes }));
  const id = `ref:${ref}`;
  w.refs.set(ref, id);
  w.usedRefs.add(ref);
  w.nodes.push({ id, type, label, config: structuredClone(config) as StudioNiloConfig });
}

function updateNodeOp(w: Working, op: Record<string, unknown>) {
  const node = w.need(op.id as string);
  const config = (op.config ?? {}) as Record<string, unknown>;
  if (op.label === undefined && Object.keys(config).length === 0) {
    throw new Fail("empty_update", tr("nilo.val.emptyUpdate"));
  }
  const label = op.label !== undefined ? checkLabel(op.label as string) : undefined;
  checkConfig(node.type, config);
  if (label !== undefined) node.label = label;
  node.config = { ...node.config, ...(structuredClone(config) as StudioNiloConfig) };
}

function removeNodeOp(w: Working, op: Record<string, unknown>) {
  const node = w.need(op.id as string);
  w.nodes = w.nodes.filter((n) => n !== node);
  w.edges = w.edges.filter((e) => e.source !== node.id && e.target !== node.id);
  for (const [ref, id] of w.refs) if (id === node.id) w.refs.delete(ref);
}

function connectOp(w: Working, op: Record<string, unknown>) {
  const src = w.need(op.from as string, "source node");
  const dst = w.need(op.to as string, "target node");
  if (src === dst) throw new Fail("self_loop", tr("nilo.val.selfLoop", { label: src.label }));
  const sourceHandle = pickPort(src, "out", op.fromPort as string | undefined);
  if (!catalogPorts(dst.type, "in").length) throw new Fail("no_input_port", tr("nilo.val.noInput", { label: dst.label }));
  const targetHandle = pickPort(dst, "in", op.toPort as string | undefined);
  const edge = { source: src.id, sourceHandle, target: dst.id, targetHandle };
  if (w.edges.some((e) => edgeKey(e) === edgeKey(edge))) throw new Fail("duplicate_edge", tr("nilo.val.duplicate", { from: src.label, to: dst.label }));
  if (w.edges.length + 1 > LIMITS.maxEdges) throw new Fail("graph_limit", tr("nilo.val.maxEdges", { max: LIMITS.maxEdges }));
  w.edges.push(edge);
}

function disconnectOp(w: Working, op: Record<string, unknown>) {
  const src = w.need(op.from as string, "source node");
  const dst = w.need(op.to as string, "target node");
  const edge = {
    source: src.id,
    sourceHandle: pickPort(src, "out", op.fromPort as string | undefined),
    target: dst.id,
    targetHandle: pickPort(dst, "in", op.toPort as string | undefined),
  };
  const keep = w.edges.filter((e) => edgeKey(e) !== edgeKey(edge));
  if (keep.length === w.edges.length) throw new Fail("edge_not_found", tr("nilo.val.notConnected", { from: src.label, to: dst.label }));
  w.edges = keep;
}

const HANDLERS: Record<string, (w: Working, op: Record<string, unknown>) => void> = {
  addNode: addNodeOp,
  updateNode: updateNodeOp,
  removeNode: removeNodeOp,
  connect: connectOp,
  disconnect: disconnectOp,
};

export function validateOps(graph: StudioNiloGraph, ops: unknown[]): ValidationResult {
  if (ops.length > LIMITS.maxOps) {
    return { ok: false, errors: [{ index: LIMITS.maxOps, code: "too_many_ops", message: tr("nilo.val.tooMany", { max: LIMITS.maxOps }) }] };
  }
  const work = new Working(graph);
  for (const [index, op] of ops.entries()) {
    try {
      const name = isPlainObject(op) ? op.op : undefined;
      if (typeof name !== "string" || !Object.hasOwn(SHAPES, name)) {
        throw new Fail("unknown_op", typeof name === "string" ? tr("nilo.val.unknownOp", { name }) : tr("nilo.val.notObject"));
      }
      checkShape(op as Record<string, unknown>, name);
      HANDLERS[name](work, op as Record<string, unknown>);
    } catch (err) {
      if (err instanceof Fail) return { ok: false, errors: [{ index, code: err.code, message: err.message }] };
      throw err;
    }
  }
  return { ok: true, graph: { nodes: work.nodes, edges: work.edges } };
}

/* ── materialise ─────────────────────────────────────────────────────────── */

const COL = 280;
const ROW = 120;
const SKILL_DROP = 160;
const NEAR = 40;

const defaultNewId = () => crypto.randomUUID().slice(0, 8);

const isConnectionPiece = (type: NodeType) => type === "skill" || type === "mcp" || type === "tool";

function place(nodes: HarnessNode[], anchor: { x: number; y: number } | undefined, type: NodeType) {
  let x: number;
  let y: number;
  if (anchor) {
    x = isConnectionPiece(type) ? anchor.x : anchor.x + COL;
    y = isConnectionPiece(type) ? anchor.y + SKILL_DROP : anchor.y;
  } else if (nodes.length === 0) {
    x = 0;
    y = 0;
  } else {
    x = Math.max(...nodes.map((n) => n.position.x)) + COL;
    y = Math.min(...nodes.map((n) => n.position.y));
  }
  while (nodes.some((n) => Math.abs(n.position.x - x) < NEAR && Math.abs(n.position.y - y) < NEAR)) y += ROW;
  return { x, y };
}

/** Assumes `ops` already passed `validateOps` against these nodes and edges. */
export function materializeOps(
  nodes: HarnessNode[],
  edges: HarnessEdge[],
  ops: Op[],
  opts: { newId?: () => string } = {},
): { nodes: HarnessNode[]; edges: HarnessEdge[]; refToId: Record<string, string> } {
  const newId = opts.newId ?? defaultNewId;
  let outNodes = nodes.map((n) => ({ ...n, position: { ...n.position }, data: { ...n.data } }));
  let outEdges = edges.map((e) => ({ ...e }));
  const refs = new Map<string, string>();
  const resolve = (id: string) => refs.get(id) ?? id;
  const positionOf = (id: string | undefined) => {
    if (id === undefined) return undefined;
    return outNodes.find((n) => n.id === resolve(id))?.position;
  };

  const anchorFor = (op: Extract<Op, { op: "addNode" }>) => {
    const near = positionOf(op.near);
    if (near) return near;
    const connects = ops.filter((o): o is Extract<Op, { op: "connect" }> => o.op === "connect");
    const candidates = isConnectionPiece(op.type)
      ? connects.filter((c) => c.from === op.ref).map((c) => c.to)
      : connects.filter((c) => c.to === op.ref).map((c) => c.from);
    for (const id of candidates) {
      const p = positionOf(id);
      if (p) return p;
    }
    return undefined;
  };

  for (const op of ops) {
    if (op.op === "addNode") {
      const template = NODE_TEMPLATES.find((t) => t.type === op.type)!;
      const id = `${op.type}-${newId()}`;
      refs.set(op.ref, id);
      outNodes.push({
        id,
        type: op.type,
        position: place(outNodes, anchorFor(op), op.type),
        data: { ...structuredClone(template.defaultData), ...structuredClone(op.config ?? {}), label: op.label.trim() } as NodeData,
      });
    } else if (op.op === "updateNode") {
      const id = resolve(op.id);
      outNodes = outNodes.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, ...structuredClone(op.config ?? {}), ...(op.label !== undefined ? { label: op.label.trim() } : {}) } } : n,
      );
    } else if (op.op === "removeNode") {
      const id = resolve(op.id);
      outNodes = outNodes.filter((n) => n.id !== id);
      outEdges = outEdges.filter((e) => e.source !== id && e.target !== id);
    } else {
      const source = outNodes.find((n) => n.id === resolve(op.from));
      const target = outNodes.find((n) => n.id === resolve(op.to));
      if (!source || !target) continue;
      const sourceHandle = findPort(source.type, "out", op.fromPort)?.id ?? "out";
      const targetHandle = findPort(target.type, "in", op.toPort)?.id ?? "in";
      if (op.op === "connect") {
        const edge = edgeForConnection(source, { source: source.id, target: target.id, sourceHandle, targetHandle });
        if (!outEdges.some((e) => sameWire(e, edge, outNodes))) outEdges.push(edge);
      } else {
        outEdges = outEdges.filter(
          (e) =>
            !(
              e.source === source.id &&
              e.target === target.id &&
              (e.sourceHandle ?? findPort(source.type, "out")?.id) === sourceHandle &&
              (e.targetHandle ?? findPort(target.type, "in")?.id) === targetHandle
            ),
        );
      }
    }
  }
  return { nodes: outNodes, edges: outEdges, refToId: Object.fromEntries(refs) };
}

/* ── describe & mark ─────────────────────────────────────────────────────── */

export interface OpLine {
  glyph: "+" | "~" | "−" | "→" | "×";
  text: string;
  nodeId?: string;
}

const typeLabel = (type: string) => word("nilo.type", type, NODE_TEMPLATES.find((t) => t.type === type)?.label ?? type);
const typeName = typeLabel;

export function describeOps(ops: Op[], graph: StudioNiloGraph): OpLine[] {
  const known = new Map<string, { label: string; type: string }>(graph.nodes.map((n) => [n.id, { label: n.label, type: n.type }]));
  const label = (id: string) => known.get(id)?.label ?? id;
  const wire = (from: string, fromPort: string | undefined, to: string) => {
    const src = known.get(from);
    const multi = src && isCatalogType(src.type) && PORTS[src.type as CatalogType].out.length > 1;
    const port = multi ? ` ${word("nilo.port", fromPort ?? PORTS[src.type as CatalogType].out[0].id)}` : "";
    return `${label(from)}${port} → ${label(to)}`;
  };

  const lines: OpLine[] = [];
  for (const op of ops) {
    if (op.op === "addNode") {
      known.set(op.ref, { label: op.label.trim(), type: op.type });
      lines.push({ glyph: OP_RULES.addNode.glyph, text: tr("nilo.line.node", { type: typeLabel(op.type), label: op.label.trim() }) });
    } else if (op.op === "updateNode") {
      const parts = [...(op.label !== undefined ? [tr("nilo.line.retitled", { label: op.label.trim() })] : []), ...Object.keys(op.config ?? {}).map(fieldName)];
      lines.push({ glyph: OP_RULES.updateNode.glyph, text: `${label(op.id)} · ${parts.join(", ")}`, nodeId: graph.nodes.some((n) => n.id === op.id) ? op.id : undefined });
    } else if (op.op === "removeNode") {
      lines.push({ glyph: OP_RULES.removeNode.glyph, text: tr("nilo.line.node", { type: typeLabel(known.get(op.id)?.type ?? ""), label: label(op.id) }) });
    } else if (op.op === "connect") {
      lines.push({ glyph: OP_RULES.connect.glyph, text: wire(op.from, op.fromPort, op.to) });
    } else {
      lines.push({ glyph: OP_RULES.disconnect.glyph, text: wire(op.from, op.fromPort, op.to) });
    }
  }
  return lines;
}

export function diffMarks(before: HarnessNode[], after: HarnessNode[]): Record<string, "added" | "changed"> {
  const prior = new Map(before.map((n) => [n.id, n]));
  const marks: Record<string, "added" | "changed"> = {};
  for (const node of after) {
    const old = prior.get(node.id);
    if (!old) {
      marks[node.id] = "added";
      continue;
    }
    const keys = isCatalogType(node.type) ? EDITABLE[node.type] : [];
    const differs =
      old.data.label !== node.data.label || keys.some((k) => JSON.stringify(old.data[k]) !== JSON.stringify(node.data[k]));
    if (differs) marks[node.id] = "changed";
  }
  return marks;
}
