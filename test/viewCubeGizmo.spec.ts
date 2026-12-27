import * as BABYLON from 'babylonjs';
import * as GUI from 'babylonjs-gui';
import { RobotScene } from '../src/RobotScene';
import { ViewCubeGizmo } from '../src/ViewCubeGizmo';

describe('View cube navigation', () => {
    let engine: BABYLON.NullEngine;
    let scene: BABYLON.Scene;
    let camera: BABYLON.ArcRotateCamera;
    let root: GUI.Container;
    let gizmo: ViewCubeGizmo;
    let reset: jest.Mock;
    let frames: Map<number, FrameRequestCallback>;
    let nextFrame: number;

    const button = (name: string): GUI.Button =>
        root.getDescendants().find(control => control.name === name) as GUI.Button;

    const cubeScene = (): BABYLON.Scene => (gizmo as any).cubeScene;
    const cubeCamera = (): BABYLON.ArcRotateCamera => (gizmo as any).cubeCamera;
    const faceMesh = (face: string) => cubeScene().getMeshByName(`viewCubeFace_${face}`)!;

    const pointer = (type: number, x: number, y: number) => {
        const event = new MouseEvent('pointer', { button: 0 });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        const info = new BABYLON.PointerInfoPre(type, event, x, y);
        scene.onPrePointerObservable.notifyObservers(info);
        return info;
    };

    const facePoint = (face: string): BABYLON.Vector3 => {
        scene.onBeforeRenderObservable.notifyObservers(scene);
        const view = cubeCamera();
        const viewport = view.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
        viewport.y = engine.getRenderHeight() - viewport.y - viewport.height;
        return BABYLON.Vector3.Project(faceMesh(face).position, BABYLON.Matrix.Identity(),
            view.getTransformationMatrix(), viewport).scale(engine.getHardwareScalingLevel());
    };

    const click = (name: string) => {
        if (name === 'viewCubeHome') {
            button(name).onPointerUpObservable.notifyObservers(new GUI.Vector2WithInfo(new BABYLON.Vector2(0, 0)));
        } else {
            const point = facePoint(name.replace('face_', ''));
            expect(pointer(BABYLON.PointerEventTypes.POINTERDOWN, point.x, point.y).skipOnPointerObservable).toBe(true);
            expect(pointer(BABYLON.PointerEventTypes.POINTERUP, point.x, point.y).skipOnPointerObservable).toBe(true);
        }
    };

    const finishAnimation = () => {
        let count = 0;
        while (frames.size) {
            if (++count > 100) throw new Error('Animation did not finish');
            const [id, callback] = frames.entries().next().value!;
            frames.delete(id);
            callback(count * 16);
        }
        camera.getViewMatrix(true);
    };

    const key = (value: string, options: KeyboardEventInit = {}, target?: HTMLElement) => {
        const event = new KeyboardEvent('keydown', { key: value, bubbles: true, ...options });
        target?.dispatchEvent(event);
        scene.onKeyboardObservable.notifyObservers(
            new BABYLON.KeyboardInfo(BABYLON.KeyboardEventTypes.KEYDOWN, event)
        );
    };

    beforeEach(() => {
        frames = new Map();
        nextFrame = 0;
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
            frames.set(++nextFrame, callback);
            return nextFrame;
        });
        jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames.delete(id); });
        engine = new BABYLON.NullEngine();
        scene = new BABYLON.Scene(engine);
        scene.useRightHandedSystem = true;
        camera = new BABYLON.ArcRotateCamera('camera', -Math.PI / 3, Math.PI / 4, 5,
            new BABYLON.Vector3(2, 3, 4), scene);
        root = new GUI.Container('root');
        const texture = {
            addControl: (control: GUI.Control) => root.addControl(control),
            removeControl: (control: GUI.Control) => root.removeControl(control)
        } as unknown as GUI.AdvancedDynamicTexture;
        reset = jest.fn(() => { camera.alpha = 0.7; camera.beta = 0.8; });
        gizmo = new ViewCubeGizmo(scene, camera, texture, reset);
        gizmo.setupKeyboardControls();
    });

    afterEach(() => {
        gizmo.dispose();
        root.dispose();
        scene.dispose();
        engine.dispose();
        jest.restoreAllMocks();
    });

    test.each([
        ['X+', '1', BABYLON.Axis.X, 1],
        ['X-', '2', BABYLON.Axis.X, -1],
        ['Y+', '3', BABYLON.Axis.Y, 1],
        ['Y-', '4', BABYLON.Axis.Y, -1],
        ['Z+', '5', BABYLON.Axis.Z, 1],
        ['Z-', '6', BABYLON.Axis.Z, -1]
    ] as const)('%s matches the displayed ROS axis for clicks and keyboard', (face, shortcut, axis, sign) => {
        const robotScene = new RobotScene();
        robotScene.scene = scene;
        jest.spyOn(robotScene, 'makeTextPlane').mockReturnValue(undefined);
        robotScene.createWorldAxis();
        const axisMesh = scene.getMeshByName(`axis${face[0]}`)!;
        axisMesh.computeWorldMatrix(true);
        const expected = BABYLON.Vector3.TransformNormal(axis, axisMesh.getWorldMatrix())
            .normalize().scale(sign);
        const target = camera.target.clone();
        const radius = camera.radius;

        for (const navigate of [() => click(`face_${face}`), () => key(shortcut)]) {
            camera.setPosition(target.add(expected.scale(radius)));
            camera.alpha += 0.2;
            camera.beta = BABYLON.Scalar.Clamp(camera.beta + 0.2, 0.2, Math.PI - 0.2);
            camera.inertialAlphaOffset = 0.2;
            camera.inertialBetaOffset = 0.1;
            camera.inertialRadiusOffset = 0.3;
            camera.inertialPanningX = 0.1;
            camera.inertialPanningY = 0.2;
            navigate();
            finishAnimation();
            const direction = camera.position.subtract(camera.target).normalize();
            expect(BABYLON.Vector3.Dot(direction, expected)).toBeGreaterThan(0.9999);
            expect(camera.target.equals(target)).toBe(true);
            expect(camera.radius).toBe(radius);
            expect(camera.inertialAlphaOffset).toBe(0);
            expect(camera.inertialBetaOffset).toBe(0);
            expect(camera.inertialRadiusOffset).toBe(0);
            expect(camera.inertialPanningX).toBe(0);
            expect(camera.inertialPanningY).toBe(0);
            scene.onBeforeRenderObservable.notifyObservers(scene);
            expect(faceMesh(face).renderOutline).toBe(true);
        }
    });

    test.each(['click', 'keyboard', 'menu'])('home cancels pending navigation through %s', source => {
        const robotScene = new RobotScene();
        robotScene.camera = camera;
        (robotScene as any).viewCubeGizmo = gizmo;
        key('2');
        if (source === 'click') click('viewCubeHome');
        else if (source === 'keyboard') key('h');
        else robotScene.resetCamera();
        const alpha = camera.alpha;
        const beta = camera.beta;
        finishAnimation();
        expect(camera.alpha).toBe(alpha);
        expect(camera.beta).toBe(beta);
        expect(frames.size).toBe(0);
        if (source !== 'menu') expect(reset).toHaveBeenCalledTimes(1);
    });

    test('new navigation replaces a pending animation and takes the shortest path', () => {
        key('2');
        camera.alpha = 2 * Math.PI - 0.1;
        click('face_X+');
        expect(frames.size).toBe(1);
        expect(camera.alpha).toBeGreaterThan(2 * Math.PI - 0.1);
        finishAnimation();
        expect(camera.alpha).toBeCloseTo(2 * Math.PI);
    });

    test('pole highlighting does not depend on longitude', () => {
        camera.alpha = Math.PI;
        camera.beta = 0.01;
        scene.onBeforeRenderObservable.notifyObservers(scene);
        expect(faceMesh('Z+').renderOutline).toBe(true);
    });

    test.each(['dispose', 'scene'])('%s cancels animation and unregisters observers', source => {
        const update = jest.spyOn(gizmo as any, 'updateVisualState');
        key('2');
        if (source === 'scene') scene.dispose();
        else gizmo.dispose();
        const alpha = camera.alpha;
        finishAnimation();
        key('h');
        scene.onBeforeRenderObservable.notifyObservers(scene);
        expect(camera.alpha).toBe(alpha);
        expect(reset).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        expect(root.children).toHaveLength(0);
        expect(cubeScene().isDisposed).toBe(true);
    });

    test('cube stays assembled and follows orbiting without entering model bounds', () => {
        camera.alpha = 0.6;
        camera.beta = 1.1;
        scene.onBeforeRenderObservable.notifyObservers(scene);
        expect(cubeCamera().alpha).toBe(camera.alpha);
        expect(cubeCamera().beta).toBe(camera.beta);
        expect(cubeCamera().target.equals(BABYLON.Vector3.Zero())).toBe(true);
        expect(cubeScene().meshes).toHaveLength(6);
        expect(scene.meshes).toHaveLength(0);
        expect(root.getDescendants().filter(control => control.name?.startsWith('face_'))).toHaveLength(0);
        for (const mesh of cubeScene().meshes) {
            const bounds = mesh.getBoundingInfo().boundingBox;
            expect(bounds.minimumWorld.asArray().every(value => value >= -0.500001)).toBe(true);
            expect(bounds.maximumWorld.asArray().every(value => value <= 0.500001)).toBe(true);
        }
    });

    test('cube pointer events do not reach the model and outside events remain available', () => {
        const point = facePoint('X+');
        expect(pointer(BABYLON.PointerEventTypes.POINTERMOVE, point.x, point.y).skipOnPointerObservable).toBe(true);
        expect(pointer(BABYLON.PointerEventTypes.POINTERWHEEL, point.x, point.y).skipOnPointerObservable).toBe(true);
        expect(pointer(BABYLON.PointerEventTypes.POINTERDOWN, 10, 10).skipOnPointerObservable).toBe(false);
        expect(pointer(BABYLON.PointerEventTypes.POINTERUP, 10, 10).skipOnPointerObservable).toBe(false);
        expect(frames.size).toBe(0);
        scene.onBeforeRenderObservable.notifyObservers(scene);
        expect(faceMesh('X+').renderOutline).toBe(false);
    });

    test('releasing outside the cube cancels a press without rotating the model', () => {
        const point = facePoint('X+');
        pointer(BABYLON.PointerEventTypes.POINTERDOWN, point.x, point.y);
        expect(pointer(BABYLON.PointerEventTypes.POINTERMOVE, 10, 10).skipOnPointerObservable).toBe(true);
        expect(pointer(BABYLON.PointerEventTypes.POINTERUP, 10, 10).skipOnPointerObservable).toBe(true);
        expect(frames.size).toBe(0);
        expect(pointer(BABYLON.PointerEventTypes.POINTERMOVE, 10, 10).skipOnPointerObservable).toBe(false);
    });

    test('cancelling a captured cube interaction restores the cursor', () => {
        const canvas = document.createElement('canvas');
        canvas.style.cursor = 'crosshair';
        canvas.setPointerCapture = jest.fn();
        canvas.hasPointerCapture = jest.fn(() => false);
        jest.spyOn(engine, 'getRenderingCanvas').mockReturnValue(canvas);
        const point = facePoint('X+');
        pointer(BABYLON.PointerEventTypes.POINTERDOWN, point.x, point.y);
        expect(canvas.setPointerCapture).toHaveBeenCalledWith(1);
        expect(canvas.style.cursor).toBe('pointer');
        (gizmo as any).cancelPointer();
        expect(canvas.style.cursor).toBe('crosshair');
        expect(pointer(BABYLON.PointerEventTypes.POINTERUP, 10, 10).skipOnPointerObservable).toBe(false);
        expect(frames.size).toBe(0);
    });

    test('overlay renders after the model and restores its viewport', () => {
        const rendered = jest.fn();
        cubeScene().onAfterRenderObservable.add(rendered);
        scene.render();
        expect(rendered).toHaveBeenCalledTimes(1);
        expect(cubeScene().getActiveMeshes().length).toBeGreaterThan(0);
        expect(engine.currentViewport).toBe(camera.viewport);
    });

    test('cube picking stays aligned after resizing with hardware scaling', () => {
        const width = jest.spyOn(engine, 'getRenderWidth').mockReturnValue(1600);
        const height = jest.spyOn(engine, 'getRenderHeight').mockReturnValue(1200);
        jest.spyOn(engine, 'getHardwareScalingLevel').mockReturnValue(0.5);
        for (const [w, h] of [[1600, 1200], [900, 700]]) {
            width.mockReturnValue(w);
            height.mockReturnValue(h);
            camera.alpha = -Math.PI / 4;
            camera.beta = Math.PI / 3;
            click('face_X+');
            finishAnimation();
            expect(Math.cos(camera.alpha)).toBeCloseTo(1);
            expect(camera.beta).toBeCloseTo(Math.PI / 2);
            expect(cubeCamera().viewport.width * w * 0.5).toBeCloseTo(150);
        }
    });

    test('empty viewport space blocks orbiting without selecting a hidden cube side', () => {
        scene.onBeforeRenderObservable.notifyObservers(scene);
        const viewport = cubeCamera().viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
        const x = viewport.x + 2;
        const y = engine.getRenderHeight() - viewport.y - viewport.height + 2;
        expect(pointer(BABYLON.PointerEventTypes.POINTERDOWN, x, y).skipOnPointerObservable).toBe(true);
        expect(pointer(BABYLON.PointerEventTypes.POINTERUP, x, y).skipOnPointerObservable).toBe(true);
        expect(frames.size).toBe(0);
    });

    test('keyboard setup is idempotent', () => {
        gizmo.setupKeyboardControls();
        key('h');
        expect(reset).toHaveBeenCalledTimes(1);
    });

    test.each(['input', 'textarea', 'select', 'editable', 'modifier', 'repeat', 'prevented'])(
        'keyboard shortcuts do not interfere with %s', source => {
            let target: HTMLElement | undefined;
            if (['input', 'textarea', 'select', 'editable'].includes(source)) {
                const parent = document.createElement(source === 'editable' ? 'div' : source);
                if (source === 'editable') {
                    parent.setAttribute('contenteditable', 'true');
                    target = document.createElement('span');
                    parent.appendChild(target);
                } else target = parent;
            }
            if (source === 'prevented') {
                const event = new KeyboardEvent('keydown', { key: 'h', cancelable: true });
                event.preventDefault();
                scene.onKeyboardObservable.notifyObservers(
                    new BABYLON.KeyboardInfo(BABYLON.KeyboardEventTypes.KEYDOWN, event)
                );
            } else key('h', { ctrlKey: source === 'modifier', repeat: source === 'repeat' }, target);
            expect(reset).not.toHaveBeenCalled();
        }
    );
});
