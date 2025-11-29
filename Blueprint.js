import * as THREE from './libs/three.module.js';

export function getHouseBlueprint() {
  // Dimensions & Layout constants
  const FLOOR_T = 0.5;
  const FLOOR_TOP = 0.5;
  const L1_H = 4.0; 
  const L2_H = 3.5; 
  const BEAM_H = 0.6;        
  const COL_SIZE = 0.6;      
  const WALL_T = 0.4;        
  const MAIN_W = 6.0;
  const MAIN_L = 12.0;
  const SIDE_W = 8.0;
  const SIDE_L = 6.0;

  // Coordinate calculations
  const M_LEFT  = -MAIN_W / 2;
  const M_RIGHT =  MAIN_W / 2;
  const M_TOP   = -MAIN_L / 2;
  const M_BTM   =  MAIN_L / 2;
  const S_START_X = M_RIGHT;
  const S_END_X   = M_RIGHT + SIDE_W;
  const S_TOP_Z   = M_BTM - SIDE_L;
  const S_BTM_Z   = M_BTM;

  // Column anchor points
  const CC_NW = new THREE.Vector3(M_LEFT + COL_SIZE / 2, 0, M_TOP + COL_SIZE / 2);
  const CC_NE = new THREE.Vector3(M_RIGHT - COL_SIZE / 2, 0, M_TOP + COL_SIZE / 2);
  const CC_SW = new THREE.Vector3(M_LEFT + COL_SIZE / 2, 0, M_BTM - COL_SIZE / 2);
  const CC_INNER = new THREE.Vector3(M_RIGHT - COL_SIZE / 2, 0, S_TOP_Z + COL_SIZE / 2); 
  const CC_SIDE_TR = new THREE.Vector3(S_END_X - COL_SIZE / 2, 0, S_TOP_Z + COL_SIZE / 2);
  const CC_SIDE_BR = new THREE.Vector3(S_END_X - COL_SIZE / 2, 0, S_BTM_Z - COL_SIZE / 2);

  const parts = [];

  // Helper to push to parts array
  const add = (id, type, p, s, supports = [], props = {}) => {
    parts.push({
      name: id, material: type, size: new THREE.Vector3(s[0], s[1], s[2]),
      offset: new THREE.Vector3(p[0], p[1], p[2]), supports: supports, ...props 
    });
  };

  // Base & Foundation
  const BASE_Y_CENTER = FLOOR_T / 2;
  add('ground_paving', 'PAVING', [3, 0.1, 0], [20, 0.2, 20], [], { breakable: false });
  add('floor_main', 'CONCRETE', [0, BASE_Y_CENTER, 0], [MAIN_W, FLOOR_T, MAIN_L], ['ground_paving']);
  
  const OVERLAP = 0.6;
  const FLOOR_SIDE_REAL_W = SIDE_W + OVERLAP;
  const FLOOR_SIDE_CENTER_X = M_RIGHT + (SIDE_W / 2) - (OVERLAP / 2);
  add('floor_side', 'CONCRETE', [FLOOR_SIDE_CENTER_X, BASE_Y_CENTER, M_BTM - SIDE_L / 2], [FLOOR_SIDE_REAL_W, FLOOR_T, SIDE_L], ['ground_paving']);

  // Level 1: Columns
  const L1_COL_Y = FLOOR_TOP + L1_H / 2;
  const createL1Col = (name, pos, support) => ({ 
    name: name, material: 'CONCRETE', size: new THREE.Vector3(COL_SIZE, L1_H, COL_SIZE), 
    offset: new THREE.Vector3(pos.x, L1_COL_Y, pos.z), supports: [support] 
  });

  parts.push(createL1Col('L1_col_nw', CC_NW, 'floor_main'));
  parts.push(createL1Col('L1_col_ne', CC_NE, 'floor_main'));
  parts.push(createL1Col('L1_col_sw', CC_SW, 'floor_main'));
  parts.push(createL1Col('L1_col_inner', CC_INNER, 'floor_main'));
  parts.push(createL1Col('L1_col_side_tr', CC_SIDE_TR, 'floor_side'));
  parts.push(createL1Col('L1_col_side_br', CC_SIDE_BR, 'floor_side'));

  // Level 1: Walls & Beams
  const createFiller = (p1, p2, type, thickness, height, yPos, supportName) => {
    const dist = p1.distanceTo(p2);
    const length = dist - COL_SIZE - 0.02; 
    const center = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
    const isHorizontal = Math.abs(p1.z - p2.z) < 0.1;
    const size = isHorizontal ? new THREE.Vector3(length, height, thickness) : new THREE.Vector3(thickness, height, length);
    // Beams are concrete, walls are stone/brick
    return { material: type === 'BEAM' ? 'CONCRETE' : 'STONE', size: size, offset: new THREE.Vector3(center.x, yPos, center.z), supports: [supportName] };
  };

  const L1_BEAM_Y = FLOOR_TOP + L1_H - (BEAM_H / 2);
  const L1_WALL_H = L1_H - BEAM_H;
  const L1_WALL_Y = FLOOR_TOP + L1_WALL_H / 2;

  // Main structure loop
  parts.push({ name: 'L1_beam_west', ...createFiller(CC_NW, CC_SW, 'BEAM', COL_SIZE, BEAM_H, L1_BEAM_Y, 'L1_col_nw') });
  parts.push({ name: 'L1_wall_west', ...createFiller(CC_NW, CC_SW, 'WALL', WALL_T, L1_WALL_H, L1_WALL_Y, 'floor_main') });
  
  parts.push({ name: 'L1_beam_north', ...createFiller(CC_NW, CC_NE, 'BEAM', COL_SIZE, BEAM_H, L1_BEAM_Y, 'L1_col_nw') });
  parts.push({ name: 'L1_wall_north', ...createFiller(CC_NW, CC_NE, 'WALL', WALL_T, L1_WALL_H, L1_WALL_Y, 'floor_main') });
  
  parts.push({ name: 'L1_beam_east', ...createFiller(CC_NE, CC_INNER, 'BEAM', COL_SIZE, BEAM_H, L1_BEAM_Y, 'L1_col_ne') });
  parts.push({ name: 'L1_wall_east', ...createFiller(CC_NE, CC_INNER, 'WALL', WALL_T, L1_WALL_H, L1_WALL_Y, 'floor_main') });
  
  parts.push({ name: 'L1_beam_side_n', ...createFiller(CC_INNER, CC_SIDE_TR, 'BEAM', COL_SIZE, BEAM_H, L1_BEAM_Y, 'L1_col_inner') });
  parts.push({ name: 'L1_glass_side_n', material: 'GLASS', size: new THREE.Vector3(SIDE_W - 0.5, L1_WALL_H, 0.1), offset: new THREE.Vector3(FLOOR_SIDE_CENTER_X, L1_WALL_Y, CC_INNER.z), supports: ['floor_side'] });
  
  parts.push({ name: 'L1_beam_side_e', ...createFiller(CC_SIDE_TR, CC_SIDE_BR, 'BEAM', COL_SIZE, BEAM_H, L1_BEAM_Y, 'L1_col_side_tr') });
  parts.push({ name: 'L1_wall_side_e', ...createFiller(CC_SIDE_TR, CC_SIDE_BR, 'WALL', WALL_T, L1_WALL_H, L1_WALL_Y, 'floor_side') });

  // Additional beams
  const win_beam_len = SIDE_W - COL_SIZE + 0.3;
  const win_beam_x = CC_SIDE_BR.x - (win_beam_len / 2) - (COL_SIZE / 2);
  add('L1_beam_side_s', 'CONCRETE', [win_beam_x, L1_BEAM_Y, CC_SIDE_BR.z], [win_beam_len, BEAM_H, COL_SIZE], ['L1_col_side_br']);
  add('L1_beam_main_s', 'CONCRETE', [0, L1_BEAM_Y, CC_SW.z], [MAIN_W - COL_SIZE, BEAM_H, COL_SIZE], ['L1_col_sw']);

  // Level 2: Floor & Terrace
  const L2_BASE_Y = FLOOR_TOP + L1_H;
  const L2_FLOOR_H = 0.4;
  const L2_FLOOR_Y_CENTER = L2_BASE_Y + (L2_FLOOR_H / 2);
  add('L2_floor_main', 'CONCRETE', [0, L2_FLOOR_Y_CENTER, 0.5], [MAIN_W, L2_FLOOR_H, MAIN_L + 1.0], ['L1_beam_west', 'L1_beam_east', 'L1_beam_main_s', 'L1_beam_north']);
  add('terrace_floor', 'WOOD', [FLOOR_SIDE_CENTER_X - 0.25, L2_BASE_Y + 0.1, M_BTM - SIDE_L / 2], [SIDE_W + 0.5, 0.2, SIDE_L], ['L1_beam_side_n', 'L1_beam_side_s', 'L1_beam_side_e']);

  // Glass Railings
  const RAIL_H = 1.0;
  const RAIL_Y = L2_BASE_Y + 0.2 + RAIL_H/2;
  add('rail_e', 'GLASS', [S_END_X - 0.1, RAIL_Y, M_BTM - SIDE_L/2], [0.05, RAIL_H, SIDE_L], ['terrace_floor']);
  add('rail_s', 'GLASS', [FLOOR_SIDE_CENTER_X+0.2, RAIL_Y, S_BTM_Z], [SIDE_W, RAIL_H, 0.05], ['terrace_floor']);
  add('rail_n', 'GLASS', [FLOOR_SIDE_CENTER_X+0.2, RAIL_Y, S_TOP_Z], [SIDE_W, RAIL_H, 0.05], ['terrace_floor']);

  // Level 2: Wood Structure
  const L2_COL_Y = L2_BASE_Y + L2_FLOOR_H + L2_H / 2;
  const createL2Col = (name, pos, support) => ({ name: name, material: 'WOOD', size: new THREE.Vector3(0.4, L2_H, 0.4), offset: new THREE.Vector3(pos.x, L2_COL_Y, pos.z), supports: [support] });
  
  parts.push(createL2Col('L2_col_nw', CC_NW, 'L2_floor_main'));
  parts.push(createL2Col('L2_col_ne', CC_NE, 'L2_floor_main'));
  parts.push(createL2Col('L2_col_sw', CC_SW, 'L2_floor_main'));
  parts.push(createL2Col('L2_col_inner', new THREE.Vector3(M_RIGHT - COL_SIZE/2, 0, M_BTM - COL_SIZE/2), 'L2_floor_main'));

  const L2_WALL_Y_CENTER = L2_BASE_Y + L2_FLOOR_H + L2_H / 2;
  add('L2_wall_w', 'WOOD', [M_LEFT + 0.2, L2_WALL_Y_CENTER, 0], [0.2, L2_H, MAIN_L - 0.8], ['L2_floor_main']);
  add('L2_wall_n', 'WOOD', [0, L2_WALL_Y_CENTER, M_TOP + 0.2], [MAIN_W - 0.8, L2_H, 0.2], ['L2_floor_main']);
  add('L2_wall_e_part', 'GLASS', [M_RIGHT - 0.2, L2_WALL_Y_CENTER, -0.8], [0.1, L2_H, MAIN_L - 2.0], ['L2_floor_main']);

  // Roof
  const ROOF_THICK = 0.3;
  const ROOF_FINAL_Y = L2_BASE_Y + L2_FLOOR_H + L2_H + ROOF_THICK/2;
  add('L2_roof', 'ROOFING', [0, ROOF_FINAL_Y, 0], [MAIN_W + 1.0, ROOF_THICK, MAIN_L + 1.0], ['L2_col_nw', 'L2_col_ne', 'L2_col_sw', 'L2_col_inner']);

  // Living Room Furniture (L1)
  const SOFA_MAT = 'FABRIC'; 
  const SOFA_Y = FLOOR_TOP + 0.3; 
  const SOFA_X = -1.0;
  const SOFA_Z = -3.0;
  
  add('sofa_main', SOFA_MAT, [SOFA_X, SOFA_Y, SOFA_Z], [2.5, 0.4, 0.8], ['floor_main'], { breakable: false });
  add('sofa_back', SOFA_MAT, [SOFA_X, SOFA_Y + 0.4, SOFA_Z - 0.3], [2.5, 0.6, 0.2], ['sofa_main'], { breakable: false });
  add('sofa_l', SOFA_MAT, [SOFA_X + 1.0, SOFA_Y, SOFA_Z + 1.0], [0.8, 0.4, 1.5], ['floor_main'], { breakable: false });
  add('coffee_table', 'GLASS', [SOFA_X, FLOOR_TOP + 0.3, SOFA_Z + 1.2], [1.2, 0.3, 0.8], ['floor_main'], { breakable: true });
  
  // TV Area
  const TV_Z = 1.0;
  add('tv_cabinet', 'WOOD', [M_RIGHT - 0.8, FLOOR_TOP + 0.4, TV_Z], [0.6, 0.5, 2.5], ['floor_main'], { breakable: false });
  add('tv_screen', 'STEEL', [M_RIGHT - 0.8, FLOOR_TOP + 0.9 + 0.5, TV_Z], [0.1, 1.0, 1.8], ['tv_cabinet'], { breakable: true });
  
  // Dining Area
  const TABLE_X = 0; 
  const TABLE_Z = 3.5; 
  const TABLE_Y = FLOOR_TOP + 1.0;
  add('table_top', 'WOOD', [TABLE_X, TABLE_Y, TABLE_Z], [1.5, 0.1, 2.5], ['floor_main'], { breakable: false });
  
  [[-0.6, -1.1], [0.6, -1.1], [-0.6, 1.1], [0.6, 1.1]].forEach((off, i) => {
    add(`table_leg_${i}`, 'STEEL', [TABLE_X + off[0], FLOOR_TOP + 0.5, TABLE_Z + off[1]], [0.1, 1.0, 0.1], ['floor_main'], { breakable: false });
  });
  add('lamp_dining', 'STEEL', [TABLE_X, L1_BEAM_Y - 0.5, TABLE_Z], [0.4, 0.2, 0.4], ['L1_beam_west', 'L1_beam_east'], { breakable: true, color: '#ffaa00' });

  // Bedroom (L2)
  const BED_Y = L2_BASE_Y + L2_FLOOR_H;
  const BED_X = -1.0;
  const BED_Z = -4.0;
  add('bed_frame', 'WOOD', [BED_X, BED_Y + 0.2, BED_Z], [1.8, 0.4, 2.2], ['L2_floor_main'], { breakable: false });
  add('bed_mattress', 'FABRIC', [BED_X, BED_Y + 0.5, BED_Z], [1.7, 0.2, 2.1], ['bed_frame'], { breakable: false, color: '#eeeeee' });
  add('bed_head', 'WOOD', [BED_X, BED_Y + 0.6, BED_Z - 1.0], [1.8, 1.0, 0.1], ['bed_frame'], { breakable: false });
  
  add('bed_side_table', 'WOOD', [BED_X - 1.2, BED_Y + 0.3, BED_Z - 0.5], [0.5, 0.6, 0.5], ['L2_floor_main'], { breakable: false });
  add('lamp_bedroom', 'STEEL', [BED_X - 1.2, BED_Y + 0.75, BED_Z - 0.5], [0.2, 0.3, 0.2], ['bed_side_table'], { breakable: true });

  // Terrace Jacuzzi
  const JACUZZI_X = 0;
  const JACUZZI_Z = 4.5;
  const JACUZZI_Y = L2_BASE_Y + 0.2 + 0.4; // On top of wood deck
  
  add('jacuzzi_base', 'MARBLE', [JACUZZI_X, JACUZZI_Y, JACUZZI_Z], [2.2, 0.8, 2.2], ['L2_floor_main'], { breakable: false });

  return parts;
}