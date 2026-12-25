/*
 * Copyright (c) 2025 Lou Amadio and Ranch Hand Robotics, LLC
 * All rights reserved.
 */

import * as BABYLON from 'babylonjs';
import {Link} from './Link';
import { Material } from './Material';
import * as Util from './util';

export enum JointType {
    Fixed = "fixed",
    Revolute = "revolute",
    Continuous = "continuous",
    Prismatic = "prismatic",
    Floating = "floating",
    Planar = "planar"
};


export class Joint {

    public name : string = "";
    public type : JointType = JointType.Fixed;

    public origin : BABYLON.Vector3 = new BABYLON.Vector3(0, 0, 0);
    public rpy : BABYLON.Vector3 = new BABYLON.Vector3(0, 0, 0);
    public axis : BABYLON.Vector3 = new BABYLON.Vector3(1, 0, 0);
    public transform : BABYLON.TransformNode | undefined;

    public parentName : string = "";
    public childName : string = "";

    public parent : Link | undefined = undefined;
    public child : Link | undefined = undefined;
    

    public lowerLimit : number = 0;
    public upperLimit : number = 0;

    private currentPosition = 0;
    private restFrame = BABYLON.Matrix.Identity();
    private direction = 1;
    public parentAttachment: BABYLON.TransformNode | undefined;
    public childAttachment: BABYLON.TransformNode | undefined;
    public readOnly = false;

    public get position(): number {
        return this.currentPosition;
    }

    public get motionAxis(): BABYLON.Vector3 {
        return this.axis.normalizeToNew().scale(this.direction);
    }

    public configureKinematics(scene: BABYLON.Scene, parentFrame: BABYLON.Matrix,
        childFrame: BABYLON.Matrix, reversed = false): void {
        this.direction = reversed ? -1 : 1;
        this.parentAttachment = new BABYLON.TransformNode(`${this.name}:parent-frame`, scene);
        this.parentAttachment.setPreTransformMatrix(parentFrame);
        this.transform = new BABYLON.TransformNode(this.name, scene);
        this.transform.rotationQuaternion = BABYLON.Quaternion.Identity();
        this.transform.parent = this.parentAttachment;
        this.childAttachment = new BABYLON.TransformNode(`${this.name}:child-frame`, scene);
        this.childAttachment.setPreTransformMatrix(BABYLON.Matrix.Invert(childFrame));
        this.childAttachment.parent = this.transform;
    }

    public setPosition(value: number, enforceLimits = true): number {
        if (this.readOnly) {
            throw new Error(`Joint ${this.name} is read-only.`);
        }
        if (!Number.isFinite(value)) {
            throw new Error(`Joint ${this.name} position must be finite.`);
        }
        if (!this.transform) {
            throw new Error(`Joint ${this.name} has not been created.`);
        }
        if (this.type === JointType.Fixed && value !== 0) {
            throw new Error(`Joint ${this.name} is fixed.`);
        }
        if (this.type === JointType.Floating || this.type === JointType.Planar) {
            throw new Error(`Joint ${this.name} does not have a scalar position.`);
        }
        if (this.type !== JointType.Fixed &&
            (!Number.isFinite(this.axis.lengthSquared()) || this.axis.lengthSquared() === 0)) {
            throw new Error(`Joint ${this.name} has an invalid or zero axis.`);
        }
        if (enforceLimits && this.type !== JointType.Continuous && this.type !== JointType.Fixed) {
            if (Number.isNaN(this.lowerLimit) || Number.isNaN(this.upperLimit) ||
                this.lowerLimit > this.upperLimit || this.lowerLimit === Infinity || this.upperLimit === -Infinity) {
                throw new Error(`Joint ${this.name} has invalid limits.`);
            }
            value = Math.max(this.lowerLimit, Math.min(this.upperLimit, value));
        }
        const axis = this.axis.normalizeToNew();
        const distance = value * this.direction;
        const motion = this.type === JointType.Prismatic
            ? BABYLON.Matrix.Translation(axis.x * distance, axis.y * distance, axis.z * distance)
            : BABYLON.Matrix.RotationAxis(axis, distance);
        const local = this.parentAttachment ? motion : motion.multiply(this.restFrame);
        const rotation = BABYLON.Quaternion.Identity();
        local.decompose(this.transform.scaling, rotation, this.transform.position);
        this.transform.rotation.setAll(0);
        this.transform.rotationQuaternion = rotation;
        this.currentPosition = value;
        return value;
    }

    public create(scene: BABYLON.Scene, materialMap : Map<string, Material>) : void {

        this.transform = new BABYLON.TransformNode(this.name, scene);
        this.transform.position = this.origin.clone();
        Util.applyRotationToTransform(this.transform, this.rpy);
        this.restFrame = this.transform.computeWorldMatrix(true).clone();
        this.currentPosition = 0;
    }

    public dispose() : void {
        if (this.parentAttachment) {
            this.parentAttachment.dispose();
        } else {
            this.transform?.dispose();
        }
    }
    
}