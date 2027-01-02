import * as BABYLON from 'babylonjs';
import * as GUI from 'babylonjs-gui';
import { RobotScene } from '../src/RobotScene';

jest.mock('babylonjs', () => {
    const actual = jest.requireActual<typeof BABYLON>('babylonjs');
    return { ...actual, Engine: actual.NullEngine };
});

describe('RobotScene background and controls', () => {
    let robotScene: RobotScene;

    beforeEach(async () => {
        robotScene = new RobotScene();
        await robotScene.createScene(document.createElement('canvas'));
    });

    afterEach(() => {
        robotScene.scene?.dispose();
        robotScene.engine?.dispose();
    });

    test('scene creation uses a flat configurable background without sphere resources', () => {
        const scene = robotScene.scene!;
        expect(scene.getMeshByName('backgroundSphere')).toBeNull();
        expect(scene.getMaterialByName('backgroundMaterial')).toBeNull();
        expect(scene.getTextureByName('gradientTexture')).toBeNull();
        expect(scene.clearColor.equals(new BABYLON.Color4(0, 0, 0, 1))).toBe(true);

        robotScene.setBackgroundColor('#123456');
        expect(scene.clearColor.equals(BABYLON.Color4.FromHexString('#123456'))).toBe(true);

        robotScene.toggleEnhancedVisuals();
        robotScene.toggleEnhancedVisuals();
        expect(scene.getMeshByName('backgroundSphere')).toBeNull();
        expect(scene.clearColor.equals(BABYLON.Color4.FromHexString('#123456'))).toBe(true);
    });

    test('menu omits Enhanced Mode while grid and mirror settings still work', () => {
        const scene = robotScene.scene!;
        const panel = new GUI.StackPanel('menuPanel');
        robotScene['menuPanel'] = panel;
        robotScene['utilLayer'] = new BABYLON.UtilityLayerRenderer(scene);
        robotScene.createMenuButtons();
        expect(panel.children.some(control => control.name === 'enhancedVisuals')).toBe(false);
        expect(panel.children.some(control => control.name === 'gridUnits1m')).toBe(true);

        const mirror = scene.getMeshByName('mirrorGround')!;
        expect(mirror.isEnabled()).toBe(false);
        robotScene.setGroundVisible(false);
        robotScene.setGroundVisible(true);
        robotScene.toggleEnhancedVisuals();
        robotScene.toggleEnhancedVisuals();
        expect(mirror.isEnabled()).toBe(false);
        robotScene.setMirrorProperties({ enabled: true, reflectionLevel: 0.3 });
        expect(mirror.isEnabled()).toBe(true);
        robotScene.setGroundVisible(false);
        expect(robotScene.ground!.isEnabled()).toBe(false);
        expect(mirror.isEnabled()).toBe(false);
        robotScene.setGroundVisible(true);
        expect(robotScene.ground!.isEnabled()).toBe(true);
        expect(mirror.isEnabled()).toBe(true);
        robotScene.setMirrorProperties({ enabled: false });
        expect(mirror.isEnabled()).toBe(false);
        panel.dispose();
    });
});
