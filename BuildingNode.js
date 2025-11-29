import * as THREE from './libs/three.module.js';
import { getMaterialConfig } from './Material.js';

// Global tuning for physics sensitivity
const COLLISION_MULTIPLIER = 0.05; 

class BuildingNode {
    constructor(fractureObject, materialType = 'DEFAULT', config = {}) {
        this.object = fractureObject;
        this.materialConfig = getMaterialConfig(materialType);
        this.parents = []; 
        this.children = []; 
        
        // allows specific objects (like small props or lamps) 
        this.isBreakable = (config.breakable !== undefined) ? config.breakable : true;

        const size = this.object.params.size;
        const volume = size.x * size.y * size.z;
        
        // Magic number 15 dialed in to make concrete feel heavy enough vs explosion force
        const calculatedResistance = volume * this.materialConfig.strength * 15;
        // Clamp minimum to prevent tiny objects from vanishing instantly upon contact
        const baseResistance = Math.max(100, calculatedResistance);

        this.impactResistanceForMove = 5; 
        this.impactResistanceForFracture = baseResistance;
        
        // damage shouldn't accumulate forever from tiny vibrations
        this.stressDecayRate = this.impactResistanceForFracture * 0.5; 

        this.currentReceivedImpact = 0;
        this.lastDamagePoint = null;
        this.isDynamic = false; 
        this.isFractured = false;

        this._initCollisionListener();
    }

    addParent(parentNode) {
        // Build the dependency graph for structural support
        if (!this.parents.includes(parentNode)) {
            this.parents.push(parentNode);
            parentNode.children.push(this); 
        }
    }

    reset() {
        this.currentReceivedImpact = 0;
        this.isDynamic = false;
        this.isFractured = false;
        this.lastDamagePoint = null;
        
        // Reset shader uniforms if they exist
        if (this.object.updateStress) {
            this.object.updateStress(0);
        }
    }

    update(dt) {
        if (this.isFractured) return;
        
        // Slowly reduce accumulated stress if no new impacts occur
        if (this.currentReceivedImpact > 0) {
            this.currentReceivedImpact -= this.stressDecayRate * dt;
            if (this.currentReceivedImpact < 0) this.currentReceivedImpact = 0;

            let stressRatio = this.currentReceivedImpact / this.impactResistanceForFracture;
            
            // Visual feedback via shader
            if (this.object.updateStress) {
                this.object.updateStress(stressRatio);
            }
        }
    }

    _calculateGeometricWeakness(worldDirection) {
        // Hitting a thin wall from the side is much more damaging
        if (!worldDirection || !this.object.mainBody) return 1.0;

        const q = this.object.mainBody.quaternion;
        const threeQuat = new THREE.Quaternion(q.x, q.y, q.z, q.w);
        threeQuat.invert();

        // Convert impact direction to local space
        const localDir = worldDirection.clone().applyQuaternion(threeQuat).normalize();
        const size = this.object.params.size;
        
        // Estimate thickness along the impact vector
        const thickness = Math.abs(localDir.x * size.x) + 
                          Math.abs(localDir.y * size.y) + 
                          Math.abs(localDir.z * size.z);
        
        const maxDim = Math.max(size.x, size.y, size.z);
        
        // If thickness is small compared to max dimension, weakness increases
        let weaknessRatio = maxDim / Math.max(0.1, thickness);
        return 1.0 + (weaknessRatio - 1.0) * 0.15;
    }

    _initCollisionListener() {
        this.object.setCollisionCallback((e) => {
            // Get velocity along the collision normal
            const impactVelocity = e.contact.getImpactVelocityAlongNormal();
            
            // Ignore micro-collisions resting contact to save CPU
            if (Math.abs(impactVelocity) > 1.5) { 
                let worldContactPoint = null;
                let impactNormal = null; 

                // Determine exact contact point for shader effects
                if (this.object.mainBody && e.contact.bi.id === this.object.mainBody.id) {
                    const r = e.contact.ri; 
                    const bodyPos = this.object.mainBody.position;
                    worldContactPoint = new THREE.Vector3(bodyPos.x + r.x, bodyPos.y + r.y, bodyPos.z + r.z);
                    const n = e.contact.ni;
                    impactNormal = new THREE.Vector3(-n.x, -n.y, -n.z);
                } else if (this.object.mainBody) {
                    const r = e.contact.rj; 
                    const bodyPos = this.object.mainBody.position;
                    worldContactPoint = new THREE.Vector3(bodyPos.x + r.x, bodyPos.y + r.y, bodyPos.z + r.z);
                    const n = e.contact.ni;
                    impactNormal = new THREE.Vector3(n.x, n.y, n.z);
                }
                
                let damage = Math.abs(impactVelocity) * COLLISION_MULTIPLIER;

                // heavier objects deal more damage
                let myMass = this.object.mainBody ? this.object.mainBody.mass : 1;
                let otherBody = (e.contact.bi.id === this.object.mainBody.id) ? e.contact.bj : e.contact.bi;
                
                // If other body is static treat as infinite/heavy
                let impactMass = otherBody.mass > 0 ? otherBody.mass : myMass;

                damage *= impactMass;
                
                // Reduce damage from tiny debris
                if (impactMass < 1.0) damage *= 0.1;

                this.receiveImpact(damage, worldContactPoint, impactNormal);
            }
        });
    }

    receiveImpact(force, point = null, direction = null) {
        if (this.isFractured) return;
        
        const weaknessMultiplier = this._calculateGeometricWeakness(direction);
        const effectiveDamage = force * weaknessMultiplier;

        this.currentReceivedImpact += effectiveDamage;
        if (point) this.lastDamagePoint = point;

        // Update visual stress shader
        let stressRatio = this.currentReceivedImpact / this.impactResistanceForFracture;
        stressRatio = Math.min(Math.max(stressRatio, 0), 1.0);
        
        if (this.object.updateStress) {
            this.object.updateStress(stressRatio);
        }
        
        // Critical threshold check
        if (this.currentReceivedImpact > this.impactResistanceForFracture) {
            // To shatter or just to fly away?
            if (!this.isBreakable) {
                // For indestructible props
                // so they get knocked around by the blast.
                this.wakeUp();
            } else {
                // Actual structural failure
                const intensity = this.currentReceivedImpact / this.impactResistanceForFracture;
                this.fracture(this.lastDamagePoint, intensity);
            }
            
        } else if (this.currentReceivedImpact > this.impactResistanceForMove) {
            // Minor damage
            this.wakeUp(); 
        }
    }

    wakeUp() {
        if (this.isFractured) return; 
        if (this.isDynamic) return;   
        
        this.isDynamic = true;
        this.object.activatePhysics();
        
        // Chain reaction
        this.notifyChildren();
    }

    fracture(point = null, intensity = 1.0) {
        if (this.isFractured) return;
        
        this.isFractured = true;
        this.isDynamic = true;

        if (this.object.collapse) {
            this.object.collapse(point, intensity); 
        }
        
        this.notifyChildren();
    }

    notifyChildren() {
        this.children.forEach(child => {
            child.wakeUp();
        });
    }
}

export { BuildingNode };