import * as THREE from './libs/three.module.js';

class WorldManager {
    constructor(scene, cannon, fractureObjectCls, particleManager) {
        this.scene = scene;
        this.CANNON = cannon;
        this.FractureObject = fractureObjectCls;
        this.particleManager = particleManager; // Particle manager ref

        this.world = null;
        this.groundBody = null;
        this.fractureObjects = [];
        
        // Exposed control hooks for GUI
        this.globalParams = {
            totalFragments: 0,
            gravity: -30,
            lightIntensity: 1.2,
            ambientLight: 0.3,
            collapseAll: () => this.collapseAllObjects(),
            separateAll: () => this.separateAll(),
            resetAll: () => this.resetAllObjects(),
            reconstructAll: () => this.reconstructAllObjects(),
        };

        this._initWorld();
        this._initLights();
    }

    _initWorld() {
        this.world = new this.CANNON.World();
        this.world.gravity.set(0, this.globalParams.gravity, 0);

        // Sweep-and-Prune is generally faster for scenes with many objects
        // that don't move too fast (like a collapsing building).
        this.world.broadphase = new this.CANNON.SAPBroadphase(this.world);
        this.world.solver.iterations = 5; 
        this.world.allowSleep = true;
        
        // Physics Plane
        this.groundBody = new this.CANNON.Body({ mass: 0, shape: new this.CANNON.Plane() });
        this.groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
        this.groundBody.position.set(0, 0, 0);
        this.world.addBody(this.groundBody);
        
        // Visual Plane
        const groundMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(100, 100),
            new THREE.MeshStandardMaterial({ color: 0x444444, side: THREE.DoubleSide })
        );
        groundMesh.rotation.x = -Math.PI / 2;
        groundMesh.position.y = 0;
        groundMesh.receiveShadow = true;
        this.scene.add(groundMesh);
    }
    
    _initLights() {
        // Main directional sun
        this.light = new THREE.DirectionalLight(0xffffff, this.globalParams.lightIntensity);
        this.light.position.set(5, 10, 7);
        this.light.castShadow = true;
        
        // High-res shadows required for clean architectural lines
        this.light.shadow.mapSize.width = 2048; 
        this.light.shadow.mapSize.height = 2048;
        this.light.shadow.camera.near = 0.5;
        this.light.shadow.camera.far = 50;
        this.light.shadow.camera.left = -20;
        this.light.shadow.camera.right = 20;
        this.light.shadow.camera.top = 20;
        this.light.shadow.camera.bottom = -20;
        this.light.shadow.bias = -0.002
        this.scene.add(this.light);

        this.ambientLight = new THREE.AmbientLight(0xffffff, this.globalParams.ambientLight);
        this.scene.add(this.ambientLight);
    }

    setGravity(v) {
        this.globalParams.gravity = v;
        if (this.world) this.world.gravity.set(0, v, 0);
    }

    addFractureObject(config) {
        // Pass the particle system reference down to individual objects
        // so they can spawn debris when they shatter.
        config.particleManager = this.particleManager;
        const newObj = new this.FractureObject(this.scene, this.world, config);
        this.fractureObjects.push(newObj);
        return newObj;
    }

    resetAllObjects() {
        this.fractureObjects.forEach(obj => obj.reset());
    }

    reconstructAllObjects() {
        // Smart reconstruction: only process objects that are actually broken
        // or have been moved from their start position.
        this.fractureObjects.forEach(obj => {
            let needsReconstruct = false;
            
            if (obj.isFractured) {
                needsReconstruct = true;
            } else if (obj.mainBody && obj.mainBody.type === this.CANNON.Body.DYNAMIC) {
                needsReconstruct = true;
            }

            if (needsReconstruct) {
                obj.reconstruct();
            }
        });
    }

    collapseAllObjects() {
        this.fractureObjects.forEach(obj => obj.collapse());
    }

    separateAll() {
        this.fractureObjects.forEach(obj => obj.separate());
    }

    update(dt) {
        if (!this.world) return;

        // Monitor total fragment count for performance tuning
        let currentFragmentCount = 0;
        this.fractureObjects.forEach(obj => {
            currentFragmentCount += obj.fragments.length;
        });
        this.globalParams.totalFragments = currentFragmentCount;

        // Physics step: fixed time step for stability
        this.world.step(1 / 60, dt, 3);
        
        this.fractureObjects.forEach(obj => obj.update());
        
        // Sync light params in case GUI changed them
        this.light.intensity = this.globalParams.lightIntensity;
        this.ambientLight.intensity = this.globalParams.ambientLight;
    }
}

export { WorldManager };