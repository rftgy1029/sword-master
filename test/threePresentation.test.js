import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CombatPlayback,combatMotionMode,impactAges} from '../src/game/three/playback.js';
import {
  MODEL_TYPES, QUALITY_LABELS, QUALITY_PRESETS, effectiveFrameRate, lighterQuality, qualityProfile, recommendGraphicsQuality,
} from '../src/game/three/quality.js';
import { setActorOutlines, setHitFlash, stylizeActor } from '../src/game/three/toon.js';
import {MONSTERS,CARDS} from '../src/game/catalog.js';
import { heroPose, ENEMY_HOME } from '../src/game/three/heroMotion.js';
import { createKnightRig } from '../src/game/three/knightRig.js';
import { enemyAttackPose } from '../src/game/enemyAttackTimeline.js';
import {ATTACK_HITS} from '../src/game/attackTimeline.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {AnimationMixer, BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3} from 'three';

test('all 13 GLBs have complete meshes, materials, matching manifests and usable animation clips',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../public/models/manifest.json',import.meta.url)));
  assert.deepEqual(new Set(MODEL_TYPES),new Set(['hero',...Object.keys(MONSTERS)]));
  let total=0;
  for(const name of MODEL_TYPES){
    const bytes=readFileSync(new URL(`../public/models/${name}.glb`,import.meta.url));
    assert.equal(bytes.toString('ascii',0,4),'glTF');
    assert.equal(bytes.readUInt32LE(4),2);
    assert.equal(bytes.readUInt32LE(8),bytes.length);
    assert.equal(bytes.length,manifest.models[name].bytes);
    const gltf=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString());
    if(manifest.models[name].rig==='skinned armature'){
      // Kenney 팩의 스킨 모델: 몸·머리 메시가 한 뼈대와 색상표 텍스처 하나를 공유한다.
      assert.ok(gltf.skins?.length>=1,'A skinned model carries its skeleton');
      assert.ok(gltf.meshes.length>=2);
      assert.ok(gltf.materials.length>=1);
      assert.ok(gltf.images?.length>=1,'The palette texture is embedded in the GLB');
    }else{
      assert.ok(gltf.meshes.length>=4);
      assert.ok(gltf.materials.length>=3);
    }
    const clips=gltf.animations.map(a=>a.name);
    assert.deepEqual(clips,manifest.models[name].clips);
    for(const clip of ['idle','walk','attack','hit','guard','victory','death'])assert.ok(clips.includes(clip),`${name} includes ${clip}`);
    for(const clip of gltf.animations){assert.ok(clip.channels.length);assert.ok(clip.samplers.length);}
    total+=bytes.length;
  }
  assert.ok(total<12*1024*1024,'All models fit inside the first-scene model budget');
});

test('3D presentation does not replay a restored effect and delivers every hit once across skipped frames',()=>{
  for(const [cardType,hits] of Object.entries(ATTACK_HITS)){
    const busy=[],impacts=[];
    const player=new CombatPlayback({initialEffectId:7,onBusy:x=>busy.push(x),onImpact:i=>impacts.push(i)});
    assert.equal(player.start({id:7,kind:'attack',cardType},'sentinel'),false);
    player.start({id:8,kind:'attack',cardType},'sentinel');
    player.advance(550);player.advance(1000);player.advance(900);
    assert.deepEqual(impacts,hits.map((_,i)=>i));
    assert.deepEqual(busy,[true,false]);
    assert.equal(player.active,null);
    player.advance(10000);player.finish();
    assert.equal(player.start({id:8,kind:'attack',cardType},'sentinel'),false);
    assert.deepEqual(impacts,hits.map((_,i)=>i));
  }
});

test('every enemy animation supports blocked multi-hits and releases the UI after its actual last hit',()=>{
  for(const type of Object.keys(MONSTERS)){
    const hits=[],busy=[];
    const p=new CombatPlayback({onBusy:x=>busy.push(x),onImpact:(i,target)=>hits.push([i,target])});
    p.start({id:1,kind:'hurt',amount:0,impacts:[0,0,0]},type);
    const duration=p.active.duration + p.active.plan.stops.reduce((sum, stop) => sum + stop, 0);
    for(let elapsed=0;elapsed<duration;elapsed+=73){
      const pose=enemyAttackPose(p.active.plan.attack, p.active.elapsed);
      assert.ok(Object.values(pose).every(Number.isFinite));
      p.advance(73);
    }
    assert.deepEqual(hits,[[0,'player'],[1,'player'],[2,'player']]);
    assert.deepEqual(busy,[true,false]);
  }
});

test('motion off finishes all supported card effects immediately, while disposal cannot advance game callbacks',()=>{
  for(const cardType of Object.keys(CARDS)){
    const busy=[],hits=[];
    const p=new CombatPlayback({onBusy:x=>busy.push(x),onImpact:i=>hits.push(i)});
    p.start({id:1,kind:CARDS[cardType].damage?'attack':'block',cardType},'boss',true);
    assert.deepEqual(busy,[true,false]);
    assert.equal(p.active,null);
    assert.equal(hits.length,ATTACK_HITS[cardType]?.length??0);
  }
  const busy=[];const p=new CombatPlayback({onBusy:x=>busy.push(x)});
  p.start({id:1,kind:'hurt',impacts:[10]},'boss');p.dispose();p.advance(5000);p.finish();
  assert.deepEqual(busy,[true]);
});

test('graphics quality caps resolution, particles and shadows for compact screens',()=>{
  const low=qualityProfile('auto',{compact:true,pixelRatio:3});
  assert.equal(low.dpr,1);assert.equal(low.shadows,false);assert.equal(low.fps,60);
  assert.ok(qualityProfile('high',{pixelRatio:3}).dpr<=2);
  assert.ok(low.particles<qualityProfile('high').particles);
});

test('enemy block, buff, charge and wait have their own presentation without inventing damage',()=>{
  for(const enemyAction of ['block','buff','charge','wait']){
    const hits=[],busy=[];const p=new CombatPlayback({onImpact:i=>hits.push(i),onBusy:value=>busy.push(value)});
    p.start({id:1,kind:'enemy',enemyAction,amount:0},'watcher');
    assert.ok(Number.isFinite(p.active.plan.color));
    p.advance(1000);assert.deepEqual(hits,[]);assert.deepEqual(busy,[true,false]);
  }
});

test('the actual sword tip reaches the body or ground at each melee contact', async () => {
  const bytes = withoutTextures(readFileSync(new URL('../public/models/hero.glb', import.meta.url)));
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const root = new Group();
  root.add(scene);
  const rig = createKnightRig(scene);
  const tip = scene.getObjectByName('weapon_tip');
  const radians = Math.PI / 180;
  for (const type of ['strike', 'heavy', 'twin']) for (const at of ATTACK_HITS[type]) {
    const playback = new CombatPlayback();
    playback.start({ id: 1, kind: 'attack', cardType: type }, 'sentinel');
    playback.advance(at + (at === ATTACK_HITS.twin[1] && type === 'twin' ? playback.active.plan.stops[0] : 0));
    const pose = heroPose(playback.active);
    root.position.set(pose.x, pose.y, pose.z);
    root.rotation.set(radians * pose.pitch, Math.PI / 2 - radians * pose.yaw, radians * pose.roll, 'YXZ');
    rig.apply(pose);
    const contact = tip.getWorldPosition(new Vector3());
    assert.ok(Math.abs(ENEMY_HOME - contact.x) < .38 && Math.abs(contact.z) < .55, `${type} reaches the target volume`);
    if (type === 'heavy') assert.ok(Math.abs(contact.y) < .13, 'heavy strikes the floor beside the target');
    else assert.ok(contact.y > .5 && contact.y < 1.35, 'blade reaches the torso');
  }
  for (const type of ['flare', 'nova']) {
    const playback = new CombatPlayback();
    playback.start({ id: 1, kind: 'attack', cardType: type });
    playback.advance(ATTACK_HITS[type][0]);
    assert.ok(heroPose(playback.active).x < -2, 'ranged cards keep the hero at home');
  }
});

// Node에는 이미지 디코더가 없어 GLTFLoader가 내장 텍스처에서 멈춘다. 관절과 동작만 검사하므로 텍스처 참조를 떼어 낸다.
function withoutTextures(glb){
  const length=glb.readUInt32LE(12),gltf=JSON.parse(glb.subarray(20,20+length).toString());
  delete gltf.images;delete gltf.textures;delete gltf.samplers;
  for(const material of gltf.materials??[])delete material.pbrMetallicRoughness?.baseColorTexture;
  let json=Buffer.from(JSON.stringify(gltf));
  json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,0x20)]);
  const rest=glb.subarray(20+length),head=Buffer.alloc(20);
  head.write('glTF',0);head.writeUInt32LE(2,4);head.writeUInt32LE(20+json.length+rest.length,8);head.writeUInt32LE(json.length,12);head.writeUInt32LE(0x4E4F534A,16);
  return Buffer.concat([head,json,rest]);
}

test('exported hero animation changes the sword joint between anticipation and contact',async()=>{
  const bytes=withoutTextures(readFileSync(new URL('../public/models/hero.glb',import.meta.url)));
  const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  const model=await new GLTFLoader().parseAsync(buffer,'');
  const arm=model.scene.getObjectByName('arm_right');assert.ok(arm);
  const clip=model.animations.find(clip=>clip.name==='attack');
  const mixer=new AnimationMixer(model.scene);mixer.clipAction(clip).play();
  mixer.setTime(clip.duration*.28);const prepare=arm.quaternion.clone();
  mixer.setTime(clip.duration*.52);const impact=arm.quaternion.clone();
  assert.ok(Math.abs(prepare.dot(impact))<.98,'The weapon changes direction into the contact pose');
  mixer.stopAllAction();mixer.uncacheRoot(model.scene);
});

test('Kenney dungeon kit contains every piece the scenes place, and the manifest matches the GLB',async()=>{
  const {dungeonLayout,groupByPiece,COMPOSITE_PIECES}=await import('../src/game/three/kenneyDungeon.js');
  const manifest=JSON.parse(readFileSync(new URL('../public/models/manifest.json',import.meta.url)));
  const bytes=readFileSync(new URL('../public/models/dungeon-kit.glb',import.meta.url));
  assert.equal(bytes.length,manifest.dungeon.bytes);
  const gltf=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString());
  const nodes=new Map(gltf.nodes.map(node=>[node.name,node]));
  assert.equal(gltf.materials.length,1,'All pieces share one palette material');
  assert.equal(gltf.images?.length,1,'The palette texture is embedded once');
  for(const variant of ['hall','library','forge'])for(const mode of ['battle','title','entry','reward','rest','forge','result']){
    const layout=dungeonLayout(variant,mode);
    assert.ok(layout.some(item=>item.piece==='wall-opening'),'The back wall keeps its doorway');
    for(const [piece,items] of groupByPiece(layout)){
      const node=nodes.get(piece);
      assert.ok(node,`${piece} exists in dungeon-kit.glb`);
      assert.ok(COMPOSITE_PIECES.includes(piece)||node.mesh!==undefined,`${piece} can be drawn as one instanced mesh`);
      for(const item of items)assert.ok(item.position.every(Number.isFinite)&&item.scale>0);
    }
  }
  assert.deepEqual(dungeonLayout('hall','battle'),dungeonLayout('hall','battle'),'The same scene always gets the same layout');
});

test('player hits pause the timeline briefly (hit-stop) while impact ages keep running on the real clock',()=>{
  const p=new CombatPlayback();p.start({id:1,kind:'attack',cardType:'strike'},'sentinel');
  p.advance(ATTACK_HITS.strike[0]);
  assert.equal(p.active.elapsed,ATTACK_HITS.strike[0]);
  const halfStop = p.active.plan.stops[0] / 2;
  p.advance(halfStop);
  assert.equal(p.active.elapsed,ATTACK_HITS.strike[0],'the swing is frozen on contact');
  assert.equal(impactAges(p.active)[0],halfStop,'effects keep animating during the freeze');
  p.advance(halfStop+100);
  assert.equal(p.active.elapsed,ATTACK_HITS.strike[0]+100);
  const enemy=new CombatPlayback();enemy.start({id:1,kind:'hurt',impacts:[3]},'boss');
  const [enemyHit] = enemy.active.hits;
  const [enemyStop] = enemy.active.plan.stops;
  enemy.advance(enemyHit + enemyStop / 2);
  assert.equal(enemy.active.elapsed, enemyHit, 'enemy contact also pauses the timeline');
  assert.equal(impactAges(enemy.active)[0], enemyStop / 2);
});


test('playback preserves the exact results across a renderer handoff and emits completion once', () => {
  const hits = [], busy = [], moments = [];
  const playback = new CombatPlayback({
    onImpact: (_, target, hit) => hits.push([hit.effectId, hit.index, target, hit.amount, hit.blocked]),
    onBusy: (value, id) => busy.push([value, id]),
    onMoment: ({ effect }) => moments.push(effect.id),
  });
  const effect = { id: 12, kind: 'hurt', amount: 5, impacts: [0, 2, 3] };
  playback.start(effect, { monsterType: 'hound', cue: { raw: 3 } });
  playback.advance(playback.active.hits[0]);
  assert.deepEqual(hits, [[12, 0, 'player', 0, true]]);
  assert.equal(playback.start(effect), false);
  playback.advance(5000);
  playback.finish();
  assert.deepEqual(hits, [[12, 0, 'player', 0, true], [12, 1, 'player', 2, false], [12, 2, 'player', 3, false]]);
  playback.start({ id: 13, kind: 'heal', cardType: 'heal', amount: 3 }, {}, combatMotionMode('normal', true));
  playback.advance(playback.active.plan.moment - 1);
  assert.deepEqual(moments, []);
  playback.advance(1);
  playback.finish();
  assert.deepEqual(moments, [13]);
  assert.deepEqual(busy, [[true, 12], [false, 12], [true, 13], [false, 13]]);
});

test('a prepared parry resumes at the lunge and still delivers each enemy hit once', () => {
  const hits = [];
  const playback = new CombatPlayback({ onImpact: (index, target, hit) => hits.push([index, target, hit.amount]) });
  const effect = { id: 1, kind: 'hurt', amount: 5, impacts: [0, 2, 3], parried: true };
  const context = { monsterType: 'hound', cue: { prepared: true, raw: 3 } };
  playback.start(effect, context);
  const [first] = playback.active.hits;
  assert.equal(playback.active.elapsed, first - playback.active.plan.attack.lunge);
  playback.advance(playback.active.plan.attack.lunge - 1);
  assert.deepEqual(hits, []);
  playback.advance(1);
  assert.deepEqual(hits, [[0, 'player', 0]]);
  playback.advance(4000);
  playback.finish();
  assert.deepEqual(hits, [[0, 'player', 0], [1, 'player', 2], [2, 'player', 3]]);
  playback.start({ ...effect, id: 2 }, context, 'calm');
  assert.equal(playback.active.elapsed, 0);
});

test('the first hit can finish an enemy before a second animation beat with zero damage', () => {
  const hits = [];
  const playback = new CombatPlayback({ onImpact: (_, __, hit) => hits.push(hit) });
  playback.start({ id: 1, kind: 'attack', cardType: 'twin', amount: 2, impacts: [2, 0] }, { lethal: true });
  const plan = playback.active.plan;
  assert.equal(plan.killAt, ATTACK_HITS.twin[0]);
  playback.advance(ATTACK_HITS.twin[0]);
  assert.equal(hits[0].lethal, true);
  playback.advance(3000);
  assert.equal(hits.length, 2);
  assert.equal(hits[1].blocked, false);
  assert.equal(hits[1].lethal, false);
});

test('lowest and low quality profiles trim heavy features for 60fps Chromebook and 30fps ultralow tiers', () => {
  const lowest = qualityProfile('lowest', { pixelRatio: 2 });
  assert.equal(lowest.level, 'lowest');
  assert.equal(lowest.dpr, 0.75);
  assert.equal(lowest.minDpr, 0.65);
  assert.equal(lowest.antialias, false);
  assert.equal(lowest.shadows, false);
  assert.equal(lowest.environment, false);
  assert.equal(lowest.outlines, false);
  assert.equal(lowest.pointLights, false);
  assert.equal(lowest.rimLight, false);
  assert.equal(lowest.lightweightDungeon, true);
  assert.equal(lowest.motes, 0);
  assert.equal(lowest.fps, 30);
  assert.equal(lowest.idleFps, 10);
  assert.equal(lowest.studyFps, 0);
  assert.ok(lowest.trail >= 6 && lowest.particles >= 8 && lowest.debris >= 3 && lowest.projectileParts >= 3);

  const low = qualityProfile('low', { pixelRatio: 2 });
  assert.equal(low.dpr, 1);
  assert.equal(low.minDpr, 0.75);
  assert.equal(low.outlines, true);
  assert.equal(low.environment, false);
  assert.equal(low.pointLights, false);
  assert.equal(low.lightweightDungeon, true);
  assert.equal(low.fps, 60);
  assert.equal(low.idleFps, 20);
  assert.equal(low.studyFps, 0);

  const balanced = qualityProfile('balanced', { pixelRatio: 2 });
  assert.equal(balanced.minDpr, 1);
  assert.equal(balanced.lightweightDungeon, false);
  assert.equal(balanced.fps, 60);
  assert.equal(balanced.idleFps, 30);
  assert.equal(balanced.studyFps, 15);

  const high = qualityProfile('high', { pixelRatio: 2 });
  assert.equal(high.minDpr, 1.25);
  assert.equal(high.lightweightDungeon, false);
  assert.equal(high.fps, 60);
  assert.equal(high.idleFps, 60);
  assert.equal(high.studyFps, 30);
  assert.equal(high.bloom, true);
});

test('graphics preset recommendation suggests high/balanced/low/lowest accurately including ChromeOS', () => {
  assert.deepEqual(QUALITY_PRESETS.map((p) => p.id), ['lowest', 'low', 'balanced', 'high']);
  assert.deepEqual(QUALITY_LABELS, { lowest: '매우 낮음', low: '가벼움', balanced: '보통', high: '높음' });
  assert.equal(lighterQuality('high'), 'balanced');
  assert.equal(lighterQuality('balanced'), 'low');
  assert.equal(lighterQuality('low'), 'lowest');
  assert.equal(lighterQuality('lowest'), null);

  // Software / caveat / ultra-low -> lowest
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))', hardwareConcurrency: 8, deviceMemory: 8 }), 'lowest');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Microsoft Basic Render Driver', hardwareConcurrency: 8, deviceMemory: 8 }), 'lowest');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'llvmpipe (LLVM 15.0.6, 256 bits)', hardwareConcurrency: 4, deviceMemory: 8 }), 'lowest');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'WebKit WebGL', majorPerformanceCaveat: true, hardwareConcurrency: 8, deviceMemory: 16 }), 'lowest');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: '', hardwareConcurrency: 4, deviceMemory: 2 }), 'lowest');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'NVIDIA GeForce RTX 4060', saveData: true, hardwareConcurrency: 16, deviceMemory: 32 }), 'lowest');

  // ChromeOS Chromebooks -> low by default (unless hitting software/caveat/saveData/<=2GB RAM)
  const crosUa = 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Mesa Intel(R) Iris(R) Xe Graphics', userAgent: crosUa, hardwareConcurrency: 8, deviceMemory: 8 }), 'low');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Intel(R) UHD Graphics 600', userAgent: crosUa, hardwareConcurrency: 4, deviceMemory: 4 }), 'low');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'ANGLE (Google, SwiftShader Device)', userAgent: crosUa, hardwareConcurrency: 4, deviceMemory: 4 }), 'lowest');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Intel(R) UHD Graphics 605', userAgent: crosUa, deviceMemory: 2 }), 'lowest');

  // High-end desktop GPUs & Apple Silicon -> high
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'NVIDIA GeForce RTX 3060', compact: false, coarsePointer: false, hardwareConcurrency: 2, deviceMemory: 4 }), 'high');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro)', compact: false, coarsePointer: false, hardwareConcurrency: 4 }), 'high');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Apple GPU', compact: false, coarsePointer: false, hardwareConcurrency: 4 }), 'high');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'ANGLE (AMD, AMD Radeon RX 7800 XT)', compact: false, coarsePointer: false, hardwareConcurrency: 8, deviceMemory: 16 }), 'high');

  // Mid desktop GPUs -> balanced
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)', compact: false, coarsePointer: false, hardwareConcurrency: 8, deviceMemory: 8 }), 'balanced');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: '', compact: false, coarsePointer: false, hardwareConcurrency: 8, deviceMemory: 8 }), 'balanced');

  // Modern phones & budget iGPUs (including Celeron UHD 600/605) -> low
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Apple GPU', compact: true, hardwareConcurrency: 4 }), 'low');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Adreno (TM) 750', compact: true, hardwareConcurrency: 8, deviceMemory: 8 }), 'low');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Intel(R) UHD Graphics 620', hardwareConcurrency: 8, deviceMemory: 8 }), 'low');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Intel(R) UHD Graphics 600', hardwareConcurrency: 4, deviceMemory: 4 }), 'low');
  assert.equal(recommendGraphicsQuality({ gpuRenderer: 'Intel(R) UHD Graphics 605', hardwareConcurrency: 4, deviceMemory: 4 }), 'low');
});

test('explicit quality choices are honored directly and adaptive FPS prioritizes active combat over quiz idle', () => {
  for (const tier of ['lowest', 'low', 'balanced', 'high']) {
    assert.equal(qualityProfile(tier, { compact: true, pixelRatio: 3 }).level, tier);
    assert.equal(qualityProfile(tier, { compact: false, pixelRatio: 2 }).level, tier);
  }

  const lowest = qualityProfile('lowest');
  assert.equal(effectiveFrameRate(lowest, { active: false, studying: true, reduced: false }), 0);
  assert.equal(effectiveFrameRate(lowest, { active: false, studying: false, reduced: false }), 10);
  assert.equal(effectiveFrameRate(lowest, { active: true, studying: true, reduced: false }), 30);
  assert.equal(effectiveFrameRate(lowest, { active: true, studying: false, reduced: true }), 30);

  const low = qualityProfile('low');
  assert.equal(effectiveFrameRate(low, { active: false, studying: true, reduced: false }), 0);
  assert.equal(effectiveFrameRate(low, { active: false, studying: false, reduced: false }), 20);
  assert.equal(effectiveFrameRate(low, { active: true, studying: false, reduced: false }), 60);

  const balanced = qualityProfile('balanced');
  assert.equal(effectiveFrameRate(balanced, { active: false, studying: true, reduced: false }), 15);
  assert.equal(effectiveFrameRate(balanced, { active: false, studying: false, reduced: false }), 30);
  assert.equal(effectiveFrameRate(balanced, { active: true, studying: false, reduced: false }), 60);

  const high = qualityProfile('high');
  assert.equal(effectiveFrameRate(high, { active: false, studying: true, reduced: false }), 30);
  assert.equal(effectiveFrameRate(high, { active: false, studying: false, reduced: false }), 60);
  assert.equal(effectiveFrameRate(high, { active: true, studying: true, reduced: false }), 60);
});

test('stylizeActor skips outline meshes on lowest quality while keeping hit-flash and lazy outline toggle', () => {
  const root = new Group();
  const body = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: '#8899aa' }));
  body.name = 'body';
  root.add(body);

  const handle = stylizeActor(root, { outlines: false });
  assert.equal(body.children.length, 0, 'no outline mesh created when outlines are disabled');
  assert.equal(body.geometry.getAttribute('outlineNormal'), undefined, 'outline normals are not baked when disabled');
  assert.equal(handle.userData.flashTargets.size, 1, 'toon material still supports hit flash');
  setHitFlash(handle, 0.8, '#ffffff');
  assert.equal(body.material.userData.hitFlash.value, 0.8);

  setActorOutlines(root, handle, true);
  assert.equal(body.children.length, 1, 'outline mesh attaches lazily if upgraded later');
  assert.equal(body.children[0].visible, true);
  setActorOutlines(root, handle, false);
  assert.equal(body.children[0].visible, false, 'downgrading hides outlines without destroying meshes');
  handle.dispose();
  body.geometry.dispose();
});
