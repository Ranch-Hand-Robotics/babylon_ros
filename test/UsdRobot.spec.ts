import * as BABYLON from 'babylonjs';
import { Joint, JointType } from '../src/Joint';
import { JointPositionGizmo } from '../src/JointPositionGizmo';
import { JointRotationGizmo } from '../src/JointRotationGizmo';
import { RobotScene } from '../src/RobotScene';
import { UsdRobot, UsdRobotAssets, UsdPrimMetadata, UsdSceneMetadata } from '../src/UsdRobot';

type TestPrim = Omit<UsdPrimMetadata, 'appliedSchemas' | 'worldTransform' | 'relationships'> & {
    appliedSchemas: string[];
    worldTransform?: number[];
    relationships: Record<string, string[]>;
};
type TestAssets = Omit<UsdRobotAssets, 'metadata'> & {
    metadata: Omit<UsdSceneMetadata, 'prims'> & { prims: TestPrim[] };
};

let engine: BABYLON.NullEngine;
let scene: BABYLON.Scene;

beforeEach(() => {
    engine = new BABYLON.NullEngine();
    scene = new BABYLON.Scene(engine);
    scene.useRightHandedSystem = true;
});

afterEach(() => {
    scene.dispose();
    engine.dispose();
});

function prim(path: string, typeName: string, nodeId?: number): TestPrim {
    return { path, parentPath: path.substring(0, path.lastIndexOf('/')), typeName,
        nodeId, appliedSchemas: [], attributes: {}, relationships: {} };
}

function fixture(typeName = 'PhysicsRevoluteJoint'): TestAssets {
    const root = new BABYLON.TransformNode('USD Root', scene);
    root.rotationQuaternion = BABYLON.Quaternion.RotationAxis(BABYLON.Axis.X, -Math.PI / 2);
    const base = prim('/Robot/base', 'Xform', 1);
    base.appliedSchemas = ['PhysicsRigidBodyAPI', 'PhysicsArticulationRootAPI'];
    base.worldTransform = BABYLON.Matrix.Identity().asArray();
    const child = prim('/Robot/child', 'Xform', 2);
    child.appliedSchemas = ['PhysicsRigidBodyAPI'];
    child.worldTransform = BABYLON.Matrix.Translation(1, -1, 0).asArray();
    // The joint is not nested under either body and has two non-identity attachments.
    const joint = prim('/Constraints/hinge', typeName);
    joint.attributes = { 'physics:axis': 'Z', 'physics:localPos0': [1, 0, 0],
        'physics:localPos1': [0, 1, 0], 'physics:lowerLimit': -90, 'physics:upperLimit': 90,
        'ros:joint:name': 'elbow' };
    joint.relationships = { 'physics:body0': [base.path], 'physics:body1': [child.path] };
    const container = new BABYLON.AssetContainer(scene);
    container.transformNodes.push(root);
    const nodesById = new Map<number, BABYLON.TransformNode>();
    for (const body of [base, child]) {
        const node = new BABYLON.TransformNode('duplicate display name', scene);
        node.parent = root;
        node.setPreTransformMatrix(BABYLON.Matrix.FromArray(body.worldTransform!));
        container.transformNodes.push(node);
        nodesById.set(body.nodeId!, node);
    }
    return { root, container, nodesById, metadata: { version: 1,
        stage: { upAxis: 'Z', metersPerUnit: 1, kilogramsPerUnit: 1, timeCodesPerSecond: 1,
            authoredMetadata: ['upAxis', 'metersPerUnit', 'kilogramsPerUnit', 'timeCodesPerSecond'] },
        prims: [base, child, joint] } };
}

function rawWorld(assets: UsdRobotAssets, path: string): BABYLON.Matrix {
    const id = assets.metadata.prims.find(entry => entry.path === path)!.nodeId!;
    return assets.nodesById.get(id)!.computeWorldMatrix(true)
        .multiply(BABYLON.Matrix.Invert(assets.root.computeWorldMatrix(true)));
}

function expectVector(actual: BABYLON.Vector3, expected: number[]): void {
    actual.asArray().forEach((value, index) => expect(value).toBeCloseTo(expected[index], 5));
}

test('preserves imported pose, canonical identities, attachment offsets and the single Z-up conversion', () => {
    const assets = fixture();
    const before = rawWorld(assets, '/Robot/child').clone();
    const robot = UsdRobot.fromAssets(assets);
    expect(rawWorld(assets, '/Robot/child').equalsWithEpsilon(before, 1e-5)).toBe(true);
    expect(robot.joints.has('/Constraints/hinge')).toBe(true);
    expect(robot.joints.get('/Constraints/hinge')!.name).toBe('elbow');
    expect(robot.setJointPosition('elbow', Math.PI)).toBeCloseTo(Math.PI / 2);
    expectVector(rawWorld(assets, '/Robot/child').getTranslation(), [2, 0, 0]);
    expectVector(BABYLON.Vector3.TransformCoordinates(BABYLON.Vector3.Zero(),
        assets.nodesById.get(2)!.computeWorldMatrix(true)), [2, 0, 0]);
    robot.setJointPosition('/Constraints/hinge', -Math.PI / 2);
    expectVector(rawWorld(assets, '/Robot/child').getTranslation(), [0, 0, 0]);
});

test('recovers nonzero authored revolute position instead of resetting to zero or drive target', () => {
    const assets = fixture();
    const child = assets.metadata.prims[1];
    child.worldTransform = BABYLON.Matrix.RotationZ(Math.PI / 4)
        .multiply(BABYLON.Matrix.Translation(1, 0, 0)).asArray();
    assets.metadata.prims[2].attributes['physics:localPos1'] = [0, 0, 0];
    assets.metadata.prims[2].attributes['drive:angular:physics:targetPosition'] = -70;
    assets.nodesById.get(2)!.setPreTransformMatrix(BABYLON.Matrix.FromArray(child.worldTransform));
    const before = rawWorld(assets, child.path).clone();
    const robot = UsdRobot.fromAssets(assets);
    expect(robot.joints.get('/Constraints/hinge')!.position).toBeCloseTo(Math.PI / 4);
    expect(rawWorld(assets, child.path).equalsWithEpsilon(before, 1e-5)).toBe(true);
});

test('supports reversed endpoints without reversing the ROS-facing joint sign', () => {
    const assets = fixture();
    assets.metadata.prims[0].appliedSchemas = ['PhysicsRigidBodyAPI'];
    assets.metadata.prims[1].appliedSchemas.push('PhysicsArticulationRootAPI');
    const robot = UsdRobot.fromAssets(assets);
    const joint = robot.joints.get('/Constraints/hinge')!;
    expect(joint.parentName).toBe('/Robot/child');
    robot.setJointPosition('elbow', Math.PI / 2);
    expectVector(rawWorld(assets, '/Robot/child').getTranslation(), [1, -1, 0]);
    expectVector(rawWorld(assets, '/Robot/base').getTranslation(), [1, 1, 0]);
});

test('poses prismatic joints in meters along a rotated parent attachment axis', () => {
    const assets = fixture('PhysicsPrismaticJoint');
    const joint = assets.metadata.prims[2];
    joint.attributes['physics:axis'] = 'X';
    joint.attributes['physics:lowerLimit'] = -0.5;
    joint.attributes['physics:upperLimit'] = 0.5;
    joint.attributes['physics:localRot0'] = BABYLON.Quaternion.RotationAxis(BABYLON.Axis.Z, Math.PI / 2).asArray();
    joint.attributes['physics:localRot1'] = joint.attributes['physics:localRot0'];
    assets.metadata.prims[1].worldTransform = BABYLON.Matrix.Translation(1, -1, 0).asArray();
    const robot = UsdRobot.fromAssets(assets);
    expect(robot.setJointPosition('elbow', 2)).toBe(0.5);
    expectVector(rawWorld(assets, '/Robot/child').getTranslation(), [1, -0.5, 0]);
});

test('supports a world attachment and fixed joint without resetting authored body coordinates', () => {
    const assets = fixture('PhysicsFixedJoint');
    assets.metadata.prims[2].relationships['physics:body0'] = [];
    const robot = UsdRobot.fromAssets(assets);
    expect(robot.joints.get('/Constraints/hinge')!.parent).toBeUndefined();
    expectVector(rawWorld(assets, '/Robot/child').getTranslation(), [1, -1, 0]);
    expect(() => robot.setJointPosition('elbow', 1)).toThrow('fixed');
});

test('unlimited angular joints use radians and allow multiple turns', () => {
    const assets = fixture();
    assets.metadata.prims[2].attributes['physics:lowerLimit'] = '-inf';
    assets.metadata.prims[2].attributes['physics:upperLimit'] = 'inf';
    const robot = UsdRobot.fromAssets(assets);
    expect(robot.joints.get('/Constraints/hinge')!.type).toBe(JointType.Continuous);
    expect(robot.setJointPosition('elbow', 4 * Math.PI)).toBe(4 * Math.PI);
    expectVector(rawWorld(assets, '/Robot/child').getTranslation(), [1, -1, 0]);
});

test.each(['physics:excludeFromArticulation', 'unsupported', 'loop'])(
    'retains %s constraints and makes their connected component read-only', mode => {
        const assets = fixture();
        const constraint = prim('/Constraints/closure', 'PhysicsFixedJoint');
        constraint.relationships = { ...assets.metadata.prims[2].relationships };
        if (mode === 'physics:excludeFromArticulation') constraint.attributes[mode] = true;
        if (mode === 'unsupported') constraint.typeName = 'PhysicsSphericalJoint';
        assets.metadata.prims.push(constraint);
        const robot = UsdRobot.fromAssets(assets);
        expect(robot.constraints).toContain(constraint);
        expect(robot.diagnostics.some(entry => entry.primPath === constraint.path)).toBe(true);
        expect(() => robot.setJointPosition('elbow', 0.2)).toThrow('read-only');
        expect(assets.nodesById.get(2)!.parent).toBe(assets.root);
    });

test('rejects unit/axis, scaled-body and inconsistent-pose inputs before modifying imported nodes', () => {
    const assets = fixture();
    const initialCount = scene.transformNodes.length;
    assets.metadata.stage.metersPerUnit = 0.01;
    expect(() => UsdRobot.fromAssets(assets)).toThrow('REP-0158');
    assets.metadata.stage.metersPerUnit = 1;
    assets.metadata.prims[1].worldTransform = BABYLON.Matrix.Scaling(2, 2, 2).asArray();
    expect(() => UsdRobot.fromAssets(assets)).toThrow('no scale');
    assets.metadata.prims[1].worldTransform = BABYLON.Matrix.Translation(9, 0, 0).asArray();
    expect(() => UsdRobot.fromAssets(assets)).toThrow('disagree');
    expect(scene.transformNodes.length).toBe(initialCount);
});

test('diagnoses multiple articulation roots and never silently executes ROS metadata', () => {
    const assets = fixture();
    assets.metadata.prims[1].appliedSchemas.push('PhysicsArticulationRootAPI');
    assets.metadata.prims[1].attributes['ros:topic:name'] = 'commands';
    const robot = UsdRobot.fromAssets(assets);
    expect(robot.diagnostics.some(entry => entry.message.includes('Multiple articulation roots'))).toBe(true);
    expect(robot.diagnostics.some(entry => entry.property === 'ros:topic:name')).toBe(true);
    expect(() => robot.setJointPosition('elbow', 0.1)).toThrow('read-only');
});

test('retains explicit ROS frames and toggles imported collision meshes without hiding their body', () => {
    const assets = fixture();
    const collider = prim('/Robot/child/collider', 'Mesh', 3);
    collider.appliedSchemas = ['PhysicsCollisionAPI', 'RosFrameAPI'];
    collider.attributes.purpose = 'guide';
    const node = new BABYLON.TransformNode('collider', scene);
    node.parent = assets.nodesById.get(2)!;
    const mesh = BABYLON.MeshBuilder.CreateBox('collision', {}, scene);
    mesh.parent = node;
    assets.container.transformNodes.push(node);
    assets.container.meshes.push(mesh);
    (assets.nodesById as Map<number, BABYLON.TransformNode>).set(3, node);
    assets.metadata.prims.push(collider);
    const robot = UsdRobot.fromAssets(assets);
    const visual = robot.links.get('/Robot/child')!.collisions[0];
    expect(robot.frames.get(collider.path)).toBe(node);
    expect(visual.isEnabled()).toBe(false);
    visual.setEnabled(true);
    expect(mesh.isEnabled()).toBe(true);
    visual.setEnabled(false);
    expect(assets.nodesById.get(2)!.isEnabled()).toBe(true);
    const dispose = jest.spyOn(assets.container, 'dispose');
    robot.dispose();
    robot.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
});

test('shared scalar joint API preserves URDF origin/rpy and clamps zero-width limits', () => {
    const joint = new Joint();
    joint.type = JointType.Prismatic;
    joint.origin.set(1, 2, 3);
    joint.rpy.z = Math.PI / 2;
    joint.axis = BABYLON.Axis.X.clone();
    joint.lowerLimit = -1;
    joint.upperLimit = 1;
    joint.create(scene, new Map());
    joint.setPosition(3);
    expectVector(joint.transform!.computeWorldMatrix(true).getTranslation(), [1, 3, 3]);
    expectVector(joint.origin, [1, 2, 3]);
    joint.lowerLimit = joint.upperLimit = 0;
    expect(joint.setPosition(1)).toBe(0);
    expectVector(joint.transform!.computeWorldMatrix(true).getTranslation(), [1, 2, 3]);
    expect(() => joint.setPosition(NaN)).toThrow('finite');
});

test('resolves additive and absolute ROS contexts while keeping TF at the outermost namespace', () => {
    const assets = fixture();
    const context = prim('/Robot', 'Xform');
    context.appliedSchemas = ['RosContextAPI'];
    context.attributes = { 'ros:context:namespace': 'robot_1', 'ros:context:domain_id': 7,
        'ros:context:parent_frame': 'map' };
    const child = assets.metadata.prims[1];
    child.appliedSchemas.push('RosContextAPI');
    child.attributes = { 'ros:context:namespace': 'camera', 'ros:context:parent_frame': 'ignored' };
    const sensor = prim('/Robot/child/sensor', 'Xform');
    sensor.appliedSchemas = ['RosContextAPI'];
    sensor.attributes = { 'ros:context:namespace': '/shared', 'ros:context:domain_id': 9 };
    assets.metadata.prims.push(sensor, context);
    const robot = UsdRobot.fromAssets(assets);
    expect(robot.contexts.get(child.path)).toEqual({ namespace: '/robot_1/camera',
        tfNamespace: '/robot_1', parentFrame: 'map', domainId: 7 });
    expect(robot.contexts.get(sensor.path)).toEqual({ namespace: '/shared',
        tfNamespace: '/robot_1', parentFrame: 'map', domainId: 9 });
});

test('RobotScene applies the existing USD container, resets to authored pose and rejects double ownership', () => {
    const warn = jest.spyOn(BABYLON.Logger, 'Warn').mockImplementation(() => {});
    const assets = fixture();
    const viewer = new RobotScene();
    viewer.scene = scene;
    const robot = viewer.applyUSD(assets);
    expect(viewer.currentRobot).toBe(robot);
    expect(viewer.currentURDF).toBeUndefined();
    robot.setJointPosition('elbow', 0.5);
    robot.resetPose();
    expect(robot.joints.get('/Constraints/hinge')!.position).toBe(0);
    expectVector(rawWorld(assets, '/Robot/child').getTranslation(), [1, -1, 0]);
    expect(() => viewer.applyUSD(assets)).toThrow('already applied');
    expect(warn).not.toHaveBeenCalled();
    robot.dispose();
});

test('preserves animated body hierarchies instead of competing with the authored animation', () => {
    const assets = fixture();
    const group = new BABYLON.AnimationGroup('body motion', scene);
    const animation = new BABYLON.Animation('translation', 'position.x', 30,
        BABYLON.Animation.ANIMATIONTYPE_FLOAT);
    animation.setKeys([{ frame: 0, value: 1 }, { frame: 30, value: 2 }]);
    group.addTargetedAnimation(animation, assets.nodesById.get(2)!);
    assets.container.animationGroups.push(group);
    const robot = UsdRobot.fromAssets(assets);
    expect(assets.nodesById.get(2)!.parent).toBe(assets.root);
    expect(robot.diagnostics.some(entry => entry.message.includes('Animated kinematic'))).toBe(true);
    expect(() => robot.setJointPosition('elbow', 0.2)).toThrow('read-only');
});

test('prismatic exercise controls update scalar meters along the converted joint frame', () => {
    const assets = fixture('PhysicsPrismaticJoint');
    assets.metadata.prims[2].attributes['physics:lowerLimit'] = -0.5;
    assets.metadata.prims[2].attributes['physics:upperLimit'] = 0.5;
    const robot = UsdRobot.fromAssets(assets);
    const joint = robot.joints.get('/Constraints/hinge')!;
    new BABYLON.FreeCamera('camera', new BABYLON.Vector3(2, 3, 4), scene);
    const layer = new BABYLON.UtilityLayerRenderer(scene);
    const gizmo = new JointPositionGizmo(joint, BABYLON.Color3.Green(), layer);
    gizmo.attachedNode = joint.transform!;
    gizmo.dragBehavior.onDragObservable.notifyObservers({ delta: new BABYLON.Vector3(0, 0.75, 0),
        dragPlanePoint: BABYLON.Vector3.Zero(), dragPlaneNormal: BABYLON.Axis.X,
        dragDistance: 0.75, pointerId: 1, pointerInfo: null });
    expect(joint.position).toBe(0.5);
    expectVector(rawWorld(assets, '/Robot/child').getTranslation(), [1, -1, 0.5]);
    gizmo.dispose();
    layer.dispose();
});

test('revolute exercise controls update scalar radians instead of overwriting attachment transforms', () => {
    const assets = fixture();
    const robot = UsdRobot.fromAssets(assets);
    const joint = robot.joints.get('/Constraints/hinge')!;
    new BABYLON.FreeCamera('camera', new BABYLON.Vector3(1, 3, 0), scene);
    const layer = new BABYLON.UtilityLayerRenderer(scene);
    const gizmo = new JointRotationGizmo(joint, BABYLON.Color3.Green(), layer);
    gizmo.attachedNode = joint.transform!;
    const pivot = joint.transform!.computeWorldMatrix(true).getTranslation();
    gizmo.dragBehavior.onDragStartObservable.notifyObservers({
        dragPlanePoint: pivot.add(BABYLON.Axis.X), pointerId: 1, pointerInfo: null });
    gizmo.dragBehavior.onDragObservable.notifyObservers({ delta: BABYLON.Vector3.Zero(),
        dragPlanePoint: pivot.add(new BABYLON.Vector3(0, 0, -1)), dragPlaneNormal: BABYLON.Axis.Y,
        dragDistance: 0, pointerId: 1, pointerInfo: null });
    expect(joint.position).toBeCloseTo(Math.PI / 2);
    expectVector(rawWorld(assets, '/Robot/child').getTranslation(), [2, 0, 0]);
    gizmo.dispose();
    layer.dispose();
});
