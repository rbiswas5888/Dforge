// @ts-check
/**
 * Design patch schemas: the one vocabulary for changes from MCP agents,
 * in-app agents and bulk operations. Operations describe changes to the
 * existing `.dforge` document model; there is no second format.
 *
 * Ids: an operation that creates something may name it with `ref`
 * ("$header"). Later operations in the same patch can use "$header" wherever
 * a node, page or token id is expected.
 */
import { z } from 'zod';

/** Node types the document model, renderer and compiler support. */
export const NODE_TYPES = ['frame', 'group', 'text', 'rectangle', 'ellipse', 'line', 'arrow', 'polygon', 'star', 'image', 'vector', 'boolean_group', 'button'];

const id = z.string().min(1).max(200);
const ref = z.string().regex(/^\$[A-Za-z0-9_-]{1,60}$/, 'A ref looks like "$name"');
const finite = z.number().finite();
/** Free-form node properties, size-limited. Structure keys are refused (use the structural operations). */
const STRUCTURE_KEYS = ['id', 'type', 'parentId', 'childIds', 'children'];
const props = z.record(z.string(), z.unknown())
  .refine(o => !STRUCTURE_KEYS.some(k => k in o), { message: `Use reparent_node, group_nodes or create_node to change ${STRUCTURE_KEYS.join(', ')}` })
  .refine(o => JSON.stringify(o).length <= 200_000, { message: 'Properties are larger than 200 KB' });

/** Triggers and actions the prototype player runs (src/engine/prototype.js). */
export const TRIGGERS = ['click', 'tap', 'hover', 'while_hovering', 'press', 'while_pressing', 'drag', 'after_delay', 'key_press', 'mouse_enter', 'mouse_leave'];
export const ACTIONS = ['navigate', 'back', 'open_overlay', 'close_overlay', 'swap_overlay', 'scroll_to', 'change_to', 'url'];

export const OPERATION_SCHEMAS = {
  create_page: z.object({ type: z.literal('create_page'), ref: ref.optional(), name: z.string().min(1).max(200), route: z.string().max(200).optional() }),
  create_node: z.object({
    type: z.literal('create_node'),
    ref: ref.optional(),
    nodeType: z.enum(NODE_TYPES),
    pageId: id.optional(),
    parentId: id.nullable().optional(),
    name: z.string().max(200).optional(),
    props: props.optional()
  }),
  update_node: z.object({ type: z.literal('update_node'), nodeId: id, changes: props }),
  move_node: z.object({ type: z.literal('move_node'), nodeId: id, x: finite, y: finite }),
  resize_node: z.object({ type: z.literal('resize_node'), nodeId: id, width: finite.positive(), height: finite.positive() }),
  rename_node: z.object({ type: z.literal('rename_node'), nodeId: id, name: z.string().min(1).max(200) }),
  duplicate_node: z.object({ type: z.literal('duplicate_node'), nodeId: id, ref: ref.optional(), offset: finite.optional() }),
  delete_node: z.object({ type: z.literal('delete_node'), nodeId: id }),
  /** x/y: position inside the new parent; by default the layer stays where it is on the canvas. */
  reparent_node: z.object({ type: z.literal('reparent_node'), nodeId: id, parentId: id.nullable(), x: finite.optional(), y: finite.optional() }),
  group_nodes: z.object({ type: z.literal('group_nodes'), nodeIds: z.array(id).min(2).max(500), name: z.string().max(200).optional(), ref: ref.optional() }),
  ungroup_nodes: z.object({ type: z.literal('ungroup_nodes'), nodeId: id }),
  update_layout: z.object({
    type: z.literal('update_layout'),
    nodeId: id,
    layout: z.object({
      mode: z.enum(['none', 'stack-vertical', 'stack-horizontal', 'wrap']).optional(),
      gap: finite.min(0).optional(),
      paddingTop: finite.min(0).optional(), paddingRight: finite.min(0).optional(),
      paddingBottom: finite.min(0).optional(), paddingLeft: finite.min(0).optional(),
      alignItems: z.string().max(40).optional(), justifyContent: z.string().max(40).optional()
    }).strict()
  }),
  update_constraints: z.object({
    type: z.literal('update_constraints'),
    nodeId: id,
    constraints: z.object({
      horizontal: z.enum(['left', 'right', 'left-right', 'center', 'scale']).optional(),
      vertical: z.enum(['top', 'bottom', 'top-bottom', 'center', 'scale']).optional()
    }).strict()
  }),
  create_interaction: z.object({
    type: z.literal('create_interaction'),
    nodeId: id,
    targetId: id.nullable().optional(),
    trigger: z.enum(TRIGGERS).default('click'),
    action: z.enum(ACTIONS).default('navigate'),
    animation: z.string().max(40).optional(),
    url: z.string().url().max(2000).optional()
  }),
  delete_interaction: z.object({ type: z.literal('delete_interaction'), nodeId: id, interactionId: id }),
  create_token: z.object({
    type: z.literal('create_token'),
    ref: ref.optional(),
    groupId: id,
    name: z.string().min(1).max(200),
    tokenType: z.enum(['color', 'spacing', 'radius', 'typography', 'shadow', 'opacity', 'number', 'string']),
    value: z.union([z.string().max(2000), finite])
  }),
  update_token: z.object({ type: z.literal('update_token'), tokenId: id, value: z.union([z.string().max(2000), finite]) }),
  delete_token: z.object({ type: z.literal('delete_token'), tokenId: id }),
  apply_token_to_node: z.object({
    type: z.literal('apply_token_to_node'),
    nodeId: id,
    tokenId: id,
    property: z.enum(['fill', 'stroke', 'text-color'])
  })
};

const [first, ...rest] = Object.values(OPERATION_SCHEMAS);
export const OperationSchema = z.discriminatedUnion('type', [first, ...rest]);

/**
 * How risky each operation is. "destructive" operations need explicit
 * approval: they remove work, or change something used across the file.
 */
export const OPERATION_RISK = {
  delete_node: 'destructive',
  delete_interaction: 'destructive',
  delete_token: 'destructive',
  update_token: 'destructive', // a global token change restyles every layer that uses it
  ungroup_nodes: 'safe'
};
export const riskOf = op => OPERATION_RISK[op.type] || 'safe';

/** Deleting more than this many layers in one patch counts as a bulk removal. */
export const BULK_DELETE_LIMIT = 10;

export const PatchSchema = z.object({
  /** Client-chosen id; retrying with the same id never applies the patch twice. */
  patchId: z.string().regex(/^[A-Za-z0-9_.:-]{6,120}$/, 'patchId: 6–120 letters, digits, _ . : -'),
  projectId: z.string().min(1).max(200),
  /** The document version the operations were planned against. */
  baseVersion: z.number().int().min(0),
  description: z.string().max(500).optional(),
  operations: z.array(OperationSchema).min(1).max(2000)
});

/** Readable messages from a Zod error, with the operation index. */
export function describeZodError(error) {
  return error.issues.slice(0, 20).map(i => `${i.path.join('.') || '(patch)'}: ${i.message}`);
}
