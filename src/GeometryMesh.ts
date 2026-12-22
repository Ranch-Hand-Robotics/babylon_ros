/*
 * Copyright (c) 2025 Lou Amadio and Ranch Hand Robotics, LLC
 * All rights reserved.
 */

import * as BABYLON from 'babylonjs';
import 'babylonjs-loaders';
import { IGeometry } from "./IGeometry";
import { Material } from "./Material";
import path from 'path';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';

export class Mesh implements IGeometry {
    public uri: string = "";
    public scale: BABYLON.Vector3 = new BABYLON.Vector3(1.0, 1.0, 1.0);

    public meshes: BABYLON.AbstractMesh[] | undefined = undefined;
    public transform : BABYLON.TransformNode | undefined = undefined;
    public material : Material | undefined = undefined;
    public skeletons : BABYLON.Skeleton[] | undefined = undefined;
    private ext: string = "";
    private name: string = "mesh";
    private forcedExtension: string | undefined;
    private onLoadComplete?: () => void;
    private onLoadError?: (error: Error) => void;
    private disposed = false;
    private onLoadProgress?: (event: BABYLON.ISceneLoaderProgressEvent) => void;

    private normalizeExtension(ext: string | undefined): string {
        if (!ext) {
            return '';
        }

        const trimmed = ext.trim();
        if (!trimmed) {
            return '';
        }

        return trimmed.startsWith('.') ? trimmed.toLowerCase() : `.${trimmed.toLowerCase()}`;
    }

    private extensionFromUri(uri: string): string {
        const cleanUri = uri.split('#')[0].split('?')[0];
        const slash = cleanUri.lastIndexOf('/');
        const dot = cleanUri.lastIndexOf('.');

        if (dot > slash && dot >= 0) {
            return this.normalizeExtension(cleanUri.substring(dot));
        }

        return '';
    }

    private inferMimeType(ext: string): string {
        switch (ext) {
            case '.glb':
                return 'model/gltf-binary';
            case '.gltf':
                return 'model/gltf+json';
            case '.stl':
                return 'model/stl';
            case '.obj':
                return 'text/plain';
            case '.dae':
                return 'model/vnd.collada+xml';
            default:
                return 'application/octet-stream';
        }
    }

    private encodeBase64(input: string): string {
        // Browser webview path
        if (typeof btoa === 'function') {
            const bytes = new TextEncoder().encode(input);
            let binary = '';
            bytes.forEach((b) => {
                binary += String.fromCharCode(b);
            });
            return btoa(binary);
        }

        // Node/test path
        return Buffer.from(input, 'utf8').toString('base64');
    }

    private normalizeAsciiStl(content: string): string {
        // Some test and generated files include comment/header lines before `solid`.
        // Babylon STL loader can mis-detect these as binary STL.
        const solidIndex = content.search(/^\s*solid\b/im);
        if (solidIndex <= 0) {
            return content;
        }

        return content.slice(solidIndex);
    }

    private looksLikeAsciiStl(content: string): boolean {
        const hasSolid = /^\s*solid\b/im.test(content);
        const hasFacet = /\bfacet\s+normal\b/i.test(content);
        return hasSolid && hasFacet;
    }

    private async retryLoadAsAsciiStl(scene: BABYLON.Scene): Promise<void> {
        try {
            const response = await fetch(this.uri);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const stlText = await response.text();
            const normalizedStl = this.normalizeAsciiStl(stlText);

            if (!this.looksLikeAsciiStl(normalizedStl)) {
                throw new Error('Fallback only applies to ASCII STL content');
            }

            const meshData = this.encodeBase64(normalizedStl);

            await this.importMeshes(scene, 'data:;base64,' + meshData, {
                pluginExtension: '.stl',
            });
        } catch (error) {
            this.loadFailed('Failed to load ASCII STL', error);
        }
    }

    private async importMeshes(
        scene: BABYLON.Scene,
        source: string,
        options: BABYLON.ImportMeshOptions,
        retryAsciiStl = false
    ): Promise<void> {
        let result: BABYLON.ISceneLoaderAsyncResult;
        try {
            result = await BABYLON.ImportMeshAsync(source, scene, {
                ...options,
                onProgress: this.onLoadProgress,
            });
        } catch (error) {
            if (retryAsciiStl && !this.disposed) {
                await this.retryLoadAsAsciiStl(scene);
            } else if (!this.disposed) {
                this.loadFailed('Failed to load model', error);
            }
            return;
        }
        this.meshCallback(scene, result.meshes, result.particleSystems, result.skeletons,
            result.animationGroups, result.transformNodes, result.geometries,
            result.lights, result.spriteManagers);
    }

    constructor(uri: string, scale: BABYLON.Vector3, forcedExtension?: string) {
        this.uri = uri;
        this.scale = scale;
        this.forcedExtension = forcedExtension;
    }
    
    public setLoadCompleteCallback(callback: () => void): void {
        this.onLoadComplete = callback;
    }

    public setLoadErrorCallback(callback: (error: Error) => void): void {
        this.onLoadError = callback;
    }

    private loadFailed(message: string, exception?: unknown): void {
        const error = new Error(exception instanceof Error
            ? `${message}: ${exception.message}` : message);
        if (this.onLoadError) {
            this.onLoadError(error);
        } else {
            console.error(error);
        }
    }
    
    public setLoadProgressCallback(callback: (event: BABYLON.ISceneLoaderProgressEvent) => void): void {
        this.onLoadProgress = callback;
    }
    
    private meshCallback(scene: BABYLON.Scene, meshes : BABYLON.AbstractMesh[], particleSystems : BABYLON.IParticleSystem[] | undefined, skeletons : BABYLON.Skeleton[] | undefined, animationGroups: BABYLON.AnimationGroup[], transformNodes: BABYLON.TransformNode[], geometries: BABYLON.Geometry[], lights: BABYLON.Light[], spriteManagers: BABYLON.ISpriteManager[]) {
        if (this.disposed) {
            meshes.forEach(mesh => mesh.dispose());
            transformNodes.forEach(node => node.dispose());
            skeletons?.forEach(skeleton => skeleton.dispose());
            animationGroups.forEach(group => group.dispose());
            return;
        }
        if (meshes.length === 0 && this.onLoadError) {
            this.loadFailed('Model contained no meshes');
            return;
        }
        // Get a pointer to the mesh
        if (meshes.length > 0 && this.transform != undefined) {
            this.meshes = meshes;
            if (this.transform != undefined) {
                const rootTransform = this.transform;
                const rootTransformNodes = transformNodes.filter(tn => !tn.parent);
                rootTransformNodes.forEach((tn) => {
                    tn.parent = rootTransform;
                });

                // Attach only roots; reparenting every GLB mesh loses its node transforms.
                this.meshes.forEach((m) => {
                    if (!m.parent) {
                        m.parent = rootTransform;
                    }
                });

                if (this.ext.toLowerCase().indexOf('.stl') !== -1) {
                    this.meshes.forEach(m => {
                        if (this.transform != undefined) {
                            m.addRotation(0, 0, Math.PI).addRotation(Math.PI/2, 0, 0);
                            // Invert the left handed mesh to conform to the right handed coodinate system
                            m.scaling = new BABYLON.Vector3(-1, 1, 1);
                            m.parent = this.transform;
                            
                            if (this.material != undefined && this.material.material != undefined) {
                                m.material = this.material.material;
                            }
                        }
                    });                
                } else if (this.ext.toLowerCase().indexOf('.obj') !== -1) {
                    this.meshes.forEach(m => {
                        if (this.transform != undefined) {
                            m.parent = this.transform;
                            
                            // For OBJ files, preserve materials from MTL file if they exist
                            // Only override if URDF material is explicitly defined
                            if (this.material != undefined && this.material.material != undefined) {
                                m.material = this.material.material;
                            } else if (m.material) {
                                // Enhance existing MTL materials for better appearance
                                const mat = m.material as BABYLON.StandardMaterial;
                                if (mat) {
                                    // Ensure proper lighting response
                                    if (!mat.diffuseColor || (mat.diffuseColor.r === 0 && mat.diffuseColor.g === 0 && mat.diffuseColor.b === 0)) {
                                        mat.diffuseColor = new BABYLON.Color3(0.8, 0.8, 0.8);
                                    }
                                    mat.specularColor = new BABYLON.Color3(0.2, 0.2, 0.2); // Subtle specularity
                                    mat.backFaceCulling = true; // Normal culling for clean look
                                }
                            }
                        }
                    });
                } else if (this.ext.toLowerCase().indexOf('.3mf') !== -1) {
                    this.meshes.forEach(m => {
                        if (this.transform != undefined) {
                            m.parent = this.transform;
                            if (this.material != undefined && this.material.material != undefined) {
                                m.material = this.material.material;
                            }
                        }
                    });
                } 

                // Ensure transforms are up-to-date after dynamic reparenting/scaling.
                // Without this, world bounds can remain stale for the first frames,
                // making imported models (especially GLB) appear at incorrect scale.
                this.transform.computeWorldMatrix(true);
                rootTransformNodes.forEach((tn) => {
                    tn.computeWorldMatrix(true);
                });
                this.meshes.forEach((m) => {
                    m.computeWorldMatrix(true);
                    m.refreshBoundingInfo({});
                });
            }
        }
        
        // Call the load complete callback if set
        if (this.onLoadComplete) {
            this.onLoadComplete();
        }
    }


    public create(scene: BABYLON.Scene, mat : Material | undefined) : void {
        this.material = mat ?? this.material;

        if (this.uri.startsWith("file://"))
        {
            // Handle relative paths
            var filePath = this.uri.startsWith('file:///')
                ? fileURLToPath(this.uri)
                : this.uri.substring(7);
            if (!path.isAbsolute(filePath)) {
                filePath = path.join(__dirname, filePath);
            }
            this.ext = filePath.substring(filePath.lastIndexOf('.'));
            if (this.forcedExtension) {
                this.ext = this.forcedExtension;
            }
            this.ext = this.normalizeExtension(this.ext);
            this.name = path.basename(filePath, this.ext);
            var meshdata = readFileSync(filePath).toString('base64');
            const mimeType = this.inferMimeType(this.ext);

            this.transform = new BABYLON.TransformNode(`mesh_${this.name}`, scene);
            this.transform.scaling = this.scale;

            // Force the file to be read as base64 encoded data blob
            void this.importMeshes(scene, `data:${mimeType};base64,` + meshdata, {
                pluginExtension: this.ext,
            });
        } else {
            const cleanUri = this.uri.split('#')[0].split('?')[0];
            let filename = cleanUri.substring(cleanUri.lastIndexOf('/') + 1);
            if (filename) {
                let base = this.uri.substring(0, this.uri.lastIndexOf('/') + 1);
                this.ext = this.extensionFromUri(this.uri);
                if (this.forcedExtension) {
                    this.ext = this.forcedExtension;
                }
                this.ext = this.normalizeExtension(this.ext);
                this.name = filename.substring(0, filename.lastIndexOf('.'));
                this.transform = new BABYLON.TransformNode(`mesh_${this.name}`, scene);
                this.transform.scaling = this.scale;

                const isStl = this.ext.toLowerCase().indexOf('.stl') !== -1;
                void this.importMeshes(scene, this.uri.substring(this.uri.lastIndexOf('/') + 1), {
                    rootUrl: base,
                    pluginExtension: this.ext || undefined,
                }, isStl);
            }
        }
    }

    public dispose(): void {
        this.disposed = true;
        if (this.skeletons != undefined) {
            this.skeletons.forEach(s => {
                s.bones.forEach(b => {
                    b.getChildMeshes().forEach(m => {
                        m.dispose();
                    });
                });
                
                s.dispose();
            });
        }

        if (this.meshes != undefined) {
            this.meshes.forEach(m => {
                m.dispose();
            });
        }
        this.transform?.dispose();
    }
}