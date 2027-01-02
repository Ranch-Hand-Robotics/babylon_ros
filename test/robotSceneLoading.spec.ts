import * as BABYLON from 'babylonjs';
import { RobotScene } from '../src/RobotScene';
import { Mesh } from '../src/GeometryMesh';
import * as urdf from '../src/urdf';
import { Robot } from '../src/Robot';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';

const primitive = (name: string) => `<robot name="${name}"><link name="base">
    <visual><geometry><box size="1 1 1"/></geometry></visual>
</link></robot>`;
const meshRobot = `<robot name="meshes"><link name="base">
    <visual><geometry><mesh filename="https://example.invalid/part.stl"/></geometry></visual>
    <collision><geometry><mesh filename="https://example.invalid/part.stl"/></geometry></collision>
</link></robot>`;

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

describe('Robot loading ownership', () => {
    let engine: BABYLON.NullEngine;
    let scene: BABYLON.Scene;
    let viewer: RobotScene;
    let frame: jest.SpyInstance;
    let mirror: jest.SpyInstance;

    beforeEach(() => {
        jest.useFakeTimers();
        engine = new BABYLON.NullEngine();
        scene = new BABYLON.Scene(engine);
        viewer = new RobotScene();
        viewer.scene = scene;
        frame = jest.spyOn(viewer, 'frameModel').mockImplementation(() => {});
        mirror = jest.spyOn(viewer as any, 'updateMirrorReflections').mockImplementation(() => {});
    });

    afterEach(() => {
        viewer.clearRobot();
        scene.dispose();
        engine.dispose();
        jest.clearAllTimers();
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    test.each([false, true])('only the latest concurrent deserialization creates a robot (reverse=%s)', async reverse => {
        const first = deferred<Robot>();
        const second = deferred<Robot>();
        const stale = await urdf.deserializeUrdfToRobot(primitive('first'));
        const current = await urdf.deserializeUrdfToRobot(primitive('second'));
        const create = jest.spyOn(stale, 'create');
        const dispose = jest.spyOn(stale, 'dispose');
        jest.spyOn(urdf, 'deserializeUrdfToRobot')
            .mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const a = viewer.applyURDF(primitive('first'));
        const b = viewer.applyURDF(primitive('second'));
        if (reverse) {
            second.resolve(current);
            await b;
            first.resolve(stale);
        } else {
            first.resolve(stale);
            await a;
            second.resolve(current);
        }
        await Promise.all([a, b]);
        expect(viewer.currentRobot).toBe(current);
        expect(create).not.toHaveBeenCalled();
        expect(dispose).toHaveBeenCalledTimes(1);
        expect(scene.meshes).toHaveLength(1);
    });

    test('clearing a preview invalidates an in-flight parse and delayed framing', async () => {
        await viewer.applyURDF(primitive('visible'));
        const pending = deferred<Robot>();
        const stale = await urdf.deserializeUrdfToRobot(primitive('pending'));
        jest.spyOn(urdf, 'deserializeUrdfToRobot').mockReturnValueOnce(pending.promise);
        const loading = viewer.applyURDF(primitive('pending'));
        viewer.clearRobot();
        pending.resolve(stale);
        await loading;
        jest.runOnlyPendingTimers();
        expect(viewer.currentRobot).toBeUndefined();
        expect(viewer.currentURDF).toBeUndefined();
        expect(scene.meshes).toHaveLength(0);
        expect(frame).not.toHaveBeenCalled();
        expect(mirror).not.toHaveBeenCalled();
    });

    test('a disposed scene cannot receive a parsed robot', async () => {
        const pending = deferred<Robot>();
        const robot = await urdf.deserializeUrdfToRobot(primitive('pending'));
        const create = jest.spyOn(robot, 'create');
        const dispose = jest.spyOn(robot, 'dispose');
        jest.spyOn(urdf, 'deserializeUrdfToRobot').mockReturnValueOnce(pending.promise);
        const loading = viewer.applyURDF(primitive('pending'));
        scene.dispose();
        pending.resolve(robot);
        await loading;
        expect(create).not.toHaveBeenCalled();
        expect(dispose).toHaveBeenCalledTimes(1);
        expect(viewer.currentRobot).toBeUndefined();
    });

    test('stale parse failures do not clear or report errors for the latest robot', async () => {
        const pending = deferred<Robot>();
        jest.spyOn(urdf, 'deserializeUrdfToRobot').mockReturnValueOnce(pending.promise);
        const api = { postMessage: jest.fn() };
        const loading = viewer.applyURDF('stale', api);
        await viewer.applyURDF(primitive('latest'), api);
        pending.reject(new Error('stale parse failure'));
        await loading;
        expect(viewer.currentRobot?.name).toBe('latest');
        expect(api.postMessage.mock.calls.some(([message]) => message.command === 'error')).toBe(false);
    });

    test('repeated reloads discard late visual and collision imports without growing the scene', async () => {
        const callbacks: Function[] = [];
        jest.spyOn(BABYLON.SceneLoader, 'ImportMesh').mockImplementation((...args: any[]) => {
            callbacks.push(args[4]);
            return null;
        });
        const complete = (callback: Function) => {
            const mesh = BABYLON.MeshBuilder.CreateBox('import', {}, scene);
            callback([mesh], [], [], [], [], [], [], []);
            return mesh;
        };
        for (let cycle = 0; cycle < 3; cycle++) {
            await viewer.applyURDF(meshRobot);
            const old = callbacks.splice(0);
            const loadingPromises = [...(viewer as any).meshLoadPromises];
            await viewer.applyURDF(meshRobot);
            await Promise.all(loadingPromises);
            old.forEach(callback => expect(complete(callback).isDisposed()).toBe(true));
            const current = callbacks.splice(0).map(complete);
            expect(current[0].isEnabled()).toBe(true);
            expect(current[1].isEnabled()).toBe(false);
            expect(scene.meshes).toHaveLength(2);
            current.forEach(mesh => expect(mesh.parent?.isDisposed()).toBe(false));
        }
        viewer.clearRobot();
        expect(scene.meshes).toHaveLength(0);
    });

    test('mesh failures settle loading, report the filename, and cannot decrement progress twice', async () => {
        jest.spyOn(BABYLON.SceneLoader, 'ImportMesh').mockImplementation(() => null);
        const api = { postMessage: jest.fn() };
        await viewer.applyURDF(meshRobot, api);
        const geometry = viewer.currentRobot!.links.get('base')!.visuals[0].geometry as Mesh;
        (geometry as any).onLoadError(new Error('HTTP 404'));
        (geometry as any).onLoadComplete();
        await Promise.all((viewer as any).meshLoadPromises);
        expect((viewer as any).pendingMeshLoads).toBe(0);
        expect((viewer as any).loadedMeshes).toBe(1);
        expect(api.postMessage).toHaveBeenCalledWith(expect.objectContaining({
            command: 'error', text: expect.stringContaining('part.stl: HTTP 404')
        }));
    });

    test('obsolete frame and mirror timers do not run for a replacement robot', async () => {
        await viewer.applyURDF(primitive('old'));
        await viewer.applyURDF(primitive('new'));
        jest.runOnlyPendingTimers();
        expect(frame).toHaveBeenCalledTimes(1);
        expect(mirror).toHaveBeenCalledTimes(2);
    });
});

describe('Mesh disposal during loading', () => {
    afterEach(() => { jest.restoreAllMocks(); });

    test('late imports dispose every returned resource and never invoke completion', () => {
        const engine = new BABYLON.NullEngine();
        const scene = new BABYLON.Scene(engine);
        const geometry = new Mesh('https://example.invalid/model.glb', BABYLON.Vector3.One());
        let complete!: Function;
        jest.spyOn(BABYLON.SceneLoader, 'ImportMesh').mockImplementation((...args: any[]) => {
            complete = args[4];
            return null;
        });
        const loaded = jest.fn();
        geometry.setLoadCompleteCallback(loaded);
        geometry.create(scene, undefined);
        geometry.dispose();
        const mesh = BABYLON.MeshBuilder.CreateBox('late', {}, scene);
        const resources = Array.from({ length: 7 }, () => ({ dispose: jest.fn() }));
        complete([mesh], ...resources.map(resource => [resource]));
        expect(mesh.isDisposed()).toBe(true);
        resources.forEach(resource => expect(resource.dispose).toHaveBeenCalledTimes(1));
        expect(loaded).not.toHaveBeenCalled();
        scene.dispose();
        engine.dispose();
    });

    test('an ASCII STL retry that finishes fetching after disposal starts no new import', async () => {
        const engine = new BABYLON.NullEngine();
        const scene = new BABYLON.Scene(engine);
        const geometry = new Mesh('https://example.invalid/model.stl', BABYLON.Vector3.One());
        const response = deferred<Response>();
        const originalFetch = global.fetch;
        global.fetch = jest.fn().mockReturnValue(response.promise);
        const imports = jest.spyOn(BABYLON.SceneLoader, 'ImportMesh').mockImplementation(() => null);
        try {
            const retry = (geometry as any).retryLoadAsAsciiStl(scene);
            geometry.dispose();
            response.resolve({ ok: true, text: async () => 'solid model\nfacet normal 0 0 1\nendsolid' } as Response);
            await retry;
            expect(imports).not.toHaveBeenCalled();
        } finally {
            global.fetch = originalFetch;
            scene.dispose();
            engine.dispose();
        }
    });

    test('Node file URI loading decodes spaces and reserved characters before reading STL data', () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'urdf-mesh-'));
        const filename = path.join(directory, 'part # &.stl');
        const content = 'solid mesh\nendsolid mesh';
        const engine = new BABYLON.NullEngine();
        const scene = new BABYLON.Scene(engine);
        const geometry = new Mesh(pathToFileURL(filename).href, BABYLON.Vector3.One());
        const imports = jest.spyOn(BABYLON.SceneLoader, 'ImportMesh').mockImplementation(() => null);
        try {
            fs.writeFileSync(filename, content);
            expect(() => geometry.create(scene, undefined)).not.toThrow();
            expect(imports.mock.calls[0][2]).toBe(`data:model/stl;base64,${Buffer.from(content).toString('base64')}`);
            expect(imports.mock.calls[0][7]).toBe('.stl');
        } finally {
            geometry.dispose();
            scene.dispose();
            engine.dispose();
            fs.unlinkSync(filename);
            fs.rmdirSync(directory);
        }
    });
});
