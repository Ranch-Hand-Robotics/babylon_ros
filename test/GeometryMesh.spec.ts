/** @jest-environment jsdom */

import * as BABYLON from 'babylonjs';
import { DAEFileLoader } from '@ranchhandrobotics/babylon-collada-loader';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Mesh } from '../src/GeometryMesh';

let engine: BABYLON.NullEngine;
let scene: BABYLON.Scene;
let directory: string;

beforeEach(async () => {
    engine = new BABYLON.NullEngine();
    scene = new BABYLON.Scene(engine);
    scene.useRightHandedSystem = true;
    directory = await mkdtemp(join(tmpdir(), 'babylon-ros-mesh-'));
});

afterEach(async () => {
    scene.dispose();
    engine.dispose();
    await rm(directory, { recursive: true, force: true });
});

function load(geometry: Mesh): Promise<void> {
    return new Promise((resolve, reject) => {
        geometry.setLoadCompleteCallback(resolve);
        geometry.setLoadErrorCallback(reject);
        geometry.create(scene, undefined);
    });
}

test('imports a local binary STL through the Babylon 9 loader', async () => {
    const uri = pathToFileURL(join(__dirname, 'testdata', 'xyz_cube.stl')).href;
    const geometry = new Mesh(uri, new BABYLON.Vector3(2, 2, 2));
    await load(geometry);
    expect(geometry.meshes?.length).toBeGreaterThan(0);
    expect(geometry.meshes?.[0].getTotalVertices()).toBeGreaterThan(0);
    expect(geometry.meshes?.[0].getScene()).toBe(scene);
    expect(geometry.meshes?.[0].parent).toBe(geometry.transform);
    expect(geometry.transform?.scaling.asArray()).toEqual([2, 2, 2]);
});

test('preserves GLB hierarchy, node translations, and model scaling', async () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const binary = Buffer.from(positions.buffer);
    const json = Buffer.from(JSON.stringify({
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ name: 'root', translation: [2, 0, 0], children: [1] },
            { name: 'triangle', translation: [0, 3, 0], mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        buffers: [{ byteLength: binary.length }],
        bufferViews: [{ buffer: 0, byteLength: binary.length }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3',
            min: [0, 0, 0], max: [1, 1, 0] }],
    }));
    const paddedJson = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
    json.copy(paddedJson);
    const glb = Buffer.alloc(12 + 8 + paddedJson.length + 8 + binary.length);
    glb.writeUInt32LE(0x46546c67, 0);
    glb.writeUInt32LE(2, 4);
    glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(paddedJson.length, 12);
    glb.writeUInt32LE(0x4e4f534a, 16);
    paddedJson.copy(glb, 20);
    glb.writeUInt32LE(binary.length, 20 + paddedJson.length);
    glb.writeUInt32LE(0x004e4942, 24 + paddedJson.length);
    binary.copy(glb, 28 + paddedJson.length);
    const filename = join(directory, 'nested model.glb');
    await writeFile(filename, glb);

    const geometry = new Mesh(pathToFileURL(filename).href, new BABYLON.Vector3(2, 2, 2));
    await load(geometry);
    const triangle = geometry.meshes?.find(mesh => mesh.name === 'triangle');
    expect(triangle).toBeDefined();
    expect(triangle?.parent).not.toBe(geometry.transform);
    expect(triangle?.getAbsolutePosition().asArray()).toEqual([4, 6, 0]);
});

test('imports COLLADA using the migrated loader and the same Babylon instance', async () => {
    BABYLON.RegisterSceneLoaderPlugin(new DAEFileLoader());
    const filename = join(directory, 'triangle.dae');
    await writeFile(filename, `<?xml version="1.0"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset><unit name="meter" meter="1"/><up_axis>Y_UP</up_axis></asset>
  <library_geometries><geometry id="triangle"><mesh>
    <source id="positions">
      <float_array id="position-data" count="9">0 0 0 1 0 0 0 1 0</float_array>
      <technique_common><accessor source="#position-data" count="3" stride="3">
        <param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>
      </accessor></technique_common>
    </source>
    <vertices id="vertices"><input semantic="POSITION" source="#positions"/></vertices>
    <triangles count="1"><input semantic="VERTEX" source="#vertices" offset="0"/><p>0 1 2</p></triangles>
  </mesh></geometry></library_geometries>
  <library_visual_scenes><visual_scene id="scene">
    <node id="root"><instance_geometry url="#triangle"/></node>
  </visual_scene></library_visual_scenes>
  <scene><instance_visual_scene url="#scene"/></scene>
</COLLADA>`);
    const geometry = new Mesh(pathToFileURL(filename).href, BABYLON.Vector3.One());
    await load(geometry);
    expect(geometry.meshes?.length).toBeGreaterThan(0);
    expect(geometry.meshes?.[0]).toBeInstanceOf(BABYLON.AbstractMesh);
    expect(geometry.meshes?.[0].getScene()).toBe(scene);
    expect(geometry.meshes?.[0].getTotalVertices()).toBe(3);
});

test('rejects invalid GLB data through the public load-error callback', async () => {
    const filename = join(directory, 'invalid.glb');
    await writeFile(filename, 'not a GLB');
    const geometry = new Mesh(pathToFileURL(filename).href, BABYLON.Vector3.One());
    await expect(load(geometry)).rejects.toThrow('Failed to load model');
});
