/*
 * Copyright (c) 2025 Lou Amadio and Ranch Hand Robotics, LLC
 * All rights reserved.
 */

import * as BABYLON from 'babylonjs';
import * as GUI from 'babylonjs-gui';

/** An independently rendered, clickable orientation cube in the lower-right corner. */
export class ViewCubeGizmo {
  private readonly cubeSize = 150 * 0.75;
  private scene: BABYLON.Scene;
  private camera: BABYLON.ArcRotateCamera;
  private guiTexture: GUI.AdvancedDynamicTexture;
  private container: GUI.Rectangle;
  private homeButton: GUI.Button;
  private resetCameraCallback: () => void;
  private cubeScene: BABYLON.Scene;
  private cubeCamera: BABYLON.ArcRotateCamera;
  private faces: Map<string, BABYLON.Mesh> = new Map();
  private currentAnimationFrame: number | null = null;
  private renderObserver: BABYLON.Observer<BABYLON.Scene>;
  private afterRenderObserver: BABYLON.Observer<BABYLON.Scene>;
  private pointerObserver: BABYLON.Observer<BABYLON.PointerInfoPre>;
  private disposeObserver: BABYLON.Observer<BABYLON.Scene>;
  private keyboardObserver: BABYLON.Observer<BABYLON.KeyboardInfo> | null = null;
  private press: { pointerId: number; face: string; position: BABYLON.Vector2; dragging: boolean } | null = null;
  private hoveredFace: string | null = null;
  private previousCursor: string | null = null;
  private readonly cancelPointer = (event?: PointerEvent) => {
    if (event && event.pointerId !== this.press?.pointerId) return;
    this.press = null;
    this.setHoveredFace(null);
  };
  private disposed = false;

  // Face orientations for the view cube
  // ROS axes are rotated -PI/2 around X: X -> X, Y -> -Z, Z -> Y.
  // Each entry is [alpha, beta]; stay 0.01 radians off the poles to avoid singularities.
  private readonly FACE_ORIENTATIONS: { [key: string]: [number, number] } = {
    'X+': [0, Math.PI / 2],
    'X-': [Math.PI, Math.PI / 2],
    'Y+': [-Math.PI / 2, Math.PI / 2],
    'Y-': [Math.PI / 2, Math.PI / 2],
    'Z+': [Math.PI / 2, 0.01], // ROS +X points right and +Y points up.
    'Z-': [0, Math.PI - 0.01]
  };

  private readonly FACE_COLORS: { [key: string]: string } = {
    'X+': '#c94b4b', 'X-': '#963838',
    'Y+': '#419b60', 'Y-': '#307448',
    'Z+': '#477ac7', 'Z-': '#355b95'
  };

  constructor(
    scene: BABYLON.Scene,
    camera: BABYLON.ArcRotateCamera,
    guiTexture: GUI.AdvancedDynamicTexture,
    resetCameraCallback: () => void
  ) {
    this.scene = scene;
    this.camera = camera;
    this.guiTexture = guiTexture;
    this.resetCameraCallback = resetCameraCallback;

    // Keep the cube out of the model's picking, bounds, lights, and depth buffer.
    this.cubeScene = new BABYLON.Scene(scene.getEngine(), { virtual: true });
    this.cubeScene.useRightHandedSystem = scene.useRightHandedSystem;
    this.cubeScene.autoClear = false;
    this.cubeCamera = new BABYLON.ArcRotateCamera("viewCubeCamera",
      camera.alpha, camera.beta, 3, BABYLON.Vector3.Zero(), this.cubeScene);
    this.cubeCamera.mode = BABYLON.Camera.ORTHOGRAPHIC_CAMERA;
    this.cubeCamera.orthoLeft = this.cubeCamera.orthoBottom = -0.95;
    this.cubeCamera.orthoRight = this.cubeCamera.orthoTop = 0.95;
    this.createCube();
    this.container = this.createContainer();
    this.homeButton = this.createHomeButton();

    this.renderObserver = scene.onBeforeRenderObservable.add(() => this.updateVisualState());
    this.afterRenderObserver = scene.onAfterRenderObservable.add(() => {
      this.updateVisualState();
      const engine = scene.getEngine();
      const viewport = engine.currentViewport;
      try {
        this.cubeScene.render();
      } finally {
        if (viewport) engine.setViewport(viewport);
      }
    });
    this.pointerObserver = scene.onPrePointerObservable.add(info => this.handlePointer(info), -1, true);
    const canvas = scene.getEngine().getRenderingCanvas();
    canvas?.addEventListener('pointercancel', this.cancelPointer);
    canvas?.addEventListener('lostpointercapture', this.cancelPointer);
    this.disposeObserver = scene.onDisposeObservable.add(() => this.dispose());
    this.updateVisualState();
  }

  private createContainer(): GUI.Rectangle {
    const container = new GUI.Rectangle("viewCubeContainer");
    container.widthInPixels = this.cubeSize;
    container.heightInPixels = 35;
    container.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
    container.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_BOTTOM;
    container.leftInPixels = -15;
    container.topInPixels = -47;
    container.thickness = 0;
    container.background = "transparent";

    this.guiTexture.addControl(container);
    return container;
  }

  private createCube(): void {
    const sides: [string, BABYLON.Vector3, BABYLON.Vector3][] = [
      ['X+', new BABYLON.Vector3(0.5, 0, 0), new BABYLON.Vector3(0, -Math.PI / 2, 0)],
      ['X-', new BABYLON.Vector3(-0.5, 0, 0), new BABYLON.Vector3(0, Math.PI / 2, 0)],
      ['Y+', new BABYLON.Vector3(0, 0, -0.5), BABYLON.Vector3.Zero()],
      ['Y-', new BABYLON.Vector3(0, 0, 0.5), new BABYLON.Vector3(0, Math.PI, 0)],
      ['Z+', new BABYLON.Vector3(0, 0.5, 0), new BABYLON.Vector3(Math.PI / 2, 0, 0)],
      ['Z-', new BABYLON.Vector3(0, -0.5, 0), new BABYLON.Vector3(-Math.PI / 2, 0, 0)]
    ];
    for (const [name, position, rotation] of sides) {
      const face = BABYLON.MeshBuilder.CreatePlane(`viewCubeFace_${name}`, { size: 1 }, this.cubeScene);
      face.position = position;
      face.rotation = rotation;
      const material = new BABYLON.StandardMaterial(`viewCubeMaterial_${name}`, this.cubeScene);
      material.disableLighting = true;
      material.specularColor = BABYLON.Color3.Black();
      material.emissiveColor = BABYLON.Color3.Black();
      if (this.scene.getEngine().getRenderingCanvas()) {
        const texture = new BABYLON.DynamicTexture(`viewCubeLabel_${name}`, 256, this.cubeScene, true);
        if (this.cubeScene.useRightHandedSystem) {
          texture.uScale = -1;
          texture.uOffset = 1;
        }
        const context = texture.getContext();
        context.fillStyle = this.FACE_COLORS[name];
        context.fillRect(0, 0, 256, 256);
        context.strokeStyle = '#182332';
        context.lineWidth = 12;
        context.strokeRect(0, 0, 256, 256);
        texture.drawText(name, null, 154, 'bold 76px sans-serif', 'white', null);
        material.emissiveTexture = texture;
      } else {
        material.emissiveColor = BABYLON.Color3.FromHexString(this.FACE_COLORS[name]);
      }
      face.material = material;
      face.computeWorldMatrix(true);
      this.faces.set(name, face);
    }
  }

  private createHomeButton(): GUI.Button {
    const homeButton = GUI.Button.CreateSimpleButton("viewCubeHome", "\u{1F3E0}");
    homeButton.widthInPixels = 32;
    homeButton.heightInPixels = 32;
    homeButton.fontFamily = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
    homeButton.fontSizeInPixels = 20;
    homeButton.accessibilityTag = { description: "Home" };
    homeButton.color = "white";
    homeButton.background = "transparent";
    homeButton.hoverCursor = "pointer";
    homeButton.horizontalAlignment = GUI.Control.HORIZONTAL_ALIGNMENT_RIGHT;
    homeButton.verticalAlignment = GUI.Control.VERTICAL_ALIGNMENT_BOTTOM;
    homeButton.topInPixels = 0;
    homeButton.thickness = 0;

    homeButton.onPointerUpObservable.add(() => {
      this.resetCamera();
    });

    this.container.addControl(homeButton);
    return homeButton;
  }

  private updateVisualState(): void {
    const engine = this.scene.getEngine();
    const scale = engine.getHardwareScalingLevel();
    const width = engine.getRenderWidth() * scale;
    const height = engine.getRenderHeight() * scale;
    const size = Math.max(1, Math.min(this.cubeSize, width - 40, height - 80));
    this.container.widthInPixels = size;
    this.cubeCamera.viewport = new BABYLON.Viewport(
      Math.max(0, 1 - (size + 20) / width), Math.min(60 / height, 1 - size / height),
      size / width, size / height);
    this.cubeCamera.alpha = this.camera.alpha;
    this.cubeCamera.beta = this.camera.beta;
    this.cubeCamera.upVector = this.camera.upVector.clone();
    this.cubeCamera.getViewMatrix(true);
    this.cubeCamera.getProjectionMatrix(true);
    // Highlight the face that is closest to the current view
    const currentAlpha = this.camera.alpha;
    const currentBeta = this.camera.beta;
    // Quarter turns keep the polar labels upright without rotating the square edges out of alignment.
    const quarterTurn = Math.PI / 2;
    const polarRotation = (Math.round(currentAlpha / quarterTurn) + 1) * quarterTurn;
    this.faces.get('Z+')!.rotation.z = polarRotation;
    this.faces.get('Z-')!.rotation.z = -polarRotation;

    let closestFace = 'X+';
    let minDiff = Number.MAX_VALUE;

    for (const [face, [alpha, beta]] of Object.entries(this.FACE_ORIENTATIONS)) {
      const dot = Math.sin(beta) * Math.sin(currentBeta) * Math.cos(alpha - currentAlpha)
        + Math.cos(beta) * Math.cos(currentBeta);
      const diff = Math.acos(BABYLON.Scalar.Clamp(dot, -1, 1));

      if (diff < minDiff) {
        minDiff = diff;
        closestFace = face;
      }
    }

    this.faces.forEach((mesh, face) => {
      mesh.renderOutline = face === this.hoveredFace || (face === closestFace && minDiff < 0.5);
      mesh.outlineColor = BABYLON.Color3.White();
      mesh.outlineWidth = 0.015;
    });
  }

  private handlePointer(info: BABYLON.PointerInfoPre): void {
    if (this.disposed || info.skipOnPointerObservable) return;
    const types = BABYLON.PointerEventTypes;
    if (![types.POINTERDOWN, types.POINTERUP, types.POINTERMOVE, types.POINTERWHEEL].includes(info.type)) return;
    this.updateVisualState();
    const engine = this.scene.getEngine();
    const viewport = this.cubeCamera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
    const x = info.localPosition.x / engine.getHardwareScalingLevel();
    const y = info.localPosition.y / engine.getHardwareScalingLevel();
    const top = engine.getRenderHeight() - viewport.y - viewport.height;
    const inside = x >= viewport.x && x <= viewport.x + viewport.width
      && y >= top && y <= top + viewport.height;
    const event = info.event as PointerEvent;
    const press = this.press;
    const captured = press && event.pointerId === press.pointerId;
    // Home overlaps the viewport's lower-right corner; let GUI handle it unless dragging.
    if (!captured && (!inside || this.homeButton.contains(x, y))) {
      this.setHoveredFace(null);
      return;
    }
    info.skipOnPointerObservable = true;
    if (captured && info.type === types.POINTERMOVE) {
      const dx = info.localPosition.x - press.position.x;
      const dy = info.localPosition.y - press.position.y;
      if (!press.dragging && Math.hypot(dx, dy) < 4) return;
      press.dragging = true;
      press.position.copyFrom(info.localPosition);
      const radiansPerPixel = Math.PI / (viewport.width * engine.getHardwareScalingLevel());
      this.camera.alpha += dx * radiansPerPixel * (this.scene.useRightHandedSystem ? 1 : -1);
      this.camera.beta = BABYLON.Scalar.Clamp(this.camera.beta - dy * radiansPerPixel,
        this.camera.lowerBetaLimit ?? 0.01, this.camera.upperBetaLimit ?? Math.PI - 0.01);
      this.setHoveredFace(null);
      return;
    }
    const pick = inside ? this.cubeScene.pick(info.localPosition.x, info.localPosition.y,
      mesh => this.faces.has(mesh.name.replace('viewCubeFace_', ''))
        && BABYLON.Vector3.Dot(mesh.position, this.cubeCamera.position) > 0,
      false, this.cubeCamera) : null;
    const face = pick?.hit ? pick.pickedMesh!.name.replace('viewCubeFace_', '') : null;
    this.setHoveredFace(face);
    const canvas = engine.getRenderingCanvas();
    if (info.type === types.POINTERDOWN && event.button === 0 && !press && face) {
      this.cancelAnimation();
      this.press = { pointerId: event.pointerId, face, position: info.localPosition.clone(), dragging: false };
      canvas?.setPointerCapture(event.pointerId);
    } else if (info.type === types.POINTERUP && captured) {
      if (!press.dragging && face === press.face) this.rotateCameraToFace(face);
      this.press = null;
      if (canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    }
  }

  private setHoveredFace(face: string | null): void {
    this.hoveredFace = face;
    const canvas = this.scene.getEngine().getRenderingCanvas();
    if (!canvas) return;
    if (face) {
      if (this.previousCursor === null) this.previousCursor = canvas.style.cursor;
      canvas.style.cursor = 'pointer';
    } else if (this.previousCursor !== null) {
      canvas.style.cursor = this.previousCursor;
      this.previousCursor = null;
    }
  }

  private normalizeAngle(angle: number): number {
    return Math.atan2(Math.sin(angle), Math.cos(angle));
  }

  private rotateCameraToFace(face: string): void {
    if (this.disposed) return;
    const orientation = this.FACE_ORIENTATIONS[face];
    if (!orientation) {
      console.warn(`Unknown face: ${face}`);
      return;
    }

    this.cancelAnimation();

    const [targetAlpha, targetBeta] = orientation;

    // Smoothly animate camera to target orientation
    const frameCount = 30;
    let frame = 0;

    const startAlpha = this.camera.alpha;
    const startBeta = this.camera.beta;

    // Handle alpha angle wrapping for shortest path
    const deltaAlpha = this.normalizeAngle(targetAlpha - startAlpha);

    const animation = () => {
      frame++;
      const t = frame / frameCount;
      const eased = this.easeInOutCubic(t);

      this.camera.alpha = startAlpha + deltaAlpha * eased;
      this.camera.beta = startBeta + (targetBeta - startBeta) * eased;

      if (frame < frameCount) {
        this.currentAnimationFrame = requestAnimationFrame(animation);
      } else {
        this.currentAnimationFrame = null;
      }
    };

    animation();
  }

  private easeInOutCubic(t: number): number {
    return t < 0.5
      ? 4 * t * t * t
      : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  /**
   * Set up keyboard controls for view cube navigation
   */
  public setupKeyboardControls(): void {
    if (this.disposed || this.keyboardObserver) return;
    this.keyboardObserver = this.scene.onKeyboardObservable.add((kbInfo) => {
      const event = kbInfo.event as KeyboardEvent;
      const target = event.target;
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.altKey || event.metaKey
        || event.shiftKey || event.isComposing
        || (target instanceof Element
          && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))) {
        return;
      }
      if (kbInfo.type === BABYLON.KeyboardEventTypes.KEYDOWN) {
        switch (kbInfo.event.key.toLowerCase()) {
          case '1':
            this.rotateCameraToFace('X+');
            break;
          case '2':
            this.rotateCameraToFace('X-');
            break;
          case '3':
            this.rotateCameraToFace('Y+');
            break;
          case '4':
            this.rotateCameraToFace('Y-');
            break;
          case '5':
            this.rotateCameraToFace('Z+');
            break;
          case '6':
            this.rotateCameraToFace('Z-');
            break;
          case 'h':
            this.resetCamera();
            break;
        }
      }
    });
  }

  private resetCamera(): void {
    if (this.disposed) return;
    this.cancelAnimation();
    this.resetCameraCallback();
  }

  /**
   * Stop navigation and camera inertia before resetting or changing views.
   */
  public cancelAnimation(): void {
    if (this.currentAnimationFrame !== null) {
      cancelAnimationFrame(this.currentAnimationFrame);
      this.currentAnimationFrame = null;
    }
    this.camera.inertialAlphaOffset = 0;
    this.camera.inertialBetaOffset = 0;
    this.camera.inertialRadiusOffset = 0;
    this.camera.inertialPanningX = 0;
    this.camera.inertialPanningY = 0;
  }

  /**
   * Dispose of all resources
   */
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelAnimation();
    this.scene.onBeforeRenderObservable.remove(this.renderObserver);
    this.scene.onAfterRenderObservable.remove(this.afterRenderObserver);
    this.scene.onPrePointerObservable.remove(this.pointerObserver);
    this.scene.onKeyboardObservable.remove(this.keyboardObserver);
    this.scene.onDisposeObservable.remove(this.disposeObserver);
    this.keyboardObserver = null;
    const canvas = this.scene.getEngine().getRenderingCanvas();
    if (this.press && canvas?.hasPointerCapture(this.press.pointerId)) {
      canvas.releasePointerCapture(this.press.pointerId);
    }
    this.cancelPointer();
    canvas?.removeEventListener('pointercancel', this.cancelPointer);
    canvas?.removeEventListener('lostpointercapture', this.cancelPointer);
    this.guiTexture.removeControl(this.container);
    this.container.dispose();
    this.cubeScene.dispose();
    this.faces.clear();
  }
}
