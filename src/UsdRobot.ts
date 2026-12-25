import * as BABYLON from 'babylonjs';
import { Joint, JointType } from './Joint';
import { Link } from './Link';
import { Robot } from './Robot';
import { Visual } from './Visual';

export type UsdMetadataValue = boolean | number | string | readonly number[] | readonly string[];

/** Versioned metadata extracted from the same composed stage as the imported meshes. */
export interface UsdSceneMetadata {
    version: 1;
    stage: {
        upAxis: string;
        metersPerUnit: number;
        kilogramsPerUnit: number;
        timeCodesPerSecond: number;
        authoredMetadata: readonly string[];
    };
    prims: readonly UsdPrimMetadata[];
}

export interface UsdPrimMetadata {
    path: string;
    parentPath: string;
    typeName: string;
    appliedSchemas: readonly string[];
    nodeId?: number;
    worldTransform?: readonly number[];
    attributes: Record<string, UsdMetadataValue>;
    relationships: Record<string, readonly string[]>;
}

export interface UsdRobotAssets {
    container: BABYLON.AssetContainer;
    root: BABYLON.TransformNode;
    nodesById: ReadonlyMap<number, BABYLON.TransformNode>;
    metadata: UsdSceneMetadata;
}

export interface UsdRobotDiagnostic {
    primPath: string;
    property?: string;
    message: string;
}

export interface UsdRosContext {
    namespace: string;
    tfNamespace: string;
    domainId?: number;
    parentFrame: string;
}

interface Edge {
    prim: UsdPrimMetadata;
    body0: string;
    body1: string;
    type?: JointType;
}

interface JointPlan {
    edge: Edge;
    parent: string;
    child: string;
    parentFrame: BABYLON.Matrix;
    childFrame: BABYLON.Matrix;
    axis: BABYLON.Vector3;
    position: number;
    reversed: boolean;
}

const tolerance = 1e-4;

function numberAttribute(prim: UsdPrimMetadata, name: string, fallback: number): number {
    const value = prim.attributes[name];
    if (value === undefined) return fallback;
    if (value === 'inf') return Infinity;
    if (value === '-inf') return -Infinity;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${prim.path}.${name} must be a number.`);
    }
    return value;
}

function booleanAttribute(prim: UsdPrimMetadata, name: string, fallback: boolean): boolean {
    const value = prim.attributes[name];
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') throw new Error(`${prim.path}.${name} must be a boolean.`);
    return value;
}

function tuple(prim: UsdPrimMetadata, name: string, fallback: readonly number[]): readonly number[] {
    const value = prim.attributes[name];
    if (value === undefined) return fallback;
    if (!Array.isArray(value) || value.length !== fallback.length ||
        !value.every(component => typeof component === 'number' && Number.isFinite(component))) {
        throw new Error(`${prim.path}.${name} has an invalid transform.`);
    }
    return value;
}

function frame(prim: UsdPrimMetadata, endpoint: number): BABYLON.Matrix {
    const position = tuple(prim, `physics:localPos${endpoint}`, [0, 0, 0]);
    const rotation = BABYLON.Quaternion.FromArray(tuple(prim, `physics:localRot${endpoint}`, [0, 0, 0, 1]));
    if (Math.abs(rotation.length() - 1) > tolerance) {
        throw new Error(`${prim.path}.physics:localRot${endpoint} must be a unit quaternion.`);
    }
    return BABYLON.Matrix.Compose(BABYLON.Vector3.One(), rotation, BABYLON.Vector3.FromArray(position));
}

function bodyMatrix(prim: UsdPrimMetadata): BABYLON.Matrix {
    if (!prim.worldTransform || prim.worldTransform.length !== 16 ||
        !prim.worldTransform.every(Number.isFinite)) {
        throw new Error(`${prim.path} has no valid composed world transform.`);
    }
    const matrix = BABYLON.Matrix.FromArray(prim.worldTransform);
    const scale = BABYLON.Vector3.One();
    const rotation = BABYLON.Quaternion.Identity();
    const translation = BABYLON.Vector3.Zero();
    if (!matrix.decompose(scale, rotation, translation) ||
        !BABYLON.Matrix.Compose(BABYLON.Vector3.One(), rotation, translation).equalsWithEpsilon(matrix, tolerance)) {
        throw new Error(`${prim.path}: kinematic bodies must have rigid transforms (no scale or shear).`);
    }
    return matrix;
}

function jointType(prim: UsdPrimMetadata): JointType | undefined {
    switch (prim.typeName) {
        case 'PhysicsFixedJoint': return JointType.Fixed;
        case 'PhysicsPrismaticJoint': return JointType.Prismatic;
        case 'PhysicsRevoluteJoint':
            return numberAttribute(prim, 'physics:lowerLimit', -Infinity) === -Infinity &&
                numberAttribute(prim, 'physics:upperLimit', Infinity) === Infinity
                ? JointType.Continuous : JointType.Revolute;
        default: return undefined;
    }
}

function endpoint(prim: UsdPrimMetadata, index: number): string {
    const targets = prim.relationships[`physics:body${index}`] ?? [];
    if (targets.length > 1) {
        throw new Error(`${prim.path}.physics:body${index} must target at most one body.`);
    }
    return targets[0] ?? '';
}

function resetNode(node: BABYLON.TransformNode, matrix: BABYLON.Matrix): void {
    node.position.setAll(0);
    node.rotation.setAll(0);
    node.rotationQuaternion = BABYLON.Quaternion.Identity();
    node.scaling.setAll(1);
    node.setPreTransformMatrix(matrix);
}

function inferPosition(plan: JointPlan, worlds: ReadonlyMap<string, BABYLON.Matrix>): number {
    const parentWorld = worlds.get(plan.parent) ?? BABYLON.Matrix.Identity();
    const childWorld = worlds.get(plan.child)!;
    // Babylon uses row-vector matrices: F_child * W_child = Motion * F_parent * W_parent.
    const motion = plan.childFrame.multiply(childWorld)
        .multiply(BABYLON.Matrix.Invert(plan.parentFrame.multiply(parentWorld)));
    const scale = BABYLON.Vector3.One();
    const rotation = BABYLON.Quaternion.Identity();
    const translation = BABYLON.Vector3.Zero();
    if (!motion.decompose(scale, rotation, translation)) {
        throw new Error(`${plan.edge.prim.path}: cannot recover the authored joint pose.`);
    }
    let position = 0;
    let expected = BABYLON.Matrix.Identity();
    if (plan.edge.type === JointType.Prismatic) {
        position = BABYLON.Vector3.Dot(translation, plan.axis);
        expected = BABYLON.Matrix.Translation(plan.axis.x * position, plan.axis.y * position, plan.axis.z * position);
    } else if (plan.edge.type !== JointType.Fixed) {
        const projected = rotation.x * plan.axis.x + rotation.y * plan.axis.y + rotation.z * plan.axis.z;
        position = 2 * Math.atan2(projected, rotation.w);
        if (position > Math.PI) position -= 2 * Math.PI;
        if (position < -Math.PI) position += 2 * Math.PI;
        expected = BABYLON.Matrix.RotationAxis(plan.axis, position);
    }
    if (!expected.equalsWithEpsilon(motion, tolerance)) {
        throw new Error(`${plan.edge.prim.path}: authored body poses disagree with the joint attachment frames.`);
    }
    return plan.reversed ? -position : position;
}

class ImportedVisual extends Visual {
    public override setEnabled(enabled: boolean): void {
        this.geometry?.meshes?.forEach(mesh => mesh.setEnabled(enabled));
    }

    public override isEnabled(): boolean {
        return this.geometry?.meshes?.some(mesh => mesh.isEnabled()) ?? false;
    }
}

/** Read-only stage ownership plus forward kinematics; not a physics simulator or ROS client. */
export class UsdRobot extends Robot {
    public readonly diagnostics: UsdRobotDiagnostic[] = [];
    public readonly frames = new Map<string, BABYLON.TransformNode>();
    public readonly constraints: UsdPrimMetadata[] = [];
    public readonly contexts = new Map<string, UsdRosContext>();
    public readonly frameIds = new Map<string, { id: string; static: boolean }>();
    private readonly createdNodes: BABYLON.TransformNode[] = [];
    private readonly authoredPositions = new Map<Joint, number>();
    private disposed = false;

    private constructor(private readonly assets: UsdRobotAssets) {
        super();
        this.materials.clear();
        this.name = assets.root.name;
        this.transform = assets.root;
    }

    public static fromAssets(assets: UsdRobotAssets): UsdRobot {
        const { metadata, nodesById, root } = assets;
        if (metadata.version !== 1) throw new Error('Unsupported USD semantic metadata version.');
        const stage = metadata.stage;
        if (stage.upAxis !== 'Z' || stage.metersPerUnit !== 1 ||
            stage.kilogramsPerUnit !== 1 || stage.timeCodesPerSecond !== 1 ||
            ['upAxis', 'metersPerUnit', 'kilogramsPerUnit', 'timeCodesPerSecond']
                .some(name => !stage.authoredMetadata.includes(name))) {
            throw new Error('REP-0158 requires explicitly authored Z-up, metersPerUnit=1, kilogramsPerUnit=1 and timeCodesPerSecond=1.');
        }
        if (root.isDisposed() || root.getScene() !== assets.container.scene || !root.getScene().useRightHandedSystem) {
            throw new Error('USD robotics requires an imported root and container in the same right-handed scene.');
        }
        const robot = new UsdRobot(assets);
        const prims = new Map<string, UsdPrimMetadata>();
        const nodes = new Map<string, BABYLON.TransformNode>();
        for (const prim of metadata.prims) {
            if (prims.has(prim.path)) throw new Error(`Duplicate USD prim path ${prim.path}.`);
            prims.set(prim.path, prim);
            if (prim.nodeId !== undefined) {
                const node = nodesById.get(prim.nodeId);
                if (!node || node.getScene() !== root.getScene()) {
                    throw new Error(`Missing imported transform for ${prim.path} (node ${prim.nodeId}).`);
                }
                nodes.set(prim.path, node);
            }
        }
        const resolveContext = (path: string): UsdRosContext => {
            const cached = robot.contexts.get(path);
            if (cached) return cached;
            const prim = prims.get(path);
            const inherited = prim && prim.parentPath !== path && prims.has(prim.parentPath)
                ? resolveContext(prim.parentPath) : { namespace: '', tfNamespace: '', parentFrame: 'world' };
            const context = { ...inherited };
            if (prim?.appliedSchemas.includes('RosContextAPI')) {
                const namespace = prim.attributes['ros:context:namespace'];
                if (namespace !== undefined) {
                    if (typeof namespace !== 'string' || (namespace !== '' && namespace !== '/' &&
                        (namespace.endsWith('/') || namespace.replace(/^\//, '').split('/')
                            .some(segment => !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(segment))))) {
                        throw new Error(`${path}.ros:context:namespace is invalid.`);
                    }
                    context.namespace = namespace.startsWith('/')
                        ? namespace === '/' ? '' : namespace
                        : namespace ? `${inherited.namespace}/${namespace}` : inherited.namespace;
                }
                const domainId = prim.attributes['ros:context:domain_id'];
                if (domainId !== undefined) {
                    if (typeof domainId !== 'number' || !Number.isInteger(domainId) || domainId < 0) {
                        throw new Error(`${path}.ros:context:domain_id must be a nonnegative integer.`);
                    }
                    context.domainId = domainId;
                }
                const ancestorContext = [...robot.contexts.keys()].some(ancestor =>
                    path.startsWith(`${ancestor}/`) && prims.get(ancestor)?.appliedSchemas.includes('RosContextAPI'));
                if (!ancestorContext) {
                    context.tfNamespace = context.namespace;
                    const parentFrame = prim.attributes['ros:context:parent_frame'];
                    if (parentFrame !== undefined && typeof parentFrame !== 'string') {
                        throw new Error(`${path}.ros:context:parent_frame must be a string.`);
                    }
                    context.parentFrame = parentFrame ?? 'world';
                }
            }
            robot.contexts.set(path, context);
            return context;
        };
        for (const prim of prims.values()) resolveContext(prim.path);
        const edges: Edge[] = [];
        const bodyPaths = new Set<string>();
        for (const prim of prims.values()) {
            if (prim.appliedSchemas.includes('PhysicsRigidBodyAPI')) bodyPaths.add(prim.path);
            if (prim.typeName.startsWith('Physics') && prim.typeName.endsWith('Joint')) {
                if (!booleanAttribute(prim, 'physics:jointEnabled', true)) {
                    robot.diagnostics.push({ primPath: prim.path, property: 'physics:jointEnabled',
                        message: 'Disabled joint is retained as an inspect-only constraint.' });
                    robot.constraints.push(prim);
                    continue;
                }
                const edge = { prim, body0: endpoint(prim, 0), body1: endpoint(prim, 1), type: jointType(prim) };
                if (!edge.body0 && !edge.body1) {
                    throw new Error(`${prim.path} has no body endpoints.`);
                }
                for (const path of [edge.body0, edge.body1]) {
                    if (path) bodyPaths.add(path);
                }
                edges.push(edge);
            }
            if (prim.appliedSchemas.includes('RosFrameAPI')) {
                const node = nodes.get(prim.path);
                if (!node) throw new Error(`${prim.path}: ROS frame has no imported transform.`);
                robot.frames.set(prim.path, node);
                const id = prim.attributes['ros:frame:id'] ?? prim.path.substring(prim.path.lastIndexOf('/') + 1);
                if (typeof id !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(id)) {
                    throw new Error(`${prim.path}.ros:frame:id is invalid.`);
                }
                robot.frameIds.set(prim.path, { id, static: booleanAttribute(prim, 'ros:frame:static', true) });
            }
            for (const property of Object.keys(prim.attributes)) {
                if (property.startsWith('ros:') && property !== 'ros:joint:name' &&
                    !property.startsWith('ros:context:') && !property.startsWith('ros:frame:')) {
                    robot.diagnostics.push({ primPath: prim.path, property,
                        message: 'ROS metadata is retained for inspection; no ROS interfaces or controllers are executed.' });
                }
                if (/^(mjc|mujoco|physx|isaac|newton):/.test(property)) {
                    robot.diagnostics.push({ primPath: prim.path, property,
                        message: 'Vendor simulation feature is not implemented; no mimic or dynamics behavior is inferred.' });
                }
            }
        }
        const worlds = new Map<string, BABYLON.Matrix>();
        for (const path of bodyPaths) {
            const prim = prims.get(path);
            if (!prim || !nodes.has(path)) throw new Error(`Joint body ${path} has no imported transform.`);
            worlds.set(path, bodyMatrix(prim));
        }
        const adjacency = new Map<string, Edge[]>();
        for (const path of bodyPaths) adjacency.set(path, []);
        for (const edge of edges) {
            for (const path of [edge.body0, edge.body1]) {
                if (path) adjacency.get(path)!.push(edge);
            }
        }
        const unvisited = new Set(bodyPaths);
        const plans: JointPlan[] = [];
        const readOnlyPaths = new Set<string>();
        while (unvisited.size) {
            const seed = unvisited.values().next().value!;
            const component = new Set<string>();
            const componentEdges = new Set<Edge>();
            const queue = [seed];
            for (let index = 0; index < queue.length; index++) {
                const path = queue[index];
                if (component.has(path)) continue;
                component.add(path);
                unvisited.delete(path);
                for (const edge of adjacency.get(path)!) {
                    componentEdges.add(edge);
                    const other = edge.body0 === path ? edge.body1 : edge.body0;
                    if (other) queue.push(other);
                }
            }
            const roots = metadata.prims.filter(prim => prim.appliedSchemas.includes('PhysicsArticulationRootAPI') &&
                ([...component].some(path => path === prim.path || path.startsWith(`${prim.path}/`)) ||
                    [...componentEdges].some(edge => edge.prim.path === prim.path)));
            let unsafe = roots.length > 1;
            if (unsafe) robot.diagnostics.push({ primPath: roots[1].path,
                message: 'Multiple articulation roots in one kinematic component; the component is read-only.' });
            for (const group of assets.container.animationGroups) {
                if (group.targetedAnimations.some(animation => [...component].some(path => {
                    const node = nodes.get(path)!;
                    return animation.target === node ||
                        (animation.target instanceof BABYLON.Node && node.isDescendantOf(animation.target));
                }))) {
                    unsafe = true;
                    robot.diagnostics.push({ primPath: seed, property: 'xformOpOrder',
                        message: 'Animated kinematic body transforms are retained; their component is read-only.' });
                }
            }
            const worldEdges = [...componentEdges].filter(edge => !edge.body0 || !edge.body1);
            const rootBody = [...component].find(path => roots.some(prim => prim.path === path)) ??
                [...component].find(path => ![...componentEdges].some(edge => edge.body1 === path)) ?? seed;
            const visited = new Set<string>(worldEdges.length ? [] : [rootBody]);
            const spanning = worldEdges.length
                ? worldEdges.map(edge => ({ edge, parent: '', child: edge.body0 || edge.body1 }))
                : adjacency.get(rootBody)!.map(edge => ({ edge, parent: rootBody,
                    child: edge.body0 === rootBody ? edge.body1 : edge.body0 }));
            const processed = new Set<Edge>();
            for (let index = 0; index < spanning.length; index++) {
                const { edge, parent, child } = spanning[index];
                if (processed.has(edge)) continue;
                processed.add(edge);
                if (!child || visited.has(child) || !edge.type ||
                    booleanAttribute(edge.prim, 'physics:excludeFromArticulation', false)) {
                    robot.constraints.push(edge.prim);
                    unsafe = true;
                    robot.diagnostics.push({ primPath: edge.prim.path,
                        message: 'Loop closure, excluded articulation edge or unsupported joint: component is read-only.' });
                } else {
                    const reversed = parent !== edge.body0;
                    const axisName = edge.prim.attributes['physics:axis'] ?? 'X';
                    if (!['X', 'Y', 'Z'].includes(String(axisName))) {
                        throw new Error(`${edge.prim.path}.physics:axis must be X, Y or Z.`);
                    }
                    const plan: JointPlan = { edge, parent, child, reversed,
                        parentFrame: frame(edge.prim, reversed ? 1 : 0),
                        childFrame: frame(edge.prim, reversed ? 0 : 1),
                        axis: axisName === 'X' ? BABYLON.Axis.X : axisName === 'Y' ? BABYLON.Axis.Y : BABYLON.Axis.Z,
                        position: 0 };
                    plan.position = inferPosition(plan, worlds);
                    plans.push(plan);
                }
                if (child && !visited.has(child)) {
                    visited.add(child);
                    for (const next of adjacency.get(child)!) {
                        if (!processed.has(next)) spanning.push({ edge: next, parent: child,
                            child: next.body0 === child ? next.body1 : next.body0 });
                    }
                }
            }
            if (unsafe) for (const path of component) readOnlyPaths.add(path);
        }
        // Validate everything before changing the imported hierarchy or allocating kinematic nodes.
        for (const plan of plans) {
            const lower = numberAttribute(plan.edge.prim, 'physics:lowerLimit', -Infinity);
            const upper = numberAttribute(plan.edge.prim, 'physics:upperLimit', Infinity);
            if (lower > upper || lower === Infinity || upper === -Infinity) {
                throw new Error(`${plan.edge.prim.path}: invalid joint limits.`);
            }
            const name = plan.edge.prim.attributes['ros:joint:name'];
            if (name !== undefined && (typeof name !== 'string' || name.length === 0)) {
                throw new Error(`${plan.edge.prim.path}.ros:joint:name must be a nonempty string.`);
            }
        }
        for (const path of bodyPaths) {
            const node = nodes.get(path)!;
            if (!readOnlyPaths.has(path)) {
                node.parent = root;
                resetNode(node, worlds.get(path)!);
            }
            const link = new Link();
            link.name = path;
            link.transform = node;
            robot.links.set(path, link);
        }
        for (const plan of plans) {
            const { prim, type } = plan.edge;
            const joint = new Joint();
            joint.name = typeof prim.attributes['ros:joint:name'] === 'string'
                ? prim.attributes['ros:joint:name'] : prim.path.substring(prim.path.lastIndexOf('/') + 1);
            joint.type = type!;
            joint.axis = plan.axis.clone();
            const angular = type === JointType.Revolute || type === JointType.Continuous;
            joint.lowerLimit = numberAttribute(prim, 'physics:lowerLimit', -Infinity) * (angular ? Math.PI / 180 : 1);
            joint.upperLimit = numberAttribute(prim, 'physics:upperLimit', Infinity) * (angular ? Math.PI / 180 : 1);
            joint.parentName = plan.parent;
            joint.childName = plan.child;
            joint.parent = robot.links.get(plan.parent);
            joint.child = robot.links.get(plan.child);
            joint.configureKinematics(root.getScene(), plan.parentFrame, plan.childFrame, plan.reversed);
            joint.parentAttachment!.parent = joint.parent?.transform ?? root;
            const child = joint.child!.transform!;
            if (!readOnlyPaths.has(plan.child)) {
                child.parent = joint.childAttachment!;
                resetNode(child, BABYLON.Matrix.Identity());
            }
            joint.setPosition(plan.position, false);
            joint.readOnly = readOnlyPaths.has(plan.child);
            if (plan.position < joint.lowerLimit - tolerance || plan.position > joint.upperLimit + tolerance) {
                robot.diagnostics.push({ primPath: prim.path, property: 'physics:lowerLimit',
                    message: 'Authored joint pose lies outside its limits; it is preserved until explicitly moved.' });
            }
            robot.createdNodes.push(joint.parentAttachment!, joint.transform!, joint.childAttachment!);
            robot.authoredPositions.set(joint, plan.position);
            robot.joints.set(prim.path, joint);
        }
        // Mesh ownership is assigned to the nearest body, independent of joint prim nesting.
        for (const [path, node] of nodes) {
            const meshes = node.getChildMeshes(true);
            if (!meshes.length) continue;
            let body: Link | undefined;
            for (let current: BABYLON.Node | null = node; current && !body; current = current.parent) {
                body = [...robot.links.values()].find(link => link.transform === current);
            }
            if (!body) continue;
            const visual = new ImportedVisual();
            visual.name = path;
            visual.transform = node;
            visual.geometry = { meshes, transform: node, create() {}, dispose() {} };
            const prim = prims.get(path)!;
            if (prim.appliedSchemas.includes('PhysicsCollisionAPI') || prim.attributes.purpose === 'guide') {
                body.collisions.push(visual);
                visual.setEnabled(false);
            } else {
                body.visuals.push(visual);
            }
        }
        assets.container.transformNodes.push(...robot.createdNodes);
        assets.container.populateRootNodes();
        return robot;
    }

    public override create(scene: BABYLON.Scene): void {
        if (scene !== this.assets.root.getScene()) throw new Error('Cannot move an imported USD robot to another scene.');
    }

    public get container(): BABYLON.AssetContainer {
        return this.assets.container;
    }

    public resetPose(): void {
        for (const [joint, position] of this.authoredPositions) {
            if (!joint.readOnly) joint.setPosition(position, false);
        }
    }

    public override dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.assets.container.dispose();
    }
}
