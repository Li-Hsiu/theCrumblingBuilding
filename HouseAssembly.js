import * as THREE from './libs/three.module.js';
import { BuildingNode } from './BuildingNode.js';
import { getMaterialConfig } from './Material.js';

class HouseAssembly {
    constructor(worldManager, basePosition = new THREE.Vector3(0, 0, 0)) {
        this.worldManager = worldManager;
        this.basePosition = basePosition;
        
        // Registry for looking up nodes by name during dependency linking
        this.nodes = {}; 
        this.allNodesList = []; 
    }

    createPart(name, config) {
        const offset = config.offset || new THREE.Vector3(0, 0, 0);
        const worldPos = new THREE.Vector3().copy(this.basePosition).add(offset);
        
        const matType = config.material || 'DEFAULT';
        const matConfig = getMaterialConfig(matType);

        const color = config.color || matConfig.color;

        // Determine if this part should actually shatter or just act as a solid physics body.
        // Default is true, but things like the ground or steel frames might be set to false.
        const isBreakable = (config.breakable !== undefined) ? config.breakable : true;

        const fractureConfig = {
            size: config.size,
            position: worldPos,
            color: color,
            shape: config.shape || 'box', 
            material: matType, 
            map: config.map,
            
            // Pass the structural integrity flag down to the physics object
            breakable: isBreakable 
        };

        if (config.fractureAxis) {
            fractureConfig.fractureAxis = config.fractureAxis;
        }

        const fractureObj = this.worldManager.addFractureObject(fractureConfig);
        
        const node = new BuildingNode(fractureObj, matType, config);
        node.name = name; 
        
        this.nodes[name] = node;
        this.allNodesList.push(node);

        // Link structural dependencies. 
        // If the parent moves/breaks, this node needs to receive the wake-up signal.
        if (config.supports) {
            config.supports.forEach(parentName => {
                const parentNode = this.nodes[parentName];
                if (parentNode) {
                    node.addParent(parentNode);
                } else {
                    // Just a warning in case the blueprint order is wrong
                    console.warn(`[HouseAssembly] Dependency '${parentName}' not found for '${name}'. Check load order.`);
                }
            });
        }

        return node;
    }

    buildFromBlueprint(blueprint) {
        // Blueprint is just a flat array of config objects
        blueprint.forEach(item => {
            this.createPart(item.name, item);
        });
    }
}

export { HouseAssembly };