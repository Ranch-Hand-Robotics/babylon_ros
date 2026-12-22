/*
 * Copyright (c) 2025 Lou Amadio and Ranch Hand Robotics, LLC
 * All rights reserved.
 */

jest.mock('babylonjs', () => ({
    ...jest.requireActual('babylonjs'),
    CreateScreenshotUsingRenderTargetAsync: jest.fn(),
}));

import * as BABYLON from 'babylonjs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RobotScene } from '../src/RobotScene';
import { Mesh } from '../src/GeometryMesh';
import { loadRobot } from './testutil';

let engine: BABYLON.NullEngine;
let scene: BABYLON.Scene;
let robotScene: RobotScene;

beforeEach(() => {
    jest.useFakeTimers();
    engine = new BABYLON.NullEngine();
    scene = new BABYLON.Scene(engine);
    scene.useRightHandedSystem = true;
    robotScene = new RobotScene();
    robotScene.engine = engine;
    robotScene.scene = scene;
    robotScene.camera = new BABYLON.ArcRotateCamera(
        'camera', 0, Math.PI / 2, 1, BABYLON.Vector3.Zero(), scene);
});

afterEach(() => {
    robotScene.currentRobot?.dispose();
    scene.dispose();
    engine.dispose();
    jest.clearAllTimers();
    jest.useRealTimers();
});

describe('Babylon 9 rendering', () => {
    test.each(['basic_with_material', 'basic_with_joint'])('creates %s with real Babylon meshes', async fixture => {
        const robot = await loadRobot(`/testdata/${fixture}.urdf`);
        robotScene.currentRobot = robot;
        robot.create(scene);
        expect(robot.links.get('base_link')?.visuals[0].geometry?.meshes?.length).toBeGreaterThan(0);
        expect(robot.transform?.getScene()).toBe(scene);
    });

    test('reports mesh progress deterministically without network requests', async () => {
        jest.spyOn(Mesh.prototype, 'create').mockImplementation(() => {});
        const progress = jest.fn();
        robotScene.setLoadProgressCallback(progress);
        const urdf = await readFile(join(__dirname, 'testdata', 'r2.urdf'), 'utf8');

        await robotScene.applyURDF(urdf);

        expect(progress).toHaveBeenCalledWith(0, 4, 0);
        expect(Mesh.prototype.create).toHaveBeenCalledTimes(4);
    });

    test('resetCamera applies configured defaults to the real camera', () => {
        robotScene.setDefaultCameraPosition({ alpha: Math.PI, beta: Math.PI / 3, radius: 10 });
        robotScene.resetCamera();
        expect(robotScene.camera?.alpha).toBeCloseTo(Math.PI);
        expect(robotScene.camera?.beta).toBeCloseTo(Math.PI / 3);
        expect(robotScene.camera?.radius).toBeCloseTo(10);
        expect(robotScene.camera?.target.equals(BABYLON.Vector3.Zero())).toBe(true);
    });

    test('visual configuration updates camera defaults without discarding unspecified values', () => {
        robotScene.setDefaultCameraPosition({ radius: 10 });
        robotScene.setVisualConfig({ defaultCameraAlpha: 0, defaultCameraBeta: Math.PI / 6 });
        robotScene.resetCamera();
        expect(robotScene.camera?.alpha).toBe(0);
        expect(robotScene.camera?.beta).toBeCloseTo(Math.PI / 6);
        expect(robotScene.camera?.radius).toBe(10);
    });

    test('screenshots await scene readiness and use the async Babylon API', async () => {
        const ready = jest.spyOn(scene, 'whenReadyAsync').mockResolvedValue();
        const screenshot = jest.mocked(BABYLON.CreateScreenshotUsingRenderTargetAsync)
            .mockResolvedValue('data:image/png;base64,cG5n');

        await expect(robotScene.takeScreenshot(640, 480)).resolves.toBe('cG5n');
        expect(ready).toHaveBeenCalledTimes(1);
        expect(screenshot).toHaveBeenCalledWith(
            engine, robotScene.camera, { width: 640, height: 480 }, 'image/png', 1, false);
        await expect(robotScene.takeScreenshotDataURL(640, 480))
            .resolves.toBe('data:image/png;base64,cG5n');
    });

    test('screenshot errors reject instead of hanging', async () => {
        jest.spyOn(scene, 'whenReadyAsync').mockResolvedValue();
        jest.mocked(BABYLON.CreateScreenshotUsingRenderTargetAsync)
            .mockRejectedValue(new Error('Readback failed'));
        await expect(robotScene.takeScreenshot()).rejects.toThrow('Readback failed');
        await expect(new RobotScene().takeScreenshot()).rejects.toThrow('not initialized');
    });
});
