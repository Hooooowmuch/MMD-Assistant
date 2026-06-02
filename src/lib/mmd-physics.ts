import * as THREE from 'three';
import * as CANNON from 'cannon-es';

export interface PhysicsBone {
  bone: THREE.Bone;
  body: CANNON.Body;
  constraint?: CANNON.Constraint;
}

export class MMDPhysicsSimulator {
  private world: CANNON.World;
  private physicsBones: PhysicsBone[] = [];
  private timeStep = 1 / 60;
  
  constructor() {
    this.world = new CANNON.World();
    this.world.gravity.set(0, -9.82, 0);
    this.world.broadphase = new CANNON.NaiveBroadphase();
    (this.world.solver as CANNON.GSSolver).iterations = 10;
  }
  
  addPhysicsBone(bone: THREE.Bone, mass: number = 1.0, radius: number = 0.1): void {
    const shape = new CANNON.Sphere(radius);
    const body = new CANNON.Body({ mass, shape });
    
    const worldPos = new THREE.Vector3();
    bone.getWorldPosition(worldPos);
    body.position.set(worldPos.x, worldPos.y, worldPos.z);
    
    this.world.addBody(body);
    this.physicsBones.push({ bone, body });
  }
  
  addConstraint(bone1: THREE.Bone, bone2: THREE.Bone, stiffness: number = 100): void {
    const body1 = this.physicsBones.find(pb => pb.bone === bone1)?.body;
    const body2 = this.physicsBones.find(pb => pb.bone === bone2)?.body;
    
    if (body1 && body2) {
      const constraint = new CANNON.PointToPointConstraint(
        body1,
        new CANNON.Vec3(0, 0, 0),
        body2,
        new CANNON.Vec3(0, 0, 0)
      );
      this.world.addConstraint(constraint);
      
      const pb = this.physicsBones.find(pb => pb.bone === bone1);
      if (pb) {
        pb.constraint = constraint;
      }
    }
  }
  
  update(deltaTime: number): void {
    this.world.step(this.timeStep, deltaTime, 3);
    
    for (const pb of this.physicsBones) {
      const pos = pb.body.position;
      pb.bone.position.set(pos.x, pos.y, pos.z);
      
      const quat = pb.body.quaternion;
      pb.bone.quaternion.set(quat.x, quat.y, quat.z, quat.w);
    }
  }
  
  dispose(): void {
    for (const pb of this.physicsBones) {
      this.world.removeBody(pb.body);
      if (pb.constraint) {
        this.world.removeConstraint(pb.constraint);
      }
    }
    this.physicsBones = [];
  }
}